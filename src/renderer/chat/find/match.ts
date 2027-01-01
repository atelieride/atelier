// What is looked for in a conversation, and where a text says it: capitals, accents, the shape of quotes and how far apart
// the words are make no difference. Pure: whoever counts what is found and whoever marks it on the page look the same way.
import type { Span } from '@shared/chat/spans';

/** Stands between texts drawn apart from each other: nothing is found across it. */
export const APART = '\u0000';

export interface Looked {
  /** As it was written, without the spaces around it. */
  words: string;
  /** Where `text` says it, from its beginning; `most` of them at most. */
  in(text: string, most?: number): Span[];
  is(text: string): boolean;
}

const ACCENTS = /[\u0300-\u036f]/g, ANY_ACCENT = '[\\u0300-\\u036f]*';
/** Written apart from their accents, and without them. */
export const bare = (s: string): string => s.normalize('NFD').replace(ACCENTS, '');

/** Latin, Greek and Cyrillic: where the letters are that have their accent in them. */
const ACCENTED = [[0xc0, 0x24f], [0x370, 0x52f], [0x1e00, 0x1fff]] as const;
let letters: Map<string, string> | null = null;
/** The ones that are this letter, but for the accent. */
function withAccents(letter: string): string {
  if (!letters) {
    letters = new Map();
    for (const [from, to] of ACCENTED) for (let c = from; c <= to; c++) {
      const one = String.fromCharCode(c), plain = bare(one).toLowerCase();
      if (plain.length === 1 && plain !== one.toLowerCase()) letters.set(plain, (letters.get(plain) ?? '') + one);
    }
  }
  return letters.get(letter.toLowerCase()) ?? '';
}

/** They look the same, and one of them is on the keyboard. */
const ALIKE = [`'’‘ʼ`, '"“”„', '-\u2010\u2011'];
const written = (s: string) => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

/** One character of what is looked for. */
function any(c: string): string {
  const plain = bare(c), alike = ALIKE.find((a) => a.includes(c));
  if (alike) return `[${alike}]`;
  // Of a path, whatever it is written with.
  if (c === '/') return '[/\\\\]';
  // A letter made of others, such as a syllable: whole or in its pieces.
  if ([...plain].length > 1) return `(?:${c}|${plain})`;
  return /\p{L}/u.test(plain) ? `[${plain}${withAccents(plain)}]${ANY_ACCENT}` : written(plain);
}

/** A word as a pattern (flags `iu`): however it is written, it is that one. */
export const patternOf = (word: string): string => [...word.normalize('NFC')].map(any).join('');

/** null: there is nothing to look for. */
export function looked(words: string): Looked | null {
  const parts = words.split(/[\s\0]+/).map(patternOf).filter(Boolean);
  if (parts.length === 0) return null;
  const all = new RegExp(parts.join('\\s+'), 'giu');
  return {
    words: words.trim(),
    in(text, most = Infinity) {
      const found: Span[] = [];
      all.lastIndex = 0;
      for (let m; found.length < most && (m = all.exec(text)); ) found.push({ from: m.index, to: m.index + m[0].length });
      return found;
    },
    is: (text) => text.search(all) >= 0
  };
}
