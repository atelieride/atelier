// Claude's answer as the session's bridge tells it, and the rows of the transcript: one list. A block is live from its
// first piece until its line is read from the transcript. The row then takes its place under the name the block was drawn
// with: nothing on screen moves, or is drawn anew. The transcript is always right. Pure.
import type { BridgeStatus } from './bridge';
import type { ChatItem, ChatTurn } from './types';

/**
 * Whether the session tells its words as they are written. `away`: not yet, or its line was cut; it comes back by itself.
 * The others say why this session never does: its Claude Code is too old for it (`old`), an organization keeps it out
 * (`managed`), Claude wouldn't start with it (`failed`), it was started without (`restart`).
 */
export type BridgeState = 'on' | 'away' | 'old' | 'managed' | 'failed' | 'restart';

/** Why the API doesn't answer. */
export type ApiTrouble = 'busy' | 'network' | 'limit' | 'other';

/** What the bridge told, in the chat's own terms. `at`: when it was heard. */
export type LiveEvent = { at: number } & (
  /** How things stand. Of what was known before only what waits for its line to be read stays; what is under way is told again after it. */
  | { t: 'now'; status: BridgeStatus; waiting: string | null; mode: string | null }
  | { t: 'gone'; why: Exclude<BridgeState, 'on'> }
  /** `waiting`: for what, in Claude Code's words. */
  | { t: 'state'; status: BridgeStatus; waiting: string | null }
  | { t: 'mode'; mode: string }
  /** Claude is at work. `line`: of the transcript, the prompt its answers go after from here on; null: not known. */
  | { t: 'turn'; id: string; line: string | null }
  /** Claude begins to answer. `n` counts the session's answers. */
  | { t: 'step'; n: number }
  | { t: 'block'; i: number; kind: 'text' | 'thinking' }
  | { t: 'text'; i: number; s: string }
  /** A call, by what it was given so far; said again as more of it comes. `item`: null when it has no row of its own. */
  | { t: 'call'; i: number; id: string; tool: string; item: ChatItem | null }
  /** One more piece of a text it is given, by the field that has it. */
  | { t: 'part'; i: number; field: string; s: string }
  /** A block is finished: its line in the transcript. */
  | { t: 'row'; n: number; i: number; id: string }
  /** A call has its result. */
  | { t: 'done'; id: string }
  /** The API couldn't answer and is asked again, for the nth time: what a `step` after this one tells takes the place of the last. */
  | { t: 'retry'; n: number }
  /** What Claude Code says of that wait: when it asks again, for the nth time of so many. */
  | { t: 'wait'; n: number; of: number; until: number; why: ApiTrouble }
  /** `ms`: how long the turn took, when that is known. */
  | { t: 'end'; ms?: number }
  /** Stopped before anything was said to it, a prompt is back in Claude Code's box. `line`: its own in the transcript. */
  | { t: 'undone'; line: string }
);

/** `turn`: whose it is. `before`: the number of the answer before it in the turn; one asked for again takes the place of the last. */
export interface LiveStep { turn: string; n: number; before: number | null; at: number; line: string | null }

/**
 * `key`: the name it is drawn with, for good. `tool`: what a call calls. `to`: when it was finished; null while it is
 * written. `done`: when the call had its result. `item`: null when there is nothing to draw of it. `parts`: the texts a call
 * is given, by their fields, as far as they are written.
 */
export interface LiveBlock {
  key: string; i: number; step: LiveStep; kind: 'text' | 'thinking' | 'call'; tool: string | null; from: number; to: number | null; done: number | null; row: string | null; item: ChatItem | null;
  parts?: Record<string, string>;
}

export interface LiveState {
  bridge: BridgeState;
  status: BridgeStatus;
  waiting: string | null;
  /** The permission mode Claude Code is in; null: not known. */
  mode: string | null;
  turn: { id: string; line: string | null; at: number } | null;
  step: LiveStep | null;
  /** Oldest first; only the last one can be still being written. Those of answers long over (`atHand`) wait for their lines to be read. */
  blocks: LiveBlock[];
  /** The API is being asked again. `wait`: what is known of it. */
  retry: { n: number; at: number; wait: { of: number; until: number; why: ApiTrouble } | null } | null;
  /** The last prompt that Claude Code took back. */
  undone: string | null;
  /** How long the last turn took, as the transcript will say in a moment; null: not known, or another has begun. */
  took: number | null;
}

export const NOT_LIVE: LiveState = { bridge: 'away', status: 'idle', waiting: null, mode: null, turn: null, step: null, blocks: [], retry: null, undone: null, took: null };

const NAME = 'live:';
/** Whether a row goes by the name of the block it was, rather than by its line's. */
export const isLiveName = (id: string): boolean => id.startsWith(NAME);

function over(b: LiveBlock, at: number): LiveBlock {
  if (b.to !== null) return b;
  if (b.kind === 'thinking') return { ...b, to: at, item: { k: 'thinking', id: b.key, at, ms: at - b.from, text: '' } };
  return { ...b, to: at, item: b.item?.k === 'text' ? { k: 'text', id: b.key, at: b.from, md: b.item.md } : b.item };
}

/** The blocks followed at once: of an answer in more than these the rest comes with the transcript. */
const MOST_BLOCKS = 500;

/** One more block: those before it are finished. */
function begun(s: LiveState, b: LiveBlock): LiveState {
  const before = s.blocks.map((x) => over(x, b.from));
  return { ...s, retry: null, blocks: before.length < MOST_BLOCKS ? [...before, b] : before };
}

/** What is finished and still isn't in the transcript this long after never will be. */
const LOST_MS = 10_000;
const isLost = (b: LiveBlock, now: number) => b.to !== null && now - b.to > LOST_MS;
/** Its line may still be read: until then it is only here. */
const isDue = (b: LiveBlock, now: number) => b.row !== null && !isLost(b, now);

export function reduceLive(s: LiveState, e: LiveEvent): LiveState {
  const { step } = s;
  const change = (at: number, to: (b: LiveBlock) => LiveBlock): LiveState => (at < 0 ? s : { ...s, blocks: s.blocks.map((b, i) => (i === at ? to(b) : b)) });
  const block = (n: number | undefined, i: number) => s.blocks.findLastIndex((b) => b.step.n === n && b.i === i && b.step.turn === s.turn?.id);
  switch (e.t) {
    case 'now': return { ...NOT_LIVE, bridge: 'on', status: e.status, waiting: e.waiting, mode: e.mode, blocks: s.blocks.filter((b) => isDue(b, e.at)), undone: s.undone };
    case 'gone': return { ...NOT_LIVE, bridge: e.why, blocks: s.blocks.map((b) => over(b, e.at)), undone: s.undone };
    case 'state': return { ...s, status: e.status, waiting: e.waiting };
    case 'mode': return { ...s, mode: e.mode };
    case 'turn': return { ...s, took: null, turn: { id: e.id, line: e.line, at: s.turn?.id === e.id ? s.turn.at : e.at } };
    case 'step': {
      if (!s.turn) return s;
      const turn = s.turn.id, before = step && (s.retry ? step.before : step.n);
      // What has no line by now never will.
      const blocks = s.blocks.filter((b) => isDue(b, e.at)), known = blocks.find((b) => b.step.turn === turn && b.step.n === e.n)?.step;
      return { ...s, step: known ?? { turn, n: e.n, before, at: e.at, line: s.turn.line }, blocks };
    }
    case 'block': {
      // One told again.
      if (!step || block(step.n, e.i) >= 0) return s;
      return begun(s, { key: `${NAME}${step.turn}/${step.n}:${e.i}`, i: e.i, step, kind: e.kind, tool: null, from: e.at, to: null, done: null, row: null, item: null });
    }
    // What is finished stays as it was, whatever is told again of it.
    case 'text': return change(block(step?.n, e.i), (b) => (b.to !== null ? b : { ...b, item: { k: 'text', id: b.key, at: b.from, md: (b.item?.k === 'text' ? b.item.md : '') + e.s, open: true } }));
    case 'call': {
      if (!step) return s;
      const at = block(step.n, e.i);
      return at >= 0 ? change(at, (b) => (b.to !== null ? b : { ...b, item: e.item })) : begun(s, { key: e.id, i: e.i, step, kind: 'call', tool: e.tool, from: e.at, to: null, done: null, row: null, item: e.item });
    }
    case 'part': return change(block(step?.n, e.i), (b) => (b.to !== null || b.kind !== 'call' ? b : { ...b, parts: { ...b.parts, [e.field]: (b.parts && Object.hasOwn(b.parts, e.field) ? b.parts[e.field]! : '') + e.s } }));
    case 'row': {
      const at = block(e.n, e.i), b = s.blocks[at];
      return b?.kind === 'call' && b.item === null ? { ...s, blocks: s.blocks.filter((x) => x !== b) } : change(at, (x) => (x.row === e.id ? x : { ...over(x, e.at), row: e.id }));
    }
    case 'done': return change(s.blocks.findLastIndex((b) => b.key === e.id), (b) => (b.done !== null ? b : { ...over(b, e.at), done: e.at }));
    case 'retry': return { ...s, retry: { n: e.n, at: e.at, wait: null } };
    case 'wait': return s.retry?.n === e.n ? { ...s, retry: { ...s.retry, wait: { of: e.of, until: e.until, why: e.why } } } : s;
    case 'end': return { ...s, took: e.ms ?? null, turn: null, step: null, retry: null, blocks: s.blocks.filter((b) => b.row !== null) };
    case 'undone': return { ...s, undone: e.line };
  }
}

/** What tells what Claude is at: the answer under way, with the one before it. */
export const atHand = ({ step, blocks }: LiveState): LiveBlock[] => (step ? blocks.filter((b) => b.step.turn === step.turn && (b.step.n === step.n || b.step.n === step.before)) : []);

/** A block that came all at once was written a little before it was heard of. */
const EARLY_MS = 25;
/** The words of a turn whose beginning isn't in the transcript are shown all the same after this long. */
const UNKNOWN_MS = 1000;

const isOf = (b: LiveBlock, t: ChatTurn) => b.step.line === (t.of ?? t.id);
/** Its session went in the middle of it, and no other is there: what was being written is nowhere else. */
const isCut = (t: ChatTurn, { bridge }: LiveState) => t.end?.how === 'lost' && bridge !== 'on';

/** Rows under the names they were drawn with first. */
export function renamed(items: ChatItem[], names: ReadonlyMap<string, string>): ChatItem[] {
  if (!items.some((i) => names.has(i.id))) return items;
  return items.map((i) => { const id = names.get(i.id); return id === undefined ? i : { ...i, id }; });
}

/** `names`: for each row that took the place of a live block, the block's. */
export interface Settled { turns: ChatTurn[]; live: LiveState; names: [row: string, name: string][] }

/**
 * What is in the transcript isn't live any more: its row has the block's name from here on. `was`: the turns as they were
 * drawn last; a row that is in them already, under its own name, keeps it.
 */
export function settle(turns: ChatTurn[], live: LiveState, now: number, was: readonly ChatTurn[] = []): Settled {
  const last = turns.at(-1), first = live.blocks[0];
  if (!first || !last) return { turns, live, names: [] };
  // Where they can be: from the turn of the first of them, or the one that was going on when it began. (Told late, its turn may have been over long before.)
  const lines = new Set(live.blocks.map((b) => b.step.line)), own = turns.findIndex((t) => lines.has(t.of ?? t.id));
  const going = turns.findLastIndex((t) => t.end !== null && (t.end.at ?? first.from) < first.from) + 1, from = own < 0 ? going : Math.min(own, going);
  const items = turns.slice(from).flatMap((t) => t.items), ids = new Set(items.map((i) => i.id)), names = new Map<string, string>(), taken = new Set<string>();
  const rowOf = (b: LiveBlock): ChatItem | undefined => {
    if (b.row !== null) return items.find((i) => i.id === b.row);
    // It was read before it was known whose it is.
    const words = b.item?.k === 'text' ? b.item.md : '';
    const isIt = (i: ChatItem) => (b.kind === 'thinking' ? i.k === 'thinking' : i.k === 'text' && words.trim() !== '' && i.md.startsWith(words));
    return items.find((i) => isIt(i) && !isLiveName(i.id) && !taken.has(i.id) && i.at !== null && i.at >= b.from - EARLY_MS);
  };
  /** The transcript is past it. */
  const passed = (b: LiveBlock) => {
    if (isCut(last, live) && isOf(b, last)) return false;
    if (isLost(b, now) || (!isOf(b, last) && turns.slice(from, -1).some((t) => isOf(b, t)))) return true;
    return last.end !== null && (last.end.at === null ? isOf(b, last) : last.end.at >= b.from);
  };
  const blocks = live.blocks.filter((b) => {
    if (ids.has(b.key)) return false;
    const row = b.kind === 'call' ? undefined : rowOf(b);
    if (!row) return !passed(b);
    taken.add(row.id);
    if (!was.some((t) => t.items.some((i) => i.id === row.id))) names.set(row.id, b.key);
    return false;
  });
  if (blocks.length === live.blocks.length) return { turns, live, names: [] };
  const named = (t: ChatTurn, i: number) => { const own = i < from ? null : renamed(t.items, names); return own === null || own === t.items ? t : { ...t, items: own }; };
  return { turns: names.size === 0 ? turns : turns.map(named), live: { ...live, blocks }, names: [...names] };
}

/** A call has its row once it is written whole: before, only what it is about is known. */
const isShown = (b: LiveBlock) => b.item !== null && (b.kind !== 'call' || b.to !== null) && (b.item.k !== 'text' || b.item.md.trim() !== '');

/**
 * The turns as they are drawn: what is live goes after the rows of the last one, once that is the one it belongs to. One
 * whose prompt was taken back isn't there; with something written after it, the transcript says so itself.
 */
export function withLive(turns: ChatTurn[], live: LiveState, now: number): ChatTurn[] {
  const last = turns.at(-1);
  if (!last || last.left) return turns;
  if (last.id === live.undone) return turns.slice(0, -1);
  const items = live.blocks.flatMap((b) => (isShown(b) && (isOf(b, last) || now - b.step.at > UNKNOWN_MS) ? [b.item!] : []));
  if (items.length === 0) return turns;
  if (isCut(last, live)) return [...turns.slice(0, -1), { ...last, items: [...last.items, ...items.map((i) => ('status' in i && i.status === 'running' ? { ...i, status: 'lost' as const } : i))] }];
  const { did: _, ...open } = last;
  return [...turns.slice(0, -1), { ...open, items: [...last.items, ...items], end: null }];
}

/** When what is drawn is something else though nobody tells anything: what was never read goes, words whose prompt isn't there show. null: never. */
export function changesAt(turns: ChatTurn[], live: LiveState, now: number): number | null {
  const last = turns.at(-1);
  if (!last) return null;
  const at = live.blocks.flatMap((b) => [...(b.to === null ? [] : [b.to + LOST_MS + 1]), ...(isOf(b, last) ? [] : [b.step.at + UNKNOWN_MS + 1])]).filter((t) => t > now);
  return at.length > 0 ? Math.min(...at) : null;
}
