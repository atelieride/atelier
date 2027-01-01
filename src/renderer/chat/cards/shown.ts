// A text a person is asked about, as it can be read: whatever hides in it, or turns the letters around, is drawn as a mark
// with its number (⟨U+202E⟩). What is allowed is what is seen. Pure.

/** The scripts whose letters join, or are kept from joining, by a sign nobody sees. */
const JOINS = `[${['Arab', 'Syrc', 'Mand', 'Nkoo', 'Mong', 'Deva', 'Beng', 'Guru', 'Gujr', 'Orya', 'Taml', 'Telu', 'Knda', 'Mlym', 'Sinh', 'Khmr', 'Mymr'].map((s) => `\\p{Script=${s}}`).join('')}]`;
/** The scripts that are written with a blank as wide as their letters. */
const WIDE = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Bopomofo}\\u3001-\\u303f\\uff01-\\uff60]';
const PICTURE = '\\p{Extended_Pictographic}[\\ufe0e\\ufe0f]?\\p{Emoji_Modifier}?';

/** Where such a sign is how something is written: that one is no news. */
const BELONGS = [
  // A flag spelled in letters nobody sees: three to six of them, and their end.
  '\\u{1f3f4}[\\u{e0030}-\\u{e0039}\\u{e0061}-\\u{e007a}]{3,6}\\u{e007f}',
  `${PICTURE}(?:\\u200d${PICTURE})*`,
  '[0-9#*]\\ufe0f\\u20e3',
  '\\p{Script=Han}[\\ufe00-\\ufe0f\\u{e0100}-\\u{e01ef}]',
  '\\p{Script=Mongolian}[\\u180b-\\u180d\\u180f]',
  `(?<=${JOINS})[\\u200c\\u200d](?=${JOINS})`,
  `(?<=${WIDE})\\u3000+|\\u3000+(?=${WIDE})`
].join('|');

/** Nobody sees it, a terminal obeys it, it ends a line in another way, or it is half a character. */
const HIDES = '[\\p{Default_Ignorable_Code_Point}\\ufff9-\\ufffb\\p{Surrogate}\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f\\u2028\\u2029]|\\r(?!\\n)';
/** A blank that isn't the space it looks like: a shell takes it for a letter. */
const BLANK = '[\\u00a0\\u1680\\u2000-\\u200a\\u202f\\u205f\\u2800\\u3000]';
/** Signs over a letter, past the eighth: more would cover the lines around it. */
const PILED = '(?<=\\p{Mark}{8})\\p{Mark}';

const finds = (odd: string) => ({ any: new RegExp(odd, 'u'), each: new RegExp(`(${BELONGS})|${odd}`, 'gu') });
const ODD = { code: finds(`${HIDES}|${BLANK}|${PILED}`), words: finds(`${HIDES}|${PILED}`) };

/** A character as its number. */
export const mark = (c: string): string => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`;

/** `code`: what is run, a path, an address, what a tool is given. `words`: what somebody wrote. */
export function shown(s: string, as: 'code' | 'words'): string {
  const { any, each } = ODD[as];
  return any.test(s) ? s.replace(each, (c: string, belongs: string | undefined) => belongs ?? mark(c)) : s;
}

const MARK = /(⟨U\+[0-9A-F]{4,6}⟩)/;

/** The marks in such a text, apart from what is written. */
export const bits = (s: string): { text: string; mark: boolean }[] => s.split(MARK).map((text, i) => ({ text, mark: i % 2 === 1 })).filter((b) => b.text !== '');
