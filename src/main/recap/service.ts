// Recap: what every session of a project did since a moment, request by request. The conversations written since then
// are read from their transcripts (never through a link, never written), each from its end back to the first request
// that matters: hours of work are often a few MB at the end of a file that may be ten times that. Commits come from the
// project's repositories, files changed by commands from the attributions Atelier already has. A fork of a conversation
// holds all of it up to there: what is in both is the one's it was asked in.
import { lstat, readdir } from 'node:fs/promises';
import { basename, join } from '../cpath';
import { isUnsure, type Attribution } from '@shared/attribution';
import type { TerminalInfo } from '@shared/protocol';
import { commitsMade, RecapReader, type CommitCall, type GitCommit } from '@shared/recap/reader';
import type { Recap, RecapFile, RecapSession } from '@shared/recap/types';
import type { WrittenConversation } from '../claude-history';
import { readJsonLines } from '../transcript-lines';

/** How far back from a transcript's end each try reads. */
const STEPS = [1, 4, 16, 64].map((mb) => mb * 1024 * 1024);
const AGENT_BYTES = 16 * 1024 * 1024;
const MAX_CONVERSATIONS = 60;
const MAX_AGENTS = 200;
/** Transcripts read at once. */
const LANES = 4;
/** Kept between two openings: conversations that haven't been written meanwhile are not read again. */
const MAX_CACHED = 120;
/** Commits whose files are read for one recap, and kept: a commit never changes. */
const MAX_COMMITS = 60;
const MAX_CACHED_COMMITS = 500;

export interface RecapDeps {
  /** The project's conversations written since a moment, running or not, the latest first. */
  conversations(project: string, since: number, limit: number): Promise<{ list: WrittenConversation[]; more: boolean }>;
  sessions(project: string): { attributions: readonly Attribution[]; terminals: readonly TerminalInfo[] };
  /** The commits of the project's repositories since a moment, on any branch. */
  commits(project: string, since: number): Promise<GitCommit[]>;
  /** The files a commit changed, by their paths in its repository. */
  commitFiles(commit: GitCommit): Promise<{ rel: string; added: number | null; removed: number | null }[]>;
  home: string;
  now(): number;
}

interface Agent { path: string; size: number; mtimeMs: number }
type CommitFiles = Awaited<ReturnType<RecapDeps['commitFiles']>>;
/** `whole`: read from its first line; `born`: when its file was made. */
interface Read { key: string; since: number; reader: RecapReader; whole: boolean; born: number }

export class RecapService {
  private readonly cache = new Map<string, Read>();
  private readonly files = new Map<string, CommitFiles>();
  /** Bytes gone through (for tests: a long transcript is never read whole for its last hour). */
  bytesRead = 0;

  constructor(private readonly deps: RecapDeps) {}

  async read(project: string, since: number): Promise<Recap> {
    const at = this.deps.now();
    const { list, more } = await this.deps.conversations(project, since, MAX_CONVERSATIONS);
    const reads: (Read | null)[] = new Array(list.length).fill(null);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(LANES, list.length) }, async () => {
      // A transcript gone or not readable has no part in it.
      while (next < list.length) { const i = next++; reads[i] = await this.conversation(project, list[i]!, since).catch(() => null); }
    }));
    // The oldest first: what a fork copied is not its own.
    const all = list.flatMap((c, i) => { const r = reads[i]; return r ? [{ c, ...r }] : []; }).sort((x, y) => x.born - y.born);
    const known = new Set<string>();
    const calls = all.flatMap(({ c, reader }) => reader.commitCalls.map((call) => ({ sessionId: c.sessionId, call }))).filter(({ call }) => call.to >= since && !known.has(call.id) && known.add(call.id));
    // Only a session that ran `git commit` has commits: no repository is asked otherwise.
    const found = calls.length > 0 ? await this.deps.commits(project, Math.min(...calls.map((x) => x.call.from))).catch(() => []) : [];
    // A repository and its worktrees tell the same ones.
    const commits = commitsMade(calls, [...new Map(found.map((c) => [c.hash, c])).values()]);
    const { attributions, terminals } = this.deps.sessions(project);
    const asked = new Set<string>();
    const sessions = all.flatMap(({ c, reader }): RecapSession[] => {
      const own = reader.requests({ since, attributions: attributions.filter((a) => a.sessionId === c.sessionId), commits });
      const requests = own.filter((r) => { const key = `${r.at} ${r.prompt}`; return !asked.has(key) && asked.add(key); });
      if (requests.length === 0) return [];
      const terminal = terminals.find((t) => t.session?.sessionId === c.sessionId);
      return [{ sessionId: c.sessionId, title: c.title, cwd: c.cwd, ...(c.account ? { account: c.account } : {}), ...(terminal ? { terminalId: terminal.id } : {}), requests }];
    });
    await this.addCommitted(sessions, commits, [...attributions.filter((a) => !isUnsure(a)).map((a) => a.path), ...all.flatMap(({ reader }) => reader.paths)]);
    const last = (s: RecapSession) => Math.max(...s.requests.map((r) => r.end));
    const partial = more || all.some((r) => !r.whole && !r.reader.reaches(since));
    return { since, at, sessions: sessions.sort((a, b) => last(b) - last(a)), ...(partial ? { partial: true as const } : {}) };
  }

  /**
   * The files of each request's commits that no session is known to have changed: a script wrote them, in a folder or in a
   * way nobody saw, and once committed git has nothing more to say of who. A file is the same one in each working tree
   * of its repository: its path there says it.
   */
  private async addCommitted(sessions: RecapSession[], made: ReadonlyMap<CommitCall, readonly GitCommit[]>, seen: readonly string[]): Promise<void> {
    const byName = new Map<string, string[]>();
    for (const path of new Set(seen)) { const name = basename(path); byName.set(name, [...(byName.get(name) ?? []), path]); }
    const known = (rel: string) => byName.get(basename(rel))?.some((path) => path === rel || path.endsWith(`/${rel}`)) === true;
    const byHash = new Map([...made.values()].flat().map((c) => [c.hash, c]));
    const wanted = sessions.flatMap((s) => s.requests.flatMap((r) => r.commits.map((c) => ({ r, commit: byHash.get(c.hash)! })))).filter((x) => !x.commit.merge).slice(0, MAX_COMMITS);
    await Promise.all(wanted.map(async ({ r, commit }) => {
      for (const f of await this.filesOf(commit)) {
        if (known(f.rel)) continue;
        const path = `${commit.repo}/${f.rel}`;
        const was = r.files.find((x) => x.path === path);
        const plus = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
        const file: RecapFile = { path, added: was ? plus(was.added, f.added) : f.added, removed: was ? plus(was.removed, f.removed) : f.removed, by: 'commit' };
        if (was) Object.assign(was, file); else r.files.push(file);
      }
    }));
  }

  private async filesOf(commit: GitCommit): Promise<CommitFiles> {
    const hit = this.files.get(commit.hash);
    if (hit) return hit;
    const files = await this.deps.commitFiles(commit).catch(() => null);
    if (!files) return [];
    this.files.set(commit.hash, files);
    if (this.files.size > MAX_CACHED_COMMITS) this.files.delete(this.files.keys().next().value!);
    return files;
  }

  private async conversation(project: string, c: WrittenConversation, since: number): Promise<Read> {
    const agents = await agentsOf(c.path, since);
    const key = [c, ...agents].map((f) => `${f.size}:${f.mtimeMs}`).join(' ');
    const hit = this.cache.get(c.path);
    if (hit && hit.key === key && hit.since <= since) return hit;
    const born = (await lstat(c.path)).birthtimeMs;
    let reader!: RecapReader;
    let whole = false;
    for (const step of STEPS) {
      reader = new RecapReader({ root: project, home: this.deps.home });
      const from = await this.tail(c, step, (line) => reader.push(line));
      whole = from === 0;
      if (whole || reader.reaches(since)) break;
    }
    for (const a of agents) await this.tail(a, AGENT_BYTES, (line) => reader.pushAgent(line)).catch(() => 0);
    const read: Read = { key, since, reader, whole, born };
    this.cache.delete(c.path);
    this.cache.set(c.path, read);
    if (this.cache.size > MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
    return read;
  }

  /** The lines in a file's last `bytes`, and where they start (a line cut by the start doesn't parse: skipped). */
  private async tail(f: { path: string; size: number }, bytes: number, take: (line: unknown) => void): Promise<number> {
    const offset = Math.max(0, f.size - bytes);
    const end = await readJsonLines(f.path, { offset, size: f.size, partial: '' }, take);
    this.bytesRead += end.offset - offset;
    return offset;
  }
}

/** The transcripts of a conversation's subagents written since a moment, oldest first: `<session>/subagents/agent-*.jsonl`. */
async function agentsOf(transcript: string, since: number): Promise<Agent[]> {
  const dir = join(transcript.slice(0, -'.jsonl'.length), 'subagents');
  let names: string[];
  try { names = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isFile() && /^agent-[\w-]+\.jsonl$/.test(d.name)).map((d) => d.name); } catch { return []; }
  const stats = await Promise.all(names.map(async (n): Promise<Agent | null> => {
    const path = join(dir, n);
    try { const s = await lstat(path); return s.isFile() && s.mtimeMs >= since ? { path, size: s.size, mtimeMs: s.mtimeMs } : null; } catch { return null; }
  }));
  return stats.filter((a): a is Agent => a !== null).sort((a, b) => a.mtimeMs - b.mtimeMs).slice(-MAX_AGENTS);
}
