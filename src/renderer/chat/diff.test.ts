import { describe, expect, test } from 'vitest';
import { diffLines, pieces, sides, type DiffLine } from './diff';

const tell = (lines: (DiffLine | null)[]) => lines.map((l) => (l === null ? '…' : `${l.old ?? '_'} ${l.now ?? '_'} ${l.sign}${l.text}`));

describe('the lines of a diff', () => {
  test('each has its number where it was and where it is; between two pieces far apart, a gap', () => {
    expect(tell(diffLines([
      { oldStart: 3, newStart: 3, lines: [' a', '-b', '+c', '+d', ' e'] },
      { oldStart: 20, newStart: 21, lines: ['+f'] }
    ]))).toEqual(['3 3  a', '4 _ -b', '_ 4 +c', '_ 5 +d', '5 6  e', '…', '_ 21 +f']);
  });

  test('two pieces that touch have no gap; a file made has none before its first line', () => {
    expect(tell(diffLines([{ oldStart: 1, newStart: 1, lines: [' a', '-b'] }, { oldStart: 3, newStart: 2, lines: [' c'] }]))).toEqual(['1 1  a', '2 _ -b', '3 2  c']);
    expect(tell(diffLines([{ oldStart: 0, newStart: 1, lines: ['+a', '+'] }]))).toEqual(['_ 1 +a', '_ 2 +']);
  });

  test('where it was isn\'t known yet: no numbers', () => {
    expect(tell(diffLines([{ oldStart: 0, newStart: 0, lines: ['-a', '+b'] }, { oldStart: 0, newStart: 0, lines: ['-c'] }]))).toEqual(['_ _ -a', '_ _ +b', '…', '_ _ -c']);
  });

  test('what a file\'s end says about its last line is no line of it', () => {
    expect(tell(diffLines([{ oldStart: 1, newStart: 1, lines: ['-a', '\\ No newline at end of file', '+a'] }]))).toEqual(['1 _ -a', '_ 1 +a']);
  });
});

test('side by side: what went next to what came in its place', () => {
  const rows = sides(diffLines([{ oldStart: 1, newStart: 1, lines: [' a', '-b', '-c', '+d', ' e', '+f', '-g', '+h'] }, { oldStart: 30, newStart: 30, lines: [' y', '-z'] }]));
  expect(rows.map((r) => (r === null ? '…' : `${r.was?.text ?? '_'} | ${r.is?.text ?? '_'}`))).toEqual(['a | a', 'b | d', 'c | _', 'e | e', '_ | f', 'g | h', '…', 'y | y', 'z | _']);
});

describe('a text\'s colors, line by line', () => {
  const spans = { colors: ['red', 'blue'], spans: [0, 3, 0, 4, 9, 1] };
  test('the pieces of each line, colored or not', () => {
    expect(pieces('let x = 1\nend', spans)).toEqual([[{ text: 'let', color: 'red' }, { text: ' ' }, { text: 'x = 1', color: 'blue' }], [{ text: 'end' }]]);
    expect(pieces('a\n\nb', { colors: [], spans: [] })).toEqual([[{ text: 'a' }], [], [{ text: 'b' }]]);
  });
  test('a color that goes on over the end of a line does on the next', () => {
    expect(pieces('ab\ncd', { colors: ['red'], spans: [1, 4, 0] })).toEqual([[{ text: 'a' }, { text: 'b', color: 'red' }], [{ text: 'c', color: 'red' }, { text: 'd' }]]);
  });
});
