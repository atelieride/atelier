import { describe, expect, test } from 'vitest';
import { APART, looked } from './match';

/** The pieces of `text` that `words` finds, as they are written there. */
const found = (words: string, text: string) => looked(words)!.in(text).map(({ from, to }) => text.slice(from, to));

describe('what is looked for', () => {
  test('capitals and accents make no difference, on either side', () => {
    expect(found('perche', 'Perché no? PERCHÉ, perche')).toEqual(['Perché', 'PERCHÉ', 'perche']);
    expect(found('PERCHÉ', 'perche e perché')).toEqual(['perche', 'perché']);
    expect(found('zurich', 'Zürich, ZÜRICH')).toEqual(['Zürich', 'ZÜRICH']);
    expect(found('Łódź', 'Łódz')).toEqual(['Łódz']);
    expect(found('αθηνα', 'Αθήνα')).toEqual(['Αθήνα']);
  });

  test('nor does the way an accent is written: the piece found has all of its letters', () => {
    const apart = 'perche\u0301 no';
    expect(found('perché', apart)).toEqual(['perche\u0301']);
    expect(found('perche', apart)).toEqual(['perche\u0301']);
    expect(found('e\u0301', 'é e')).toEqual(['é', 'e']);
    expect(found('ệ', 'e e\u0323\u0302 ệ')).toEqual(['e', 'e\u0323\u0302', 'ệ']);
    // Letters made of more than one, as a file's name may have them on a Mac.
    expect(found('한글', '한글 한글'.normalize('NFC'))).toEqual(['한글', '한글']);
    expect(found('한글', '한글'.normalize('NFD'))).toEqual(['한글'.normalize('NFD')]);
    expect(found('한글'.normalize('NFD'), '한글')).toEqual(['한글']);
    expect(found('ガ', 'ガ'.normalize('NFD'))).toEqual(['ガ'.normalize('NFD')]);
  });

  test('words are found over the end of a line, however many spaces are between them', () => {
    expect(found('the total', 'the\n  total, the total, thetotal')).toEqual(['the\n  total', 'the total']);
    expect(found('  the   total ', 'the total')).toEqual(['the total']);
    expect(found('a b', 'a\u00a0b')).toEqual(['a\u00a0b']);
  });

  test('quotes and hyphens are what they look like', () => {
    expect(found(`it's`, 'it’s, it\'s, itʼs')).toEqual(['it’s', `it's`, 'itʼs']);
    expect(found('it’s', `it's`)).toEqual([`it's`]);
    expect(found('"cart"', '“cart” "cart"')).toEqual(['“cart”', '"cart"']);
    expect(found('pre-set', 'pre\u2011set pre-set')).toEqual(['pre\u2011set', 'pre-set']);
  });

  test('a path is found however its folders are set apart', () => {
    expect(found('src/cart', 'src/cart src\\cart')).toEqual(['src/cart', 'src\\cart']);
    expect(found('src\\cart', 'src/cart src\\cart')).toEqual(['src\\cart']);
  });

  test('every other sign is itself', () => {
    for (const sign of ['a.b', 'f(x)', '[0]', 'a|b', '$1', '^', '*', '\\d', '{2}', '?.', '#', '&', '~', '=>', '-'])
      expect(found(sign, `xx ${sign} axb`), sign).toEqual([sign]);
  });

  test('a letter outside the first plane is one letter', () => {
    expect(found('🧪', 'a 🧪 b 🧪')).toEqual(['🧪', '🧪']);
    expect(looked('🧪')!.in('a 🧪')).toEqual([{ from: 2, to: 4 }]);
    // Half of one is nothing that can be read, and matches nothing.
    expect(found('\ud83e', 'a 🧪')).toEqual([]);
  });

  test('what stands apart is never read as one', () => {
    expect(found('ab', `a${APART}b`)).toEqual([]);
    expect(found('a b', `a${APART}b`)).toEqual([]);
    expect(found('a b', `a ${APART} b`)).toEqual([]);
  });

  test('nothing to look for', () => {
    for (const none of ['', '  ', '\n']) expect(looked(none)).toBeNull();
  });

  test('one after the other, never one over the other, and no more than wanted', () => {
    expect(looked('aa')!.in('aaaaa')).toEqual([{ from: 0, to: 2 }, { from: 2, to: 4 }]);
    expect(looked('a')!.in('a'.repeat(50), 3)).toHaveLength(3);
    const one = looked('a')!;
    // Asked again, it begins again, wherever it stopped.
    expect([one.in('aa', 1), one.in('a')]).toEqual([[{ from: 0, to: 1 }], [{ from: 0, to: 1 }]]);
    expect([one.is('xa'), one.is('xa'), one.is('x')]).toEqual([true, true, false]);
  });
});
