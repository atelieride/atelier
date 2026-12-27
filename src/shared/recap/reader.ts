// A Claude Code transcript read for Recap: each prompt typed is a request, and what Claude did until the next one is
// its work. Prompts, replies and interruptions are the phone's reading of a conversation (ConversationParser); edits,
// tests and commits come from the tool calls. In the conversation itself the order of the lines says whose they are: the
// prompt they name (`promptId`) is the turn's, and stays that of the first one while a queued one is being worked on. A
// subagent's lines are in a file of their own: they go to the request whose call launched it. Pure: the caller reads the
// files, git and the attributions.
import { short, clean } from '../companion/chat';
import { isUnsure, type Attribution } from '../attribution';
import { changedFile, namesFile, readCommand } from '../command-files';
import { bare, gitSubcommand, movesTree, program } from '../command-kind';
import { commandParts, type CommandPart } from '../command-parts';
import { ConversationParser } from '../conversation/parse';
import { contentText } from '../conversation/tools';
import { toCanonical } from '../paths';
import type { RecapCommit, RecapFile, RecapRequest, RecapTests } from './types';
import { runsTests, testRun } from './test-run';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const timeOf = (line: Obj): number | null => { const t = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : NaN; return Number.isFinite(t) ? t : null; };

const PROMPT_CHARS = 2000;
const REPLY_CHARS = 1500;
const LEFT_CHARS = 160;
const LEFT_ITEMS = 8;
const COMMAND_CHARS = 200;
/** The files one command is said to have changed. */
const MAX_CHANGED = 200;
const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/**
 * A git command that makes commits: when it ran, the wait for a permission included, and the whole of it, for telling its
 * commit from another's. `id`: its call's, the same in a fork of the conversation.
 */
export interface CommitCall { id: string; from: number; to: number; command: string }

interface Draft {
  id: string | null;
  /** When it was typed; Claude took it up later when it was at work (`began`). */
  at: number;
  began: number;
  end: number;
  prompt: string;
  worked: boolean;
  stopped: RecapRequest['stopped'];
  files: Map<string, RecapFile & { at: number }>;
  commits: CommitCall[];
  tests: RecapTests | null;
  left: string[];
  reply: string | null;
}

interface Call { name: string; input: Obj; at: number; to: Draft }

/**
 * A commit of one of the window's repositories. `at`: when it was made, to the second; `authored`: when it was first,
 * before a rebase or an amend made it again. `merge`: of two branches or more.
 */
export interface GitCommit { hash: string; at: number; authored: number; subject: string; repo: string; merge?: true }

const COMMITS = new Set(['commit', 'merge', 'cherry-pick', 'revert']);
function makesCommits(p: CommandPart): boolean {
  const [first, ...args] = bare(p.words);
  return program(first ?? '') === 'git' && COMMITS.has(gitSubcommand(args) ?? '');
}

/** Lines added and removed by a diff's hunks (null: there are none). */
function hunkLines(hunks: unknown): { added: number | null; removed: number | null } {
  const lines = (Array.isArray(hunks) ? hunks : []).filter(isObj).flatMap((h) => (Array.isArray(h.lines) ? h.lines : [])).filter((l): l is string => typeof l === 'string');
  if (lines.length === 0) return { added: null, removed: null };
  return { added: lines.filter((l) => l.startsWith('+')).length, removed: lines.filter((l) => l.startsWith('-')).length };
}

/** Lines added and removed by an edit, from its result (null: it doesn't say). */
function counted(name: string, input: Obj, result: unknown): { added: number | null; removed: number | null } {
  const r = isObj(result) ? result : {};
  const n = hunkLines(r.structuredPatch);
  if (n.added !== null) return n;
  const content = str(r.content) ?? str(input.content);
  // A new file: all of it.
  if (name === 'Write' && r.type === 'create' && content) return { added: content.replace(/\n$/, '').split('\n').length, removed: 0 };
  return { added: null, removed: null };
}

/** A call Claude Code refused, or the person did, never ran; one that failed says its exit code. */
const refused = (c: Obj) => c.is_error === true && !/^(?:Exit code \d+|Command timed out)/.test(contentText(c.content).trimStart());

/** A task the list names by its number alone. */
const NAMELESS = /^Task #[\w-]+$/;

const plus = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));

export class RecapReader {
  private parser: ConversationParser;
  private readonly drafts: Draft[] = [];
  private readonly byId = new Map<string, Draft>();
  private readonly calls = new Map<string, Call>();
  /** The request that launched each subagent, by the agent's id. */
  private readonly agents = new Map<string, Draft>();
  /** The names of the tasks created, by what the list calls one it has no name for. */
  private readonly tasks = new Map<string, string>();
  /** The entries an interruption stopped at: one that changes again later was not interrupted again. */
  private cut = new Set<number>();
  /** The latest time the conversation's lines have reached. */
  private seen = 0;
  /** Tests left running in the background, by their call: how they ended comes in a notice. */
  private readonly background = new Map<string, { to: Draft; tests: RecapTests }>();

  constructor(private readonly o: { root: string; home: string | null }) { this.parser = new ConversationParser({ projectRoot: o.root, home: o.home }); }

  /** Whether the lines read go back to a request from before `since`: nothing earlier matters to what came after. */
  reaches(since: number): boolean { return this.drafts.some((d) => d.began < since); }

  /** Every file its requests are known to have changed, doubts left out. */
  get paths(): string[] { return this.drafts.flatMap((d) => [...d.files.values()].filter((f) => !f.unsure).map((f) => f.path)); }

  /** The commands of its requests that made commits. */
  get commitCalls(): CommitCall[] { return this.drafts.flatMap((d) => d.commits); }

  /** A line of the conversation's transcript. */
  push(line: unknown): void {
    if (!isObj(line)) return;
    if (line.isSidechain === true) { this.work(line); return; }
    const at = timeOf(line);
    this.parser.push(line);
    if (this.parser.forked) {
      // The person went back to an earlier prompt: what was done before stays done, and this one is a request as any.
      this.parser = new ConversationParser({ projectRoot: this.o.root, home: this.o.home });
      this.cut = new Set();
      this.parser.push(line);
    }
    for (const n of this.parser.takeChanged()) {
      const e = this.parser.entries[n - 1]!;
      if (e.k === 'prompt') {
        const now = e.at ?? at ?? this.drafts.at(-1)?.end ?? 0;
        this.drafts.push({ id: null, at: now, began: Math.max(now, this.seen), end: now, prompt: clean(e.text, PROMPT_CHARS), worked: false, stopped: undefined, files: new Map(), commits: [], tests: null, left: [], reply: null });
      }
      const d = this.of(line);
      if (!d) continue;
      if (e.k === 'reply') { d.reply = clean(e.text, REPLY_CHARS); d.worked = true; d.stopped = line.isApiErrorMessage === true ? 'error' : undefined; }
      if (e.k === 'todos') {
        const items = e.items.map((i) => ({ done: i.status === 'completed', text: short(NAMELESS.test(i.text) ? this.tasks.get(i.text) ?? '' : i.text, LEFT_CHARS) })).filter((i) => i.text);
        const done = new Set(items.filter((i) => i.done).map((i) => i.text));
        // The list goes on from one request to the next: what is done by now was not left open.
        for (const x of this.drafts) x.left = x.left.filter((i) => !done.has(i));
        d.left = items.filter((i) => !i.done).map((i) => i.text).slice(0, LEFT_ITEMS);
      }
      if (e.interrupted && !this.cut.has(n)) { this.cut.add(n); d.stopped = 'interrupted'; }
    }
    this.work(line);
    this.seen = Math.max(this.seen, at ?? 0);
  }

  /** A line of one of the conversation's subagents: its work is the request's that launched it. */
  pushAgent(line: unknown): void {
    if (isObj(line)) this.work(line);
  }

  /** The request a line belongs to. */
  private of(line: Obj): Draft | undefined {
    const last = this.drafts.at(-1);
    const id = str(line.promptId);
    if (line.isSidechain !== true && !str(line.agentId)) {
      if (last && id && !last.id && !this.byId.has(id)) { last.id = id; this.byId.set(id, last); }
      return last;
    }
    const agent = str(line.agentId);
    const at = timeOf(line);
    return (agent ? this.agents.get(agent) : undefined) ?? (id ? this.byId.get(id) : undefined) ?? (at === null ? last : this.working(at));
  }

  /** The request being worked on at a moment. */
  private working(at: number): Draft | undefined { return this.drafts.findLast((d) => d.began <= at); }

  /** The tool calls of a line, and their results. */
  private work(line: Obj): void {
    const content = isObj(line.message) ? line.message.content : null;
    const at = timeOf(line);
    // A notice that comes while Claude works is no message: it is attached to what it is told next.
    const queued = isObj(line.attachment) && line.attachment.type === 'queued_command' ? line.attachment.prompt : null;
    if (typeof queued === 'string') { this.notice(queued); return; }
    if (typeof content === 'string') { if (line.type === 'user') this.notice(content); return; }
    if (!Array.isArray(content) || at === null) return;
    for (const c of content) {
      if (!isObj(c)) continue;
      const id = str(c.type === 'tool_use' ? c.id : c.tool_use_id);
      if (!id) continue;
      if (c.type === 'tool_use') {
        const to = this.of(line);
        if (to) { to.worked = true; to.end = Math.max(to.end, at); this.calls.set(id, { name: str(c.name) ?? '', input: isObj(c.input) ? c.input : {}, at, to }); }
      } else if (c.type === 'tool_result') this.result(id, c, line, at);
    }
    const d = this.of(line);
    if (d && line.type === 'assistant') d.end = Math.max(d.end, at);
  }

  private result(id: string, c: Obj, line: Obj, at: number): void {
    const call = this.calls.get(id);
    if (!call) return;
    this.calls.delete(id);
    const { to, input, name } = call;
    to.end = Math.max(to.end, at);
    const result = isObj(line.toolUseResult) ? line.toolUseResult : {};
    const failed = c.is_error === true;
    if (EDITS.has(name)) {
      const given = str(input.file_path) ?? str(input.notebook_path);
      if (failed || !given) return;
      const path = toCanonical(given);
      const was = to.files.get(path);
      const n = counted(name, input, line.toolUseResult);
      to.files.set(path, { path, added: was ? plus(was.added, n.added) : n.added, removed: was ? plus(was.removed, n.removed) : n.removed, at });
      return;
    }
    if (name === 'Agent' || name === 'Task') { const agent = str(result.agentId); if (agent) this.agents.set(agent, to); return; }
    if (name === 'TaskCreate') { const task = isObj(result.task) ? result.task : {}; const subject = str(input.subject) ?? str(task.subject); if (subject && !failed) this.tasks.set(`Task #${String(task.id)}`, subject); return; }
    if (name === 'TaskUpdate' && input.status === 'deleted') { const gone = this.tasks.get(`Task #${String(input.taskId)}`); if (gone) for (const d of this.drafts) d.left = d.left.filter((i) => i !== short(gone, LEFT_CHARS)); return; }
    const command = name === 'Bash' ? str(input.command) : null;
    if (!command || refused(c)) return;
    const parts = commandParts(command);
    if (parts.some(makesCommits)) to.commits.push({ id, from: call.at, to: at, command });
    if (isObj(result.bashEditDiff) && !parts.some(movesTree)) this.changedBy(command, str(line.cwd), result.bashEditDiff, to, at);
    if (!parts.some((p) => runsTests(p.words)) || result.interrupted === true) return;
    const background = typeof result.backgroundTaskId === 'string';
    // Stopped by its time limit, it failed at nothing.
    const ended = background || typeof result.timedOutAfterMs === 'number' ? null : failed;
    const run = testRun(command, ended, background ? '' : [str(result.stdout), str(result.stderr)].filter(Boolean).join('\n') || contentText(c.content), result.hiddenRunFailure === 'tests')!;
    const tests: RecapTests = { ...run, command: short(run.command, COMMAND_CHARS), at };
    // Subagents' lines are read after the conversation's own.
    if (!to.tests || to.tests.at <= at) to.tests = tests;
    if (background) this.background.set(id, { to, tests: { ...tests, command } });
  }

  /**
   * What Claude Code saw change in the repository while a command ran: the command's work where it names the file as one
   * it writes and nothing else was at work there, else a doubt; somebody else's when all it does is read, test or build.
   */
  private changedBy(command: string, cwd: string | null, diff: Obj, to: Draft, at: number): void {
    const files = (Array.isArray(diff.files) ? diff.files : []).filter(isObj);
    const paths = new Map<string, Obj | null>((Array.isArray(diff.changedFiles) ? diff.changedFiles : []).filter((p): p is string => typeof p === 'string').map((p) => [toCanonical(p), null]));
    for (const f of files) { const path = str(f.filePath); if (path) paths.set(toCanonical(path), f); }
    const says = readCommand(command, cwd);
    const quiet = says.every((s) => s.quiet);
    for (const [path, f] of [...paths].slice(0, MAX_CHANGED)) {
      const n = f ? hunkLines(f.hunks) : { added: null, removed: null };
      const file = changedFile(path, cwd ?? '');
      const named = says.map((s) => namesFile(s, file)).filter((n) => n !== null);
      if (quiet && named.length === 0) continue;
      const sure = diff.shared !== true && named.includes('sure');
      const was = to.files.get(path);
      to.files.set(path, {
        path, added: was ? plus(was.added, n.added) : n.added, removed: was ? plus(was.removed, n.removed) : n.removed, at,
        // Claude's own edit of it says enough.
        ...(was && !was.by ? {} : { by: 'command' as const, ...(sure && !was?.unsure ? {} : { unsure: true as const }) })
      });
    }
  }

  /** A background command's end: `<task-notification>` with its call, how it ended and, in its summary, its exit code. */
  private notice(text: string): void {
    const head = text.trimStart().slice(0, 4096);
    if (!head.startsWith('<task-notification>')) return;
    const id = /<tool-use-id>([^<]{1,256})<\/tool-use-id>/.exec(head)?.[1]?.trim();
    const run = id ? this.background.get(id) : undefined;
    if (!run) return;
    this.background.delete(id!);
    // After the command's own description, which may say as much.
    const said = /<summary>([^]*?)<\/summary>/.exec(head)?.[1] ?? '';
    const code = /\(exit code (\d+)\)|with exit code (\d+)/.exec(said.slice(said.lastIndexOf('"') + 1));
    const status = /<status>(\w+)<\/status>/.exec(head)?.[1];
    const failed = code ? Number(code[1] ?? code[2]) !== 0 : status === 'failed' ? true : status === 'completed' ? false : null;
    const { to, tests } = run;
    if (failed === null || to.tests?.at !== tests.at) return;
    to.tests = { ...to.tests, ok: testRun(tests.command, failed, '')!.ok };
  }

  /**
   * The requests still going on after `since` that came to something, oldest first. `attributions`: the session's, for
   * the files its commands changed; `commits`: those each command made (commitsMade).
   */
  requests(o: { since: number; attributions: readonly Attribution[]; commits: ReadonlyMap<CommitCall, readonly GitCommit[]> }): RecapRequest[] {
    const changed = new Map(this.drafts.map((d) => [d, new Map(d.files)]));
    for (const a of o.attributions) {
      // Edits are in the transcript itself, with the request they are of.
      if (!a.via) continue;
      const at = a.changedAt ?? a.at;
      const files = changed.get(this.working(at)!);
      const was = files?.get(a.path);
      if (!files || (was && !was.unsure)) continue;
      files.set(a.path, { path: a.path, added: was?.added ?? null, removed: was?.removed ?? null, at: was?.at ?? at, by: 'command', ...(isUnsure(a) ? { unsure: true as const } : {}) });
    }
    return this.drafts.filter((d) => d.worked && d.end >= o.since).map((d) => {
      const files = [...changed.get(d)!.values()];
      const { at, end, prompt, stopped, tests, left, reply } = d;
      return {
        at, end, prompt, ...(stopped ? { stopped } : {}),
        files: files.map(({ at: _at, ...f }) => f),
        commits: d.commits.flatMap((call) => o.commits.get(call) ?? []).map((c): RecapCommit => ({ hash: c.hash, subject: short(c.subject, LEFT_CHARS) })),
        tests: tests && { ...tests, ...(files.some((f) => f.at > tests.at) ? { stale: true as const } : {}) },
        left, reply, ...(d === this.drafts.at(-1) ? { last: true as const } : {})
      };
    });
  }
}

/** A command that took longer was waiting for a permission, or ran the tests first: anybody may have committed meanwhile. */
const LONG_MS = 2 * 60_000;
/** A commit's subject as the command line may have it, whatever the quotes. */
const unquoted = (s: string) => s.replace(/["'`\\]/g, '');

/**
 * The commits each command made. `calls`: every session's. A commit is of the command that names it among those that ran
 * as it was made, or first made; else of the only session that was committing then. Nobody's rather than the wrong one's.
 */
export function commitsMade(calls: readonly { sessionId: string; call: CommitCall }[], commits: readonly GitCommit[]): Map<CommitCall, GitCommit[]> {
  const out = new Map<CommitCall, GitCommit[]>();
  const texts = new Map(calls.map((x) => [x.call, unquoted(x.call.command)]));
  for (const c of commits) {
    // Git keeps the second a commit was made in, no finer.
    const during = (at: number) => calls.filter((x) => at + 999 >= x.call.from && at <= x.call.to);
    const [now, first] = [during(c.at), during(c.authored)];
    const subject = unquoted(c.subject);
    const named = subject ? [...now, ...first].filter((x) => texts.get(x.call)!.includes(subject)) : [];
    const quick = (list: typeof now) => list.filter((x) => x.call.to - x.call.from <= LONG_MS);
    const from = [named, quick(now), quick(first)].find((list) => list.length > 0);
    if (!from || new Set(from.map((x) => x.sessionId)).size > 1) continue;
    const { call } = from[0]!;
    out.set(call, [...(out.get(call) ?? []), c]);
  }
  return out;
}
