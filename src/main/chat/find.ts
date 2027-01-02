// A search through a whole conversation, however long: what its rows say, as the page shows them, the newest first. A file
// is gone through from its end back, half a megabyte at a time. A quick look at a line as it is written tells whether it may
// say it; only one that may is read, with the lines its row is made of, and the row looked in with the same eyes as the
// page's own (src/renderer/chat/find). It stops whenever it is asked to and goes on from there: nobody waits for all of it.
import { MOST_HITS, type ChatSearch, type Found, type FoundRow } from '@shared/chat/find';
import { ChatModel, opensTurn } from '@shared/chat/model';
import type { ChatItem } from '@shared/chat/types';
import { atOnce } from '../../renderer/chat/bits';
import { bare, looked, patternOf, type Looked } from '../../renderer/chat/find/match';
import { hitsIn, isCut, partsOf, printed, promptParts, withWhole, worth, type Shown } from '../../renderer/chat/find/parts';
import { openNoFollow } from '../transcript-lines';
import type { ChatFile } from './file';
import { linesBack, MB, parsed, type Line } from './lines';

/** How long an answer may take once there is something to say, and at the most: whoever else asks waits as long. */
export const SOON_MS = 12, LATE_MS = 24;
/** As much as is looked through before asking what time it is. */
export const PIECE = MB / 2;
/** Lines that only have to do with each other through something nobody wrote are read together no further than this. */
export const FAR = 16 * MB;
/** Nearly always a line says who wrote it in as much of it as this. */
const HEAD = 1000;
/** Calls told in other places than their own lines too, some of them much later: a list of tasks, an agent's report. */
const TOLD_LATER = /^(?:Agent|Task|TaskCreate|TaskUpdate|TaskList|TodoWrite|SendMessage)$/;
const isLater = (i: ChatItem) => i.k === 'agent' || i.k === 'todos' || (i.k === 'tool' && i.what.t === 'message') || (i.k === 'note' && i.note.t === 'background');
/** What these give Claude isn't on the page, unless it went wrong. */
const SILENT = /^(?:Read|Grep|Glob|LS|NotebookRead)$/;
export const WRONG = Buffer.from('"is_error":true');
/** What else the row of one of these says is the same whatever it gave, unless it went wrong. */
const PLAIN = /^(?:Read|Grep|Glob|LS|NotebookRead|Bash|PowerShell|mcp__.*)$/;
/** These have text with marks among its letters, or words in more than one place that make one line of the page. */
const ASKS = /^(?:ExitPlanMode|AskUserQuestion)$/;
const NOTICE = Buffer.from('<task-notification>');
/** The codes of a terminal, and its colors, as a line has them. */
const CODES = '\\u001b[', COLORS = /\\u001b\[[\d;:]*m/g;

type Call = { id: string; name: string };
/** What a line of the transcript says, and where. */
interface Told { pos: number; value: unknown }
/** A line on its way. `calls`: the ones it makes; `gave`: those it has the results of. `work`: it is Claude's, or a result. `value`: once it was read. */
export interface Seen extends Line { calls: Call[]; gave: string[]; work: boolean; value?: unknown }
/** By row: of a line written twice the first one counts, and that is come to last. */
type Rows = Map<string, FoundRow>;
/**
 * A file on its way through the search: everything after `at` was looked through. `from`: where a window's own turns begin.
 * `later`: the lines of the rows told in other places too; `last`: those rows, once all of the file was looked through.
 */
interface Here { path: string; turns: { id: string; pos: number; gone: boolean }[]; from: number; at: number; later: Map<number, Told>; last: { found: Rows; work: Generator<void> } | null }

const inOrder = (found: Rows): FoundRow[] => [...found.values()].sort((a, b) => b.at - a.at);

export const valueOf = (l: Seen): unknown => ('value' in l ? l.value : (l.value = parsed(l.bytes)));
type Block = { type?: unknown; id?: unknown; name?: unknown; tool_use_id?: unknown };
/** The blocks of its message. */
function blocksOf(l: Seen): Block[] {
  const content = (valueOf(l) as { message?: { content?: unknown } } | null | undefined)?.message?.content;
  return Array.isArray(content) ? content.filter((b) => typeof b === 'object' && b !== null) as Block[] : [];
}
const RESULT = /"type":"tool_result"|"tool_use_id":"/, CLAUDE = /"type":"(?:message|assistant)"/;
const RESULT_OF = '"tool_use_id":"', CALL = /"type":"tool_use"(?:,"id":"([^"]+)","name":"([^"]+)")?/g;
/** Whose a line is and which calls it is about, read out of it only when it doesn't say so as nearly all of them do. */
export function seen({ pos, bytes }: Line): Seen {
  const l: Seen = { pos, bytes, calls: [], gave: [], work: true };
  let s = bytes.toString('latin1', 0, HEAD);
  if (bytes.length > HEAD && !RESULT.test(s) && !CLAUDE.test(s)) s = bytes.toString('latin1');
  if (RESULT.test(s)) {
    const at = bytes.indexOf(RESULT_OF), from = at + RESULT_OF.length;
    if (at >= 0 && bytes.indexOf(RESULT_OF, from) < 0) l.gave = [bytes.toString('latin1', from, bytes.indexOf('"', from))];
    else l.gave = blocksOf(l).flatMap((b) => (typeof b.tool_use_id === 'string' ? [b.tool_use_id] : []));
  } else if (CLAUDE.test(s)) {
    const calls = bytes.includes('"type":"tool_use"') ? [...bytes.toString('latin1').matchAll(CALL)] : [];
    l.calls = calls.every((m) => m[1] !== undefined) ? calls.map((m) => ({ id: m[1]!, name: m[2]! }))
      : blocksOf(l).flatMap((b) => (b.type === 'tool_use' && typeof b.id === 'string' ? [{ id: b.id, name: String(b.name) }] : []));
  } else l.work = false;
  return l;
}

/** Every text in a line's value, but what only Claude Code reads. */
function* texts(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const v of value) yield* texts(v);
  else if (typeof value === 'object' && value !== null) for (const [k, v] of Object.entries(value)) if (k !== 'signature' && k !== 'data') yield* texts(v);
}

/**
 * What is looked for in pieces that are written in a line as they are on the page: letters and figures that follow each
 * other; signs, when there is nothing else.
 */
const piecesOf = (words: string): string[] => bare(words).match(/[\p{L}\p{N}]+/gu) ?? words.match(/[^\s\0"“”„\\/]+/g) ?? [];
/** What a line begins with, and what it ends with: whose message it is; the folder, the version. */
const SAYS = '"content":[', FIRST = /^(?:[{,]|"\w+":(?:"[^"]*"|\w+|\{))*$/, LAST = /^(?:,"\w+":(?:"[^"]*"|\w+))+\}$/;
/** What can be between two of them there: anything but letters, and what stands for the end of a line or a color. */
const BETWEEN = '(?:\\\\(?:u[0-9a-f]{4}(?:\\[[\\d;:]*m)?|[^u])|[^\\p{L}\\p{N}\\\\])+';
/** Of what a tool gave only the values are on the page, never what each is called. */
const NO_NAME = '(?!\\w*":)';
/** An edited file as it was before: nobody sees it. */
const WAS = '"originalFile":"';
function withoutWas(s: string): string {
  const at = s.indexOf(WAS), from = at + WAS.length;
  for (let end = at < 0 ? -1 : s.indexOf('"', from); end >= 0; end = s.indexOf('"', end + 1)) {
    let back = end;
    while (s[back - 1] === '\\') back--;
    if ((end - back) % 2 === 0) return s.slice(0, at) + s.slice(end + 1);
  }
  return s;
}

/** How many of these, the newest first, are read together: what a call gave with the call, a command with what it printed. */
export function together(lines: readonly Seen[]): number {
  const waits = new Set<string>();
  let n = 0;
  for (const [i, l] of lines.entries()) {
    for (const id of l.gave) waits.add(id);
    if (l.gave.length > 0) continue;
    for (const { id } of l.calls) waits.delete(id);
    if (waits.size === 0 && (l.work || opensTurn(valueOf(l)))) n = i + 1;
  }
  return n;
}

export class Search {
  private readonly looked: Looked | null;
  /** For a quick look: the longest piece of it, then all of them one after the other, in a call or in what one gave. */
  private readonly word: Looked | null;
  private readonly inCall: RegExp;
  private readonly inResult: RegExp;
  /** Whether a text of Claude's may say it; whether another may say the longest piece. */
  private readonly may: (md: string) => boolean;
  private readonly mayWord: (text: string) => boolean;
  private readonly cut: ReadonlySet<string>;
  /** How many more are counted. */
  private left = MOST_HITS;
  /** The file it is at, the last one first; and how far in it. */
  private file: number;
  private here: Here | null = null;
  /** The turn a window's own begin with, until it is come to. */
  private before: string | null;
  /** Where the turn is whose place was asked for. */
  private place: number | undefined;

  constructor(private readonly files: readonly ChatFile[], private readonly o: Omit<ChatSearch, 'id'> & { chunk?: number }) {
    this.looked = looked(o.words);
    const pieces = piecesOf(o.words);
    this.word = looked(pieces.reduce((a, b) => (b.length > a.length ? b : a), ''));
    const all = pieces.map(patternOf).join(BETWEEN);
    this.inCall = new RegExp(all, 'iu');
    this.inResult = new RegExp(all + NO_NAME, 'iu');
    this.may = this.looked ? worth(this.looked) : () => false;
    this.mayWord = this.word ? worth(this.word) : () => true;
    this.cut = new Set(o.cut);
    this.before = o.before ?? null;
    this.file = this.looked ? files.length - 1 : -1;
  }

  /** What there is further back, as much of it as is found in a moment. */
  async more(): Promise<Found> {
    const rows: FoundRow[] = [], start = performance.now(), told = (is: Omit<Found, 'rows'>): Found => ({ rows, ...is, ...(this.place === undefined ? {} : { place: this.place }) });
    while (this.file >= 0 && this.left > 0) {
      const here = this.here ??= await this.begin(this.files[this.file]!);
      if ((!here.last && await this.goOn(here, rows, start)) || this.finish(here, rows, start)) return told({ done: false });
      this.file--;
      this.here = null;
    }
    return told({ done: true, ...(this.left <= 0 ? { more: true } : {}) });
  }

  private async begin(file: ChatFile): Promise<Here> {
    const { before } = this, { turns, from, end } = await file.outline(before);
    if (from !== null) this.before = null;
    const placed = this.o.place === undefined ? undefined : turns.findLast((t) => t.id === this.o.place);
    if (placed) this.place = this.at(placed.pos);
    // A file later than the one with that turn is all theirs.
    return { path: file.path, turns, from: before === null ? Infinity : from ?? 0, at: end, later: new Map(), last: null };
  }

  /** From where it is towards the beginning of a file; true: it stopped before, for another time. */
  private async goOn(here: Here, rows: FoundRow[], start: number): Promise<boolean> {
    const fh = await openNoFollow(here.path);
    try {
      const some: Seen[] = [];
      const size = this.o.chunk ?? PIECE;
      for await (const lines of linesBack(fh, here.at, size, 0, size)) {
        for (const l of lines) some.push(seen(l));
        const n = together(some) || (some[0]!.pos - some.at(-1)!.pos > FAR ? some.length : 0);
        if (n === 0) continue;
        here.at = some[n - 1]!.pos;
        this.look(some.splice(0, n), here, rows);
        const ms = performance.now() - start;
        if (this.left <= 0) return false;
        if (ms > LATE_MS || (ms > SOON_MS && rows.length > 0)) return true;
      }
      here.at = 0;
      this.look(some, here, rows);
      return false;
    } finally { await fh.close(); }
  }

  /** Lines that go together, the newest first. */
  private look(lines: readonly Seen[], here: Here, rows: FoundRow[]): void {
    const gave = new Map<string, Seen>(), others: Seen[] = [], found: Rows = new Map(), later = (l: Seen) => here.later.set(l.pos, { pos: l.pos, value: valueOf(l) });
    for (const l of lines) {
      if (l.gave.length > 0) for (const id of l.gave) gave.set(id, l);
      else if (!l.work) others.push(l);
      else if (l.calls.length === 0) { if (this.says(l, this.may)) this.count([l], here, found); }
      else {
        const results = [...new Set(l.calls.flatMap(({ id }) => gave.get(id) ?? []))];
        if (l.calls.some((c) => TOLD_LATER.test(c.name))) [l, ...results].forEach(later);
        this.call(l, results, here, found);
      }
    }
    for (const l of others) if (l.bytes.includes(NOTICE)) later(l);
    // A command and what it printed are lines of their own, and nothing says that they belong together but their order.
    if (others.some((l) => this.says(l, this.mayWord))) this.count(others.reverse(), here, found);
    rows.push(...inOrder(found));
  }

  /** The rows of a call, if it or what it gave may say it. */
  private call(call: Seen, results: readonly Seen[], here: Here, found: Rows): void {
    const are = (kind: RegExp) => call.calls.every((c) => kind.test(c.name)), wrong = (r: Seen) => r.bytes.includes(WRONG);
    if (call.calls.some((c) => ASKS.test(c.name))) { if ([call, ...results].some((l) => this.says(l, this.mayWord))) this.count([call, ...results], here, found); return; }
    const say = results.filter((r) => (!are(SILENT) || wrong(r)) && this.isIn(r));
    if (say.length === 0 && !this.isIn(call)) return;
    // What nobody would find anything in isn't read: it is nearly all there is.
    this.count([call, ...are(PLAIN) ? results.filter((r) => say.includes(r) || wrong(r)) : results], here, found, say.length > 0);
  }

  /** A look at a line as it is written: false only when nothing it is read as says it. */
  private isIn(l: Seen): boolean {
    if (!this.word) return true;
    // Without what is on every line.
    const { bytes } = l, t = bytes.toString('utf8'), from = t.indexOf(SAYS), to = t.lastIndexOf(',"cwd":"');
    const s = t.slice(from >= 0 && FIRST.test(t.slice(0, from)) ? from : 0, to > from && LAST.test(t.slice(to)) ? to : undefined);
    const all = l.gave.length > 0 ? this.inResult : this.inCall, is = (t: string) => this.word!.is(t) && all.test(t);
    if (is(s)) return !s.includes(WAS) || is(withoutWas(s));
    if (!bytes.includes(CODES)) return false;
    const plain = s.replace(COLORS, '');
    // Written in pieces by something that goes back and forth on the screen, or it isn't there.
    return is(plain) || (plain.includes(CODES) && this.says(l, (t) => is(printed(t))));
  }

  private says(l: Seen, may: (text: string) => boolean): boolean {
    const value = valueOf(l);
    if (value === undefined) return false;
    for (const t of texts(value)) if (may(t)) return true;
    return false;
  }

  /**
   * The rows told in other places too: only now is everything that is said of them known. It may be nearly all there is in
   * a file, and is read a bit at a time; true: not all of it yet.
   */
  private finish(here: Here, rows: FoundRow[], start: number): boolean {
    if (here.later.size === 0 || this.left <= 0) return false;
    if (!here.last) {
      // Where each turn begins, or a list of tasks would be one for all of them.
      const begins = here.turns.map(({ id: uuid, pos }) => ({ pos, value: { type: 'user', uuid, message: { role: 'user', content: 'x' } } })), found: Rows = new Map();
      here.last = { found, work: this.counting([...here.later.values(), ...begins].sort((a, b) => a.pos - b.pos), here, found, true) };
    }
    while (!here.last.work.next().done) if (performance.now() - start > SOON_MS) return true;
    rows.push(...inOrder(here.last.found));
    return false;
  }

  private *reading(lines: readonly (Seen | Told)[], whole = false): Generator<void, ChatModel> {
    const model = new ChatModel({ ...this.files[this.file]!.who, whole });
    for (const l of lines) { model.push('bytes' in l ? valueOf(l) : l.value, l.pos); yield; }
    // What has no result won't have one.
    model.over();
    return model;
  }

  private count(lines: readonly Seen[], here: Here, found: Rows, all = true): void { atOnce(this.counting(lines, here, found, false, all)); }

  /** The rows some lines make, the last ones first. `later`: those told in other places too, or the others. `all`: what a row has only a part of may say it. */
  private *counting(lines: readonly (Seen | Told)[], here: Here, found: Rows, later: boolean, all = true): Generator<void> {
    const model = yield* this.reading(lines);
    for (const t of model.turns.toReversed()) {
      yield;
      const places = t.items.map((i) => model.placesOf(i.id)[0]!);
      for (let n = t.items.length - 1; n >= 0; n--) {
        const item = t.items[n]!, pos = places[n]!;
        if (isLater(item) !== later || (pos >= here.from && !this.cut.has(item.id))) continue;
        // The page can be asked for all of it.
        const whole = all && isCut(item) ? (yield* this.reading(lines, true)).turns.flatMap((x) => x.items).find((i) => i.id === item.id) : undefined;
        this.add(here, found, item.id, pos, n - places.indexOf(pos), partsOf(whole ? withWhole(item, whole) : item, this.may));
      }
      const pos = later ? null : model.placeOf(t.id) ?? (t.id.startsWith('@') ? Number(t.id.slice(1)) : null);
      if (t.prompt && pos !== null && pos < here.from) this.add(here, found, null, pos, 0, promptParts(t.id, t.prompt));
    }
  }

  /** `n`: which of the rows of its line it is. */
  private add({ turns }: Here, found: Rows, item: string | null, pos: number, n: number, parts: Iterable<Shown>): void {
    const count = this.left > 0 ? hitsIn(parts, this.looked!, this.o.among, this.left).length : 0;
    if (count === 0) return;
    let [low, high] = [0, turns.length - 1];
    while (low < high) { const mid = Math.ceil((low + high) / 2); if (turns[mid]!.pos <= pos) low = mid; else high = mid - 1; }
    const { id: turn, gone } = turns[low]!;
    if (gone) return;
    this.left -= count;
    found.set(item ?? turn, { turn, item, at: this.at(pos) + Math.min(n, 63), count });
  }

  /** The place of a line among those of all the files; the rows it makes come one after the other from there. */
  private at(pos: number): number { return (this.file * 2 ** 36 + pos) * 64; }
}
