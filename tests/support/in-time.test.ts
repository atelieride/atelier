import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { took } from './in-time';
import { slowness, YARD_MS } from './timing';

// A clock the work moves by hand: how busy the machine is doesn't count here.
beforeEach(() => { vi.useFakeTimers({ toFake: ['performance'] }); });
afterEach(() => { vi.useRealTimers(); });
const works = (...takes: number[]) => {
  const work = vi.fn(() => { vi.advanceTimersByTime(takes[Math.min(work.mock.calls.length, takes.length) - 1]!); });
  return work;
};

test('took: one try under the limit is enough; else the least of four', () => {
  for (const [takes, tries, ms] of [[[20], 1, 20], [[90, 70, 30, 10], 3, 30], [[90, 70, 80, 60, 10], 4, 60]] as const) {
    const work = works(...takes);
    expect([took(work, 50, () => 1), work.mock.calls.length]).toEqual([ms, tries]);
  }
});

test('took: on a computer slower than a Mac at rest, what goes over the limit counts as what it would take there', () => {
  // Six hundred, where everything takes three times as long, are two hundred; eighteen hundred are too many anywhere.
  expect(took(works(600), 300, () => 3)).toBe(200);
  expect(took(works(1800), 300, () => 3)).toBe(600);
  // How slow it is isn't even asked while there is no need.
  const slow = vi.fn(() => 3);
  expect([took(works(200), 300, slow), slow.mock.calls.length]).toEqual([200, 0]);
});

test('slowness: how many times longer the same work takes than on a Mac at rest, whatever one of its moments was like', () => {
  const after = (...times: number[]) => slowness(works(...times.map((t) => t * YARD_MS)));
  expect(after(4)).toBeCloseTo(4);
  // The first ones are for the compiler, and of the others one may have had to wait.
  expect(after(9, 9, 9, 9, 9, 3, 3, 40, 3, 3)).toBeCloseTo(3);
  // A faster one has no less time; one so slow that nothing could be told from what it takes isn't believed.
  expect([after(0.5), after(100)]).toEqual([1, 8]);
});

test('the work that tells it takes some milliseconds, and no more', () => {
  vi.useRealTimers();
  const from = performance.now(), slow = slowness();
  expect([slow >= 1, slow <= 8, performance.now() - from < 3000]).toEqual([true, true, true]);
});
