// Wheel with the mouse captured by a program (full-screen Claude Code, vim, less…): xterm.js sends a single
// event per movement, scaled down to 30% on trackpads, and Claude scrolls one line per event. Here the movement becomes
// as many lines as its pixels are worth, and each line an event.

const MAX_LINES = 60;

/** Chromium on Windows: the px of one line of a wheel notch (3 lines, Windows' default, are 100 px). */
const WINDOWS_LINE_PX = 100 / 3;

/**
 * A wheel event on Windows, a mouse wheel's in lines: a notch is worth the number chosen in Windows' settings, which
 * Chromium turns into px that are twice as many rows of a terminal. A touchpad's stays in px, the text following the
 * fingers. Told apart by wheelDeltaY, which counts a wheel's notches (120 each) and is a touchpad's px themselves, cut
 * to whole ones; the page's zoom divides both.
 */
export function asLines(ev: Pick<WheelEvent, 'deltaY' | 'deltaMode'> & { wheelDeltaY: number }, zoom: number): { deltaY: number; deltaMode: number } {
  const { deltaY, deltaMode } = ev;
  const cut = Math.abs(deltaY) - Math.abs(ev.wheelDeltaY);
  const touchpad = cut > -0.01 && cut < 1.01;
  return deltaMode !== 0 || !ev.wheelDeltaY || touchpad ? { deltaY, deltaMode } : { deltaY: deltaY * zoom / WINDOWS_LINE_PX, deltaMode: 1 };
}

/** Whole lines for a wheel event (deltaMode 0 pixels, 1 lines, 2 pages), with the remainder to add to the next one. */
export function wheelLines(rest: number, deltaY: number, deltaMode: number, cellHeight: number, rows: number): { lines: number; rest: number } {
  // Direction change: the remainder from the other direction doesn't count.
  const carry = Math.sign(rest) !== 0 && Math.sign(rest) !== Math.sign(deltaY) ? 0 : rest;
  let total: number;
  if (deltaMode === 1) total = carry + deltaY;
  else if (deltaMode === 2) total = carry + deltaY * rows;
  else if (cellHeight > 0) total = carry + deltaY / cellHeight;
  else return { lines: 0, rest: carry };
  const lines = Math.trunc(total);
  return { lines: Math.max(-MAX_LINES, Math.min(MAX_LINES, lines)), rest: total - lines };
}
