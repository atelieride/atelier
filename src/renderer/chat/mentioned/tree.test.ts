import { describe, expect, test } from 'vitest';
import type { Mention } from '@shared/chat/mentions';
import type { Listed, Row } from './list';
import { HEAD_H, ROW_H, WORDS, linesOf, stepTo, topsOf, type Line } from './tree';

// The list as a tree of lines: heads, rows, the mentions of an open one; filtered, folded, and walked with the keyboard.

const mention = (n: number, text = 'Look here'): Mention => ({ turn: 'u1', item: 'a1', at: 'p0', from: 0, to: 4, n, who: 'claude', when: null, line: null, label: null, around: { text, from: 0, to: 4 } });
const row = (id: string, more: Partial<Row> = {}): Row => ({ id, in: 'files', name: id, under: 'src', path: `/p/src/${id}`, line: null, away: false, gone: false, here: false, count: 1, mentions: [mention(1)], shown: more.mentions ?? [mention(1)], ...more });
const listed = (rows: Row[], steps: Row[] = []): Listed => ({ state: 'ready', rows, steps, waiting: 0, count: rows.length, more: false });
const NO = { q: '', shut: new Set<string>(), open: new Set<string>() };
const said = (lines: readonly Line[]) => lines.map((l) => (l.k === 'head' ? `${l.in} ${l.count}${l.open ? '' : ' shut'}` : l.k === 'row' ? `- ${l.row.name}${l.open ? ' open' : ''}` : `-- ${l.m.n}`));

const ALL = listed(
  [row('a.ts', { count: 2, mentions: [mention(4), mention(2)] }), row('b.ts'), row('pr', { in: 'code', name: 'The fix', under: 'acme/shop#12', path: undefined, url: 'https://github.com/acme/shop/pull/12' })],
  [row('c.ts', { count: 0, mentions: [] })]
);

describe('lines', () => {
  test('a head for each section that has something, its rows under it; what only the steps had comes last', () => {
    expect(said(linesOf(ALL, NO))).toEqual(['files 2', '- a.ts', '- b.ts', 'code 1', '- The fix', 'steps 1', '- c.ts']);
  });

  test('folded, a section keeps its head; an open row has its mentions under it, the last first; one of the steps has none', () => {
    expect(said(linesOf(ALL, { ...NO, shut: new Set(['code', 'steps']), open: new Set(['a.ts', 'c.ts']) }))).toEqual(['files 2', '- a.ts open', '-- 4', '-- 2', '- b.ts', 'code 1 shut', 'steps 1 shut']);
    expect(said(linesOf(ALL, { ...NO, shut: new Set(['files', 'code']), open: new Set(['c.ts']) }))).toEqual(['files 2 shut', 'code 1 shut', 'steps 1', '- c.ts']);
  });

  test('under an open row are the mentions it was opened with, not those that came since', () => {
    const since = listed([row('a.ts', { count: 3, mentions: [mention(9), mention(4), mention(2)], shown: [mention(4), mention(2)] }), row('b.ts')]);
    expect(said(linesOf(since, { ...NO, open: new Set(['a.ts']) }))).toEqual(['files 2', '- a.ts open', '-- 4', '-- 2', '- b.ts']);
  });

  test('the filter looks in names, folders and addresses, every word of it, whatever the case; the heads count what is left', () => {
    const only = (q: string) => said(linesOf(ALL, { ...NO, q }));
    expect(only('A.TS')).toEqual(['files 1', '- a.ts']);
    expect(only(' acme 12 ')).toEqual(['code 1', '- The fix']);
    expect(only('src c.ts')).toEqual(['steps 1', '- c.ts']);
    expect(only('pull/12')).toEqual(['code 1', '- The fix']);
    expect(only('nothing')).toEqual([]);
  });

  test('where each is among its own, as a tree tells it', () => {
    const at = linesOf(ALL, { ...NO, open: new Set(['a.ts']) }).map((l) => [l.level, l.pos, l.size]);
    expect(at).toEqual([[1, 1, 3], [2, 1, 2], [3, 1, 2], [3, 2, 2], [2, 2, 2], [1, 2, 3], [2, 1, 1], [1, 3, 3], [2, 1, 1]]);
  });

  test('a file that is mentioned and was in the steps too, for as long as it waits, is two lines with names of their own', () => {
    const keys = linesOf(listed([row('a.ts')], [row('a.ts')]), NO).map((l) => l.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

test('how tall each line is: a mention as its words need, one line of them or two', () => {
  const lines = linesOf(listed([row('a.ts', { count: 2, mentions: [mention(4, 'short'), mention(2, 'long')] })]), { ...NO, open: new Set(['a.ts']) });
  expect(topsOf(lines, (words) => words === 'short')).toEqual([0, HEAD_H, HEAD_H + ROW_H, HEAD_H + ROW_H + WORDS.one, HEAD_H + ROW_H + WORDS.one + WORDS.two]);
});

describe('the keyboard, as in any tree', () => {
  const lines = linesOf(ALL, { ...NO, shut: new Set(['steps']), open: new Set(['a.ts']) });
  const at = (key: string, i: number) => stepTo(lines, i, key);
  test('up and down, to the ends', () => {
    expect([at('ArrowDown', -1), at('ArrowDown', 0), at('ArrowUp', 1), at('ArrowUp', 0), at('Home', 4), at('End', 0), at('ArrowDown', lines.length - 1)])
      .toEqual([{ to: 0 }, { to: 1 }, { to: 0 }, { to: 0 }, { to: 0 }, { to: lines.length - 1 }, { to: lines.length - 1 }]);
  });
  test('right opens what is closed, then goes in; left goes out, then closes', () => {
    // files, a.ts open, its two mentions, b.ts, code, The fix, steps shut.
    expect([at('ArrowRight', 7), at('ArrowRight', 0), at('ArrowRight', 1), at('ArrowRight', 4), at('ArrowRight', 2)]).toEqual([{ toggle: 7 }, { to: 1 }, { to: 2 }, { toggle: 4 }, null]);
    expect([at('ArrowLeft', 3), at('ArrowLeft', 1), at('ArrowLeft', 4), at('ArrowLeft', 0), at('ArrowLeft', 7)]).toEqual([{ to: 1 }, { toggle: 1 }, { to: 0 }, { toggle: 0 }, null]);
  });
  test('a row of the steps has nothing to open', () => {
    const steps = linesOf(listed([], [row('c.ts', { count: 0, mentions: [] })]), NO);
    expect([stepTo(steps, 1, 'ArrowRight'), stepTo(steps, 1, 'ArrowLeft'), stepTo(steps, 1, 'x')]).toEqual([null, { to: 0 }, null]);
  });
});
