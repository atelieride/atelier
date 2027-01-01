// What Claude Code has open on its own, read from the rows of its terminal: whether something is, where it begins, and how
// much of that terminal a sheet over the chat shows for it. Claude Code draws a panel, a menu or a request down from a
// line across the whole terminal, over the prompt's box or in its place. Pure.

/** From the first column on: what Claude writes is further in. */
const PANEL = /^▔{10,}\s*$/, RULE = /^[─━]{10,}\s*$/;
/** The upper edge of the prompt's box may have a name in it. */
const EDGE = /^[─━]{4,}(?: \S.* [─━]+)?\s*$/, PROMPT = /^[❯>!]/;
/** The transcript's own: what somebody wrote, what Claude says and does. An option or a button the cursor is on isn't. */
const MARK = /^(?:[⏺●⎿✻✽✶✢✳·∴*]|❯(?! ?\d+\.| {2,}\S))/;
/** A line with fewer rows than this under it is of something else. */
const LEAST = 3;
/** What is asked on the side while Claude works, in the older renderer: the one thing over the prompt's box with no line of its own. */
const ASIDE = /^\s*\/btw\b/;
/** The keys under all that Claude Code opens end with the one that leaves it; a narrow terminal breaks that row. */
const LEAVES = /(?:^|· )esc to (?:close|cancel|go back|decline)$/i, BROKEN = 3;
/** What only something Claude asks has, by its letters alone. */
const ASKS = ['Do you want to', 'Would you like to proceed?', 'tab to amend', 'Review your answers'].map(letters), QUESTION = /^\s*Ask(?: ·|  )\s*\S|[☐☒]|✔ Submit/;

function letters(s: string): string { return s.replace(/\s+/g, '').toLowerCase(); }
const written = (r: string): boolean => r.trim() !== '';

/** The upper edge of the prompt's box; -1: it isn't there. */
function boxAt(rows: readonly string[]): number {
  const to = rows.findLastIndex((r) => RULE.test(r)), from = rows.findLastIndex((r, i) => i < to && EDGE.test(r));
  return from >= 0 && PROMPT.test(rows[from + 1]!) ? from : -1;
}
/** The last row that isn't of the prompt's box, nor under it. Under what Claude asks it has its upper edge alone. */
function overBox(rows: readonly string[]): number {
  const box = boxAt(rows), last = rows.findLastIndex(written);
  return box >= 0 ? box - 1 : EDGE.test(rows[last] ?? '') ? last - 1 : last;
}

/** The row what is open begins at, its line; null: there is no telling. */
export function peekTop(rows: readonly string[]): number | null {
  const panel = rows.findLastIndex((r) => PANEL.test(r));
  if (panel >= 0) return panel;
  const last = overBox(rows);
  let top: number | null = null;
  for (let r = last; r >= 0 && !MARK.test(rows[r]!); r--) if (RULE.test(rows[r]!)) top = r;
  return top !== null && rows.slice(top + 1, last + 1).filter(written).length >= LEAST ? top : null;
}

/**
 * The row after its last one: the prompt's box may be there still, under it. `whole`: all of the screen is Claude Code's,
 * and what is blank at its end is of what is open.
 */
export function peekEnd(rows: readonly string[], whole: boolean): number {
  const all = rows.findLastIndex(written), to = peekTop(rows) === null ? all : overBox(rows), last = rows.findLastIndex((r, i) => i <= to && written(r));
  return last < 0 || (whole && last === all) ? rows.length : last + 1;
}

/** Where what is open begins, and the row after its last one. */
export interface Extent { top: number | null; end: number }

/** What is to be seen of it once it is as `now`: what is open may get shorter under the person's keys, its sheet doesn't. */
export function grown(was: Extent | null, now: Extent): Extent {
  if (!was || was.top === null || now.top === null) return now;
  return { top: Math.max(0, Math.min(now.top, now.end - (was.end - was.top))), end: now.end };
}

/** Whether a panel or a menu is open: not something Claude asks, which is told of. */
export function panelSeen(rows: readonly string[]): boolean {
  const top = peekTop(rows), last = overBox(rows), its = rows.slice(top ?? rows.findLastIndex((r, i) => i <= last && MARK.test(r)) + 1, last + 1).filter(written);
  const all = letters(its.join(''));
  if (ASKS.some((a) => all.includes(a)) || its.some((r) => QUESTION.test(r))) return false;
  if (top !== null && PANEL.test(rows[top]!)) return true;
  // Over the box, Claude's own last words may end the same way.
  if (top === null && boxAt(rows) >= 0 && !its.some((r) => ASIDE.test(r))) return false;
  return Array.from({ length: BROKEN }, (_, n) => its.slice(-n - 1).map((r) => r.trim()).join(' ')).some((r) => LEAVES.test(r));
}

/** Under all that Claude Code asks before it has a session: the key that answers it, or where a code is to be put. */
const ANSWERS = /\benter to (?:confirm|continue)\b|\bpress enter\b|^paste code here/i;
/** The cursor on a choice: a list may have nothing under it. What a person wrote begins at the first column. */
const CHOICE = /^\s+❯ \d+\. \S/, CHOICES = 10;

/** The row that says that something is asked in a terminal where Claude Code is being started. Nobody tells of that: there is no session yet, nor a bridge. */
function firstAsked(rows: readonly string[]): string | null {
  const its = rows.filter(written).map((r) => r.trimEnd());
  for (let n = 1; n <= Math.min(BROKEN, its.length); n++) if (ANSWERS.test(its.slice(-n).map((r) => r.trim()).join(' '))) return its.at(-n)!;
  return its.slice(-CHOICES).find((r) => CHOICE.test(r)) ?? null;
}

/**
 * Whether something is, from one look at that terminal to the next. `again`: a Claude was there before. What that one left
 * on the screen, which the first look finds, is asked by nobody: the next one clears it before it asks anything.
 */
export function firstLooks(again: boolean): (rows: readonly string[]) => boolean {
  let left: string | null | undefined = again ? undefined : null;
  return (rows) => {
    const asked = firstAsked(rows);
    if (left === undefined) left = asked;
    if (asked !== left) left = null;
    return asked !== null && asked !== left;
  };
}

/** A terminal's pane, and what is open in it: where its first row begins, how tall each is, how many there are. `px`: a pixel of the display. */
export interface Pane extends Extent { width: number; height: number; from: number; row: number; rows: number; px?: number }
/**
 * The terminal moves `up` by so much. Shown is what is between `cut` px of its own upper edge and `bottom` px of its lower
 * one. The sheet's head begins at `top`, and ends where that begins.
 */
export interface Sheet { up: number; cut: number; bottom: number; top: number }

/** The sheet's head; what of the chat is seen over it, at least; what is under the last row, blank (in the styles too). */
export const HEAD = 38;
const OVER = 8, UNDER = 10;
/** Of the line's own row this part is blank under it: room between the head and the first words. */
const BLANK = 0.35;
/** Narrower than this, the sheet is nearer to the pane's lower edge. */
const NARROW = 640;

export function sheetAt({ width, height, from, row, rows, top, end, px = 1 }: Pane): Sheet {
  const at = (r: number): number => from + r * row, snap = (y: number): number => Math.round(y / px) * px;
  const foot = at(end) + UNDER, wants = foot - (height - (width < NARROW ? UNDER : 22));
  // Not known where it begins, all but the first rows is there.
  const some = Math.min(Math.ceil((OVER + HEAD + Math.max(wants, 0) - from) / row), Math.floor(rows / 4));
  const first = top === null ? at(some) : at(top + 1 - BLANK);
  // The last row stays in the pane, whatever that takes of the first ones.
  const up = snap(Math.max(Math.min(wants, first - HEAD - OVER), at(end) - height)), cut = Math.max(snap(first), up + HEAD);
  return { up, cut, bottom: Math.max(height - foot, 0), top: cut - up - HEAD };
}
