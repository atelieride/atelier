import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { atOnce, inBits } from './bits';

let now = 0;
/** Takes a millisecond for each of its steps. */
function* counting(to: number): Generator<void, string> { for (let i = 0; i < to; i++) { now++; yield; } return `counted to ${to}`; }

/** The window's next frame, where it has one. */
let frames = new Map<number, () => void>();
const drawn = () => { const all = [...frames.values()]; frames.clear(); all.forEach((cb) => cb()); };
/** How far it is after each time it had. */
const goesOn = () => { const at: number[] = []; while (vi.getTimerCount() > 0) { vi.runOnlyPendingTimers(); at.push(now); } return at; };

beforeEach(() => {
  now = 0;
  let last = 0;
  frames = new Map();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { frames.set(++last, cb); return last; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('is all done in one go where it is wanted now', () => { expect(atOnce(counting(100))).toBe('counted to 100'); });

it('begins after the next frame, and goes on for a few milliseconds at a time', () => {
  const got = vi.fn();
  inBits(counting(10), got);
  vi.advanceTimersByTime(20);
  expect(now).toBe(0);
  drawn();
  expect(now).toBe(0);
  vi.advanceTimersByTime(0);
  expect(now).toBe(4);
  expect(goesOn()).toEqual([8, 10]);
  expect(got.mock.calls).toEqual([['counted to 10']]);
});

it('in a window that isn’t drawn soon after, and once', () => {
  const got = vi.fn();
  inBits(counting(10), got);
  expect(goesOn()).toEqual([4, 8, 10]);
  drawn();
  expect(goesOn()).toEqual([]);
  expect(got.mock.calls).toEqual([['counted to 10']]);
});

it('stops where it isn’t wanted any more', () => {
  const got = vi.fn(), stop = inBits(counting(10), got);
  drawn();
  vi.runOnlyPendingTimers();
  stop();
  expect([goesOn(), now]).toEqual([[], 4]);
  inBits(counting(10), got)();
  drawn();
  expect([goesOn(), now, got.mock.calls.length]).toEqual([[], 4, 0]);
});
