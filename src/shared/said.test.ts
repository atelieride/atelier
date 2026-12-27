import { expect, test } from 'vitest';
import { saidFit, saidFold, saidLine, saidQuery, saidSnippet } from './said';

const marked = (text: string, query: string) => {
  const { snippet, ranges } = saidSnippet(text, saidQuery(query)!);
  return ranges.reduceRight((s, [a, b]) => `${s.slice(0, a)}[${s.slice(a, b)}]${s.slice(b)}`, snippet);
};

test('a message as a line: no bold, no code marks, no breaks', () => {
  expect(saidLine('I used **30 s** of `clock skew`,\n\n```ts\nconst a = 1;\n```')).toBe('I used 30 s of clock skew, ts const a = 1;');
});

test('a query: too short says nothing; capitals and accents don’t count, on either side', () => {
  expect(saidQuery('  ab ')).toBeNull();
  expect(saidQuery('Perché  no')).toEqual({ phrase: 'perche no', words: ['perche', 'no'] });
  const q = saidQuery('clock skew')!;
  expect(['the Clock Skew here', 'skew of the clock', 'a clock'].map((s) => saidFit(saidFold(s), q))).toEqual(['phrase', 'words', null]);
});

test('the piece shown: the query marked where it is, in the text as written', () => {
  expect(marked('I used 30 s of clock skew, because', 'Clock Skew')).toBe('I used 30 s of [clock skew], because');
  expect(marked('la perchè e il PERCHÉ', 'perche')).toBe('la [perchè] e il [PERCHÉ]');
  expect(marked('skew of the clock, a clock', 'clock skew')).toBe('[skew] of the [clock], a [clock]');
  // Words one inside the other are marked once.
  expect(marked('the login form', 'login log')).toBe('the [login] form');
});

test('written another way it is the same word: quotes, a final sigma, an accent apart from its letter', () => {
  const fits = (text: string, query: string) => saidFit(saidFold(text), saidQuery(query)!);
  expect([fits('it doesn’t round', "doesn't"), fits("it doesn't round", 'doesn’t'), fits('the “leeway” here', '"leeway"')]).toEqual(['phrase', 'phrase', 'phrase']);
  expect(marked('it doesn’t round', "doesn't")).toBe('it [doesn’t] round');
  expect([marked('ο δρόμος εδώ', 'δρομος'), marked('ΔΡΟΜΟΣ', 'δρόμος')]).toEqual(['ο [δρόμος] εδώ', '[ΔΡΟΜΟΣ]']);
  expect(marked('la perche\u0301 si', 'perché')).toBe('la [perche\u0301] si');
});

test('a word of two signs is enough where a sign is a syllable, and is marked whole', () => {
  expect([saidQuery('時計')?.phrase, saidQuery('時'), saidQuery('각'), saidQuery('ab')]).toEqual(['時計', null, null, null]);
  expect(marked('サーバーの時計がずれる', '時計')).toBe('サーバーの[時計]がずれる');
  expect(marked('서버 시각 차이', '시각')).toBe('서버 [시각] 차이');
  // Its last sign still being typed: the one it is part of is marked.
  expect(marked('서버 시각 차이', '시가')).toBe('서버 [시각] 차이');
});

test('a match longer than the piece shown is shown and marked whole', () => {
  const long = 'x'.repeat(199);
  expect(marked(`${'before '.repeat(10)}${long} after`, long)).toContain(`[${long}]`);
});

test('a long message is cut around the query, at a word', () => {
  const text = `${'before '.repeat(30)}the clock skew ${'after '.repeat(60)}`.trim();
  const { snippet, ranges } = saidSnippet(text, saidQuery('clock skew')!);
  expect(snippet.startsWith('…before ')).toBe(true);
  expect(snippet.endsWith('…')).toBe(true);
  expect(snippet.length).toBeLessThanOrEqual(242);
  expect(snippet.slice(...ranges[0]!)).toBe('clock skew');
  // No word to cut at: the piece starts with the query.
  expect(saidSnippet(`${'x'.repeat(200)}needle`, saidQuery('needle')!)).toEqual({ snippet: '…needle', ranges: [[1, 7]] });
});
