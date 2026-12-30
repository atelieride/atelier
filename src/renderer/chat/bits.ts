// Work that would hold the window up, done a bit at a time: a key pressed meanwhile waits for one bit at most.

/** In milliseconds. `LATE`: when it begins in a window that isn't drawn. */
const BIT = 4, LATE = 50;

/** After the next frame, so that what has just changed is drawn first. `got`: what comes out of it. The function it returns gives the work up. */
export function inBits<T>(work: Generator<void, T>, got: (is: T) => void): () => void {
  const stop = (): void => { clearTimeout(timer); cancelAnimationFrame(frame); };
  const go = (): void => {
    stop();
    const until = performance.now() + BIT;
    for (;;) {
      const { done, value } = work.next();
      if (done) return got(value);
      if (performance.now() >= until) { timer = setTimeout(go, 0); return; }
    }
  };
  let timer = setTimeout(go, LATE);
  const frame = requestAnimationFrame(() => { clearTimeout(timer); timer = setTimeout(go, 0); });
  return stop;
}

/** The whole of it, now. */
export function atOnce<T>(work: Generator<void, T>): T {
  for (;;) { const { done, value } = work.next(); if (done) return value; }
}
