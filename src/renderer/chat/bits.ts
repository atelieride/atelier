// Work that would hold the window up, done a bit at a time: a key pressed meanwhile waits for one bit at most.

/** In milliseconds. `LATE`: when it begins in a window that isn't drawn. */
const BIT = 4, LATE = 50;

export interface Bits<T> {
  /** Gives it up. */
  stop: () => void;
  /** The rest of it at once, for whom it can't wait: what comes out of it. */
  now: () => T;
}

/** After the next frame, so that what has just changed is drawn first. `got`: what comes out of it, once. */
export function inBits<T>(work: Generator<void, T>, got: (is: T) => void): Bits<T> {
  let its: { is: T } | null = null;
  const stop = (): void => { clearTimeout(timer); cancelAnimationFrame(frame); };
  /** Until then, or to its end. */
  const go = (until: number): void => {
    stop();
    while (!its) {
      const { done, value } = work.next();
      if (done) { its = { is: value }; got(value); }
      else if (performance.now() >= until) { timer = setTimeout(bit, 0); return; }
    }
  };
  const bit = (): void => go(performance.now() + BIT);
  let timer = setTimeout(bit, LATE);
  const frame = requestAnimationFrame(() => { clearTimeout(timer); timer = setTimeout(bit, 0); });
  return { stop, now: () => { go(Infinity); return its!.is; } };
}

/** The whole of it, now. */
export function atOnce<T>(work: Generator<void, T>): T {
  for (;;) { const { done, value } = work.next(); if (done) return value; }
}
