// What was said in past conversations, as the palette's resume: list searches it: the person's messages and Claude's
// replies as plain lines, a query found in one, and the piece of it shown. Pure.
import { fold } from './fuzzy';

/** A message found, the last one of its conversation that fits the query best. */
export interface SaidHit {
  sessionId: string;
  /** The Claude account it belongs to; absent for the default account. */
  account?: string;
  title: string;
  cwd: string;
  branch: string | null;
  /** Who wrote it, and when (null: its line has no time). */
  who: 'you' | 'claude';
  at: number | null;
  /** A piece of the message on one line, and where the query is in it. */
  snippet: string;
  ranges: [number, number][];
  /** Other messages of the conversation with the query. */
  more: number;
  /** Written in the last minute, with no terminal of Atelier's in it: it may be running somewhere else. */
  active?: true;
}

/** `done`: every conversation was read; until then, asking again finds more. */
export interface SaidAnswer { hits: SaidHit[]; done: boolean }

/** Fewer characters than this say nothing about a conversation; a word of two is a whole one where a sign is a syllable. */
export const SAID_MIN = 3;
const SYLLABLES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
export const SAID_MAX_QUERY = 200;
/** At most this many conversations are answered, the latest first. */
export const SAID_LIMIT = 40;

/** A message as it is searched and shown: one line, without the marks of bold and code. */
export const saidLine = (text: string): string => text.replace(/\*\*|`+/g, '').replace(/\s+/g, ' ').trim();

/**
 * A text as it is compared: no capitals, no accents, straight quotes, one sigma. A character alone folds as it does in a
 * text, which is what the places found in one are worked out from.
 */
export const saidFold = (text: string): string => fold(text).replace(/ς/g, 'σ').replace(/[\u2018\u2019]/g, '\'').replace(/[\u201c\u201d]/g, '"');

export interface SaidQuery { phrase: string; words: string[] }

/** The query as it is looked for: without accents or capitals; null when it is too short. */
export function saidQuery(query: string): SaidQuery | null {
  const line = saidLine(query);
  if ([...line].length < (SYLLABLES.test(line) ? SAID_MIN - 1 : SAID_MIN)) return null;
  const phrase = saidFold(line);
  return { phrase, words: [...new Set(phrase.split(' '))] };
}

/** How a message (folded) fits: the words in a row, all of them somewhere in it, or not at all. */
export function saidFit(folded: string, q: SaidQuery): 'phrase' | 'words' | null {
  if (folded.includes(q.phrase)) return 'phrase';
  return q.words.length > 1 && q.words.every((w) => folded.includes(w)) ? 'words' : null;
}

/** Characters shown before the first match, and in all. */
const BEFORE = 48;
const SHOWN = 240;

/** The piece of a message around the query's first place, its places marked. */
export function saidSnippet(text: string, q: SaidQuery): { snippet: string; ranges: [number, number][] } {
  // Folding may change how many characters a text has: the folded text's i-th comes from the one from `at[i]` to `end[i]`,
  // the accents written after it included.
  let folded = '';
  const at: number[] = [];
  const end: number[] = [];
  let i = 0;
  for (const c of text) {
    const f = saidFold(c);
    for (let k = 0; k < f.length; k++) { at.push(i); end.push(i + c.length); }
    if (f === '' && end.length > 0) end[end.length - 1] = i + c.length;
    folded += f;
    i += c.length;
  }
  const needles = folded.includes(q.phrase) ? [q.phrase] : q.words;
  const found = needles.flatMap((w) => {
    const out: [number, number][] = [];
    for (let k = folded.indexOf(w); k >= 0 && out.length < 20; k = folded.indexOf(w, k + w.length)) out.push([at[k]!, end[k + w.length - 1]!]);
    return out;
  }).sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const first = found[0]?.[0] ?? 0;
  let from = Math.max(0, first - BEFORE);
  // From the start of a word, when one starts before the match.
  if (from > 0) { const space = text.indexOf(' ', from); from = space >= 0 && space < first ? space + 1 : first; }
  // The first match whole, however long.
  let to = Math.min(text.length, Math.max(from + SHOWN, found[0]?.[1] ?? 0));
  // Never half of a character written in two.
  if (to < text.length && /[\uD800-\uDBFF]/.test(text[to - 1]!)) to--;
  const lead = from > 0 ? '…' : '';
  const ranges: [number, number][] = [];
  for (const [a, b] of found) {
    if (b > to) continue;
    const start = Math.max(a, ranges.length > 0 ? ranges.at(-1)![1] - lead.length + from : a);
    if (start < b) ranges.push([start - from + lead.length, b - from + lead.length]);
  }
  return { snippet: `${lead}${text.slice(from, to)}${to < text.length ? '…' : ''}`, ranges };
}
