import { describe, expect, test } from 'vitest';
import { took } from '../../../tests/support/in-time';
import { ansiLines } from './ansi';

const E = '\u001b';
const plain = (s: string) => ansiLines(s).map((l) => l.map((x) => x.text).join(''));

describe('ansiLines: what a terminal shows of an output, as pieces of text with their look', () => {
  test('text with no codes is itself', () => {
    expect(ansiLines('a\n\nb')).toEqual([[{ text: 'a' }], [], [{ text: 'b' }]]);
  });

  test('the sixteen colors by name, the 256 by number, any other by its value; on text and behind it', () => {
    expect(ansiLines(`${E}[31mred${E}[0m ${E}[92mlime${E}[39m ${E}[44mon blue${E}[49m`)).toEqual([[{ text: 'red', fg: 'red' }, { text: ' ' }, { text: 'lime', fg: 'bright-green' }, { text: ' ' }, { text: 'on blue', bg: 'blue' }]]);
    expect(ansiLines(`${E}[38;5;208ma${E}[48;5;3mb`)).toEqual([[{ text: 'a', fg: '208' }, { text: 'b', fg: '208', bg: 'yellow' }]]);
    expect(ansiLines(`${E}[38;2;255;0;128ma${E}[38:2::1:2:3mb`)).toEqual([[{ text: 'a', fg: '#ff0080' }, { text: 'b', fg: '#010203' }]]);
  });

  test('bold, dim, italic, underlined, crossed out, inverse, and each one off again', () => {
    expect(ansiLines(`${E}[1mb${E}[2md${E}[22mn${E}[3mi${E}[23;4mu${E}[24;9ms${E}[29;7mv${E}[27mn`)).toEqual([[
      { text: 'b', bold: true }, { text: 'd', bold: true, dim: true }, { text: 'n' }, { text: 'i', italic: true }, { text: 'u', under: true }, { text: 's', strike: true }, { text: 'v', inverse: true }, { text: 'n' }
    ]]);
  });

  test('a look goes on over the lines until it is changed, and never into another output', () => {
    expect(ansiLines(`${E}[32ma\nb`)).toEqual([[{ text: 'a', fg: 'green' }], [{ text: 'b', fg: 'green' }]]);
    expect(ansiLines('c')).toEqual([[{ text: 'c' }]]);
  });

  test('a progress bar written forty times is one line, as it was left', () => {
    let s = '';
    for (let i = 1; i <= 40; i++) s += `\r${'#'.repeat(i)}${'.'.repeat(40 - i)} ${i}/40`;
    expect(plain(`${s}\ndone`)).toEqual([`${'#'.repeat(40)} 40/40`, 'done']);
    // Written over with something shorter, the rest stays, unless the line is cleared.
    expect(plain('abcdef\rXY')).toEqual(['XYcdef']);
    expect(plain(`abcdef\r${E}[KXY`)).toEqual(['XY']);
    expect(plain(`abcdef${E}[2K\rXY`)).toEqual(['XY']);
    expect(plain(`abcdef${E}[3D${E}[K!`)).toEqual(['abc!']);
    expect(plain('a\r\nb')).toEqual(['a', 'b']);
  });

  test('lines written again from above', () => {
    expect(plain(`one\ntwo\n${E}[2A${E}[2KONE\n${E}[2KTWO\n`)).toEqual(['ONE', 'TWO']);
    expect(plain(`one\ntwo\n${E}[1Fthree`)).toEqual(['one', 'three']);
    expect(plain(`a\nb\nc${E}[2A${E}[1G${E}[Jz`)).toEqual(['z']);
  });

  test('links are their text, titles and every other code are nothing', () => {
    expect(plain(`${E}]8;;https://example.com${E}\\here${E}]8;;${E}\\ and ${E}]0;title\u0007there${E}[?25l${E}[6n${E}(B${E}=${E}7.`)).toEqual(['here and there.']);
    expect(plain('a\u0007b\u0008c')).toEqual(['ac']);
    // One cut in the middle, at the end of what was kept.
    expect(plain(`a${E}[3`)).toEqual(['a']);
    expect(plain(`a${E}]8;;https://exam`)).toEqual(['a']);
  });

  test('tabs, wide characters and emoji keep their place', () => {
    expect(plain('a\tb')).toEqual(['a       b']);
    expect(plain('日本\rA')).toEqual(['A 本']);
    expect(plain('👍🏽 ok\r')).toEqual(['👍🏽 ok']);
  });

  test('codes that jump far away make no lines without end', () => {
    const lines = ansiLines(`${`${E}[9999C${E}[9999B`.repeat(500)}x`);
    expect(lines.length).toBeLessThan(5000);
    expect(lines.at(-1)!.map((p) => p.text).join('').length).toBeLessThan(20_000);
  });

  test('a huge output full of codes takes no time to speak of', () => {
    const s = `${E}[31mx${E}[0m`.repeat(20_000);
    expect(ansiLines(s)[0]!.length).toBeGreaterThan(0);
    expect(took(() => ansiLines(s), 400)).toBeLessThan(400);
  });
});
