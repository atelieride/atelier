import type { PickReason } from './attribution';
import { alike, apart, changedFile, namesFile, readCommand, type ChangedFile, type PartReading } from './command-files';
import { isBelow } from './paths';
import type { ToolCallWindow } from './tool-calls';

/**
 * Which of the sessions with a call open when a file changed made that change. Being open says little: with a few
 * sessions at work somebody's tests always run. What a call says about itself weighs much more, so every call gets how
 * many files like this one it would write in a second, and a session that takes nearly all of the total is the one.
 *
 * The weights are orders of magnitude, from some 4,400 commands of real sessions: a command that isn't a check nor a
 * reader almost always names what it writes; a git command that moves the working tree writes dozens of files it
 * doesn't name; of the checks and the readers, one in thousands touched a source.
 *
 * How long a call ran only makes one that stands apart by what it says surer: the shorter of two commands alike is no
 * more to blame than the other.
 */
const NAMES_IT = 1000;
/** It names a file that ends like this one, in a folder nobody knows, or one it may only read. */
const MAY_NAME_IT = 10;
/** It often changes nothing (already up to date, another branch alike): enough against a check, not against a command that may write. */
const MOVES_TREE = 10;
/** Longer than atelierd keeps: a script written on the spot, which may well name the file. */
const UNREAD = 10;
const OTHER = 1;
const QUIET = 0.05;
/** Each file the call surely wrote already, up to a few: such a call writes files, whatever it looks like. */
const OWN = 30;
const MAX_OWN = 3;
/** Run from another repository, with no word about this one. */
const ELSEWHERE = 0.02;

/** The share of the total that makes a session the one, and the one below which it is no candidate at all. */
const SURE = 0.95;
/** …when its weight is also more than this many times any other's. */
const APART = 10;
const NEGLIGIBLE = 0.02;
/**
 * A call counts as at least this long: how short it was past that is chance. One still running more, since how long it
 * will take is not known yet: the sessions are weighed again when it ends.
 */
const MIN_MS = 1000;
const MIN_OPEN_MS = 10_000;

export interface Weighed {
  /** The call that made the change, when the evidence leaves no real doubt. */
  one?: ToolCallWindow;
  /** Why it is the one, when others were running too. */
  by?: PickReason;
  /** `one` surely writes files: it names this one, or nobody else was running and it is no check nor reader. */
  writes?: true;
  /** The calls still in question, one per session, by terminal id; with `one`, every session's. */
  calls: ToolCallWindow[];
}

export interface WeighContext {
  /** The repository the file is in. */
  root: string;
  now: number;
  /** How many files this very call was already found to have changed. */
  own: (c: ToolCallWindow) => number;
  /** The innermost repository a folder is in, null when unknown. */
  repoOf: (dir: string) => string | null;
  /** A folder with its links followed. */
  real: (dir: string) => string;
}

interface Clue { call: ToolCallWindow; weight: number; rate: number; by: PickReason; suspect: boolean }

/** A call's command is read once, however many files are weighed against it. */
interface Said { parts: PartReading[]; dir: string | null; speaksOf: Map<string, boolean> }
const said = new WeakMap<ToolCallWindow, Said>();
function reading(call: ToolCallWindow, real: WeighContext['real']): Said {
  let s = said.get(call);
  if (!s) {
    const dir = call.cwd ? real(call.cwd) : null;
    said.set(call, s = { dir, parts: call.command === undefined ? [] : alike(readCommand(call.command, dir, real)), speaksOf: new Map() });
  }
  return s;
}

/** Whether a command has the repository's own name in it, as a folder. */
function speaksOf(call: ToolCallWindow, s: Said, root: string): boolean {
  let yes = s.speaksOf.get(root);
  if (yes === undefined) {
    const name = root.split(/[\\/]/).at(-1)!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s.speaksOf.set(root, yes = call.command !== undefined && new RegExp(`(?:^|[\\s/\\\\'"=])${name}(?:$|[\\s/\\\\'")])`).test(call.command));
  }
  return yes;
}

function clueOf(f: ChangedFile, call: ToolCallWindow, o: WeighContext): Clue {
  const s = reading(call, o.real);
  const away = (dir: string | null) => {
    if (dir === null || speaksOf(call, s, o.root)) return 1;
    const repo = o.repoOf(dir);
    return apart(dir, f) || (repo !== null && isBelow(o.root, repo)) ? ELSEWHERE : 1;
  };
  let weight = 0;
  let by: PickReason = 'likely';
  let quiet = call.command !== undefined;
  const add = (w: number, why: PickReason) => { if (w > weight) { weight = w; by = why; } };
  for (const p of s.parts) {
    const names = namesFile(p, f);
    const leaves = p.quiet || (p.only && names !== 'around');
    if (names === 'sure' || names === 'maybe' || !leaves) quiet = false;
    if (names === 'sure') { add(NAMES_IT, 'named'); break; }
    add((leaves ? QUIET : p.moves ? MOVES_TREE : OTHER) * away(p.dir), !leaves && p.moves ? 'git' : 'likely');
    if (names === 'maybe') add(MAY_NAME_IT * away(p.dir), 'likely');
  }
  if (s.parts.length === 0) add((quiet ? QUIET : call.tool === 'Bash' || call.tool === 'Monitor' ? UNREAD : OTHER) * away(s.dir), 'likely');
  const own = Math.min(o.own(call), MAX_OWN) * OWN;
  if (own > weight) by = 'wrote';
  const seconds = (call.end === null ? Math.max(MIN_OPEN_MS, o.now - call.start) : Math.max(MIN_MS, call.end - call.start)) / 1000;
  return { call, weight: weight + own, rate: (weight + own) / seconds, by, suspect: own > 0 || !quiet };
}

export function weigh(path: string, calls: ToolCallWindow[], o: WeighContext): Weighed {
  const f = changedFile(path, o.root);
  const best = new Map<string, Clue>();
  for (const call of calls) {
    const clue = clueOf(f, call, o);
    const seen = best.get(call.terminalId);
    // The most any of its calls says stands for the session, whichever is the likeliest.
    clue.weight = Math.max(clue.weight, seen?.weight ?? 0);
    if (seen) seen.weight = clue.weight;
    if (!seen || clue.rate > seen.rate || (clue.rate === seen.rate && call.start >= seen.call.start)) best.set(call.terminalId, clue);
  }
  const clues = [...best.values()].sort((a, b) => a.call.terminalId.localeCompare(b.call.terminalId));
  const every = clues.map((c) => c.call);
  if (clues.length === 1) return { one: every[0]!, calls: every, ...(clues[0]!.suspect ? { writes: true } : {}) };
  const total = clues.reduce((sum, c) => sum + c.rate, 0);
  const top = clues.reduce((a, b) => (b.rate > a.rate ? b : a));
  if (top.suspect && top.rate >= SURE * total && clues.every((c) => c === top || top.weight > APART * c.weight)) return { one: top.call, by: top.by, calls: every, ...(top.by === 'named' ? { writes: true } : {}) };
  const left = clues.filter((c) => c.rate >= NEGLIGIBLE * total);
  return { calls: left.length > 1 ? left.map((c) => c.call) : every };
}
