// Allow and Deny from a phone answer Claude Code's permission dialog with its own keys, read from the terminal's
// screen. Allow picks the option the dialog labels "Yes" (allow once): a digit chooses an option of its selection lists
// outright, and the dialog doesn't always list "Yes" first. Deny is Esc. Either is sent only for the request the phone
// showed: the dialog's text above its options must name it (its command, its file, or the tool alone), since the
// phone shows the latest request while Claude Code asks in turn (parallel agents) and a question may sit in front.
// Refused (nothing typed) when the screen shows no such dialog at its bottom, and Allow when the cursor is in a field
// — after Tab, an option turns into a field for feedback, and a digit would be typed into it.
import { Terminal as Headless, type IBufferCell, type IBufferLine } from '@xterm/headless';
import { currentPlatform } from '@shared/platform';

export type AllowKey = { ok: true; key: string } | { ok: false; message: string };

const REFUSED: AllowKey = { ok: false, message: 'Open the session to answer' };
const REFUSED_HELD: AllowKey = { ok: false, message: 'Clear the message typed in the session to answer' };
/**
 * The row a dialog shows under its options while a message sits unsent in the prompt below it: every key goes on with
 * that message, none answers.
 */
const HELD = /^Send or clear your message to answer\b/;
/** A dialog's numbered row: the cursor's mark when it is on it, its number, its label. */
export const OPTION = /^(?:([❯›>▸])\s*)?(\d)\.\s+(.+)$/;
/** A bordered frame's sides, drawn by some versions. */
const FRAME = /^[│┃|]\s?|\s?[│┃|]$/g;
/** A row without its frame's sides. The right one goes only with the left one: a text's row may end with a `|` of its own. */
export const unframed = (row: string): string => (/^[│┃|]/.test(row) ? row.replace(FRAME, '') : row);
/**
 * The dialog must end this close to the bottom of the screen: after it only its hints, a frame's bottom edge and a
 * status line. An older one, answered already, doesn't count.
 */
const NEAR_BOTTOM = 4;
/** A row the dialog always draws as it is: "Yes", "No", or a label ending in its key hint ("(esc)", "(shift+tab)"). */
export const PLAIN = /^(Yes|No)$|\((?:esc|[a-z]+(?:\+[a-z]+)+)\)$/;
/** An option of several to choose. */
export const CHECKBOX = /^\[(?: |✔)\]/;
/**
 * A question's head, the first row of its dialog: `Ask · Color`, or `Ask` and a tab for each question of a form
 * (`Ask  Season ✔   Drink   Submit`).
 */
export const ASK = /^Ask(?: ·|  )\s*\S/;
/** The same before 2.1.339, a chip or a tab bar (`☐ Color`, `←  ☒ Season  ✔ Submit  →`), or its review page's title. */
export const QUESTION_ROW = /[☐☒]|✔ Submit|^Review your answers$/;
/** Whether a dialog's own rows are a question's. */
export const isQuestion = (rows: readonly string[]) => ASK.test(rows[0] ?? '') || rows.some((r) => QUESTION_ROW.test(r));
/** What a question's own field shows while empty, its last option. */
export const QUESTION_FIELD: readonly string[] = ['Type something else', 'Type something.'];
/** A row that only draws a line: the dialog's top edge, a frame's or a box's edge. The dialog starts below it. */
export const RULE = /^[─━═╌╍┄┅┈┉╭╮╰╯┌┐└┘┏┓┗┛├┤┬┴\s]*[─━═╌╍┄┅┈┉][─━═╌╍┄┅┈┉╭╮╰╯┌┐└┘┏┓┗┛├┤┬┴\s]*$/;
/**
 * A row of dashes only: inside the dialog, around the command or the diff it asks about (Claude Code 2.1 draws it
 * between two), never its top edge, which is a solid line. What stands between them is the request itself: a command
 * must be all of it, and a diff's text names nothing (it may mention any file or tool).
 */
export const DASHED = /^[╌╍┄┅┈┉\s]*[╌╍┄┅┈┉][╌╍┄┅┈┉\s]*$/;
/** The transcript's marks (a message, a tool call, its result): above the dialog, never part of it. */
export const TRANSCRIPT = /^[⏺●⎿]/;
/** The first row of the list of agents: the conversation itself. */
const AGENTS = /^[⏺●◯○] main(?: {2}|$)/;
/** An option takes at most this many rows, in a terminal as narrow as a phone's. */
const OPTION_ROWS = 6;
/** At most this many rows above its options are the dialog's. */
const DIALOG_ROWS = 100;
/** Tools whose request names a file by its last part ("Edit upload.ts"), as their dialog names it. */
export const FILE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Read']);

export interface Row { n: number; label: string; focused: boolean; /** The row's index in the lines given (untrimmed, empty rows counted). */ line: number }

/** Rows numbered in order from 1, their digits in one column: from the row `first` down. */
interface OptionList { first: number; column: number; rows: { row: number; m: RegExpExecArray }[] }

const marked = (l: OptionList) => l.rows.some((o) => o.m[1] !== undefined);
const boxes = (l: OptionList) => l.rows.some((o) => CHECKBOX.test(o.m[3]!));

/**
 * The one of a dialog's numbered lists, given from the lowest up, that is its options: the list the cursor is on, or
 * with the cursor on the button below them the checkboxes; the lowest when no list has either. A question's text, a
 * description and the text typed in a field may hold lists too, one with a mark of its own included (a quote's `>`).
 * Null when such a mark leaves a doubt: a digit would answer another option than the one read.
 */
function optionsOf(lists: readonly OptionList[]): OptionList | null {
  const list = lists.find(marked);
  if (!list) return lists.find(boxes) ?? lists[0] ?? null;
  const doubt = lists.some((l) => l.first > list.first
    // The options are a dialog's last list: one further down is text of theirs, further in, and no checkboxes.
    ? l.column <= list.column || (boxes(l) && !boxes(list))
    // A list that starts above, further out, is text of the question; unless this one is text of its options: they go on
    // below it, or have the cursor or checkboxes themselves.
    : l.first < list.first && l.column < list.column && (l.rows.at(-1)!.row > list.first || marked(l) || boxes(l)));
  return doubt ? null : list;
}

/**
 * The dialog at the bottom of the screen that a key can answer: its options, the rows of its own above them outside the dashed rules, the
 * rows between those rules (null when it draws none), and the cursor in a field.
 */
export interface Dialog { options: Row[]; above: string[]; body: string[] | null; inField: boolean }

export function dialogAtBottom(lines: readonly string[]): Dialog | null {
  const at: number[] = [];
  const rows = lines.map((l) => unframed(l).trim()).filter((l, i) => { if (l.length > 0) at.push(i); return l.length > 0; });
  // The column of a numbered row's digit: the first digit on it.
  const column = (i: number) => (lines[at[i]!] ?? '').search(/\d/);
  /** The rows from `from` (numbered 1) down that are numbered in order, their digits in one column. */
  const listAt = (from: number): OptionList['rows'] => {
    const list: OptionList['rows'] = [];
    for (let i = from; i < rows.length; i++) {
      const m = OPTION.exec(rows[i]!);
      if (!m || column(i) !== column(from)) continue;
      if (Number(m[2]) !== list.length + 1) break;
      list.push({ row: i, m });
    }
    return list;
  };
  const lists: OptionList[] = [];
  const last1 = rows.findLastIndex((r) => OPTION.exec(r)?.[2] === '1');
  // Above a rule or a transcript row is something else.
  for (let i = last1; i >= 0 && !RULE.test(rows[i]!) && !TRANSCRIPT.test(rows[i]!); i--) {
    if (OPTION.exec(rows[i]!)?.[2] === '1') lists.push({ first: i, column: column(i), rows: listAt(i) });
  }
  const list = optionsOf(lists);
  if (!list) return null;
  const { first } = list;
  if (rows.slice(first).some((r) => HELD.test(r))) return null;
  const options: Row[] = list.rows.map(({ row, m }) => ({ n: Number(m[2]), label: m[3]!.trim(), focused: m[1] !== undefined, line: at[row]! }));
  // The rows right under the last option are its own (a long answer typed there): what comes below them counts.
  let last = list.rows.at(-1)!.row;
  while (at[last + 1] === at[last]! + 1) last++;
  if (rows.length - 1 - last > NEAR_BOTTOM) return null;
  const focused = options.find((o) => o.focused);
  const own: string[] = [];
  for (let i = first - 1; i >= 0 && own.length < DIALOG_ROWS; i--) {
    if (!DASHED.test(rows[i]!) && (RULE.test(rows[i]!) || TRANSCRIPT.test(rows[i]!))) break;
    own.unshift(rows[i]!);
  }
  const inField = !!focused && !PLAIN.test(focused.label);
  const rules = own.flatMap((r, i) => (DASHED.test(r) ? [i] : []));
  if (!rules.length) return { options, above: own, body: null, inField };
  // One dashed rule alone: not a shape this reads.
  if (rules.length === 1) return null;
  const top = rules[0]!;
  const bottom = rules.at(-1)!;
  return {
    options, inField,
    above: [...own.slice(0, top), ...own.slice(bottom + 1)],
    body: own.slice(top + 1, bottom).filter((r) => !DASHED.test(r))
  };
}

/** Whether the last dialog on the screen waits for the message in the prompt below it to go (Claude Code's own words). */
export function heldByMessage(lines: readonly string[]): boolean {
  const rows = lines.map((l) => unframed(l).trim());
  const at = rows.findLastIndex((r) => HELD.test(r));
  if (at < 0) return false;
  // Its options right above, the last one on more than a row in a narrow terminal: the words alone may be anything's, a
  // file Claude prints included.
  const above = rows.slice(0, at).filter((r) => r).slice(-OPTION_ROWS);
  const option = above.findLastIndex((r) => OPTION.test(r));
  // The list of agents is below the prompt, which has an edge; its marks are those of what Claude says.
  const list = rows.findLastIndex((r) => AGENTS.test(r)), below = rows.slice(at, rows.slice(at, Math.max(list, at)).some((r) => RULE.test(r)) ? list : rows.length);
  return option >= 0 && !above.slice(option).some((r) => RULE.test(r) || TRANSCRIPT.test(r)) && !below.some((r) => TRANSCRIPT.test(r));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Rows compared as text alone: no spaces (a command wraps anywhere), no frame sides (a row may end with its "|"). */
const flat = (s: string) => s.replace(/[\s│┃|]+/g, '');

/**
 * A command the dialog shows as whole rows: a run of rows reads exactly as the command, wrapped or not; one cut short
 * ("…", as long ones are named) by its start. Only starting or containing it is another command.
 */
function commandIn(rows: readonly string[], command: string): boolean {
  const { want, cut } = wanted(command);
  if (!want) return false;
  for (let i = 0; i < rows.length; i++) {
    let seen = '';
    for (let j = i; j < rows.length; j++) {
      seen += flat(rows[j]!);
      if (cut ? seen.startsWith(want) : seen === want) return true;
      if (!want.startsWith(seen)) break;
    }
  }
  return false;
}

/** A command as it is compared: flat, and whether it was cut short ("…"), when only its start is known. */
function wanted(command: string): { want: string; cut: boolean } {
  const cut = command.endsWith('…');
  return { want: flat(cut ? command.slice(0, -1) : command), cut };
}

/** A command that is all of these rows, wrapped or not; one cut short by its start. */
function commandIs(rows: readonly string[], command: string): boolean {
  const { want, cut } = wanted(command);
  const seen = rows.map(flat).join('');
  return !!want && (cut ? seen.startsWith(want) : seen === want);
}

/** A file's name as a path's last part on a row ("src/upload.ts", "edit to upload.ts?"), not the start of another. */
const fileIn = (row: string, name: string) => new RegExp(`(?:^|[\\s/\\\\(\`'"])${escape(name)}(?=$|[\\s?:,;)\`'"]|\\.(?:\\s|$))`).test(row);
/** A tool's name as a word of its own. */
const wordIn = (row: string, word: string) => new RegExp(`(?:^|[^\\w-])${escape(word)}(?![\\w-])`).test(row);

/** A wait's target as it names its request: the tool, and what it acts on ('' for the tool alone). */
function requestOf(target: string): { tool: string; what: string } {
  const space = target.indexOf(' ');
  if (space === -1) return { tool: target, what: '' };
  return { tool: target.slice(0, space), what: target.slice(space + 1).trim() };
}

/**
 * Whether these rows name the request `target` names, as a session's wait does: "Bash npm test" (a command),
 * "Edit upload.ts" (a file), or the tool alone ("Deploy"). Nothing named: nothing to check, false.
 */
export function shows(rows: readonly string[], target: string | null): boolean {
  if (!target) return false;
  const { tool, what } = requestOf(target);
  if (!what) return rows.some((r) => wordIn(r, tool));
  if (FILE_TOOLS.has(tool)) {
    const name = what.split(/[\\/]/).filter(Boolean).at(-1) ?? what;
    return rows.some((r) => fileIn(r, name));
  }
  return commandIn(rows, what);
}

/**
 * Whether the dialog asks for the request `target` names, as `shows` reads it. A file or a tool counts only outside
 * the dashed rules; a command between them must be all of what they hold.
 */
function asksFor(d: Dialog, target: string | null): boolean {
  // A question may name a tool too, and have a "Yes" of its own; its head may be off the screen.
  if (!target || isQuestion(d.above) || d.options.some((o) => QUESTION_FIELD.includes(o.label))) return false;
  const { tool, what } = requestOf(target);
  if (d.body && what && !FILE_TOOLS.has(tool)) return commandIs(d.body, what);
  return shows(d.above, target);
}

/** The digit that chooses "Yes" in the permission dialog at the bottom of the screen for `target`, or why it can't. */
export function allowKey(lines: readonly string[], target: string | null): AllowKey {
  if (heldByMessage(lines)) return REFUSED_HELD;
  const d = dialogAtBottom(lines);
  // The cursor is always on an option, or in a field: with none seen, the rows read may be other text.
  if (!d || d.inField || !d.options.some((o) => o.focused) || !asksFor(d, target)) return REFUSED;
  const yes = d.options.find((o) => o.label === 'Yes');
  return yes ? { ok: true, key: String(yes.n) } : REFUSED;
}

/**
 * Esc, which declines the permission dialog at the bottom of the screen for `target`, whatever it lists and wherever
 * its cursor is. Without that dialog on screen (answered already, the tool running) an Esc would interrupt Claude
 * instead: refused.
 */
export function denyKey(lines: readonly string[], target: string | null): AllowKey {
  if (heldByMessage(lines)) return REFUSED_HELD;
  const d = dialogAtBottom(lines);
  return !d || !asksFor(d, target) ? REFUSED : { ok: true, key: '\x1b' };
}

interface Size { cols: number; rows: number }

/** At least as wide as this a screen is read: rows its terminal wrapped stay whole. */
const READ_COLS = 300;
/** A rule as wide as the terminal, from the beginning of its row: the one over Claude's prompt may have a name near its end. */
const WIDTH = /^(?:─{20,}(?: \S.*? ─+(?![ ─]))?|▔{20,}|╌{20,})/;

/** What `read` finds on a screen, as atelierd sends it on attach (escape sequences), written into a headless terminal. */
function onScreen<T>(snapshot: string, { cols, rows }: Size, read: (screen: Headless) => T): Promise<T> {
  const screen = new Headless({ cols, rows: Math.max(rows, 100), scrollback: 2000, allowProposedApi: true });
  return new Promise((resolve) => {
    screen.write(snapshot, () => {
      const found = read(screen);
      screen.dispose();
      resolve(found);
    });
  });
}

function rowsOn(screen: Headless): string[] {
  const buf = screen.buffer.active;
  return Array.from({ length: buf.length }, (_, i) => buf.getLine(i)?.translateToString(true) ?? '');
}

/** The rule a row begins with: how many columns it takes (a name may have characters of two), and whether something is right after it. */
function ruleOf(line: IBufferLine): { cols: number; joined: boolean } | null {
  const row = line.translateToString(true), rule = WIDTH.exec(row)?.[0];
  if (!rule) return null;
  let cols = 0;
  for (let read = 0; read < rule.length; cols++) { const cell = line.getCell(cols)!; read += cell.getWidth() === 0 ? 0 : cell.getChars().length || 1; }
  return { cols, joined: row.length > rule.length };
}

/**
 * How wide a screen is to be read. On Windows as its terminal is: from a row that fills it the console goes on to the
 * next with nothing between them, and in a wider one they would be one. Where its size isn't known (no window has shown
 * it yet), Claude Code's rules, as wide as the terminal, tell it: the last one the console went on from, else the last.
 */
async function widthFor(snapshot: string, size: Size | null): Promise<number> {
  const wide = Math.max(size?.cols ?? 0, READ_COLS);
  if (currentPlatform() !== 'win32') return wide;
  if (size?.cols) return size.cols;
  const rules = await onScreen(snapshot, { cols: wide, rows: 0 }, ({ buffer: { active } }) =>
    Array.from({ length: active.length }, (_, i) => ruleOf(active.getLine(i)!)).filter((r) => r !== null));
  return (rules.findLast((r) => r.joined) ?? rules.at(-1))?.cols ?? wide;
}

/** A screen as plain text rows: every row of its active buffer. */
export async function screenLines(snapshot: string, size: Size | null): Promise<string[]> {
  return onScreen(snapshot, { cols: await widthFor(snapshot, size), rows: size?.rows ?? 0 }, rowsOn);
}

/** A screen's rows, which of their text is a hint, their colours, the terminal's width, and how the program wants a paste. */
export interface ScreenView {
  lines: string[];
  /** `lines[i]` with each hint's characters as spaces (dim text, or grey: same indices), and the cursor drawn over one. */
  undimmed: string[];
  /** The colour of each row's last character, as one number (null: no text): where a row's colour changes, another text starts. */
  inks?: (number | null)[];
  /** What is before the cursor, on its row. */
  before?: string;
  cols: number;
  /** The program asked for bracketed paste (`CSI ? 2004 h`): a paste goes between its markers. */
  bracketedPaste: boolean;
}

/** The width a terminal is taken to have when its size is unknown. */
const DEFAULT_COLS = 120;

/**
 * Whether a cell's text is a hint: dim, or in a grey. Claude Code's light themes draw in a grey the placeholders and the
 * suggestions its dark ones draw dim, and every theme the arguments a slash command may take. What someone types has
 * the terminal's own colour, or one that is no grey (a slash command's name).
 */
function isHint(cell: IBufferCell): boolean {
  const color = cell.getFgColor();
  if (cell.isDim() !== 0) return true;
  if (cell.isFgPalette()) return color === 8 || color >= 232;
  // Red, green and blue alike: a multiple of 0x010101, black and white left out.
  return cell.isFgRGB() && color % 0x010101 === 0 && color > 0 && color < 0xffffff;
}

/**
 * One row's text without its hints, and the colour of its last character. A program may draw its cursor as an inverse
 * cell: over a placeholder that is its first letter, and it isn't drawn as a hint itself. An inverse cell alone, with a
 * hint right after it, is that hint's (a blank between them: a placeholder may start with a word of one letter).
 */
function rowOf(line: IBufferLine, scratch: IBufferCell): { bright: string; ink: number | null } {
  let bright = '';
  let ink: number | null = null;
  /** The inverse cell just passed: where it is in `bright`, and the column after it. */
  let cursor: { at: number; length: number; width: number; end: number } | null = null;
  let inverse = false;
  // One cell object is refilled for every column: no allocation per cell.
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x, scratch);
    // A wide character's second cell has width 0 and no text: nothing to add for it.
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || ' ';
    const hint = isHint(cell);
    const wasInverse = inverse;
    inverse = cell.isInverse() !== 0;
    if (chars.trim()) {
      ink = cell.getFgColor();
      if (cursor && hint && x - cursor.end <= 1) bright = bright.slice(0, cursor.at) + ' '.repeat(cursor.width) + bright.slice(cursor.at + cursor.length);
      cursor = inverse && !wasInverse && !hint ? { at: bright.length, length: chars.length, width: cell.getWidth(), end: x + cell.getWidth() } : null;
    }
    bright += hint ? ' '.repeat(cell.getWidth()) : chars;
  }
  return { bright: bright.trimEnd(), ink };
}

/** A screen as `screenLines` reads it, with a second set of rows that leaves out the hints (a placeholder, a suggestion). */
export async function screenView(snapshot: string, size: Size | null): Promise<ScreenView> {
  const read = await widthFor(snapshot, size);
  return onScreen(snapshot, { cols: read, rows: size?.rows ?? 0 }, (screen) => {
    const buf = screen.buffer.active;
    const lines: string[] = [];
    const undimmed: string[] = [];
    const inks: (number | null)[] = [];
    const scratch = buf.getNullCell();
    for (let i = 0; i < buf.length; i++) {
      const line = buf.getLine(i);
      const row = line ? rowOf(line, scratch) : { bright: '', ink: null };
      lines.push(line?.translateToString(true) ?? '');
      undimmed.push(row.bright);
      inks.push(row.ink);
    }
    const before = buf.getLine(buf.baseY + buf.cursorY)?.translateToString(false, 0, buf.cursorX) ?? '';
    return { lines, undimmed, inks, before, cols: size?.cols || (read < READ_COLS ? read : DEFAULT_COLS), bracketedPaste: screen.modes.bracketedPasteMode };
  });
}
