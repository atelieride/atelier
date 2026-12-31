import { describe, expect, test } from 'vitest';
import { bits, shown } from './shown';

/** By their numbers: what the test is about can't be seen here either. */
const u = (...codes: number[]) => String.fromCodePoint(...codes);
const ZWJ = 0x200d, ZWNJ = 0x200c, VS16 = 0xfe0f;

describe('a text a person is asked about: what they can’t see in it is a mark', () => {
  test('what is there to be read is as it is', () => {
    for (const s of ['', 'npm test -- --watch', 'git commit -m "Première étape: 10 €, 20 %"', 'echo 你好　世界 안녕 Καλημέρα Привет', '\tif (a) {\n\n\t\treturn b;\n\t}\n', 'a\r\nb\r\n', '⟨x⟩ ⟨U+20⟩', '한국어 ก็ ผู้ใหญ่ हिन्दी', 'x̄ é ŏ́ Tiếng Việt']) {
      expect(shown(s, 'code')).toBe(s);
      expect(shown(s, 'words')).toBe(s);
    }
  });

  test('what turns the letters around: the order that is drawn is the order there is', () => {
    expect(shown(`rm ${u(0x202e)}fdp.erutcip${u(0x202c)} now`, 'code')).toBe('rm ⟨U+202E⟩fdp.erutcip⟨U+202C⟩ now');
    for (const c of [0x202a, 0x202b, 0x202d, 0x2066, 0x2067, 0x2068, 0x2069, 0x200e, 0x200f, 0x061c]) for (const as of ['code', 'words'] as const) expect(shown(`a${u(c)}b`, as)).toBe(`a⟨U+${c.toString(16).toUpperCase().padStart(4, '0')}⟩b`);
  });

  test('what nobody sees: between two letters, at the start, at the end, many in a row', () => {
    for (const c of [0x00ad, 0x034f, 0x115f, 0x1160, 0x17b4, 0x180e, 0x200b, 0x200c, 0x200d, 0x2060, 0x2061, 0x2064, 0x206a, 0x3164, 0xfe00, 0xfe0f, 0xfeff, 0xffa0, 0xfff9, 0xfffb, 0xe0001, 0xe0061, 0xe007f, 0xe0100, 0x1d173, 0x1bca0]) {
      const mark = `⟨U+${c.toString(16).toUpperCase().padStart(4, '0')}⟩`;
      for (const as of ['code', 'words'] as const) expect([shown(`rm${u(c)}x`, as), shown(u(c), as), shown(`x${u(c)}`, as)]).toEqual([`rm${mark}x`, mark, `x${mark}`]);
    }
    // A whole sentence written in letters nobody sees.
    expect(shown(`ls${u(...[...'rm'].map((c) => 0xe0000 + c.charCodeAt(0)))}`, 'code')).toBe('ls⟨U+E0072⟩⟨U+E006D⟩');
    // After an emoji one of them says how it is drawn; a second one, or one after a letter, says nothing that can be seen.
    expect(shown(`❤${u(VS16, VS16)}`, 'words')).toBe(`❤${u(VS16)}⟨U+FE0F⟩`);
  });

  test('what a terminal obeys rather than draws, half a character, and a line that ends another way', () => {
    expect(shown(`ls ${u(0x1b)}[2K${u(0x0d)}echo ok${u(0x08)}${u(0x07)}${u(0)}${u(0x7f)}${u(0x9b)}`, 'code')).toBe('ls ⟨U+001B⟩[2K⟨U+000D⟩echo ok⟨U+0008⟩⟨U+0007⟩⟨U+0000⟩⟨U+007F⟩⟨U+009B⟩');
    expect(shown('a\u000bb\u000cc\u0085d\u2028e\u2029f', 'words')).toBe('a⟨U+000B⟩b⟨U+000C⟩c⟨U+0085⟩d⟨U+2028⟩e⟨U+2029⟩f');
    expect(shown('a\ud83dbc\ude00', 'code')).toBe('a⟨U+D83D⟩bc⟨U+DE00⟩');
    expect(shown('😀', 'code')).toBe('😀');
  });

  test('blanks that aren’t the space they look like: in what is run, not in words', () => {
    for (const c of [0x00a0, 0x1680, 0x2000, 0x2003, 0x200a, 0x202f, 0x205f, 0x2800]) expect([shown(`rm${u(c)}-rf`, 'code'), shown(`rm${u(c)}-rf`, 'words')]).toEqual([`rm⟨U+${c.toString(16).toUpperCase().padStart(4, '0')}⟩-rf`, `rm${u(c)}-rf`]);
  });

  test('the wide blank of a script that has one is that script’s: anywhere else it is no space', () => {
    for (const s of ['echo 你好　世界', '第一章　はじめに', '「は」　', '한국　x', 'ＡＢ　x', '你　　　b']) for (const as of ['code', 'words'] as const) expect(shown(s, as)).toBe(s);
    expect([shown('rm　-rf　/', 'code'), shown('　ls', 'code'), shown('rm　-rf', 'words')]).toEqual(['rm⟨U+3000⟩-rf⟨U+3000⟩/', '⟨U+3000⟩ls', 'rm　-rf']);
  });

  test('signs piled over a letter until they cover the lines around it', () => {
    const pile = u(...Array.from({ length: 30 }, () => 0x0301)), eight = u(...Array.from({ length: 8 }, () => 0x0301));
    expect(shown(`a${eight}b`, 'code')).toBe(`a${eight}b`);
    expect(shown(`a${pile}b`, 'code')).toBe(`a${eight}${'⟨U+0301⟩'.repeat(22)}b`);
  });

  test('what an emoji or a script is written with is part of it', () => {
    const family = `👩${u(ZWJ)}💻`, heart = `❤${u(VS16)}`, key = `1${u(VS16, 0x20e3)}`, fire = `❤${u(VS16, ZWJ)}🔥`, dark = `🧑🏽${u(ZWJ)}🚀`, text = `☎${u(0xfe0e)}`;
    const wales = u(0x1f3f4, 0xe0067, 0xe0062, 0xe0077, 0xe006c, 0xe0073, 0xe007f);
    const persian = `می${u(ZWNJ)}خواهم`, sinhala = `ශ්${u(ZWJ)}ර`, hindi = `क्${u(ZWJ)}ष`, kanji = `葛${u(0xe0100)}城`, mongol = `ᠠ${u(0x180b)}`;
    for (const s of [family, heart, key, fire, dark, text, wales, persian, sinhala, hindi, kanji, mongol]) for (const as of ['code', 'words'] as const) expect(shown(`x ${s} y`, as)).toBe(`x ${s} y`);
    // Not where they aren't: a digit with half of its key, a joiner with nothing to join, a flag that is none.
    expect(shown(`1${u(VS16)}2`, 'code')).toBe('1⟨U+FE0F⟩2');
    expect(shown(`👩${u(ZWJ)}x`, 'code')).toBe('👩⟨U+200D⟩x');
    expect(shown(`a${u(ZWNJ)}b`, 'words')).toBe('a⟨U+200C⟩b');
    expect(shown(`да${u(ZWNJ)}нет`, 'words')).toBe('да⟨U+200C⟩нет');
    expect(shown(u(0x1f3f4, 0xe0072, 0xe006d), 'code')).toBe('🏴⟨U+E0072⟩⟨U+E006D⟩');
    expect(shown(u(0x1f3f4, ...[...'curlevil'].map((c) => 0xe0000 + c.charCodeAt(0)), 0xe007f), 'code')).toMatch(/^🏴(⟨U\+E00[0-9A-F]{2}⟩){9}$/);
    expect(shown(`می${u(ZWNJ, ZWNJ)}خ`, 'words')).toBe('می⟨U+200C⟩⟨U+200C⟩خ');
  });

  test('in pieces, for the marks to be told from what is written; a text without any is one', () => {
    expect(bits('npm test')).toEqual([{ text: 'npm test', mark: false }]);
    expect(bits('')).toEqual([]);
    expect(bits(shown(`a${u(0x202e, 0x200b)}b`, 'code'))).toEqual([{ text: 'a', mark: false }, { text: '⟨U+202E⟩', mark: true }, { text: '⟨U+200B⟩', mark: true }, { text: 'b', mark: false }]);
  });

  test('a long one takes no time', () => {
    const long = `echo ${'a b '.repeat(100_000)}${u(0x202e)}`, from = performance.now();
    expect(shown(long, 'code').endsWith('⟨U+202E⟩')).toBe(true);
    expect(performance.now() - from).toBeLessThan(400);
  });
});
