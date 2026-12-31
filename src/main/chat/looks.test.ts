import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Looks } from './looks';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => { vi.useRealTimers(); });

/** `at`: when it was looked at, in ms from the beginning. `took`: how long each look takes. */
function setup(took = 0) {
  const s = { news: 'a' as string | null, at: [] as number[], took };
  const looks = new Looks({
    news: () => s.news,
    look: async () => { s.at.push(Date.now() - 1_000_000); if (s.took > 0) await new Promise<void>((r) => { setTimeout(r, s.took); }); }
  });
  return Object.assign(s, { looks, passes: (ms: number) => vi.advanceTimersByTimeAsync(ms) });
}

test('after something happened it is looked at a few times, then seldom', async () => {
  const s = setup();
  s.looks.heard('t');
  await s.passes(10_000);
  expect(s.at).toEqual([100, 300, 600, 1000, 1600, 4600, 7600]);
});

test('news brings the next look nearer, though nobody says that there are any', async () => {
  const s = setup();
  s.looks.heard('t');
  await s.passes(5000);
  s.at.length = 0;
  s.news = 'b';
  await s.passes(1000);
  expect(s.at).toEqual([5150, 5350, 5650]);
  // The same news again are none.
  s.at.length = 0;
  s.looks.heard('t');
  await s.passes(100);
  expect(s.at).toEqual([6050]);
});

test('with nothing to look for nothing is read, nor is there anything that waits', async () => {
  const s = setup();
  s.news = null;
  s.looks.heard('t');
  expect(vi.getTimerCount()).toBe(0);
  s.news = 'a';
  s.looks.heard('t');
  s.news = null;
  await s.passes(1000);
  expect([s.at, vi.getTimerCount()]).toEqual([[], 0]);
  s.news = 'a';
  s.looks.heard('t');
  s.looks.heard('u');
  s.looks.clear();
  expect(vi.getTimerCount()).toBe(0);
  // From then on it is as if nobody had ever looked.
  s.looks.heard('t');
  await s.passes(100);
  expect(s.at).toHaveLength(1);
});

test('what happens while it is read is looked for at once', async () => {
  const s = setup(20);
  s.looks.heard('t');
  await s.passes(110);
  s.news = 'b';
  s.looks.heard('t');
  await s.passes(500);
  expect(s.at).toEqual([100, 200, 450]);
});

test('a screen that takes long to read is read less often, whatever happens', async () => {
  const s = setup(200);
  s.looks.heard('t');
  await s.passes(12_000);
  // Four times as long goes by in between; with no news twenty times.
  expect(s.at).toEqual([100, 1100, 2100, 3100, 4100, 8300]);
  // Somebody types all the time.
  s.at.length = 0;
  for (let i = 0; i < 40; i++) { s.news = `k${i}`; await s.passes(100); }
  expect(s.at.length).toBeLessThanOrEqual(5);
  expect(s.at.length).toBeGreaterThanOrEqual(3);
});

test('one look at a time; and one that failed is one all the same', async () => {
  const s = setup(3000);
  s.looks.heard('t');
  await s.passes(2500);
  s.news = 'b';
  await s.passes(400);
  expect(s.at).toEqual([100]);
  const failing = new Looks({ news: () => 'a', look: () => { s.at.push(-1); return Promise.reject(new Error('no screen')); } });
  failing.heard('t');
  await s.passes(1000);
  expect(s.at.filter((x) => x === -1)).toHaveLength(4);
  failing.clear();
});
