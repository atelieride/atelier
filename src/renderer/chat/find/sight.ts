// What is in sight of the conversation, and how something in it comes to be: whatever scrolls around it, then the page.
import { partsIn } from './drawn';

/** What the pinned prompt covers, and the button that leads to the end. */
const PIN = 40, FOOT = 48;
/** Between it and an edge it was behind. */
const ROOM = 16;
/** What shows as much of its words as fit on a line. */
const LINE = '.chat-t, .chat-first, .chat-links .chat-link, .chat-dpath';

/** The last thing a page shows: a part, or a row where none is in sight. */
export function lastIn(page: HTMLElement): HTMLElement | null {
  const foot = page.getBoundingClientRect().bottom, shows = (e: Element) => { const { top, height } = e.getBoundingClientRect(); return height > 0 && top < foot; };
  const turn = [...page.querySelectorAll<HTMLElement>(':scope > .chat-col > [data-turn]')].findLast(shows);
  if (!turn) return null;
  const rows = [...turn.querySelectorAll<HTMLElement>('[data-row]')].filter(shows), part = partsIn(turn).findLast(shows), row = rows.at(-1);
  // A row whose parts aren't there, as it is closed, is after them.
  return part && (!row || row.contains(part)) ? part : row ?? turn;
}

export function rectOf({ startContainer, startOffset, endContainer, endOffset }: StaticRange): DOMRect {
  const live = document.createRange();
  live.setStart(startContainer, startOffset);
  live.setEnd(endContainer, endOffset);
  return [...live.getClientRects()].find((r) => r.width > 0) ?? live.getBoundingClientRect();
}

const scrolls = (how: string) => how === 'auto' || how === 'scroll';

/** Moves what scrolls around it, up to `end`, by as little as it takes; a line too short for it goes on under itself. */
export function uncover(its: StaticRange, end: Element): void {
  const line = its.startContainer.parentElement!.closest<HTMLElement>(LINE);
  // The end of what a line has room for is a sign that there is more.
  if (line && line.scrollWidth > line.clientWidth && rectOf(its).right > line.getBoundingClientRect().right - ROOM) line.dataset.found = '';
  for (let box = its.startContainer.parentElement!; box !== end; box = box.parentElement!) {
    const { overflowX, overflowY } = getComputedStyle(box), at = box.getBoundingClientRect(), { top, bottom, height, left, right } = rectOf(its);
    if (scrolls(overflowY) && box.scrollHeight > box.clientHeight && (top < at.top || bottom > at.bottom)) box.scrollTop += top - at.top - (at.height - height) / 2;
    if (!scrolls(overflowX) || box.scrollWidth <= box.clientWidth) continue;
    if (left < at.left + ROOM) box.scrollLeft += left - at.left - ROOM;
    else if (right > at.right - ROOM) box.scrollLeft += Math.min(right - at.right + ROOM, left - at.left - ROOM);
  }
}

const columnOf = (page: HTMLElement) => page.querySelector<HTMLElement>(':scope > .chat-col')!;

/**
 * Puts something of the page a third of the way down, and never behind `over`, if anything is: what the conversation begins with can't come
 * further down by itself, and is given some room above it. False: it was in sight, and `always` wasn't asked.
 */
export function bring(page: HTMLElement, where: () => DOMRect, over: Element | null, always: boolean): boolean {
  const view = page.getBoundingClientRect(), box = over?.getBoundingClientRect() ?? new DOMRect(0, -1e6), { top, bottom, height } = where();
  const behind = (r: DOMRect) => r.right > box.left && r.top < box.bottom && r.bottom > box.top;
  if (!always && !behind(where()) && top >= view.top + PIN && bottom <= view.bottom - FOOT) return false;
  page.scrollTop += top - view.top - Math.min(Math.max(view.height / 3, box.bottom - view.top + ROOM), Math.max(PIN, view.height - height - FOOT));
  const now = where(), column = columnOf(page);
  if (page.scrollTop <= 0 && behind(now)) column.style.paddingTop = `${parseFloat(getComputedStyle(column).paddingTop) + box.bottom + ROOM - now.top}px`;
  return true;
}

/** Takes that room away: what is in sight stays where it is, as far as there is something above it. */
export function noRoom(page: HTMLElement): void {
  const column = columnOf(page);
  if (!column.style.paddingTop) return;
  const was = column.scrollHeight;
  column.style.paddingTop = '';
  page.scrollTop += column.scrollHeight - was;
}
