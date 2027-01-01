/**
 * Speed checks in the unit tests: the fastest of `runs` timed calls of `fn`, in ms, after one untimed warm-up (V8
 * compiles it). A busy CI runner can stall any single run, while a slower algorithm makes every run slow: the best
 * run still catches the regression without the noise.
 */
export function bestTime(fn: () => void, runs = 5): number {
  fn();
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

/**
 * bestTime for work that answers later (a git read): each run is awaited before the next. A run within `enough` ends it:
 * a busy runner can slow several in a row, and a check with many runs to spare costs one when the machine is free.
 */
export async function bestTimeAsync(fn: () => Promise<unknown>, runs = 5, enough = 0): Promise<number> {
  await fn();
  let best = Infinity;
  for (let i = 0; i < runs && best >= enough; i++) {
    const t0 = performance.now();
    await fn();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

/** What `yard` takes, once V8 has compiled it, on a Mac with nothing else to do (Apple silicon), in milliseconds. */
export const YARD_MS = 10;
const WORDS = 'The total takes three steps in cart and the page says so'.split(' ');

/** Always the same work, of the kinds the app's own is made of: words put together and looked through, objects, a table, a sort. */
function yard(): unknown {
  const seen = new Map<string, { at: number; text: string }[]>();
  let all = '', letters = 0;
  for (let i = 0; i < 90_000; i++) {
    const text = `${WORDS[i % WORDS.length]}${i % 500}`, had = seen.get(text), it = { at: all.length, text };
    all += text;
    if (had) had.push(it); else seen.set(text, [it]);
  }
  for (const m of all.matchAll(/([a-z]+)(\d+)/gi)) letters += m[1]!.length;
  return [letters, [...seen.values()].sort((a, b) => b.length - a.length || (a[0]!.text < b[0]!.text ? -1 : 1))];
}

/**
 * How many times longer things take here and now than on a Mac with nothing else to do: a runner of CI is two or three
 * times slower, and as much again while it runs other tests. Never less than 1, and never more than 8: past that, what
 * one took says little. Half of the rounds are for the compiler; of the others the middle one counts, as any of them may
 * have had to wait.
 */
export function slowness(work: () => unknown = yard): number {
  const took: number[] = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    work();
    if (i >= 5) took.push(performance.now() - t0);
  }
  return Math.min(8, Math.max(1, took.sort((a, b) => a - b)[2]! / YARD_MS));
}

/**
 * A time in milliseconds of a Mac with nothing else to do: a limit is about the work, not about the computer that runs it.
 * One under `most` is good as it is; of one over it is asked how slow the computer is just then.
 */
export const atRest = (ms: number, most: number, slow: () => number = slowness): number => (ms < most ? ms : ms / slow());
