import { expect, test } from 'vitest';
import type { ChatMark } from '@shared/chat/marks';
import { atOf, fits, nextOf, placesOf, ticksOf, whenOf } from './ticks';
import type { ChatTurn } from '@shared/chat/types';

const mark = (n: number, o: Partial<ChatMark> = {}): ChatMark => ({ id: `t${n}`, at: 1000 * n, words: `Turn ${n}`, ...o });
const marks = (count: number) => Array.from({ length: count }, (_, i) => mark(i));

test('a mark for each prompt while they fit, closer to each other when there are more; then one for as many as it takes', () => {
  expect(fits(3, 600)).toEqual({ each: 1, pitch: 20 });
  expect(fits(30, 600)).toEqual({ each: 1, pitch: 20 });
  expect(fits(31, 600)).toEqual({ each: 1, pitch: 16 });
  expect(fits(75, 600)).toEqual({ each: 1, pitch: 8 });
  expect(fits(76, 600)).toEqual({ each: 2, pitch: 12 });
  expect(fits(1500, 600)).toEqual({ each: 32, pitch: 12 });
  // However many, they are never higher than there is room for, and none is too small to be pointed at.
  for (const height of [40, 41, 97, 300, 640, 1200]) {
    for (const count of [2, 3, 5, 12, 13, 99, 100, 101, 1499, 1500, 20_000]) {
      const { each, pitch } = fits(count, height)!, ticks = Math.ceil(count / each);
      expect(ticks * pitch, `${count} in ${height}`).toBeLessThanOrEqual(height);
      expect(pitch).toBeGreaterThanOrEqual(8);
      // Not more together than it takes.
      if (each > 1) expect(Math.ceil(count / (each / 2)) * 8, `${count} in ${height}`).toBeGreaterThan(height);
    }
  }
});

test('none for a prompt alone, nor where there is no room', () => {
  expect([fits(0, 600), fits(1, 600), fits(5, 0), fits(5, 39)]).toEqual([null, null, null, null]);
});

test('what stands for several: how many, whether any changed files, whether Claude waits at the last; those there stay what they are as others come', () => {
  const all = marks(7).map((m, i) => (i === 3 ? { ...m, changed: true as const } : m));
  expect(ticksOf(all, 1, false).map((t) => [t.from, t.count, t.is])).toEqual([[0, 1, null], [1, 1, null], [2, 1, null], [3, 1, 'changed'], [4, 1, null], [5, 1, null], [6, 1, null]]);
  expect(ticksOf(all, 4, true)).toEqual([{ from: 0, count: 4, is: 'changed' }, { from: 4, count: 3, is: 'waits' }]);
  expect(ticksOf([...all, mark(7), mark(8)], 4, false).slice(0, 1)).toEqual(ticksOf(all, 4, false).slice(0, 1));
  // Amber before green: it is where one is needed now.
  expect(ticksOf([mark(0), mark(1, { changed: true })], 1, true).map((t) => t.is)).toEqual([null, 'waits']);
});

test('when: the hour of today, with its day otherwise', () => {
  const now = new Date(2026, 11, 30, 15, 0).getTime();
  expect(whenOf(new Date(2026, 11, 30, 9, 5).getTime(), now)).toBe('09:05');
  expect(whenOf(new Date(2026, 11, 28, 9, 5).getTime(), now)).toBe('Mon 28 Dec, 09:05');
  expect(whenOf(new Date(2025, 11, 30, 9, 5).getTime(), now)).toBe('Tue 30 Dec 2025, 09:05');
});

const turn = (id: string, o: Partial<ChatTurn> = {}): ChatTurn => ({ id, at: 1, prompt: { text: id, command: null, images: [] }, items: [], end: null, ...o });

test('which prompt each part of the page is of: its turn, all of its parts, and what goes on by itself after it', () => {
  const page = [turn('c', { prompt: null }), turn('t1'), turn('n', { prompt: null }), turn('x', { left: true }), turn('t2', { part: 'first' }), turn('t2b', { part: 'last', of: 't2' }), turn('t3')];
  expect([...placesOf(page, marks(4))]).toEqual([['c', 0], ['t1', 1], ['n', 1], ['x', 1], ['t2', 2], ['t2b', 2], ['t3', 3]]);
  // What there is before the first prompt of all is of nobody.
  expect([...placesOf([turn('c', { prompt: null }), turn('t0')], marks(1))]).toEqual([['t0', 0]]);
});

test('the one being read: the last that begins at the top or above it', () => {
  const at = (...tops: number[]) => atOf(tops.length, (i) => tops[i]!);
  expect([at(-900, -300, 39, 41, 800), at(-900), at(100, 200), at()]).toEqual([2, 0, 0, -1]);
  // However many there are, few are measured.
  let measured = 0;
  expect(atOf(1000, (i) => { measured++; return i * 100 - 50_000; })).toBe(500);
  expect(measured).toBeLessThan(12);
});

test('up: to the beginning of what is being read, then to the ones before it; down: to the next that begins below', () => {
  const all = marks(9), page = (...tops: [number, number][]) => tops.map(([n, top]) => ({ id: `t${n}`, top }));
  const up = (starts: { id: string; top: number }[], headed: string | null = null) => nextOf(all, starts, -1, headed), down = (starts: { id: string; top: number }[], headed: string | null = null) => nextOf(all, starts, 1, headed);
  expect(up(page([3, -900], [4, -200], [5, 300]))).toBe('t4');
  // One whose beginning is in sight at the top is the one being read, and there is nothing to go back to of it.
  for (const top of [-3, 0, 12, 39]) expect([up(page([3, -900], [4, top], [5, 300])), down(page([3, -900], [4, top], [5, 300]))], `${top}`).toEqual(['t3', 't5']);
  expect([up(page([3, -900], [4, -6], [5, 300])), down(page([3, -900], [4, 42], [5, 300]))]).toEqual(['t4', 't4']);
  expect(down(page([3, -900], [4, -200], [5, 300]))).toBe('t5');
  // Past the first and the last of the page.
  expect([up(page([3, 12], [4, 500])), down(page([3, -500], [4, 12]))]).toEqual(['t2', 't5']);
  // Nothing before the very first, nothing after the last: its beginning, and the end.
  expect([up(page([0, 12])), down(page([7, -500], [8, 12]))]).toEqual(['start', 'end']);
  // On its way to one already: from there.
  expect([up(page([3, -900], [4, -200], [5, 300]), 't4'), down(page([3, -900], [4, -200], [5, 300]), 't5'), up(page([3, 12]), 't0'), down(page([3, 12]), 't8')]).toEqual(['t3', 't6', 'start', 'end']);
  // On its way to the very top.
  expect([up(page([0, -900], [1, 300]), 'start'), down(page([0, -900], [1, 300]), 'start')]).toEqual(['start', 't0']);
  // None begins on the page: in the middle of a long turn.
  expect([nextOf(all, [], -1, null, 't4'), nextOf(all, [], 1, null, 't4'), nextOf(all, [], 1, null, 't8')]).toEqual(['t4', 't5', 'end']);
  expect([up([]), down([])]).toEqual(['start', 'end']);
});
