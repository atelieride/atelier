// Claude Code's dialogs read from a session's screen, so a phone can show one as a card and answer it with the keys
// Claude Code itself takes. A session's wait says which dialog to expect: a permission request, a plan approval, or a
// question (one page at a time: each question, then the review page of several). Any other numbered list at the
// bottom is a menu (a slash command's, the folder trust dialog): shown, answered in the terminal, and closed with Esc
// only when nothing on it marks a request or an exit. Claude's prompt box is read too: whether it is free for a prompt,
// and whether it holds the prompt typed into it.
// The options are those `dialogAtBottom` finds; the rows and labels are read from the screen at their positions.
// Claude Code drew questions with boxes and arrows before 2.1.339, and its hints in capitals before 2.1.341: both read.
import { createHash } from 'node:crypto';
import { commandOf, folds, seen } from '@shared/chat/text';
import { ASK, CHECKBOX, DASHED, dialogAtBottom, isQuestion, OPTION, PLAIN, QUESTION_FIELD, QUESTION_ROW, RULE, TRANSCRIPT, unframed, type Row, type ScreenView } from './prompt';

export type DialogWait = 'permission' | 'plan' | 'question';
export type DialogKind = DialogWait | 'menu';
/**
 * `field`: choosing it only moves the cursor into a text field (a question's "Type something else", the plan's "Tell
 * Claude what to change"). `amend`: a permission's "No", which Tab turns into a field for optional feedback.
 */
export interface DialogOption { n: number; label: string; field?: true; amend?: true }
export interface ScreenDialog {
  kind: DialogKind;
  /** The dialog's own rows above its options (a menu: all of them). */
  rows: string[];
  /**
   * The rows that say what a request is about, never what it shows: those above the dashed rules around its command
   * or diff (its title, its path; none when it draws no such rule), and its question ("Do you want to …?") down to its
   * options. Empty for a menu. For checks on this computer, not for the phone.
   */
  subject: string[];
  /** Always empty for a menu. */
  options: DialogOption[];
  /** The option the cursor is on, if any (none: answered in the terminal). */
  focused: number | null;
  /** The cursor is in a text field: a digit would be typed into it. */
  inField: boolean;
  /**
   * What the field the cursor is in holds as typed, its placeholder left out ('' when empty; spaces mean nothing, a
   * wrap adds one); null when the cursor is in none. For checks on this computer, not for the phone.
   */
  fieldText: string | null;
  /** The options are checkboxes. */
  several: boolean;
  /** The folder trust dialog (Esc there exits Claude Code). */
  trust: boolean;
  /**
   * b64url(SHA-256(kind, rows, labels))[0..8]: the same dialog page reads the same wherever the cursor is among its
   * options (a menu's rows show its cursor). A request's rows counted all, those `rows` leaves out too: two requests
   * that differ only there are two pages.
   */
  page: string;
}
export const MAX_ROWS = 40, MAX_ROW = 300;

/**
 * Direction marks and overrides: the terminal draws them as nothing, a phone lays the text out by them (a command
 * could read otherwise there than on the computer).
 */
const BIDI = /[؜‎‏‪-‮⁦-⁩]/g;
/** Text without direction marks and the blanks around it. */
const clean = (s: string) => s.replace(BIDI, '').trim();
/** A row's text: no frame sides, no indent, no direction marks. */
const textOf = (line: string | undefined) => clean(unframed(line ?? ''));
/** Text compared without its spaces: a wrap adds one, or none inside a word. */
const flat = (s: string) => s.replace(/\s+/g, '');
/** Characters two columns wide, as Claude Code lays them out: East Asian wide and full-width ones, and emoji. */
const WIDE: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f], [0x2e80, 0x303e], [0x3041, 0x33ff], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xa000, 0xa4cf],
  [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xff60], [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f], [0x1f680, 0x1f6ff], [0x1f900, 0x1faff], [0x20000, 0x3fffd]
];
/** The columns the first character of `s` takes: two when wide, none for a combining mark, a joiner or a variation selector. */
function width(s: string): number {
  const cp = s.codePointAt(0);
  if (cp === undefined || (cp >= 0x300 && cp <= 0x36f) || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
  return WIDE.some(([a, b]) => cp >= a && cp <= b) ? 2 : 1;
}
/** How far across the screen a row's text reaches, in columns. */
export function reach(line: string | undefined): number {
  let n = 0;
  for (const ch of (line ?? '').trimEnd()) n += width(ch);
  return n;
}
/** At most `MAX_ROW` UTF-16 units, never half a character. */
function cut(s: string): string {
  if (s.length <= MAX_ROW) return s;
  let out = '';
  for (const ch of s) {
    if (out.length + ch.length > MAX_ROW) break;
    out += ch;
  }
  return out;
}
/** The edge a dialog starts below: a solid rule (a dashed one is inside it) or a row of `▔`. */
const isTop = (row: string) => (RULE.test(row) && !DASHED.test(row)) || /^▔+$/.test(row);
/** A prompt box's upper edge: a rule, which may carry a title (`──── name ─`). */
const isBoxTop = (row: string) => RULE.test(row) || /^[─━]+ \S.* [─━]+$/.test(row);
/** The plan dialog's hint under its feedback option, whatever that option's label (it becomes the typed text). */
const FEEDBACK = 'shift+tab to approve with this feedback';
const PLAN_FIELD = 'Tell Claude what to change';
/** What the plan dialog asks, on its last row above the options (on two when it wraps). */
const PLAN_ASK = 'Would you like to proceed?';
/** What an empty field shows (a permission's, after its "No,"), cut short with `…` in a narrow terminal. */
const PLACEHOLDERS: Partial<Record<DialogKind, readonly string[]>> = {
  question: QUESTION_FIELD, plan: [PLAN_FIELD], permission: ['and tell Claude what to do differently']
};
/** Whether a field shows its placeholder. Another text is one left in it. */
const isPlaceholder = (kind: DialogKind, text: string) =>
  PLACEHOLDERS[kind]?.some((p) => text === p || (/.…$/.test(text) && p.startsWith(text.slice(0, -1)))) ?? false;
const REVIEW = 'Review your answers';
/** The first of the two options of a form's review page. A question has three at least, its field the last one. */
const SUBMIT = 'Submit answers';
/** Whether a question's first row is its head, in either drawing. */
const isHead = (row: string) => ASK.test(row) || QUESTION_ROW.test(row);
/** The bar Claude Code draws on the left of a question that takes more than a row. */
const BAR = /^\s*[│┃]\s?/;
// The hints below are in lower case, and compared so.
/** The hint a question shows while its cursor is in a text field (or on Submit, past one), before the editor's name. */
const EDITOR = 'ctrl+g to edit in';
/** What a permission's hint offers while its cursor is on an option, no more once in an amended option's field. */
const AMEND_HINT = 'tab to amend';
/** What every dialog's hint row offers, at its end or alone. */
const ESC_HINT = 'esc to cancel';
/** An amended option's label: its own word, a comma, then the feedback (or its placeholder). */
const AMENDED = /^(?:Yes|No),/;
/** The button right below a list of checkboxes, the cursor on it or not. */
const BUTTON = /^(?:[❯›>▸]\s*)?(?:Submit|Next)$/;
const TRUST_HINT = 'enter to confirm · esc to cancel';
/** The row under the options of a dialog taller than the screen, its first rows cut. */
const CUT_ROWS = /^↑ \d+ more lines?$/;
/** Whether a row is a dialog's hint row: Esc's own part between its `·`. */
const isHint = (row: string) => row.toLowerCase().split('·').some((part) => part.trim() === ESC_HINT);

/** Claude's prompt box nearest the bottom: an edge, a row marked `❯` or `>` at its start, the rows typed below it, an edge. */
export function promptBox(lines: readonly string[], mark = /^[❯>]/): { from: number; to: number } | null {
  for (let i = lines.length - 1; i > 0; i--) {
    if (!mark.test(unframed(lines[i] ?? '')) || !isBoxTop(textOf(lines[i - 1]))) continue;
    for (let j = i + 1; j < lines.length; j++) if (RULE.test(textOf(lines[j]))) return { from: i, to: j };
  }
  return null;
}

/**
 * The index of the row a dialog starts below, from row `at` up: its top edge, or a transcript row (marked at column 0).
 * Not `dialogAtBottom`'s `above`: that one stops at a mark anywhere on a row, which would cut a question's review page
 * at its own `●` rows.
 */
function topAbove(lines: readonly string[], at: number): number {
  let i = at;
  while (i >= 0 && !isTop(textOf(lines[i])) && !TRANSCRIPT.test(lines[i] ?? '')) i--;
  return i;
}

/** The rows strictly between two indices as text: empty rows and rules (dashed ones inside a dialog) left out. */
function rowsBetween(lines: readonly string[], from: number, to: number): string[] {
  const rows: string[] = [];
  for (let i = from + 1; i < to; i++) {
    const row = textOf(lines[i]);
    if (row && !RULE.test(row)) rows.push(cut(row));
  }
  return rows;
}

/** A text's last word, and the first one of another: where one row of it ends and the next starts. */
const lastWord = (s: string) => s.slice(s.search(/\S+$/)), firstWord = (s: string) => /^\S*/.exec(s)![0];

/**
 * `text`, whose last row is `line`, and the `row` it goes on with below, which starts at column `from`. A space parts
 * them unless a word was cut there: the row ran to the edge (column `edge`), and the word is too long for one row
 * (Claude Code moves any other to the next).
 */
function readOn(text: string, line: string | undefined, row: string, from: number, edge: number): string {
  const cutWord = reach(line) + width(row) > edge && reach(lastWord(text)) + reach(firstWord(row)) > edge - from;
  return text + (cutWord ? '' : ' ') + row;
}

/**
 * A question's rows strictly between two indices, the same at any width: its head on one row (a narrow terminal breaks
 * a form's tabs over several), then what it asks as Claude wrote it, a line to a row. Text longer than a row is drawn
 * with a bar on its left, but for the review page's answers, further in than the names beside them, and for the oldest
 * drawing, as wide as the terminal. There a row goes on with the one above when that one had no room for its first word
 * (after a full row there is one column less, the space that didn't fit). A row wider than the terminal, not drawn
 * again since that got narrower, is whole already. A line past `MAX_ROW` goes on in a row of its own.
 */
function askedRows(lines: readonly string[], from: number, to: number, cols: number): string[] {
  const rows: string[] = [];
  /** Where the head starts, and whether it is one drawn since 2.1.339. */
  let head = { at: 0, later: false };
  let tabs = false;
  /** The row above in the same text and its room in columns; null where a text starts. */
  let above: { line: string; bar: boolean; room: number } | null = null;
  for (let i = from + 1; i < to; i++) {
    const line = lines[i] ?? '';
    const bar = BAR.test(line);
    const row = bar ? clean(line.replace(BAR, '')) : textOf(line);
    if (!row) { [tabs, above] = [false, null]; continue; }
    if (RULE.test(row)) continue;
    const at = line.length - line.replace(BAR, '').trimStart().length;
    if (!rows.length) {
      head = { at, later: ASK.test(row) };
      tabs = /^Ask {2}/.test(row);
      rows.push(cut(row));
      continue;
    }
    if (tabs) { rows[0] = cut(`${rows[0]}   ${row}`); continue; }
    const edge = bar || head.later ? cols - 2 : cols;
    const goesOn: boolean = above !== null && above.bar === bar && (bar || !head.later || at > head.at)
      && reach(above.line) <= cols && reach(above.line) + 1 + reach(firstWord(row)) > above.room;
    const whole = goesOn ? readOn(rows.at(-1)!, above!.line, row, at, edge) : row;
    if (goesOn && whole.length <= MAX_ROW) rows[rows.length - 1] = whole;
    else rows.push(cut(row));
    above = { line, bar, room: goesOn && reach(above!.line) >= edge ? edge - 1 : edge };
  }
  return rows;
}

/** A question's rows without its head, when it shows: what it asks, or the answers its review page lists. */
export const askedOf = (rows: readonly string[]): readonly string[] => (isHead(rows[0] ?? '') ? rows.slice(1) : rows);

/**
 * `lines` with the title of the request below row `top` on one row. A sub-agent's name stands beside it (`Bash command
 * · from the general-purpose agent`), each wrapped in a column of its own in a narrow terminal; its place among several
 * (`1 of 2`) is at the terminal's far edge. The gaps are no text.
 */
export function titled(lines: readonly string[], top: number): readonly string[] {
  const i = lines.findIndex((l, k) => k > top && textOf(l) !== '');
  if (i < 0) return lines;
  const at = lines[i]!.indexOf('· from ');
  const [name, agent] = at < 0 ? [[lines[i]!], []] : [[lines[i]!.slice(0, at)], [lines[i]!.slice(at)]];
  let end = i + 1;
  // A row of both columns: blank right before the second one, which starts where it did.
  for (; at > 2 && /^ {2}\S/.test((lines[end] ?? '').slice(at - 2)); end++) {
    name.push(lines[end]!.slice(0, at));
    agent.push(lines[end]!.slice(at));
  }
  const title = [...name, ...agent].map((s) => s.trim()).filter(Boolean).join(' ').replace(/\s{3,}/g, '  ');
  return lines.map((l, k) => (k === i ? ` ${title}` : k > i && k < end ? '' : l));
}

/** A request's question, as its row starts ("Do you want to make this edit to upload.ts?", "Do you want to proceed?"). */
export const QUESTION = /^Do you want to /;

/**
 * A request's subject rows strictly between two indices: those above its first dashed rule (only when it draws one),
 * then its question from the last row that starts one, when that row is below them.
 */
function subjectOf(lines: readonly string[], from: number, to: number): string[] {
  const head: string[] = [];
  const all: string[] = [];
  let dashed = false;
  for (let i = from + 1; i < to; i++) {
    const row = textOf(lines[i]);
    if (!row) continue;
    if (DASHED.test(row)) { dashed = true; continue; }
    if (RULE.test(row)) continue;
    if (!dashed) head.push(cut(row));
    all.push(cut(row));
  }
  let ask = all.length - 1;
  while (ask >= 0 && !QUESTION.test(all[ask]!)) ask--;
  const start = dashed ? head.length : 0;
  return [...(dashed ? head : []), ...(ask >= start ? all.slice(ask) : [])];
}

/** A question's subject rows: from the last one that starts "Do you want to", when there is one. */
function asksWhat(rows: readonly string[]): string[] {
  const ask = rows.findLastIndex((r) => QUESTION.test(r));
  return ask < 0 ? [] : rows.slice(ask);
}

/**
 * At most `MAX_ROWS` of a dialog's rows: its first ones (what it asks about: the tool, the command, the file) and those
 * nearest its options (what it asks), with `…` where rows were left out.
 */
function capped(rows: string[]): string[] {
  if (rows.length <= MAX_ROWS) return rows;
  const head = MAX_ROWS / 2;
  return [...rows.slice(0, head), '…', ...rows.slice(rows.length - (MAX_ROWS - head - 1))];
}

/** The index of the last row with text (-1: none). */
const lastRow = (lines: readonly string[]) => {
  let i = lines.length - 1;
  while (i >= 0 && !textOf(lines[i])) i--;
  return i;
};

/**
 * An option's label, down to row `end`: its row's text, then the rows right below it that are more of it (`more`: which
 * are). An empty row, a rule, the dialog's hint row, the button under a list of checkboxes and the row that says the
 * screen cuts the dialog are never part of it, nor is `next`, the row of the option after it.
 * With `until`, every row with text down to that one (the plan's feedback, which may hold blank rows).
 */
function labelOf(
  lines: readonly string[], o: Row, w: { edge: number; next: number; until: number | null; more: (i: number, end: number) => boolean }
): { label: string; end: number } {
  let label = clean(o.label);
  let end = o.line;
  for (let i = o.line + 1; i < (w.until ?? Math.min(w.next, lines.length)); i++) {
    const row = textOf(lines[i]);
    if (w.until === null && (!row || RULE.test(row) || isHint(row) || CUT_ROWS.test(row)
      || (BUTTON.test(row) && CHECKBOX.test(o.label)) || !w.more(i, end))) break;
    if (!row) continue;
    label = readOn(label, lines[end], row, (lines[i] ?? '').search(/\S/), w.edge);
    end = i;
  }
  return { label: cut(label), end };
}

/** An option's row up to its label: a frame's side, the cursor's mark, its number. */
const NUMBERED = /^[\s│┃|]*(?:[❯›>▸]\s*)?\d\.\s+/;

/**
 * What the field option `o` is holds as typed, on its rows down to row `end`: their text without hints, from its label on
 * (its number is drawn as a hint itself in most themes). '' for its placeholder, known by its words too: with colours
 * off nothing else tells it.
 */
function typedIn({ lines, undimmed }: ScreenView, o: Row, end: number, kind: DialogWait): string {
  const label = NUMBERED.exec(lines[o.line] ?? '')?.[0].length ?? 0;
  const rows = [(undimmed[o.line] ?? '').slice(label), ...undimmed.slice(o.line + 1, end + 1)];
  const text = rows.map(clean).join(' ').trim();
  const typed = kind === 'permission' ? text.replace(/^No,\s*/, '') : text;
  return isPlaceholder(kind, typed) ? '' : typed;
}

const pageOf = (kind: DialogKind, rows: string[], options: DialogOption[]) =>
  createHash('sha256').update(JSON.stringify([kind, rows, options.map((o) => o.label)])).digest('base64url').slice(0, 8);

/** A menu: all its rows from its top edge (above row `at`) to its last row, its first `MAX_ROWS`. */
function menu(lines: readonly string[], at: number, trust: boolean): ScreenDialog {
  const rows = rowsBetween(lines, topAbove(lines, at), lastRow(lines) + 1).slice(0, MAX_ROWS);
  return { kind: 'menu', rows, subject: [], options: [], focused: null, inField: false, fieldText: null, several: false, trust, page: pageOf('menu', rows, []) };
}

/** The row the plan's feedback hint starts on, below row `from`: whole, or broken over several in a narrow terminal. */
function feedbackHint(lines: readonly string[], from: number): number | null {
  for (let i = lines.length - 1; i > from; i--) {
    let seen = '';
    for (let j = i; j < lines.length && textOf(lines[j]) && flat(FEEDBACK).startsWith(seen); j++) {
      seen += flat(textOf(lines[j]));
      if (seen === flat(FEEDBACK)) return i;
    }
  }
  return null;
}

/** The option that is the dialog's text field, and for the plan the row of its feedback hint (null: none). */
function fieldOf(lines: readonly string[], options: readonly Row[], wait: DialogWait, rows: readonly string[]): { n: number | null; hint: number | null } {
  const first = options[0]!.line;
  if (wait === 'plan') {
    // The option above the feedback hint, whatever its label; else the one labelled as the empty field.
    const hint = feedbackHint(lines, first);
    if (hint !== null) return { n: options.filter((o) => o.line < hint).at(-1)!.n, hint };
    return { n: options.find((o) => o.label === PLAN_FIELD)?.n ?? null, hint: null };
  }
  if (wait !== 'question' || rows.includes(REVIEW)) return { n: null, hint: null };
  // Its last option; a form's review page has none.
  if (ASK.test(rows[0] ?? '')) return { n: options.length === 2 && options[0]!.label === SUBMIT ? null : options.at(-1)!.n, hint: null };
  // Before 2.1.339, the last option above the rule drawn inside the list, before "Chat about this".
  for (let i = first + 1; i < options.at(-1)!.line; i++) {
    if (RULE.test(textOf(lines[i]))) return { n: options.filter((o) => o.line < i).at(-1)!.n, hint: null };
  }
  return { n: null, hint: null };
}

/** The rows' colours, null when they tell nothing: every row of the options is in one (colours are off), or none was read. */
function tellingInks(inks: ScreenView['inks'], options: readonly Row[]): readonly (number | null)[] | null {
  const first = options[0]!.line;
  return inks?.slice(first, options.at(-1)!.line + 1).some((ink) => ink !== null && ink !== inks[first]) ? inks : null;
}

/**
 * The dialog at the bottom of the screen. With the session's `wait`, the dialog it waits on (a question only once its
 * head shows); without one, any numbered list there is a menu, and the folder trust dialog (no numbers: its cursor on an
 * unnumbered row above `enter to confirm · esc to cancel`) a menu marked `trust`. Null when there is none,
 * or when the numbered rows sit above or inside Claude's prompt box (a list in a reply, or typed).
 */
export function readDialog(view: ScreenView, wait: DialogWait | null): ScreenDialog | null {
  const { lines, cols } = view;
  const d = dialogAtBottom(lines);
  if (!d) {
    if (wait) return null;
    const last = lastRow(lines);
    if (last < 0 || textOf(lines[last]).toLowerCase() !== TRUST_HINT) return null;
    const trust = menu(lines, last, true);
    return trust.rows.slice(0, -1).some((r) => r.startsWith('❯') && !OPTION.test(r)) ? trust : null;
  }
  const box = promptBox(lines);
  if (box && box.to > d.options[0]!.line) return null;
  if (!wait) return menu(lines, d.options[0]!.line, false);

  const first = d.options[0]!.line;
  const top = topAbove(lines, first - 1);
  const whole = wait === 'permission' ? titled(lines, top) : lines;
  const all = wait === 'question' ? askedRows(lines, top, first, cols) : rowsBetween(whole, top, first);
  const rows = capped(all);
  if (wait === 'question' && !isQuestion(rows)) return null;
  const field = fieldOf(lines, d.options, wait, rows);
  // A plan's wait may outlive its dialog (its hook lags the screen): only the plan dialog's own marks make it one, its
  // question or its feedback hint, never another dialog drawn there meanwhile (Bash's, its cursor maybe in a field).
  if (wait === 'plan' && field.hint === null && !flat(rows.join(' ')).includes(flat(PLAN_ASK))) return null;
  const inks = wait === 'question' ? tellingInks(view.inks, d.options) : null;
  /**
   * Whether row `i`, right below row `end` of option `o`, is more of its label. A permission's options have no
   * description, nor has a field: every row is (text typed there wraps at word ends, so a long word moves to the next
   * row and leaves the one above short). A question's have one, in another colour. With no colour to tell, and for a
   * plan's: a row below one that reached near the edge.
   */
  const more = (o: Row, i: number, end: number): boolean => {
    if (wait === 'permission' || o.n === field.n) return true;
    return inks ? inks[i] === inks[end] : reach(lines[end]) >= cols - 20;
  };
  // A question's texts stop two columns before the terminal's edge, any other's one.
  const edge = cols - (ASK.test(rows[0] ?? '') ? 2 : 1);
  const read = d.options.map((o, k) => ({
    row: o,
    ...labelOf(lines, o, { edge, next: d.options[k + 1]?.line ?? lines.length, until: o.n === field.n ? field.hint : null, more: (i, end) => more(o, i, end) })
  }));
  // What the dialog says under its options: its keys, on two rows in a narrow terminal (before 2.1.339 none on a
  // question's review page).
  const hint = lines.slice(read.at(-1)!.end + 1).map(textOf).filter(Boolean).join(' ').toLowerCase();

  const amend = wait === 'permission' && hint.includes(AMEND_HINT);
  const options: DialogOption[] = read.map(({ row, label }) => ({
    n: row.n, label,
    ...(row.n === field.n ? { field: true as const } : {}),
    ...(amend && label === 'No' ? { amend: true as const } : {})
  }));

  const at = read.find((r) => r.row.focused);
  const focused = at?.row.n ?? null;
  const inField = wait === 'permission'
    // A label that isn't plain may be a field; one that is (feedback ending like "(esc)") is still one under the
    // field's hint.
    ? !!at && (!PLAIN.test(at.label) || (isHint(hint) && !amend && AMENDED.test(at.label)))
    // A question's hint offers the editor whenever the cursor is in a field, or on Submit, past one.
    : (focused !== null && focused === field.n) || (wait === 'question' && hint.includes(EDITOR));
  return {
    kind: wait, rows, subject: wait === 'question' ? asksWhat(all) : subjectOf(whole, top, first), options, focused, inField,
    fieldText: inField && at ? typedIn(view, at.row, at.end, wait) : null,
    several: options.some((o) => CHECKBOX.test(o.label)),
    trust: false,
    page: pageOf(wait, all, options)
  };
}

/** The mark of a prompt box that takes a command for the shell. */
const SHELL = /^!/;
/** Whether what is typed in Claude's prompt box is a command for the shell. */
export function shellBox(lines: readonly string[]): boolean {
  const box = promptBox(lines, /^[❯>!]/);
  return box !== null && SHELL.test(unframed(lines[box.from]!));
}

export type PromptState = 'empty' | 'typed' | 'none';

/** Claude's prompt box on screen; null while a dialog shows or no box is found. */
function promptAt(view: ScreenView, mark?: RegExp): { from: number; to: number } | null {
  return readDialog(view, null) ? null : promptBox(view.lines, mark);
}

/**
 * The prompt box's text, a row per line, from `rows`: the screen's lines, or those without hints. All of it stands to
 * the right of the mark, whose place comes from the lines (it is a hint itself while Claude works).
 */
function boxText(lines: readonly string[], rows: readonly string[], box: { from: number; to: number }): string {
  const first = lines[box.from] ?? '';
  const mark = first.search(/[❯>!]/) + 1;
  // A box drawn with sides: the right one of each row is no text.
  const side = unframed(first) === first ? '' : /[│┃|]$/;
  return rows.slice(box.from, box.to).map((row) => row.slice(mark).replace(side, '')).join('\n');
}

/**
 * What Claude's prompt box holds as typed: its rows after the mark, hints as spaces (a placeholder, a suggestion, the
 * arguments offered after a slash command), one per line; null while a dialog shows or no box is found.
 */
function promptText(view: ScreenView): string | null {
  const box = promptAt(view);
  return box ? boxText(view.lines, view.undimmed, box) : null;
}

/**
 * The marker Claude Code (2.1.332) draws in its prompt for an image pasted there as its file's path, spaces left out:
 * `[Image #N]`, N from its own count of the session's images.
 */
const IMAGE_MARK = /\[Image#\d+\]/g;
const marksIn = (flatText: string) => flatText.match(IMAGE_MARK)?.length ?? 0;

/**
 * How many image markers Claude's prompt box holds, dim or not (whatever the style it draws them in, each is an
 * image an Enter sends); null while a dialog shows or no box is found.
 */
export function promptImages(view: ScreenView): number | null {
  const box = promptAt(view);
  return box ? imagesIn(view, box) : null;
}
const imagesIn = (view: ScreenView, box: { from: number; to: number }) => marksIn(flat(boxText(view.lines, view.lines, box)));

/**
 * Claude's prompt box on screen: `typed` when text that isn't a hint follows its mark (a placeholder or a suggestion is
 * one), `empty` otherwise; `none` while a dialog shows or no box is found.
 */
export function promptState(view: ScreenView): PromptState {
  const text = promptText(view);
  return text === null ? 'none' : /\S/.test(text) ? 'typed' : 'empty';
}

/** A bracketed paste's start and end as a terminal echoing its input draws them (`^[` for Esc), spaces left out. */
const ECHOED_PASTE = /\^\[\[20[01]~/g;
/**
 * The stand-in Claude Code draws in its prompt for a paste it folds, spaces left out: `[Pasted text #1]` for one line,
 * `[Pasted text #1 +K lines]` with K its line breaks (for one "lines" too before 2.1.339, then "line"). Its number counts
 * the session's folded pastes.
 */
const FOLDED_PASTE = /\[Pastedtext#\d+(?:\+(\d+)lines?)?\]$/;

/**
 * A text that starts with a slash command, or ends with one (`/compact`, `/fix 12`, `then run /comp`): Claude Code
 * draws after it, as a hint, the rest of its name or the arguments it may take.
 */
const COMMAND = /^\s*\/[\w:.-]+(?:\s|$)|(?:^|\s)\/[\w:.-]*\s*$/;

/**
 * Whether Claude's prompt box holds `text`, `images` images pasted before it, and nothing else, as typed: spaces mean
 * nothing (a wrap adds one or none, a tab is drawn as spaces), nor do characters nobody sees, which the prompt leaves
 * out, and the paste's markers echoed. The images are their
 * markers, exactly that many (with any the text spells itself), left out of the text compared. A text Claude Code
 * folds may show as its stand-in instead, with the count of the text's line breaks; a text it draws whole never does.
 * Of a command the name may stand before it, with the rest folded alone.
 * False while a dialog shows or no box is found, and for an empty box with no image. Enter sends all the box holds: a
 * hint shown with the text could be a draft, so none may be there but what is offered after a slash command. A pasted
 * text that begins with a `!` is a command for the shell: the box has the `!` for its mark, and the rest in it.
 */
export function promptHolds(view: ScreenView, text: string, images = 0): boolean {
  const shell = SHELL.test(text) && images === 0 ? promptAt(view, SHELL) : null;
  return shell ? boxHolds(view, shell, text.slice(1), 0) : boxHolds(view, promptAt(view), text, images);
}

function boxHolds(view: ScreenView, box: { from: number; to: number } | null, text: string, images: number): boolean {
  const marks = images + marksIn(flat(text));
  if (!box || imagesIn(view, box) !== marks) return false;
  const bare = (rows: string) => flat(seen(rows)).replace(ECHOED_PASTE, '').replace(IMAGE_MARK, '');
  const typed = bare(boxText(view.lines, view.undimmed, box));
  const shown = bare(boxText(view.lines, view.lines, box));
  if (shown !== typed && !(COMMAND.test(text) && shown.startsWith(typed))) return false;
  const want = bare(text);
  // An empty box holds nothing: markers (pasted images, or a text that spells them) count as something.
  if ((want !== '' || marks > 0) && typed === want) return true;
  const folded = FOLDED_PASTE.exec(typed), command = commandOf(text);
  const its = folded?.index === 0 ? text : command && typed.slice(0, folded?.index) === flat(`/${command.name}`) ? `${command.args} ` : '';
  if (!folded || !folds(its)) return false;
  const breaks = its.split('\n').length - 1;
  return breaks === 0 ? folded[1] === undefined : folded[1] === String(breaks);
}

/**
 * Text only a permission request or a plan approval draws, whatever it asks about, and a question's own rows (either
 * drawing's field, the review page's first option, the hint while its cursor is in a field): what stands above them may
 * be off the screen, over a dialog taller than it.
 */
const REQUEST_MARKS = ['Do you want to', PLAN_ASK, AMEND_HINT, FEEDBACK, 'Type something', SUBMIT, EDITOR].map((m) => flat(m).toLowerCase());
/** Whether these rows are a request's, a plan's or a question's. */
function asks(rows: readonly string[]): boolean {
  const all = flat(rows.join(' ')).toLowerCase();
  return REQUEST_MARKS.some((m) => all.includes(m)) || isQuestion(rows);
}
/** An option that says yes or no to something: a request's, its feedback typed or not. */
const ANSWER = /^(?:Yes|No)\b/;
/** A dialog Esc exits Claude Code from: the folder trust dialog (numbered in other versions), a "No, exit" option. */
const EXITS = /\btrust\b|\bexit\b/i;

/**
 * Whether Esc only closes a menu at the bottom of the screen: `menu` for a menu read with no wait that shows none of a
 * permission's, a plan's or a question's own rows (drawn before its hook comes, it reads as a menu, and Esc would
 * decline it); `exits` for the folder trust dialog or another that names trust or an exit (Esc there exits Claude
 * Code); null for any other screen. All of the dialog's rows count, past the first `MAX_ROWS` a menu keeps: a
 * request's own rows sit nearest its options.
 */
export function menuToClose(view: ScreenView): 'menu' | 'exits' | null {
  const d = readDialog(view, null);
  if (!d) return null;
  if (d.trust) return 'exits';
  const { lines } = view;
  const { options } = dialogAtBottom(lines)!;
  const rows = rowsBetween(lines, topAbove(lines, options[0]!.line), lastRow(lines) + 1);
  if (rows.some((r) => EXITS.test(r))) return 'exits';
  return options.some((o) => ANSWER.test(o.label)) || asks(rows) ? null : 'menu';
}

/** What only something of Claude Code's own says at its end, whatever words are over that. */
const CLOSES = flat('esc to close');

/** Whether the bottom of the screen is something Claude asks, its options numbered or not: an Esc would decline it. Null: nothing is there. */
export function isAsking({ lines }: { lines: readonly string[] }): boolean | null {
  const last = lastRow(lines), rows = rowsBetween(lines, topAbove(lines, last), last + 1);
  return last < 0 ? null : asks(rows) && !flat(rows.join(' ')).toLowerCase().endsWith(CLOSES);
}

/** The part of a row under Claude's prompt box that offers Esc while Claude works ("⏸ manual mode on · esc to …"). */
const WORKING_HINT = 'esc to interrupt';

/**
 * Whether the screen shows Claude working, so that Esc interrupts it: no dialog or menu at the bottom, Claude's prompt
 * box, and under it a row whose own part (between `·`) is Claude Code's "esc to interrupt". Text typed in the prompt
 * takes that hint's place, so the screen can't tell then (Esc does interrupt a working turn and keeps the text, from
 * Claude Code 2.1.334 on: the hooks say whether one runs).
 */
export function claudeWorking(view: ScreenView): boolean {
  if (readDialog(view, null)) return false;
  const box = promptBox(view.lines);
  if (!box) return false;
  for (let i = box.to + 1; i < view.lines.length; i++) {
    if (textOf(view.lines[i]).split('·').some((part) => part.trim() === WORKING_HINT)) return true;
  }
  return false;
}

export type ChooseKeys = { ok: true; keys: string; text?: string } | { ok: false; code: 'busy' | 'invalid'; message: string };

const IN_TERMINAL: ChooseKeys = { ok: false, code: 'invalid', message: 'Answer in the terminal' };
const DOWN = '\x1b[B', UP = '\x1b[A';

/**
 * The keys that choose option `n` (labelled `label`, as the phone showed it) in dialog `d`: its digit; for a field,
 * its digit and then the text, typed once the cursor is in the field; for a permission's "No" with feedback, the arrows
 * from the cursor to it and Tab, then the text. Refused when the dialog is answered in the terminal (a menu,
 * checkboxes, the cursor already in a field: a digit would be typed there; a field holding words left in it: they go
 * along with whatever is chosen), or the option isn't the one shown.
 * A dialog always draws its cursor on an option or in a field: with no option under it, the numbered rows read may be
 * a list typed in a field (its numbers starting rows), the real options above them, so that is refused too.
 */
export function chooseKeys(d: ScreenDialog, o: { n: number; label: string; text?: string }): ChooseKeys {
  if (d.kind === 'menu' || d.several || d.inField || d.focused === null) return IN_TERMINAL;
  const option = d.options.find((x) => x.n === o.n);
  if (!option) return IN_TERMINAL;
  if (option.label !== o.label) return { ok: false, code: 'busy', message: 'The request changed' };
  if (d.options.some((x) => x.field && !isPlaceholder(d.kind, x.label))) return IN_TERMINAL;
  if (option.field) {
    return o.text ? { ok: true, keys: String(o.n), text: o.text } : { ok: false, code: 'invalid', message: 'This option needs text.' };
  }
  if (!o.text) return { ok: true, keys: String(o.n) };
  if (!option.amend) return { ok: false, code: 'invalid', message: 'This option takes no text.' };
  const steps = o.n - d.focused;
  return { ok: true, keys: (steps > 0 ? DOWN : UP).repeat(Math.abs(steps)) + '\t', text: o.text };
}

/**
 * Whether option `n`'s field shows `text` as typed: the cursor in it, and what it holds starting with the text's first
 * 40 characters that aren't spaces (spaces left out on both sides: a long text wraps anywhere, and only its start may
 * show). Text left there before, or a placeholder, isn't the text.
 */
export function fieldHolds(d: ScreenDialog, n: number, text: string): boolean {
  if (d.focused !== n || !d.inField || d.fieldText === null) return false;
  const want = [...flat(text)].slice(0, 40).join('');
  return want !== '' && flat(d.fieldText).startsWith(want);
}
