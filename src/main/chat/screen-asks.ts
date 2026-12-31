// What Claude Code asks, as its terminal draws it: which request the dialog in front is, by all that the screen has of it,
// and the option that is an answer to it. A key goes to whatever asks there, so what isn't told apart for certain is no
// request at all. Rows are compared without their blanks, for they wrap anywhere. Pure.
import { DECIDE, type Answer, type Offer } from '@shared/chat/asks';
import { seen } from '@shared/chat/text';
import type { Asked } from '@shared/chat/types';
import { isInside, splitPath } from '@shared/paths';
import { normalize } from '../cpath';
import { askedOf, MAX_ROW, readDialog, titled, type DialogOption, type ScreenDialog } from '../remote/dialog';
import { heldByMessage, type ScreenView } from '../remote/prompt';
import { isSameOffer, type Request, type Shown } from './request';

/** So many rows of a screen, at its bottom, are enough to tell. */
const ROWS = 1000;
export const bottomOf = (v: ScreenView): ScreenView =>
  (v.lines.length <= ROWS ? v : { ...v, lines: v.lines.slice(-ROWS), undimmed: v.undimmed.slice(-ROWS), ...(v.inks ? { inks: v.inks.slice(-ROWS) } : {}) });

/** What is typed in Claude's box has every key; 'stash': there is one that puts it aside. */
export type Held = 'stash' | 'draft' | null;

/** The request in front. */
export interface Front {
  r: Request;
  /** What can be answered to it there; null: nothing, from here. */
  shown: Shown | null;
  /** How many ask there; null: it doesn't say. */
  of: number | null;
  held: Held;
  dialog: ScreenDialog;
  /** Of a form: the question that is open, by its place, or how many there are, when all are answered. */
  page: number;
}

/** An option, by its digit and what it says; `text`: what is written there. */
export interface Choice { n: number; label: string; text?: string }

/**
 * `all`: every request that may be there. `told`: Claude Code tells of each before it draws it, so there is no other. Where
 * it doesn't, all of Claude's own are given, and of agents' only those it did tell of: `known` is how many are known to ask.
 */
export function frontOf(view: ScreenView, all: readonly Request[], told: boolean, known = all.length): Front | null {
  const drawn = drawnOn(view), r = drawn && (drawn.whole || told) ? inFront(drawn, all.filter((x) => x.shown.k === 'permission')) : null;
  if (drawn && r && (told || r.agent === null || (drawn.of !== null && drawn.of <= known))) {
    const { yes, no, words, offers } = choicesOf(drawn, r.cwd);
    const shown: Shown | null = r.shown.k !== 'permission' || yes === null || no === null ? null : { ...r.shown, offers: offers.map((o) => o.offer), ...(words ? {} : { wordless: true }) };
    return { r, shown, of: drawn.of, held: drawn.held, dialog: drawn.dialog, page: 0 };
  }
  return isText(view.lines, view.lines.findLastIndex((l) => FIRST.test(l))) ? null : formOn(view, all) ?? planOn(view, all);
}

/** The option that is this answer to it, on the page that is open; null: there is none. `shown`: what its card showed. */
export function choiceFor({ r, dialog, page }: Front, a: Answer, shown: Shown): Choice | null {
  const labelled = (n: number | null | undefined): Choice | null => { const o = dialog.options.find((x) => x.n === n); return o ? { n: o.n, label: o.label } : null; };
  const written = (n: number | null | undefined, words: string): Choice | null => { const o = labelled(n), text = lineOf(words); return o && text !== '' ? { ...o, text } : null; };
  switch (shown.k) {
    case 'permission': {
      const { yes, no, words, offers } = optionsOf(dialog.options, r.cwd);
      if (a.a === 'once') return labelled(yes);
      if (a.a === 'always') return answers(a, shown) ? labelled(offers.find(({ offer }) => isSameOffer(offer, a.offer))?.n) : null;
      return a.a !== 'no' ? null : lineOf(a.words) === '' ? labelled(no) : words ? written(no, a.words) : null;
    }
    case 'plan': return a.a === 'plan' ? labelled(waysOf(dialog.options)[a.then]) : a.a === 'change' ? written(dialog.options.find((o) => o.field)?.n, a.words) : null;
    case 'question': {
      const asked = shown.questions[page], its = a.a === 'decide' ? [DECIDE] : a.a === 'answers' ? a.answers[page] ?? [] : null;
      if (its === null) return null;
      if (!asked) return labelled(dialog.options.find((o) => o.label === SUBMIT)?.n);
      const [said = ''] = its, at = asked.options.findIndex((o) => o.label === said);
      return its.length !== 1 ? null : at >= 0 ? labelled(at + 1) : written(dialog.options.find((o) => o.field)?.n, said);
    }
  }
}
/** Whether it is an answer to what this card shows, as keys can give it: one option of each question, or words in its place. */
export function answers(a: Answer, shown: Shown): boolean {
  switch (shown.k) {
    case 'permission': return a.a === 'once' || (a.a === 'always' && shown.offers.some((o) => isSameOffer(o, a.offer))) || (a.a === 'no' && !(shown.wordless && lineOf(a.words)));
    case 'plan': return a.a === 'plan' ? (a.then === 'auto' ? shown.auto : shown.then?.includes(a.then) !== false) : a.a === 'change' && lineOf(a.words) !== '';
    case 'question': return a.a === 'decide' || (a.a === 'answers' && a.answers.length === shown.questions.length && a.answers.every((its) => its.length === 1 && lineOf(its[0]!) !== ''));
  }
}

/** Whether anybody asks there, known or not; and the agent that does, by its name. */
export const asksThere = (view: ScreenView): boolean => drawnOn(view) !== null || readDialog(view, null) !== null || isUnnumbered(view.lines);
export const whoAsks = (view: ScreenView): string | null => drawnOn(view)?.who ?? null;

/** As a field of one line takes it. */
const lineOf = (words: string): string => seen(words).replace(/\s+/g, ' ').trim();

// --- A permission's dialog -------------------------------------------------------------------------------------------

/** A permission's dialog, as far as the screen has it. Its texts have no blanks. */
export interface Drawn {
  /** Its title, and what stands below it; null: they are above the screen. */
  title: string | null;
  head: string;
  /** The agent that asks, as its title has it. */
  who: string | null;
  /** How many ask there, this one among them; null: it doesn't say. */
  of: number | null;
  /** What it is about, row by row, blanks and all; `whole`: from its first row on. */
  body: readonly string[];
  whole: boolean;
  /** What it asks, below that. */
  asks: string;
  dialog: ScreenDialog;
  /** It takes a yes for this once and no other, for some of what it is about isn't in it. */
  onceOnly: boolean;
  held: Held;
}

const flat = (s: string): string => seen(s).replace(/\s+/g, '');
/** A dialog's own rules begin where its terminal does: what it is about is further in, whatever that draws. */
const EDGE = /^(?:─{10,}|▔{10,})\s*$/, DASHES = /^╌{10,}\s*$/, FIRST = /^\s*(?:❯\s*)?1\. /, ASKS = /^\s*Do you want to /;
/** The row that is there while a message typed below keeps the keys. */
const HELD = /^\s*Send or clear your message to answer\b/, STASH = /\bctrl\+s to stash\b/i;
/** The row of one with more above the screen. */
const MORE = /^\s*↑ \d+ more lines?\s*$/;
const ONCE_ONLY = /^\s*One-time Yes only\b/i;
/** The options of one that has no numbers for them, its No the first: no key means one of those, whatever is in front. */
const NO = /^\s*(?:❯\s*)?No\s*$/, YES = /^\s*(?:❯\s*)?Yes\s*$/;
const isUnnumbered = (lines: readonly string[]): boolean => lines.some((l, i) => NO.test(l) && YES.test(lines[i + 1] ?? ''));
/** Whether the numbered rows from `first` on are no options, but of what is asked about: a rule of its dialog, or what that asks, is below them. */
const isText = (lines: readonly string[], first: number): boolean => lines.slice(first).some((l) => DASHES.test(l) || ASKS.test(l));

/** The permission's dialog at the bottom of a screen; null: there is none that can be read. */
export function drawnOn(view: ScreenView): Drawn | null {
  const message = heldByMessage(view.lines) ? view.lines.findLastIndex((l) => HELD.test(l)) : -1, all = message < 0 ? view.lines : view.lines.slice(0, message);
  const last = (is: RegExp, before: number) => all.slice(0, Math.max(before, 0)).findLastIndex((l) => is.test(l));
  // Its options, and the rule nearest above them: under what it is about, or its own upper edge when it draws nothing of that.
  const first = last(FIRST, all.length), dashes = last(DASHES, first), edge = last(EDGE, first), rule = Math.max(dashes, edge), about = dashes > edge, ask = last(ASKS, first);
  // What asks nothing is a menu.
  if (rule < 0 || ask < rule || isText(view.lines, first)) return null;
  // From there on it is a dialog as any other, however much of it is above the screen.
  const part = <T>(rows: readonly T[], above: T): T[] => [above, ...rows.slice(rule + 1, all.length)], solid = '─'.repeat(20);
  const dialog = readDialog({ ...view, lines: part(all, solid), undimmed: part(view.undimmed, solid), ...(view.inks ? { inks: part(view.inks, null) } : {}) }, 'permission');
  if (!dialog) return null;
  const over = about ? last(DASHES, rule) : rule, whole = !about || over > last(EDGE, rule);
  if (!whole && !all.slice(first).some((l) => MORE.test(l))) return null;
  const top = whole ? last(EDGE, over + 1) : -1;
  const [title, ...head] = top < 0 ? [] : titled(all, top).slice(top + 1, about ? over : ask).filter((l) => l.trim());
  return {
    title: title === undefined ? null : flat(title), head: flat(head.join('')), who: / · from the (.+?) agent(?: {2}|\s*$)/.exec(title ?? '')?.[1] ?? null,
    of: title === undefined ? null : Number(/ {2}\d+ of (\d+)\s*$/.exec(title)?.[1] ?? 1),
    body: all.slice(whole ? over + 1 : 0, rule), whole, asks: flat(all.slice(ask, first).join('')), dialog,
    onceOnly: all.slice(first).some((l) => ONCE_ONLY.test(l)), held: message < 0 ? null : STASH.test(view.lines[message]!) ? 'stash' : 'draft'
  };
}

// --- What its options do ---------------------------------------------------------------------------------------------

/** The digits that let it go, and refuse it; `words`: something can be said with that. What it offers to allow from now on, in its own words. */
interface Options { yes: number | null; no: number | null; words: boolean; offers: readonly { n: number; offer: Offer }[] }

/** Leave for a place; and for what else, in words. */
interface Leave { words?: string; place?: string | undefined; edits?: true }
/**
 * What it says of what isn't asked about any more, and where it is kept. The words of a command go on to the end, or to the
 * folder after them. Leave for a place is never written down, though it says "from this project".
 */
const OFFERS: readonly (readonly [RegExp, Offer['kept'], (what: string) => Leave])[] = [
  [/^Yes, and don't ask again for: (.+)$/, 'local', (words) => ({ words })],
  [/^Yes, and don't ask again for (.+) commands in (?:~|\/|[A-Za-z]:[\\/])/, 'local', (words) => ({ words })],
  [/^Yes, and don't ask again for (this tool) in this project$/, 'local', (words) => ({ words })],
  [/^Yes, and don't ask again for (\S+\.\S+|localhost)$/, 'local', (site) => ({ words: `fetching from ${site}` })],
  [/^Yes, and don't ask again for (?:Bash|PowerShell)\((.+)\)$/, 'local', (words) => ({ words })],
  [/^Yes, and always allow access to (.+) from this project$/, null, (place) => ({ place })],
  [/^Yes, allow reading from (.+) (?:during this session|from this project)$/, null, (from) => ({ words: `reading from ${from}` })],
  [/^Yes, and switch to accept edits \(auto-approve file edits and common file commands\) for this session(?:; Yes, and always allow access to (.+) for this session)?$/, null, (place) => ({ place, edits: true })]
];

/** `cwd`: where Claude is, and has access already. */
function optionsOf(all: readonly DialogOption[], cwd: string | null): Options {
  const no = all.find((o) => o.label === 'No' || /^No, and tell Claude what to do differently(?: \(esc\))?$/.test(o.label));
  const offers = all.flatMap(({ n, label }) => {
    // One that is cut says less than it does.
    if (label.length >= MAX_ROW) return [];
    const said = label.replace(/’/g, '\'').replace(/ \([a-z]+(?:\+[a-z]+)*\)$/, '');
    for (const [is, kept, leave] of OFFERS) {
      const m = is.exec(said);
      if (!m) continue;
      const { words = '', place: written, edits } = leave(m[1]!), place = written === undefined ? null : normalize(written), to = place === null || (cwd !== null && isInside(cwd, place)) ? words : `access to ${place}`;
      return to || edits ? [{ n, offer: { words: to, kept, ...(edits ? { edits } : {}) } }] : [];
    }
    return [];
  });
  return { yes: all.find((o) => o.label === 'Yes')?.n ?? null, no: no?.n ?? null, words: no?.amend === true, offers };
}
/** Those that it takes. While a message below has the keys it doesn't say whether its No takes words: a plain one always does. */
function choicesOf({ dialog, onceOnly, held }: Drawn, cwd: string | null): Options {
  const all = optionsOf(dialog.options, cwd);
  return { ...all, ...(held ? { words: dialog.options.some((o) => o.label === 'No') } : {}), ...(onceOnly ? { offers: [] } : {}) };
}

// --- Which request it is ---------------------------------------------------------------------------------------------

/** Signs that aren't drawn, or not as what they are: with one in it a request may look like another. */
const ODD = /(?![\t\n\u200d\ufe0e\ufe0f])[\p{Cc}\p{Default_Ignorable_Code_Point}\p{Surrogate}\ufff9-\ufffb]/u;
/** What a dialog's own rules are made of: a row that is drawn further to the left than Claude Code thinks may look like one. */
const RULED = /[─▔╌]{10}/;
/** What is made of a request once, however often it is looked for: it may be very long. */
function once<T>(of: (r: Request) => T): (r: Request) => T {
  const all = new WeakMap<Request, { is: T }>();
  return (r) => { const its = all.get(r) ?? { is: of(r) }; all.set(r, its); return its.is; };
}
const has = (sign: RegExp) => once((r) => { let its = false; JSON.stringify(r.input, (k, v: unknown) => { its ||= sign.test(k) || (typeof v === 'string' && sign.test(v)); return v; }); return its; });
const isOdd = has(ODD), isRuled = has(RULED);

/** What letting it go would do, whatever Claude says it is for. */
const does = once(({ agent, tool, shown }) => JSON.stringify([agent?.name, tool, shown.k === 'permission' ? [shown.what, shown.more] : shown]));

/**
 * The one of these that is in front, the oldest of those that are the same; null: none of them, or it might be more than one.
 * All that ask there are to be given: it is told by there being no other that it could be.
 */
export function inFront(d: Drawn, all: readonly Request[]): Request | null {
  const its = all.filter((r) => isFrom(d, r) && (isOdd(r) || isAbout(d, r))), [first] = its;
  return first && !its.some(isOdd) && !its.slice(1).some((r) => does(r) !== does(first)) && !all.some((r) => isRuled(r) && !its.includes(r)) ? first : null;
}

const isFrom = ({ title }: Drawn, { agent }: Request): boolean => title === null || (agent === null ? !title.includes('·fromthe') : title.includes(`·fromthe${flat(agent.name)}agent`));

/** Of one that goes on above the screen, so many signs at least have to be there. */
const LEAST = 20;

/** Its texts as they are compared: a command's with one blank where it has any, the others without; a file's by its lines. */
interface Texts { command: string; asks: string; old: string; now: string; lines: readonly string[]; content: string; given: readonly (readonly string[])[] }
const NO_TEXTS: Texts = { command: '', asks: '', old: '', now: '', lines: [], content: '', given: [] };
const textsOf = once(({ tool, input }) => ({ ...NO_TEXTS, ...textsBy(tool, input) }));
function textsBy(tool: string, input: Request['input']): Partial<Texts> {
  const str = (key: string): string => { const v = input[key]; return typeof v === 'string' ? v : ''; };
  switch (tool) {
    case 'Bash': case 'PowerShell': case 'Monitor': return { command: spaced(str('command')).trim() };
    case 'WebFetch': return { asks: flat(`url: ${str('url')} prompt: ${str('prompt')}`) };
    case 'WebSearch': return { asks: flat(`Web Search("${str('query')}")`) };
    case 'Edit': return { old: flat(str('old_string')), now: flat(str('new_string')) };
    case 'Write': return { lines: linesOf(str('content')), content: numbered(str('content')) };
    default: return { given: Object.entries(input).map(([k, v]) => [`${nameOf(k)}:${literal(v)}`, ...(typeof v === 'string' ? [`${nameOf(k)}:${v}`] : [])].map(flat)) };
  }
}

/** Whether what it shows is what this one is about, all of it that is on the screen. */
function isAbout(d: Drawn, r: Request): boolean {
  const { tool, input } = r;
  const { whole, title, head, asks } = d, text = flat(d.body.join('')), unbarred = flat(d.body.map((l) => l.replace(/^\s*│ ?/, '')).join(''));
  const str = (key: string): string | null => { const v = input[key]; return typeof v === 'string' ? v : null; };
  const is = (shown: string, all: string) => (whole ? shown === all : shown.length >= LEAST && all.endsWith(shown));
  const path = str('file_path') ?? str('notebook_path');
  switch (tool) {
    case 'Bash': case 'PowerShell': case 'Monitor': return (whole || unbarred.length >= LEAST) && isTyped(d.body, textsOf(r).command, whole);
    case 'Read': {
      const [, shown, part] = /^Read\((.+?)(·(?:lines|pages).*)?\)$/.exec(text) ?? [];
      return whole && path !== null && shown !== undefined && isPath(shown, path) && (part !== undefined) === ['offset', 'limit', 'pages'].some((k) => k in input);
    }
    case 'WebFetch': case 'WebSearch': return is(unbarred, textsOf(r).asks);
    case 'Edit': case 'Write': case 'NotebookEdit': {
      const [, verb, name] = /^Doyouwantto(makethiseditto|create|overwrite|insertthiscellinto|deletethiscellfrom)(.+)\?$/.exec(asks) ?? [];
      if (path === null || name !== flat(splitPath(path).at(-1)!)) return false;
      if (tool === 'NotebookEdit') return isCell(d, verb!, path, input);
      if (title !== null && !isPath(head, path)) return false;
      const { old, now, content, lines } = textsOf(r);
      if (tool === 'Edit') return verb === 'makethiseditto' && isChange(d, old, now, input.replace_all === true);
      return verb === 'create' ? is(text, content) : verb === 'overwrite' && isWritten(d, lines);
    }
    case 'AskUserQuestion': case 'ExitPlanMode': return false;
  }
  const service = /^mcp__(.+?)__./.exec(tool)?.[1], letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (title !== null && (service === undefined ? head.includes('(MCP)') : !head.includes('(MCP)') || !letters(head).includes(letters(service)))) return false;
  return reads(unbarred, textsOf(r).given, whole);
}

const spaced = (s: string): string => seen(s).replace(/\s+/g, ' ');
/**
 * Whether rows are this text, or not `whole` its end, blank for blank. It goes on in the next row at a blank, which is there
 * then, or in the middle of a word; a line's end, and a blank at the end of a row, isn't drawn.
 */
function isTyped(rows: readonly string[], text: string, whole: boolean): boolean {
  const all = rows.map((l) => spaced(l.replace(/^\s*│ ?|^ /, '')).trimEnd()).filter(Boolean);
  if (whole && all.length > 0) all[0] = all[0]!.trimStart();
  let to = text.length;
  for (const row of all.reverse()) {
    if (text[to - 1] === ' ' && to < text.length) to--;
    if (!text.endsWith(row, to)) return false;
    to -= row.length;
  }
  return !whole || to === 0;
}

/** A path as a dialog has it: from the project's folder, from one above it, from the person's, or all of it. */
function isPath(shown: string, path: string): boolean {
  const slashed = (s: string) => flat(s).replace(/\\/g, '/'), rest = slashed(shown).replace(/^(?:~\/|(?:\.\.?\/)+)/, ''), all = slashed(path);
  return rest !== '' && (all === rest || all.endsWith(rest.startsWith('/') ? rest : `/${rest}`));
}

const nameOf = (key: string): string => (/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key));
function literal(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(literal).join(',')}]`;
  return typeof v === 'object' && v !== null ? `{${Object.entries(v).map(([k, x]) => `${nameOf(k)}:${literal(x)}`).join(',')}}` : JSON.stringify(v);
}
/** Whether a text is these one after the other, each in one of the ways it may be written; or, not `whole`, the end of that. */
function reads(text: string, parts: readonly (readonly string[])[], whole: boolean, least = whole ? 0 : LEAST): boolean {
  if (parts.length === 0) return text === '' && least <= 0;
  if (text === '' && !whole) return least <= 0;
  const rest = parts.slice(0, -1);
  return parts.at(-1)!.some((way) => (text.endsWith(way) ? reads(text.slice(0, text.length - way.length), rest, whole, least - way.length) : !whole && text.length >= least && way.endsWith(text)));
}

// --- What is done to a file ------------------------------------------------------------------------------------------

const linesOf = (content: string): string[] => content.replace(/\n$/, '').split('\n').map(flat);
/** A new file, or a new cell: every line after its number. */
const numbered = (content: string): string => (content === '' ? '1(Nocontent)' : linesOf(content).map((l, i) => `${i + 1}${l}`).join(''));

/** A line of a change, its rows put together: one of what was there, of what will be, or of both (' '). `n`: its number; null: it begins above the screen. */
interface Line { sign: string; n: number | null; text: string }

/** The changes that are drawn, each with the lines around it and as much room for its numbers as they take; null: they are drawn some other way. */
function changesOf(body: readonly string[]): Line[][] | null {
  const all: string[][] = [[]];
  for (const row of body) {
    // Before 2.1.339 what it says of them is within the same rules.
    if (row.startsWith('The diff doesn\'t show all ')) break;
    if (/^ ?\.\.\.\s*$/.test(row)) all.push([]); else all.at(-1)!.push(row);
  }
  const its = all.map(linesIn);
  return its.includes(null) ? null : its as Line[][];
}
function linesIn(rows: readonly string[]): Line[] | null {
  const at = rows.map((l) => /^ *\d+ [-+ ]/.exec(l)?.[0].length).find((n) => n !== undefined), lines: Line[] = [];
  if (at === undefined) return null;
  for (const row of rows) {
    if (row.trim() === '' || row.trim() === '\\ No newline at end of file') continue;
    const n = row.slice(0, at - 1).trim(), sign = row[at - 1] ?? ' ', text = flat(row.slice(at)), above = lines.at(-1);
    if (!/^\d*$/.test(n) || !'+- '.includes(sign)) return null;
    if (n === '' && above?.sign === sign) above.text += text; else lines.push({ sign, n: n === '' ? null : Number(n), text });
  }
  return lines;
}

/** A file written again: the lines it will have are these ones. The others are as they are there. */
function isWritten({ body, whole }: Drawn, all: readonly string[]): boolean {
  const its = changesOf(body)?.flat().filter((l) => l.sign !== '-' && l.n !== null) ?? [];
  return its.length > 0 && (whole || its.map((l) => l.text).join('').length >= LEAST) && its.every((l) => all[l.n! - 1] === l.text);
}

function isCell(d: Drawn, verb: string, path: string, { edit_mode: mode = 'replace', cell_id: cell, new_source: source }: Request['input']): boolean {
  const [, shown, which] = /^(.*?)(?:Replacecellcontents|Insertnewcell|Deletecell)(.*)$/.exec(d.head) ?? [], text = typeof source === 'string' ? source : '';
  if (d.title !== null && !(shown !== undefined && isPath(shown, path) && (typeof cell !== 'string' || which!.startsWith(`forcell${flat(cell)}`)))) return false;
  if (mode === 'delete') return verb === 'deletethiscellfrom' && d.title !== null && typeof cell === 'string';
  if (mode === 'insert') return verb === 'insertthiscellinto' && d.whole && flat(d.body.join('')) === numbered(text);
  return verb === 'makethiseditto' && isWritten(d, linesOf(text));
}

const starts = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);
const ends = (a: string, b: string): boolean => a.endsWith(b) || b.endsWith(a);
function alike(a: string, b: string, from: 'start' | 'end'): number {
  const most = Math.min(a.length, b.length);
  for (let n = 0; n < most; n++) if (from === 'start' ? a[n] !== b[n] : a[a.length - 1 - n] !== b[b.length - 1 - n]) return n;
  return most;
}

/**
 * Whether the change that is drawn is `now` in place of `old`. Drawn are the lines that differ and a few around them, so of
 * what is asked for there may be more on either side, that stays as it is.
 */
function isChange({ body, whole }: Drawn, old: string, now: string, everywhere: boolean): boolean {
  const all = changesOf(body)?.map((lines) => ({ was: textOf(lines, '-'), will: textOf(lines, '+') }));
  if (!all) return false;
  if (everywhere) return whole && old !== '' && all.every(({ was, will }) => was.split(old).join(now) === will);
  if (all.length > 1) return whole && isEvery(all, old, now);
  const [{ was, will }] = all as [typeof all[number]], before = alike(old, now, 'start'), after = alike(old.slice(before), now.slice(before), 'end');
  const kept = old.slice(old.length - after), from = old.slice(before, old.length - after), to = now.slice(before, now.length - after), first = old.slice(0, before), same = alike(was, will, 'end');
  // `n`: how much of what is drawn comes after the change.
  for (let n = 0; n <= same; n++) {
    const w = was.slice(0, was.length - n), i = will.slice(0, will.length - n);
    if (!starts(was.slice(was.length - n), kept)) continue;
    if (whole) {
      if (w.endsWith(from) && i.endsWith(to) && w.slice(0, w.length - from.length) === i.slice(0, i.length - to.length) && ends(w.slice(0, w.length - from.length), first)) return true;
    } else if (w.length + i.length >= LEAST && ends(w, first + from) && ends(i, first + to) && ends(w.slice(0, Math.max(w.length - from.length, 0)), i.slice(0, Math.max(i.length - to.length, 0)))) return true;
  }
  return false;
}
const textOf = (lines: readonly Line[], sign: string): string => lines.filter((l) => l.sign === sign || l.sign === ' ').map((l) => l.text).join('');

/** The same for one drawn in more than one place: each is made in `old`, in turn, and what comes out is `now`. */
function isEvery(all: readonly { was: string; will: string }[], old: string, now: string): boolean {
  // What is drawn before its first line, and behind its last one.
  const { was: first } = all[0]!, { was: last } = all.at(-1)!;
  let before = 0, after = last.length;
  if (!old.includes(first)) while (!old.startsWith(first.slice(before))) before++;
  if (!old.includes(last)) while (!old.endsWith(last.slice(0, after))) after--;
  const around = (s: string) => first.slice(0, before) + s + (after < last.length ? last.slice(after) : ''), there = around(old);
  let made = '', to = 0;
  for (const { was, will } of all) {
    const at = there.indexOf(was, to);
    if (at < 0) return false;
    made += there.slice(to, at) + will;
    to = at + was.length;
  }
  return made + there.slice(to) === around(now);
}

// --- A form, and a plan ----------------------------------------------------------------------------------------------

const SUBMIT = 'Submit answers';

/** The form in front, and the question that is open in it: told by what it asks, and by every option. */
function formOn(view: ScreenView, all: readonly Request[]): Front | null {
  const dialog = readDialog(view, 'question');
  if (!dialog) return null;
  const rows = askedOf(dialog.rows), its = all.flatMap((r) => {
    if (r.shown.k !== 'question') return [];
    const { questions } = r.shown, open = questions.flatMap((q, i) => (isAsked(dialog, rows, q) ? [i] : []));
    if (open.length > 0) return open.map((page) => ({ r, page }));
    return dialog.options[0]?.label === SUBMIT && questions.length > 1 ? [{ r, page: questions.length }] : [];
  });
  if (its.length !== 1) return null;
  const { r, page } = its[0]!, { shown } = r;
  // From its first question on, with nothing answered yet, one option each.
  const plain = shown.k === 'question' && page === 0 && !shown.questions.some((q) => q.several) && dialog.options.some((o) => o.field && FIELD.test(o.label));
  return { r, shown: plain ? shown : null, of: null, held: null, dialog, page };
}
/** Of an option of one's own, before anything is written in it. */
const FIELD = /^Type something(?: else|\.)$/;
const isAsked = ({ options }: ScreenDialog, rows: readonly string[], q: Asked): boolean =>
  flat(rows.join('')) === flat(q.question) && options.length > q.options.length && q.options.every((o, i) => flat(options[i]!.label.replace(/^\[(?: |✔)\] /, '')) === flat(o.label));

/** Of a plan's options, those that approve it, by what Claude goes on in. */
const waysOf = (all: readonly DialogOption[]): Partial<Record<'acceptEdits' | 'default' | 'auto', number>> => Object.fromEntries(all.flatMap(({ n, label }) => {
  const to = /^Yes, and use auto mode$/.test(label) ? 'auto' : /^Yes, (?:and )?auto-accept edits$/.test(label) ? 'acceptEdits' : /^Yes, manually approve edits$/.test(label) ? 'default' : null;
  return to ? [[to, n]] : [];
}));

/** A plan in front: of its own there is no more than one, and its dialog says nothing of it that others don't. */
function planOn(view: ScreenView, all: readonly Request[]): Front | null {
  const dialog = readDialog(view, 'plan'), [r, more] = all.filter((x) => x.shown.k === 'plan');
  if (!dialog || !r || more || r.shown.k !== 'plan') return null;
  const { auto, acceptEdits, default: asks } = waysOf(dialog.options), then = [...(acceptEdits ? ['acceptEdits' as const] : []), ...(asks ? ['default' as const] : [])];
  const shown: Shown | null = dialog.options.some((o) => o.field && PLAN_FIELD.test(o.label)) && (auto || then.length > 0) ? { ...r.shown, auto: auto !== undefined, then } : null;
  return { r, shown, of: null, held: null, dialog, page: 0 };
}
const PLAN_FIELD = /^Tell Claude what to change$/;
