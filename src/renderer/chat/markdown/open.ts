// What can be drawn of the part of a text that is still being written. What it began (bold, code, a link) is closed before
// its end has come; what can't be told yet, such as a dash that may be a list's, a line that may be a table's or half an
// address, isn't there until it can. So nobody sees how a text is written, and what they have read stays as it was.
import type { Nodes } from 'mdast';
import { isBearable, openCode, parseLines } from './parse';

/** Past this length a bracket is only one, not the beginning of a link. */
const LINK = 200;
/** Nobody writes more signs than these and ends none: they are only signs, and closing them all would take long. */
const MOST = 40;
/** Nor so many last lines that can't be told yet: beyond these they are as they are, as at each of them all is read again. */
const CUTS = 8;

/** What a line has before its words. */
const PREFIX = /^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*/;
const wordsOf = (line: string) => line.slice(PREFIX.exec(line)![0].length);
/** Nothing but the signs of a title, a list, a quote, a rule or a table. */
const ONLY = /^[-=*_|:#+> \t]*$/;
/** The beginning of an item, or of its box to tick. */
const BEGINS = /^(?:\d{1,9}[.)]?|\[[ xX]?\]?)$/;
/** What may be the second line of a table, that makes it one, as long as it isn't over. */
const RULE = /^[ \t>|:-]*$/;

/** The last thing in a text, and whether it stands in nothing else. */
function lastOf(text: string): { leaf: Nodes; alone: boolean } {
  let leaf: Nodes = parseLines(text), depth = 0;
  while ('children' in leaf && leaf.children.length > 0 && leaf.type !== 'paragraph' && leaf.type !== 'heading' && leaf.type !== 'tableCell') { leaf = leaf.children.at(-1)!; depth++; }
  return { leaf, alone: depth === 1 };
}

const lineAt = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;

/** What is drawn of `open`, as Markdown with nothing left half done. */
export function closed(open: string): string {
  const code = openCode(open);
  if (code) return unfenced(open, code.mark);
  if (!isBearable(open)) return open;
  let text = open;
  // What was taken away right under what is left.
  let gone: string | null = null;
  let cuts = 0;
  const cut = (at: number) => { gone = text.slice(at); text = text.slice(0, at); cuts++; };
  for (;;) {
    if (!text.trim()) return '';
    if (cuts === CUTS) return text;
    const { leaf, alone } = lastOf(text), from = leaf.position!.start.offset!;
    const fence = leaf.type === 'code' ? /^(`{3,}|~{3,})/.exec(text.slice(from))?.[1] : undefined;
    if (fence) {
      if (text.includes('\n', from)) return unfenced(text, fence);
      cut(lineAt(text, from));
      continue;
    }
    if (leaf.type === 'code') return text;
    const there = untold(text, leaf, alone, gone) ?? mended(text, leaf);
    if (typeof there === 'string') return there;
    cut(there);
  }
}

/** Code: its last line may be the first of the marks that end it. */
function unfenced(text: string, fence: string): string {
  const m = /\n[ \t>]*(`+|~+)[ \t]*$/.exec(text);
  return m && m[1]![0] === fence[0] && m[1]!.length < fence.length ? text.slice(0, m.index) : text;
}

/** Where the lines begin that can't be told yet; null when there is none. `gone`: what was under them, that can't either. */
function untold(text: string, leaf: Nodes, alone: boolean, gone: string | null): number | null {
  const end = text.trimEnd().length, at = lineAt(text, end), line = text.slice(at, end), after = text.slice(end).split('\n').length - 1;
  const words = wordsOf(line);
  if (after === 0 && (ONLY.test(words) || BEGINS.test(words) || /^[ \t>\d.)*+-]*>[ \t]*\[![a-z]*\]?$/i.test(line))) return at;
  // A note's own line, `[^name]: words`, after another's.
  if (after === 0 && /^ {0,3}\[\^[^\]\n]*(?:\]:?)?$/.test(line)) return at;
  if (after > 1) return null;
  // The first line of a table looks like any other until the one under it is over; if that isn't a table's second, both are words.
  if (leaf.type === 'paragraph' && words.startsWith('|') && (gone === null || RULE.test(gone))) return at;
  // What a link stands for: `[name]: address "title"`.
  const from = leaf.position!.start.offset!;
  if (leaf.type === 'footnoteDefinition') return from;
  return leaf.type === 'paragraph' && alone && /^\[[^\]\n]{0,200}(?:\]:?|\]:(?:[ \t]*(?:<[^>\n]*|\S+[ \t]+["'(][^\n]*)|[ \t]+["'(][^\n]*))?$/.test(text.slice(from, end)) ? from : null;
}

/** The text with what its last words have begun closed, or taken away; where to cut it when nothing is left of them, or of their last line. */
function mended(text: string, leaf: Nodes): string | number {
  if (leaf.type !== 'paragraph' && leaf.type !== 'heading' && leaf.type !== 'tableCell') return text;
  const end = text.trimEnd().length, after = text.slice(end).split('\n').length - 1;
  const from = leaf.position!.start.offset!;
  // Something else has come after it, or a blank line; a title and a table's row are one line.
  if (leaf.position!.end.offset! < end || after > (leaf.type === 'paragraph' ? 1 : 0)) return text;
  if (leaf.type === 'tableCell' && /(?:^|[^\\])\|$/.test(text.slice(from + 1, end))) return text;
  // In a quote or a list each line begins with their signs, that aren't of the words.
  let s = '', fresh = false;
  const at: number[] = [];
  for (let i = from; i < end; i++) {
    const c = text[i]!;
    if (fresh && (c === ' ' || c === '\t' || c === '>')) continue;
    fresh = c === '\n';
    s += c;
    at.push(i);
  }
  // In a table `\|` is a sign even in code: half of it isn't there.
  if (leaf.type === 'tableCell' && /(?:^|[^\\])(?:\\\\)*\\$/.test(s)) s = s.slice(0, -1);
  const { length, drop, add } = mend(s, after > 0);
  if (length === 0) return lineAt(text, from);
  const to = at[length - 1]! + 1, last = lineAt(text, to);
  if (length < s.length && !s.slice(length).includes('\n') && ONLY.test(wordsOf(text.slice(last, to)))) return last;
  let out = text.slice(0, from), i = 0;
  for (const d of [...drop, length]) { if (d > i) out += text.slice(at[i], at[d - 1]! + 1); i = d + 1; }
  return out + add;
}

interface Mended {
  /** How much of the line is there. */
  length: number;
  /** The signs in it that aren't. */
  drop: number[];
  /** What closes the rest. */
  add: string;
}

/** What to do with the words that may go on. `over`: on another line. */
function mend(words: string, over: boolean): Mended {
  // Once cut, what comes after them is known. What has signs and signs at its end is cut only so many times.
  for (let s = words, more = !over, cuts = 0;; more = false) {
    const found = cuts++ < MOST ? look(s, more) : { drop: [], add: '' };
    if (typeof found !== 'number') return { length: s.length, ...found };
    s = s.slice(0, found).trimEnd();
  }
}

/** A run of `*`, `_` or `~~`, as Markdown reads it. `left`: how many of them nothing has used yet. */
interface Run { sign: string; at: number; length: number; left: number; opens: boolean; closes: boolean; only: boolean }
/** A bracket, a picture or a tag that has begun. `runs`: how many there were before it. */
interface Begun { what: '[' | '!' | Tag; at: number; runs: number }
type Tag = 'kbd' | 'sub' | 'sup' | 'summary';

const PAIRED = ['kbd', 'sub', 'sup', 'summary'], TAGS = [...PAIRED, 'br', 'details'];
/** What may be written in a tag, the last of it half written: any other words after its name, and it was none. */
const ATTRIBUTES = /^(?:\s+(?:open|[\w-]+=(?:"[^"]*"|'[^']*'|[^\s"'=]+)))*\s*(?:[\w-]*|[\w-]+=(?:"[^"]*|'[^']*))\/?$/i;
const ENTITIES = ['amp', 'lt', 'gt', 'quot', 'apos', 'nbsp', 'hellip', 'mdash', 'ndash', 'copy', 'reg', 'trade', 'middot', 'bull', 'times', 'deg', 'rarr', 'larr', 'euro'];
const SCHEMES = ['https://', 'http://', 'mailto:'];

const blank = (c: string | undefined) => c === undefined || /\s/.test(c);
const punctuation = (c: string | undefined) => c !== undefined && /\p{P}|\p{S}/u.test(c);
/** A letter or a digit, of the scripts that part their words with spaces. */
const inWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c) && !/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u.test(c);

/** Whether a bracket right after `c` is a part of a name or of a call, `list[0]` or `f(x)[0]`, and a link's only once its address is there. */
const ofName = (c: string | undefined) => inWord(c) || c === ')' || c === ']';

/** How many of the same sign there are from `at`. */
function count(s: string, at: number): number {
  let n = 1;
  while (s[at + n] === s[at]) n++;
  return n;
}

/** How many of these signs there are at the very end. */
function atEnd(s: string, signs: string): number {
  let n = 0;
  while (n < s.length && signs.includes(s[s.length - 1 - n]!)) n++;
  return n;
}

/** Where a piece of code that begins with `n` marks ends; 0 when it doesn't. */
function codeEnd(s: string, from: number, n: number): number {
  for (let i = s.indexOf('`', from); i >= 0; i = s.indexOf('`', i)) {
    const m = count(s, i);
    i += m;
    if (m === n) return i;
  }
  return 0;
}

const ADDRESS = String.raw`(?:<[^<>\n]*>|(?!<)[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)`;
const WHOLE = new RegExp(String.raw`^\(\s*${ADDRESS}(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)`);
const HALF = new RegExp(String.raw`^\(\s*(?:<[^<>\n]*|${ADDRESS}(?:\([^\s()]*|\s+(?:(?:"[^"]*"?|'[^']*'?|\([^()]*\)?)\s*)?)?)$`);

/** Uses up the runs that close others, as Markdown pairs them; what is left of one that opens has no end yet. */
function pair(runs: Run[]): void {
  runs.forEach((c, i) => {
    for (let j = i - 1; c.closes && c.left > 0 && j >= 0; j--) {
      const o = runs[j]!;
      if (o.sign !== c.sign || !o.opens || o.left === 0) continue;
      if ((o.closes || c.opens) && (o.length + c.length) % 3 === 0 && (o.length % 3 !== 0 || c.length % 3 !== 0)) continue;
      const n = Math.min(2, o.left, c.left);
      o.left -= n;
      c.left -= n;
      for (const between of runs.slice(j + 1, i)) between.left = 0;
      if (o.left > 0) j++;
    }
  });
}

/**
 * What some words have begun and not ended; or the place to cut them at, to look again at what is before. `more`: the
 * next sign comes right after them.
 */
function look(s: string, more: boolean): number | Omit<Mended, 'length'> {
  const runs: Run[] = [], begun: Begun[] = [], drop: number[] = [];
  let code = '';
  for (let i = 0; i < s.length;) {
    const c = s[i]!, rest = s.slice(i);
    if (c === '\\') {
      if (rest.length === 1) return i;
      i += 2;
    } else if (c === '`') {
      const n = count(s, i), to = codeEnd(s, i + n, n);
      if (to > 0) { i = to; continue; }
      const inside = s.slice(i + n), tail = atEnd(inside, '`');
      if (!inside.slice(0, inside.length - tail).trim()) return i;
      if (tail > n) return s.length - tail;
      code = (tail === 0 && inside.startsWith(' ') ? ' ' : '') + '`'.repeat(n - tail);
      i = s.length;
    } else if (c === '<') {
      const tag = /^<(\/?)([a-z][\w-]*)(?:\s[^<>]*)?\/?>/i.exec(rest), name = tag?.[2]!.toLowerCase() as Tag | undefined;
      const whole = tag ?? /^<(?:[a-z][a-z\d+.-]{1,31}:[^\s<>]*|!--[^]*?--)>/i.exec(rest);
      if (whole) {
        if (name && PAIRED.includes(name)) {
          const last = begun.findLastIndex((b) => b.what === name);
          if (!tag![1]) begun.push({ what: name, at: i, runs: runs.length }); else if (last >= 0) begun.length = last;
        }
        i += whole[0].length;
        continue;
      }
      const half = /^<\/?([a-z]*)(\s[^<>]*)?\/?$/i.exec(rest), word = half?.[1]!.toLowerCase();
      if (word !== undefined && TAGS.some((t) => (half![2] === undefined ? t.startsWith(word) : t === word && ATTRIBUTES.test(half![2])))) return i;
      const scheme = s.slice(i + 1, i + 9).toLowerCase();
      if (SCHEMES.some((x) => x.startsWith(scheme) || scheme.startsWith(x)) && !/[\s>]/.test(rest)) drop.push(i);
      i++;
    } else if (c === '!' && rest[1] === '[') {
      begun.push({ what: '!', at: i, runs: runs.length });
      i += 2;
    } else if (c === '!' && rest.length === 1 && blank(s[i - 1])) {
      return i;
    } else if (c === '[') {
      const note = /^\[\^[^\]\s]*\]?/.exec(rest)?.[0];
      if (rest.length === 1 || (note?.length === rest.length && !note.endsWith(']'))) return i;
      if (note?.endsWith(']')) { i += note.length; continue; }
      begun.push({ what: '[', at: i, runs: runs.length });
      i++;
    } else if (c === ']') {
      const at = begun.findLastIndex((b) => b.what === '[' || b.what === '!'), b = begun[at];
      i++;
      if (!b) continue;
      const next = s.slice(i), name = /^\[[^\]]*(\]?)/.exec(next), half = next.startsWith('(') ? HALF.test(next) : name ? !name[1] : more && next === '';
      // An address half written: the bracket is as one that hasn't ended.
      if (half && (b.what === '!' || !ofName(s[b.at - 1]))) return i - 1;
      const whole = WHOLE.exec(next)?.[0] ?? (name?.[1] ? name[0] : null);
      begun.length = at;
      if (whole === null) continue;
      // What a link has in it begins and ends in it.
      runs.length = b.runs;
      i += whole.length;
    } else if (c === '*' || c === '_' || c === '~') {
      const n = count(s, i), was = s[i - 1], next = s[i + n], marks = (x: string | undefined) => x === '*' || x === '_' || x === '~';
      if (c === '~' && n !== 2) {
        if (n === 1 && rest.length === 1) return i;
        i += n;
        continue;
      }
      // `**.env`, or only `**.`: the next letter tells.
      if (next === '.' && more && i + n + 1 === s.length && blank(was)) return i;
      const left = !blank(next) && (!punctuation(next) || blank(was) || punctuation(was) || marks(next));
      const right = !blank(was) && (!punctuation(was) || blank(next) || punctuation(next) || marks(was));
      runs.push({
        sign: c, at: i, length: n, left: n,
        opens: c === '_' ? left && (!right || punctuation(was)) : left, closes: c === '_' ? right && (!left || punctuation(next)) : right,
        // 2**10, count(*), src/**/*.ts
        only: inWord(was) || was === '/' || /[)\]},;:!?]/.test(next ?? '') || (next === '.' && !inWord(s[i + n + 1])) || (next === '/' && s[i + n + 1] === '*')
      });
      i += n;
    } else if (c === '&' && /^&(?:#x?[\da-f]*|[a-z]*)$/i.test(rest) && (rest[1] === '#' || ENTITIES.some((e) => e.startsWith(rest.slice(1))))) {
      return i;
    } else {
      // An address in the text has signs of its own.
      const url = !inWord(s[i - 1]) && /[hw]/i.test(c) ? /^(?:https?:\/\/|www\.)[^\s<]*?(?=\]\(|\]\[|[\s<]|$)/i.exec(rest)?.[0] : undefined;
      i += url ? url.length - atEnd(url, '!"\'),.:;?]*_~') || 1 : 1;
    }
  }

  // Signs at the very end: they close what is before them, from the nearest, or part of it; else they only begin something.
  const end = !code && runs.length > 0 && runs.at(-1)!.at + runs.at(-1)!.length === s.length ? runs.pop()! : null;
  pair(runs);
  const open = runs.filter((r) => r.left > 0 && r.opens && !r.only);
  if (open.reduce((n, r) => n + r.left, begun.length) > MOST) return { drop: [], add: code };
  if (end) {
    let left = end.length;
    for (const r of end.closes ? open.filter((o) => o.sign === end.sign).reverse() : []) {
      if (left < r.left) break;
      left -= r.left;
      // What it has in it ends with it.
      for (const inside of open) if (inside.at >= r.at) inside.left = 0;
    }
    if (left > 0) return s.length - left;
  }

  // What closes them, from the last that began.
  const closing: [number, string][] = open.filter((r) => r.left > 0).map((r) => [r.at, r.sign.repeat(r.left)]);
  for (const b of begun) {
    if (b.what === '!') { closing.push([b.at, ']()']); continue; }
    if (b.what === '[') { if (s.length - b.at <= LINK && !ofName(s[b.at - 1])) drop.push(b.at); continue; }
    if (!s.slice(s.indexOf('>', b.at) + 1).trim()) return b.at;
    closing.push([b.at, `</${b.what}>`]);
  }
  return { drop: drop.sort((a, b) => a - b), add: code + closing.sort(([a], [b]) => b - a).map(([, x]) => x).join('') };
}
