// The end of a turn Claude is at work on. What goes on is in a window of one height, last in the turn: each step has its
// line over it once it is over, and nothing is ever put over a line that is there. Pure.
import { LEAST_MS } from '@shared/chat/doing';
import { atHand, type LiveState } from '@shared/chat/live';
import type { ChatItem, ChatTurn } from '@shared/chat/types';
import { isQuiet, type Density, type ToolItem } from '@shared/chat/work';
import type { TerminalInfo } from '@shared/protocol';
import { waitKind } from '@shared/session-view';

/** Whether a session's Claude is at work, or waits for the person. */
export function stands(t: Pick<TerminalInfo, 'session' | 'asleep'> | undefined): 'works' | 'waits' | null {
  const s = t?.asleep ? null : t?.session;
  return !s || s.compacting ? null : waitKind(s) ? 'waits' : s.state === 'running' ? 'works' : null;
}

/** The turn it is at work on: the last one. Its end may be in the transcript already, of one that goes on again. */
export function underWay(turns: readonly ChatTurn[], live: LiveState): ChatTurn | null {
  const last = turns.findLast((t) => !t.left);
  return last && (last.end === null || (live.turn !== null && live.turn.line === (last.of ?? last.id))) ? last : null;
}

export type WindowShows =
  | { t: 'none' }
  /** A call being written. */
  | { t: 'writes'; item: ChatItem }
  /** What was read and looked for so far. */
  | { t: 'looks'; items: readonly ChatItem[] }
  /** `over`: it has its line already, and nothing else is there to be shown yet. */
  | { t: 'step'; item: ToolItem; over: boolean }
  /** Steps that go on together. */
  | { t: 'steps'; items: readonly ChatItem[] };

/** `rows`: what of the turn has its lines. `shows`: null when there is no window. */
export interface AtWork { rows: readonly ChatItem[]; shows: WindowShows | null }

const goesOn = (i: ChatItem | undefined): boolean => i !== undefined && 'status' in i && i.status === 'running';
/** A step that does something, under way. Agents have their own lines from the beginning: those say how far they are. */
const acts = (i: ChatItem): i is ToolItem => i.k === 'tool' && goesOn(i) && !isQuiet(i);

/** Agents are all that Claude waits for. */
function onlyAgents(live: LiveState, last: ChatItem | undefined): boolean {
  if (!live.turn) return last?.k === 'agent' && goesOn(last);
  const open = atHand(live).filter((b) => b.kind === 'call' && b.to !== null && b.done === null);
  return open.length > 0 && open.every((b) => b.item?.k === 'agent');
}

/** `waits`: for the person, who is asked about a step. `asked`: by Claude itself, and what would be done is in a card of its own. */
export function atWork(items: readonly ChatItem[], live: LiveState, density: Density, waits: boolean, asked = false): AtWork {
  const none: AtWork = { rows: items, shows: null }, last = items.at(-1);
  // Every step has its answer before Claude speaks again: one still said to go on was left behind.
  const spoke = items.findLastIndex((i) => i.k === 'text') + 1, first = items.findIndex((i, n) => n >= spoke && acts(i));
  // The only one there is: nothing of it is done yet.
  const open = asked ? items.filter((i, n) => n >= spoke && i.k !== 'agent' && goesOn(i)) : [];
  if (open.length === 1) return atWork(items.filter((i) => i !== open[0]), live, density, waits);
  if (first >= 0) {
    const held = items.slice(first);
    return { rows: items.slice(0, first), shows: held.length === 1 ? { t: 'step', item: held[0] as ToolItem, over: false } : { t: 'steps', items: held } };
  }

  const block = atHand(live).at(-1), begun = block !== undefined && block.step.n === live.step?.n ? block : null;
  if (live.turn ? begun?.kind === 'text' : last?.k === 'text') return none;
  if (((last?.k === 'question' || last?.k === 'plan') && goesOn(last)) || onlyAgents(live, last)) return none;

  const writes = begun?.kind === 'call' && begun.to === null ? begun.item : null, closes = writes !== null && !isQuiet(writes);
  let from = items.length;
  while (!closes && from > 0 && isQuiet(items[from - 1]!)) from--;
  if (density === 'all') while (from < items.length && !goesOn(items[from])) from++;
  const looks = items.slice(from), rows = items.slice(0, from);
  if (waits && !looks.some(goesOn)) return none;
  if (looks.some((i) => i.k === 'tool')) return { rows, shows: { t: 'looks', items: looks } };
  if (writes) return { rows, shows: { t: 'writes', item: writes } };
  const was = rows.at(-1), seen = density !== 'all' && was?.k === 'tool' && was.status === 'ok' && (was.what.t === 'run' || was.what.t === 'edit');
  return { rows, shows: seen ? { t: 'step', item: was, over: true } : { t: 'none' } };
}

/** Until when the window still tells the step in it that is over: null once it tells what Claude is at next. */
export function stillTold(shows: WindowShows, live: LiveState, now: number): number | null {
  const done = shows.t === 'step' && shows.over ? live.blocks.find((b) => b.key === shows.item.id)?.done ?? null : null;
  return done !== null && done + LEAST_MS > now ? done + LEAST_MS : null;
}
