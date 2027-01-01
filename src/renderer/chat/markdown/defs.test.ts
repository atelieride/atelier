import { describe, expect, it } from 'vitest';
import { took } from '../../../../tests/support/in-time';
import { NO_DEFS, namesIn, same, saidOf, yetToSay, type Defs } from './defs';

const defs = (links: [string, string][], notes: string[] = []): Defs => ({ links: new Map(links), notes: new Set(notes) });

it('the names in a text are those between brackets, as Markdown compares them', () => {
  expect([...namesIn('see [the  Rule][A\nb], [^1] and [x\\]y], not [] nor [[z]')]).toEqual(['the rule', 'a b', '^1', 'x\\]y', 'z']);
  expect(namesIn('none').size).toBe(0);
  // One that is written, and isn't a bracket's.
  expect([...namesIn('not \\[this], but \\\\[that] and `\\`[code]')]).toEqual(['that', 'code']);
});

it('two texts say the same when each name stands for the same', () => {
  expect(same(NO_DEFS, defs([]))).toBe(true);
  expect(same(defs([['a', 'x'], ['b', 'y']], ['1']), defs([['b', 'y'], ['a', 'x']], ['1']))).toBe(true);
  for (const other of [defs([['a', 'x']], []), defs([['a', 'z']], ['1']), defs([['b', 'x']], ['1']), defs([['a', 'x']], ['2']), defs([['a', 'x'], ['b', 'y']], ['1'])]) expect(same(defs([['a', 'x']], ['1']), other)).toBe(false);
});

it('what some names stand for changes only with them', () => {
  const names = namesIn('[a] [^b] [c]'), of = (d: Defs) => saidOf(names, d);
  expect(of(NO_DEFS)).toBe('');
  expect(of(defs([['z', 'x']], ['z', 'a']))).toBe('');
  expect(of(defs([['a', 'x'], ['z', 'x']]))).toBe(of(defs([['a', 'x']])));
  const all = [defs([['a', 'x']]), defs([['a', 'y']]), defs([['c', 'x']]), defs([], ['b']), defs([['a', 'x']], ['b'])].map(of);
  expect(new Set(['', ...all]).size).toBe(all.length + 1);
});

describe('the names that nothing says yet', () => {
  const yet = (text: string) => { const names: string[] = []; yetToSay(text, (n) => names.push(n)); return names; };
  it('are looked for in no time, whatever it is that isn’t over', () => {
    const links = Array.from({ length: 400 }, (_, i) => `[item ${i}](https://example.com/${i})`).join(' | ');
    for (const text of [`Pages: [ ${links} ]`, `[${links}`, `![${links}`, '[^'.repeat(15_000), '\\['.repeat(15_000), '['.repeat(30_000), '[a]['.repeat(7500), '[a]('.repeat(7500)]) {
      expect(took(() => { yet(text); namesIn(text); }, 100), text.slice(0, 20)).toBeLessThan(100);
    }
    expect(yet(`Pages: [ ${links} | [the last][page] ]`)).toEqual(['page']);
    expect(yet(`[all of ${links.replaceAll(' |', ',')}][their page]`)).toEqual(['their page']);
  });
  it('are a link’s, a picture’s or a note’s when nothing else is written that way', () => {
    for (const [text, names] of [
      ['see [the rule][Rule].', ['rule']], ['see [The Docs][].', ['the docs']], ['**[the rule][a]**', ['a']], ['![x][pic]', ['pic']], ['[![Build state][badge]][home page]', ['badge', 'home page']],
      ['a[^1]', ['^1']], ['[^12] a', ['^12']], ['it is so.[^source]', ['^source']], ['so[^my-note_2]', ['^my-note_2']]
    ] as const) expect([text, yet(text)]).toEqual([text, names]);
  });
  it('or are only what is written', () => {
    for (const text of ['dp[i][j]', '[row][col]', '[row + 1][col]', '[a - b][c]', 'grid[the row][col]', 'f(x)[the row][col]', 'a[0][]', '[][x]', '[x][^1x', '[^abc]', 'x [^source] y', 'x[^a-z]', 'x[^word]+', 'x[^word]*', 'x[^word]{2}', '"[^word]"', 'x[^\\d]']) expect([text, yet(text)]).toEqual([text, []]);
  });
});
