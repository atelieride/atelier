// Between what a search knows of, the parts of the rows, and the page: where a part is there, and which one is at a place.
import type { Among } from '@shared/chat/find';
import type { ChatItem, ChatTurn } from '@shared/chat/types';
import type { Span } from '@shared/chat/spans';
import { rowsOf, type Density } from '@shared/chat/work';
import { turnOf } from '../blocks';
import { called } from '../opened';
import { marksIn } from '../pastes';
import { promptWords } from '../prompt';
import { Drawn, nameOf } from './drawn';
import type { FindPage, There } from './finder';
import type { Looked } from './match';
import { partsOf, type Shown } from './parts';

/** What each row says, by the names of its parts: asked for again and again while the page is looked in. */
const PARTS = new WeakMap<ChatItem, Map<string, Shown>>();
function partOf(i: ChatItem, at: string): Shown | undefined {
  const had = PARTS.get(i) ?? new Map([...partsOf(i)].map((p) => [p.at, p]));
  PARTS.set(i, had);
  return had.get(at);
}

/** The row a part is of. The name of one may begin as another's. */
export const itemOf = (t: ChatTurn, at: string): ChatItem | undefined => t.items.filter((i) => at === i.id || (at.startsWith(i.id) && '/|:'.includes(at[i.id.length]!))).sort((a, b) => b.id.length - a.id.length)[0];

/** The turn something on the page is in; of those gone back from, while they are closed, the last one. */
export function turnAt(turns: readonly ChatTurn[], el: Element): ChatTurn | undefined {
  const name = turnOf(el.closest<HTMLElement>('[data-turn]')?.dataset.turn ?? '');
  return turns.find((t) => t.id === name);
}

/** Whose words a part has. */
export function whoseIs(turns: readonly ChatTurn[], part: HTMLElement): Among | null {
  if (!part.dataset.part) return 'mine';
  const t = turnAt(turns, part), i = t && itemOf(t, nameOf(part)), shown = i && partOf(i, nameOf(part));
  // The lines of a change there are more of than its row came with.
  return shown ? shown.who : 'work';
}

/** A place on the page, for a search to start from: a part, as far as `to`; or a row, or a turn, to its end. */
export function placeAt(turns: readonly ChatTurn[], el: HTMLElement, { density, alive }: { density: Density; alive: boolean }, to?: number): ReturnType<FindPage['place']> {
  const t = turnAt(turns, el), name = nameOf(el);
  if (!t) return null;
  const of = t.of ?? t.id, isPart = el.matches('[data-part], .chat-bub');
  if (name.startsWith('prompt:')) return { turn: of, item: null, part: isPart ? name : '', ...(to === undefined ? {} : { to }) };
  const i = isPart ? itemOf(t, name) : undefined;
  if (i) return { turn: of, item: i.id, part: name, ...(to === undefined ? {} : { to }) };
  const row = rowsOf(t.items, density, alive && !t.left, called.get(t.id)).find((r) => r.id === name), last = row ? (row.r === 'item' ? row.item : row.items.at(-1)) : t.items.at(-1);
  return { turn: of, item: last?.id ?? null, part: '' };
}

/** Of a text that was pasted, what is drawn of it: all, or as much as there is on both sides of what was found. */
export interface PasteThere { turn: string; name: string; n: number; which: number; text: string; from: number; before: number; after: number }
const MUCH = 100_000;
export function pasteOf({ turn, hit }: There): PasteThere | null {
  const n = /^paste:.*:(\d+)$/.exec(hit.at)?.[1];
  if (n === undefined || !turn.prompt) return null;
  const { text, pastes } = promptWords(turn.prompt), marks = marksIn(text, pastes), which = marks.findIndex((m) => m.paste.n === Number(n)), all = marks[which]!.paste.text;
  const from = Math.max(0, Math.min(hit.from - MUCH, all.length - 2 * MUCH)), shown = all.slice(from, from + 2 * MUCH);
  return { turn: turn.id, name: hit.at, n: Number(n), which, text: shown, from, before: from, after: all.length - from - shown.length };
}

/** What stands for it in its prompt. */
export const chipOf = (page: HTMLElement, { turn, which }: PasteThere): HTMLElement | undefined => [...page.querySelectorAll<HTMLElement>(`[data-row="prompt:${CSS.escape(turn)}"] .chat-bub .chat-chip`)][which];

/** Where one is on the page, as it is drawn there now: `at`, the name its part has; nowhere: what it is in isn't there, or is closed. */
export function rangesOf(view: HTMLElement, { turn, item, hit, n }: There, at: string, looked: Looked, paste: PasteThere | null): StaticRange[] {
  if (paste) {
    const el = view.querySelector(':scope > .chat-found [data-part]'), span: Span = { from: hit.from - paste.from, to: hit.to - paste.from };
    return el ? new Drawn(el).on(span) : [];
  }
  const its = view.querySelector(`[data-turn="${CSS.escape(turn.id)}"]`), part = its?.querySelector(item ? `[data-part="${CSS.escape(at)}"]` : '.chat-bub');
  if (!part) return [];
  const drawn = new Drawn(part), seen = item ? partOf(item, hit.at)?.seen : undefined, span = drawn.spans(looked, seen ? { seen } : {}).at(n);
  return span ? drawn.on(span) : [];
}
