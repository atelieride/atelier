// What each row of the conversation shows, part by part: the words that are the conversation's own, each part with the name
// its element has on the page. What a search counts and what it marks are the same because both come from here. Atelier's
// own words ("Read", "Ran 3 commands") are none of them. Pure: the thread that reads the transcript asks too.
import { ansiLines } from '@shared/chat/ansi';
import type { Among } from '@shared/chat/find';
import type { Span } from '@shared/chat/spans';
import { address, fileName, quoted, stepWords, TOOLS, type AgentItem, type StepWords } from '@shared/chat/step-words';
import type { ChatItem, ChatPrompt, Output } from '@shared/chat/types';
import type { ToolItem } from '@shared/chat/work';
import { diffLines } from '../diff';
import { changeLines, codeKind } from '../markdown/quiet-code';
import type { Flow, Inline } from '../markdown/tree';
import { finished } from '../markdown/writing';
import { marksIn } from '../pastes';
import { promptWords } from '../prompt';
import { decisionWords, noteWords, type LineNote, type NoteWords } from '../words';
import { APART, bare, looked, type Looked } from './match';

export interface Shown {
  /** The name of its element. */
  at: string;
  text: string;
  /** All of the path of the file whose name is in the text. */
  path?: string;
  /** Words of the text that can be read somewhere else in the row before it opens: they are found there. */
  seen?: string;
  /** Whose words they are; null: nobody's in particular. */
  who: Exclude<Among, 'all'> | null;
}
type Who = Shown['who'];

/** The words of a line that are the conversation's: all of them, or the ones that say `of`; `path`: of the file they name. */
export type Own = true | { of?: string; path?: string };
export interface OwnWords { lead?: Own; name?: Own; tail?: Own }

const COLORS = /\x1b\[[\d;:]*m/g, MOVES = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;
/** Each of these takes one place on a line: Latin, Greek and Cyrillic, arrows, lines, the marks of a list. */
const NARROW = /^[\t\x20-\x7e\xa0-\u02ff\u0370-\u0482\u048a-\u052f\u1e00-\u1fff\u2010-\u2027\u2030-\u205e\u2190-\u21ff\u2500-\u25fc\u2713-\u2718\u276f]*$/;
const drawn = (text: string) => ansiLines(text).map((l) => l.map((s) => s.text).join('')).join('\n');
/** A line with its tabs as wide as a terminal has them. */
function spaced(line: string): string {
  if (!line.includes('\t')) return line;
  if (!NARROW.test(line)) return drawn(line);
  return line.replace(/(?<!\t)\t+$/, '').split('\t').reduce((s, part) => s.padEnd(s.length + 8 - (s.length % 8)) + part);
}
/** A command's output as it is read: without its colors, and a line written over as it was left. */
export function printed(text: string): string {
  const s = text.replace(/\r\n/g, '\n').replace(COLORS, '');
  // Only what moves around in it has to be drawn to know what is left: long ones seldom do.
  return MOVES.test(s) ? drawn(text) : (s.includes('\t') ? s.split('\n').map(spaced).join('\n') : s).replace(/(?<!\n)\n+$/, '');
}

export const wordsOf = (all: readonly Inline[]): string => all.map((i) => {
  if (typeof i === 'string') return i;
  switch (i.t) {
    case 'code': return i.text;
    case 'br': return '\n';
    case 'img': return APART;
    case 'mark': return '';
    default: return wordsOf(i.in);
  }
}).join('');

function codeOf({ lang, text, open }: Extract<Flow, { t: 'code' }>): string {
  switch (codeKind(lang, text, open).as) {
    case 'diff': return changeLines(text).map((l) => l.text).join('\n');
    case 'output': return printed(text);
    default: return text;
  }
}

/** A part of a text in Markdown. `cells`: the lines its words are in, one but for a table; null: it is code. */
export interface Part { at: string; text: string; cells: readonly (readonly Inline[])[] | null }

/** The parts of one, named as they are drawn. */
export function* written(all: readonly Flow[], name: (n: number) => string): Generator<Part> {
  const line = (at: string, ...cells: (readonly Inline[])[]): Part => ({ at, text: cells.map(wordsOf).join(APART), cells });
  for (const [n, f] of all.entries()) {
    const at = name(n), inside = (m: number) => `${at}.${m}`;
    switch (f.t) {
      case 'p': case 'h': yield line(at, f.in); break;
      case 'code': yield { at, text: codeOf(f), cells: null }; break;
      case 'table': yield line(at, ...[f.head, ...f.rows].flat()); break;
      case 'list': for (const [i, item] of f.items.entries()) yield* written(item.in, (m) => `${at}.${i}.${m}`); break;
      case 'fold': yield line(at, f.title); yield* written(f.in, inside); break;
      case 'quote': case 'alert': case 'foot': yield* written(f.in, inside); break;
      case 'rule': break;
    }
  }
}
function* flows(all: readonly Flow[], name: (n: number) => string, who: Who): Generator<Shown> { for (const { at, text } of written(all, name)) yield { at, text, who }; }

/** Whether a text is worth reading: a quick look at it as it is written. */
type Worth = (md: string) => boolean;
const lettersOf = (s: string) => bare(s).toLowerCase().replace(/ς/g, 'σ').replace(/[^\p{L}\p{N}]+/gu, '');
/** What is written between letters and isn't there on the page: the address of a link, a note's number, a tag. */
const UNSEEN = /(?<!\[)\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)|\]\[[^\]]*\]|\[\^[^[\]]*\]|<\/?(?:kbd|sub|sup)>|<br\s*\/?>|<\/?(?:details|summary)(?:\s[^<>]*)?>/gi;

/** False only for a text that says it nowhere, whatever its marks. */
export function worth({ words }: Looked): Worth {
  const letters = lettersOf(words), signs = letters ? [] : [...new Set(words)].flatMap((c) => looked(c) ?? []);
  return (md) => /&#?\w+;/.test(md) || (letters ? lettersOf(md).includes(letters) || lettersOf(md.replace(UNSEEN, '')).includes(letters) : signs.every((s) => s.is(md)));
}

function* words(id: string, md: string, who: Who, may: Worth): Generator<Shown> { if (may(md)) yield* flows(finished(md), (n) => `${id}/${n}`, who); }

/** A line's words, those of them that are the conversation's. */
function* said(id: string, own: OwnWords, line: Pick<StepWords, 'name' | 'tail'> & { lead: string | null }, who: Who): Generator<Shown> {
  for (const k of ['lead', 'name', 'tail'] as const) {
    const o = own[k], text = line[k];
    if (o && text !== null) yield { at: `${id}|${k}`, who, ...ownIn(text, o) };
  }
}
export const ownIn = (text: string, own: Own): Pick<Shown, 'text' | 'path'> => (own === true ? { text } : { text: own.of ?? text, ...(own.path === undefined ? {} : { path: own.path }) });

/** Of a step's line. */
export function ownOf(i: ToolItem | AgentItem): OwnWords {
  if (i.k === 'agent') return { lead: true };
  const w = i.what;
  switch (w.t) {
    case 'read': return { name: { path: w.path } };
    case 'search': { const where = w.where === null ? undefined : { path: w.where }; return w.words ? { name: true, tail: where && { of: fileName(where.path), ...where } } : { name: where }; }
    case 'edit': return w.plan ? {} : { name: { path: w.path } };
    case 'run': return i.title ? { lead: true } : { name: true };
    case 'web': case 'skill': case 'stop': return { name: true };
    case 'mcp': return { lead: true, name: true };
    case 'message': return { name: true, tail: true };
    case 'other': return TOOLS[i.tool] ? {} : { lead: true, name: true };
    case 'code': return {};
  }
}

/** What a decision was about, in its line. */
export function ownOfDecision(i: ToolItem | AgentItem, name: string): Own | undefined {
  if (i.k === 'agent') return true;
  const w = i.what, of = (s: string | null) => (s !== null && name.includes(s) ? { of: s } : undefined);
  switch (w.t) {
    case 'run': case 'mcp': return true;
    case 'edit': case 'read': return { of: fileName(w.path), path: w.path };
    case 'search': return w.words ? of(stepWords(i).name) : w.where === null ? undefined : { of: fileName(w.where), path: w.where };
    case 'web': return w.query === null ? true : of(quoted(w.query));
    case 'skill': return of(stepWords(i).name);
    case 'message': return of(w.to);
    default: return i.title || !TOOLS[i.tool] ? true : undefined;
  }
}

export function ownOfNote(n: LineNote, w: NoteWords): OwnWords {
  switch (n.t) {
    case 'command': return { name: true, tail: true };
    case 'shell': return { name: true };
    case 'background': return { name: n.what === null ? undefined : true, tail: n.agent || n.text === null ? undefined : { of: w.tail!.slice(w.tail!.indexOf('“')) } };
    case 'message': return { name: n.from === null ? undefined : true, tail: true };
    case 'scheduled': return { tail: true };
    case 'hook': return { lead: { of: n.text } };
    case 'info': case 'error': return { lead: true };
  }
}

/** Some words of a longer text, as a line has them: in quotes, cut short. */
const plain = (s: string | null) => s?.replace(/^“|”$/g, '').replace(/…$/, '') || undefined;
const output = (id: string, out: Output | null, who: Who = 'work'): Shown[] => (out ? [{ at: `${id}|out`, text: printed(out.text), who }] : []);

function* step(i: ToolItem | AgentItem, may: Worth): Generator<Shown> {
  const { id } = i, who = 'work', decision = decisionWords(i), refused = decision !== null && !decision.yes;
  const given = (text: string, seen?: string): Shown => ({ at: `${id}|given`, text, who, ...(seen ? { seen } : {}) });
  if (decision) {
    const own = ownOfDecision(i, decision.name);
    if (refused && own) yield { at: `${id}|said`, who, ...ownIn(decision.name, own) };
    if (decision.words !== null) yield { at: `${id}|why`, text: decision.words, who: decision.by === 'you' ? 'mine' : 'work' };
  }
  const line = stepWords(i), name = plain(line.name);
  if (!refused) {
    yield* said(id, ownOf(i), line, who);
    if (i.status === 'error' && i.why !== null && !(i.k === 'tool' && i.what.t === 'run' && i.what.exit !== null)) yield { at: `${id}|first`, text: i.why, who };
  }
  if (i.k === 'agent') { if (!refused && i.report !== null) yield* words(`${id}:report`, i.report, who, may); return; }
  const w = i.what;
  // Of what was refused, only what would have been changed or run is there.
  if (refused && w.t !== 'edit' && w.t !== 'run') return;
  switch (w.t) {
    case 'run':
      if (!refused || w.command !== decision.name) yield given(w.command, refused ? plain(decision.name) : i.title ? undefined : name);
      if (!refused) yield* output(id, w.out);
      break;
    case 'edit': for (const [n, l] of diffLines(w.hunks).entries()) if (l) yield { at: `${id}|${n}`, text: l.text, who }; break;
    case 'code': yield given(w.code); yield* output(id, w.out); break;
    case 'web':
      if (w.query === null) { if (w.url !== null && (w.out || i.status !== 'ok')) yield { at: `${id}|url`, text: w.url, seen: address(w.url).all, who }; }
      else for (const [n, l] of w.links.entries()) yield* [{ at: `${id}|link:${n}`, text: l.title, who }, { at: `${id}|host:${n}`, text: address(l.url).host, who }] as Shown[];
      yield* output(id, w.out);
      break;
    case 'mcp': case 'other':
      if (w.input) yield given(w.input, name);
      yield* output(id, w.out);
      break;
    case 'message':
      yield* words(id, w.text, who, may);
      if (w.report !== null) yield* words(`${id}:report`, w.report, who, may);
      break;
    case 'skill': if (w.args) yield given(w.args); break;
    case 'read': case 'search': case 'stop': break;
  }
}

function* noteParts({ id, note: n }: Extract<ChatItem, { k: 'note' }>, may: Worth): Generator<Shown> {
  if (n.t === 'clear') return;
  if (n.t === 'compact') { if (n.words) yield { at: `${id}|words`, text: n.words, who: null }; return; }
  const w = noteWords(n), typed = n.t === 'command' || n.t === 'shell', who = typed || n.t === 'background' || n.t === 'hook' ? 'work' : null;
  const { body } = w, { tail, ...own } = ownOfNote(n, w);
  if (typed) yield* said(id, own, w, 'mine'); else yield* said(id, own, w, who);
  // The words beside are the first of those that open: they are found there.
  if (typeof body !== 'string') yield* said(id, { tail }, w, who);
  if (typeof body === 'string') yield* words(id, body, who, may); else yield* output(id, body);
}

/** What a row shows, from its first words to the last ones of what opens in it. `may`: which of its texts are read. */
export function* partsOf(i: ChatItem, may: Worth = () => true): Generator<Shown> {
  const { id } = i;
  switch (i.k) {
    case 'text': yield* words(id, i.md, 'claude', may); break;
    case 'thinking': yield* words(id, i.text, 'claude', may); break;
    case 'tool': case 'agent': yield* step(i, may); break;
    case 'question':
      for (const [n, q] of i.questions.entries()) {
        const at = `${id}:${n}|`, chosen = i.answers?.[n] ?? [];
        yield { at: `${at}q`, text: q.question, who: 'claude' };
        for (const [k, text] of chosen.entries()) yield { at: `${at}a${k}`, text, who: q.options.some((o) => o.label === text) ? 'claude' : 'mine' };
        for (const [k, o] of q.options.entries()) {
          const text = [o.label, ...(o.description && o.description !== o.label ? [` ${o.description}`] : []), ...(o.preview ? [`\n${o.preview}`] : [])].join('');
          yield { at: `${at}o${k}`, text, who: 'claude', ...(chosen.includes(o.label) ? { seen: o.label } : {}) };
        }
      }
      if (i.words) yield { at: `${id}|words`, text: i.words, who: 'mine' };
      break;
    case 'plan':
      yield* words(id, i.md, 'claude', may);
      if (i.words) yield { at: `${id}|words`, text: i.words, who: 'mine' };
      break;
    case 'todos': for (const [n, t] of i.items.entries()) yield { at: `${id}|todo:${n}`, text: t.text, who: 'work' }; break;
    case 'note': yield* noteParts(i, may); break;
  }
}

/** A turn's prompt: its bubble, and each long text pasted in it, that stands there as one word. */
export function* promptParts(turn: string, prompt: ChatPrompt): Generator<Shown> {
  const { text, pastes } = promptWords(prompt), marks = marksIn(text, pastes);
  if (!text) return;
  yield { at: `prompt:${turn}`, text: marks.reduceRight((s, { from, to }) => s.slice(0, from) + APART + s.slice(to), text), who: 'mine' };
  for (const { paste } of marks) yield { at: `paste:${turn}:${paste.n}`, text: paste.text, who: 'mine' };
}

/** Where a part says it. Of a file's name, all that is written of its path counts, as long as it comes to the name. */
export function spansIn({ text, path, seen }: Pick<Shown, 'text' | 'path' | 'seen'>, looked: Looked, most = Infinity): Span[] {
  if (path !== undefined) {
    const name = fileName(path), at = text.lastIndexOf(name), folder = path.slice(0, path.lastIndexOf(name));
    if (at < 0) return looked.in(text, most);
    return looked.in(text.slice(0, at) + folder + text.slice(at)).flatMap(({ from, to }) => {
      if (to <= at) return [{ from, to }];
      const end = to - folder.length;
      return end > at ? [{ from: Math.max(Math.min(from, at), from - folder.length), to: end }] : [];
    }).slice(0, most);
  }
  const from = seen ? text.indexOf(seen) : -1;
  if (from < 0) return looked.in(text, most);
  const to = from + seen!.length;
  return looked.in(text).filter((s) => s.from < from || s.to > to).slice(0, most);
}

export interface Hit extends Span { at: string }

/** Where these parts say it, in their order; `most` of them at most. */
export function hitsIn(parts: Iterable<Shown>, looked: Looked, among: Among, most = Infinity): Hit[] {
  const hits: Hit[] = [];
  for (const p of parts) {
    if (hits.length >= most) break;
    if (among === 'all' || p.who === among) for (const s of spansIn(p, looked, most - hits.length)) hits.push({ at: p.at, ...s });
  }
  return hits;
}

const outOf = (i: ChatItem): Output | null => (i.k === 'tool' && 'out' in i.what ? i.what.out : i.k === 'note' && (i.note.t === 'command' || i.note.t === 'shell') ? i.note.out : null);

/** There is more of what it printed, or changed, than it came with. */
export const isCut = (i: ChatItem): boolean => outOf(i)?.cut === true || (i.k === 'tool' && i.what.t === 'edit' && i.what.cut);

/** Of what a row has a part of, that is the end: what a command printed, or a tool gave. Of a page it is the beginning. */
export const keepsEnd = (i: ChatItem): boolean => (i.k === 'tool' ? i.what.t !== 'web' : i.k === 'note' && i.note.t === 'shell');

/** With all of what it printed, or changed: that much a row can be asked for, and no more. */
export function withWhole<T extends ChatItem>(i: T, whole: ChatItem): T {
  if (!isCut(i)) return i;
  if (i.k === 'note' && whole.k === 'note') return { ...i, note: { ...i.note, out: outOf(whole) } } as T;
  if (i.k !== 'tool' || whole.k !== 'tool' || i.what.t !== whole.what.t) return i;
  return { ...i, what: whole.what.t === 'edit' ? { ...i.what, hunks: whole.what.hunks } : { ...i.what, out: outOf(whole) } } as T;
}
