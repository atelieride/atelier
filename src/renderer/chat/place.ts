// Where the reader is, by the row being read, and the way back to it once the page has changed; and what the keyboard goes
// to from there.
import type { ChatPlace } from './feed';

/** What the pinned prompt covers. */
const PIN = 40;
/** What is left over a turn that begins at the top. */
export const OVER = 12;
/** Of a row that began above, this much is enough to be reading it. */
const ENOUGH = 60;

interface Span { top: number; bottom: number }

/** Which row, in their order, is being read below `from`; -1: they are all above it. */
export const readAt = (rows: readonly Span[], from: number): number => rows.findIndex((r) => r.top >= from || r.bottom - from >= ENOUGH);

/** Where a row that was at `top` is put back: there, unless too little of it would be left below `from`. */
export const putAt = (top: number, height: number, from: number): number => (top < from && top + height - from < ENOUGH ? from : top);

export const turnsOf = (page: HTMLElement) => page.querySelectorAll<HTMLElement>(':scope > .chat-col > [data-turn]');
const rowsOf = (turn: HTMLElement) => [...turn.querySelectorAll<HTMLElement>('[data-row]')];

/** The first thing below what is pinned that the keyboard can be on, in sight or further down. */
export function nextIn(page: HTMLElement): HTMLElement | null {
  const from = page.getBoundingClientRect().top + PIN;
  for (const block of page.querySelectorAll(':scope > .chat-col > *')) {
    if (block.getBoundingClientRect().bottom <= from) continue;
    for (const el of block.querySelectorAll<HTMLElement>('a, button, summary, [tabindex]')) {
      if (el.tabIndex < 0 || el.matches(':disabled')) continue;
      const { top, height } = el.getBoundingClientRect();
      if (height > 0 && top >= from) return el;
    }
  }
  return null;
}

/** The row being read. Only the turns in sight are measured inside: the others may not be laid out. */
export function placeIn(page: HTMLElement): ChatPlace | null {
  const { top } = page.getBoundingClientRect();
  for (const turn of turnsOf(page)) {
    if (turn.getBoundingClientRect().bottom <= top + PIN) continue;
    const rows = rowsOf(turn), at = rows.map((r) => r.getBoundingClientRect()), n = readAt(at, top + PIN);
    if (n >= 0) return { turn: turn.dataset.turn!, row: rows[n]!.dataset.row!, top: at[n]!.top - top };
  }
  return null;
}

/** Where the page is when a turn begins at the top of it: the first of all, at its very top. */
export function startOf(page: HTMLElement, turn: HTMLElement): number {
  const top = page.scrollTop + turn.getBoundingClientRect().top - page.getBoundingClientRect().top - OVER;
  return top <= OVER ? 0 : top;
}

/** Moves the page so that a turn begins at the top of it. */
export function toStart(page: HTMLElement, turn: string): void {
  const at = [...turnsOf(page)].find((t) => t.dataset.turn === turn);
  if (at) page.scrollTop = startOf(page, at);
}

/** Moves the page so that the place is where it was; false: it isn't there any more. */
export function backTo(page: HTMLElement, { turn, row, top }: ChatPlace): boolean {
  const at = [...turnsOf(page)].find((t) => t.dataset.turn === turn);
  if (!at) return false;
  const now = (rowsOf(at).find((r) => r.dataset.row === row) ?? at).getBoundingClientRect();
  page.scrollTop += now.top - page.getBoundingClientRect().top - putAt(top, now.height, PIN);
  return true;
}
