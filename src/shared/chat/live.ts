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
  /** How things stand: whatever was known before is forgotten, and what is under way told again after it. */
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
  /** A block is finished: its line in the transcript. */
  | { t: 'row'; n: number; i: number; id: string }
  /** A call has its result. */
  | { t: 'done'; id: string }
  /** The API couldn't answer and is asked again, for the nth time: what a `step` after this one tells takes the place of the last. */
  | { t: 'retry'; n: number }
  /** What Claude Code says of that wait: when it asks again, for the nth time of so many. */
  | { t: 'wait'; n: number; of: number; until: number; why: ApiTrouble }
  | { t: 'end' }
);

/** `first`: the number of the first of the steps that are one answer, asked for again and again. */
export interface LiveStep { n: number; first: number; at: number; line: string | null }

/**
 * `key`: the name it is drawn with, for good. `tool`: what a call calls. `to`: when it was finished; null while it is
 * written. `done`: when the call had its result. `item`: null when there is nothing to draw of it.
 */
export interface LiveBlock { key: string; i: number; step: LiveStep; kind: 'text' | 'thinking' | 'call'; tool: string | null; from: number; to: number | null; done: number | null; row: string | null; item: ChatItem | null }

export interface LiveState {
  bridge: BridgeState;
  status: BridgeStatus;
  waiting: string | null;
  /** The permission mode Claude Code is in; null: not known. */
  mode: string | null;
  turn: { id: string; line: string | null; at: number } | null;
  step: LiveStep | null;
  /** Oldest first; only the last one can be still being written. */
  blocks: LiveBlock[];
  /** The API is being asked again. `wait`: what is known of it. */
  retry: { n: number; at: number; wait: { of: number; until: number; why: ApiTrouble } | null } | null;
}

export const NOT_LIVE: LiveState = { bridge: 'away', status: 'idle', waiting: null, mode: null, turn: null, step: null, blocks: [], retry: null };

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

export function reduceLive(s: LiveState, e: LiveEvent): LiveState {
  const { step } = s;
  const change = (at: number, to: (b: LiveBlock) => LiveBlock): LiveState => (at < 0 ? s : { ...s, blocks: s.blocks.map((b, i) => (i === at ? to(b) : b)) });
  const block = (n: number | undefined, i: number) => s.blocks.findLastIndex((b) => b.step.n === n && b.i === i);
  switch (e.t) {
    case 'now': return { ...NOT_LIVE, bridge: 'on', status: e.status, waiting: e.waiting, mode: e.mode };
    case 'gone': return { ...NOT_LIVE, bridge: e.why, blocks: s.blocks.map((b) => over(b, e.at)) };
    case 'state': return { ...s, status: e.status, waiting: e.waiting };
    case 'mode': return { ...s, mode: e.mode };
    case 'turn': return { ...s, turn: { id: e.id, line: e.line, at: s.turn?.id === e.id ? s.turn.at : e.at } };
    case 'step': {
      if (!s.turn) return s;
      const again = step !== null && s.retry !== null;
      // What has no line by now never will. What has one waits for it to be read; of the answers before the last, it was.
      const blocks = s.blocks.filter((b) => b.row !== null && (again || b.step.first === step?.first));
      return { ...s, step: { n: e.n, first: again ? step.first : e.n, at: e.at, line: s.turn.line }, blocks };
    }
    case 'block': {
      if (!step) return s;
      return begun(s, { key: `${NAME}${s.turn!.id}/${step.n}:${e.i}`, i: e.i, step, kind: e.kind, tool: null, from: e.at, to: null, done: null, row: null, item: null });
    }
    case 'text': return change(block(step?.n, e.i), (b) => ({ ...b, item: { k: 'text', id: b.key, at: b.from, md: (b.item?.k === 'text' ? b.item.md : '') + e.s, open: true } }));
    case 'call': {
      if (!step) return s;
      const at = block(step.n, e.i);
      return at >= 0 ? change(at, (b) => ({ ...b, item: e.item })) : begun(s, { key: e.id, i: e.i, step, kind: 'call', tool: e.tool, from: e.at, to: null, done: null, row: null, item: e.item });
    }
    case 'row': {
      const at = block(e.n, e.i), b = s.blocks[at];
      return b?.kind === 'call' && b.item === null ? { ...s, blocks: s.blocks.filter((x) => x !== b) } : change(at, (x) => ({ ...over(x, e.at), row: e.id }));
    }
    case 'done': return change(s.blocks.findLastIndex((b) => b.key === e.id), (b) => ({ ...over(b, e.at), done: e.at }));
    case 'retry': return { ...s, retry: { n: e.n, at: e.at, wait: null } };
    case 'wait': return s.retry?.n === e.n ? { ...s, retry: { ...s.retry, wait: { of: e.of, until: e.until, why: e.why } } } : s;
    case 'end': return { ...s, turn: null, step: null, retry: null, blocks: s.blocks.filter((b) => b.row !== null) };
  }
}

/** What is finished and still isn't in the transcript this long after never will be. */
const LOST_MS = 10_000;
/** A block that came all at once was written a little before it was heard of. */
const EARLY_MS = 25;
/** The words of a turn whose beginning isn't in the transcript are shown all the same after this long. */
const UNKNOWN_MS = 1000;

const isOf = (b: LiveBlock, t: ChatTurn) => b.step.line === (t.of ?? t.id);

/** Rows under the names they were drawn with first. */
export function renamed(items: ChatItem[], names: ReadonlyMap<string, string>): ChatItem[] {
  if (!items.some((i) => names.has(i.id))) return items;
  return items.map((i) => { const id = names.get(i.id); return id === undefined ? i : { ...i, id }; });
}

/** `names`: for each row that took the place of a live block, the block's. */
export interface Settled { turns: ChatTurn[]; live: LiveState; names: [row: string, name: string][] }

/** What is in the transcript isn't live any more: its row has the block's name from here on. */
export function settle(turns: ChatTurn[], live: LiveState, now: number): Settled {
  const last = turns.at(-1), first = live.blocks[0];
  if (!first || !last) return { turns, live, names: [] };
  // Where they can be: from the turn that was going on when the first of them began.
  const from = turns.findLastIndex((t) => t.end !== null && (t.end.at ?? first.from) < first.from) + 1;
  const items = turns.slice(from).flatMap((t) => t.items), ids = new Set(items.map((i) => i.id)), names = new Map<string, string>();
  const rowOf = (b: LiveBlock): ChatItem | undefined => {
    if (b.row !== null) return items.find((i) => i.id === b.row);
    // It was read before it was known whose it is.
    const words = b.item?.k === 'text' ? b.item.md : '';
    const isIt = (i: ChatItem) => (b.kind === 'thinking' ? i.k === 'thinking' : i.k === 'text' && words.trim() !== '' && i.md.startsWith(words));
    return items.find((i) => isIt(i) && !isLiveName(i.id) && !names.has(i.id) && i.at !== null && i.at >= b.from - EARLY_MS);
  };
  /** The transcript is past it. */
  const passed = (b: LiveBlock) => {
    if (b.to !== null && now - b.to > LOST_MS) return true;
    if (!isOf(b, last) && turns.slice(from, -1).some((t) => isOf(b, t))) return true;
    return last.end !== null && (last.end.at === null ? isOf(b, last) : last.end.at >= b.from);
  };
  const blocks = live.blocks.filter((b) => {
    if (ids.has(b.key)) return false;
    const row = b.kind === 'call' ? undefined : rowOf(b);
    if (row) { names.set(row.id, b.key); return false; }
    return !passed(b);
  });
  if (blocks.length === live.blocks.length) return { turns, live, names: [] };
  const named = (t: ChatTurn, i: number) => { const own = i < from ? null : renamed(t.items, names); return own === null || own === t.items ? t : { ...t, items: own }; };
  return { turns: names.size === 0 ? turns : turns.map(named), live: { ...live, blocks }, names: [...names] };
}

/** A call has its row once it is written whole: before, only what it is about is known. */
const isShown = (b: LiveBlock) => b.item !== null && (b.kind !== 'call' || b.to !== null) && (b.item.k !== 'text' || b.item.md.trim() !== '');

/** The turns as they are drawn: what is live goes after the rows of the last one, once that is the one it belongs to. */
export function withLive(turns: ChatTurn[], live: LiveState, now: number): ChatTurn[] {
  const last = turns.at(-1);
  if (!last || last.left) return turns;
  const items = live.blocks.flatMap((b) => (isShown(b) && (isOf(b, last) || now - b.step.at > UNKNOWN_MS) ? [b.item!] : []));
  if (items.length === 0) return turns;
  const { did: _, ...open } = last;
  return [...turns.slice(0, -1), { ...open, items: [...last.items, ...items], end: null }];
}
