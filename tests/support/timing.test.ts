import { expect, test, vi } from 'vitest';
import { bestTime, bestTimeAsync } from './timing';

test('bestTime: one untimed warm-up, then the fastest of the timed runs', () => {
  let calls = 0;
  // The first timed run stalls (as a busy CI runner can): the best one is reported.
  const ms = bestTime(() => {
    calls++;
    if (calls === 2) { const end = performance.now() + 30; while (performance.now() < end) { /* stall */ } }
  }, 4);
  expect(calls).toBe(5);
  expect(ms).toBeLessThan(30);
});

test('bestTime: a function slow every time is reported slow', () => {
  const ms = bestTime(() => { const end = performance.now() + 5; while (performance.now() < end) { /* slow */ } }, 3);
  expect(ms).toBeGreaterThanOrEqual(5);
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('bestTimeAsync: each run awaited; a run that stalls is not the one reported, one slow every time is', async () => {
  let calls = 0;
  let running = 0;
  let overlapped = false;
  const ms = await bestTimeAsync(async () => {
    calls++;
    overlapped ||= running > 0;
    running++;
    await wait(calls === 2 ? 60 : 0);
    running--;
  }, 4);
  expect(calls).toBe(5);
  expect(overlapped).toBe(false);
  expect(ms).toBeLessThan(60);
  expect(await bestTimeAsync(() => wait(20), 2)).toBeGreaterThanOrEqual(19);
});

test('bestTimeAsync with a time that is enough: no run after the first one within it, all of them while none is', async () => {
  // A clock the runs move by hand: how busy the machine is doesn't count here.
  vi.useFakeTimers({ toFake: ['performance'] });
  try {
    const timed = async (takes: number[]) => {
      let calls = 0;
      const ms = await bestTimeAsync(async () => { vi.advanceTimersByTime(takes[calls++]!); }, takes.length - 1, 40);
      return { calls, ms };
    };
    // The first is the warm-up.
    expect(await timed([0, 60, 70, 60, 10, 60, 5])).toEqual({ calls: 5, ms: 10 });
    expect(await timed([0, 60, 50, 60])).toEqual({ calls: 4, ms: 50 });
  } finally { vi.useRealTimers(); }
});
