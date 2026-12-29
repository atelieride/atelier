// What Claude's work came to, as its transcript tells it: the files its edits and its commands changed, the commands that
// made commits, its last tests. A call's result at a time: Recap adds them to the request they are of, the chat to the
// turn. Pure.
import { changedFile, namesFile, readCommand } from '../command-files';
import { bare, gitSubcommand, movesTree, program } from '../command-kind';
import { commandParts, type CommandPart } from '../command-parts';
import { short } from '../companion/chat';
import { contentText } from '../conversation/tools';
import { toCanonical } from '../paths';
import type { RecapFile, RecapTests } from './types';
import { runsTests, testRun } from './test-run';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

const COMMAND_CHARS = 200;
/** The files one command is said to have changed. */
const MAX_CHANGED = 200;
const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/**
 * A git command that makes commits: when it ran, the wait for a permission included, and the whole of it, for telling its
 * commit from another's. `id`: its call's, the same in a fork of the conversation.
 */
export interface CommitCall { id: string; from: number; to: number; command: string }

/** `at`: when a file last changed. */
export interface Counts { files: Map<string, RecapFile & { at: number }>; commits: CommitCall[]; tests: RecapTests | null }
export const noCounts = (): Counts => ({ files: new Map(), commits: [], tests: null });

/** One of Claude's calls: the tool, what it was given, when. */
export interface CountedCall { id: string; name: string; input: Obj; at: number }
/** Whether the result of a tool can add anything. */
export const mayCount = (name: string): boolean => EDITS.has(name) || name === 'Bash';

/** Tests a command left running in the background: how they went comes later (`countLeft`). */
export interface LeftTests { command: string; at: number }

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

const plus = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));

/** Adds what a call came to. `c`: its result, in the line that has it. Returns the tests it left running, if it did. */
export function countResult(to: Counts, call: CountedCall, c: Obj, line: Obj, at: number): LeftTests | null {
  const { id, name, input } = call;
  const result = isObj(line.toolUseResult) ? line.toolUseResult : {};
  const failed = c.is_error === true;
  if (EDITS.has(name)) {
    const given = str(input.file_path) ?? str(input.notebook_path);
    if (failed || !given) return null;
    const path = toCanonical(given);
    const was = to.files.get(path);
    const n = counted(name, input, line.toolUseResult);
    to.files.set(path, { path, added: was ? plus(was.added, n.added) : n.added, removed: was ? plus(was.removed, n.removed) : n.removed, at });
    return null;
  }
  const command = name === 'Bash' ? str(input.command) : null;
  if (!command || refused(c)) return null;
  const parts = commandParts(command);
  if (parts.some(makesCommits)) to.commits.push({ id, from: call.at, to: at, command });
  if (isObj(result.bashEditDiff) && !parts.some(movesTree)) countChanged(to, command, str(line.cwd), result.bashEditDiff, at);
  if (!parts.some((p) => runsTests(p.words)) || result.interrupted === true) return null;
  const background = typeof result.backgroundTaskId === 'string';
  // Stopped by its time limit, it failed at nothing.
  const ended = background || typeof result.timedOutAfterMs === 'number' ? null : failed;
  const run = testRun(command, ended, background ? '' : [str(result.stdout), str(result.stderr)].filter(Boolean).join('\n') || contentText(c.content), result.hiddenRunFailure === 'tests')!;
  // Subagents' lines are read after the conversation's own.
  if (!to.tests || to.tests.at <= at) to.tests = { ...run, command: short(run.command, COMMAND_CHARS), at };
  return background ? { command, at } : null;
}

/** Tests left in the background are over. `failed`: null when nothing says how they went. */
export function countLeft(to: Counts, left: LeftTests, failed: boolean | null): void {
  if (to.tests?.at === left.at) to.tests = { ...to.tests, ok: testRun(left.command, failed, '')!.ok };
}

/**
 * What Claude Code saw change in the repository while a command ran: the command's work where it names the file as one
 * it writes and nothing else was at work there, else a doubt; somebody else's when all it does is read, test or build.
 */
function countChanged(to: Counts, command: string, cwd: string | null, diff: Obj, at: number): void {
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
