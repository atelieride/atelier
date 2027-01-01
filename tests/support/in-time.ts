import { atRest, slowness } from './timing';

// For checks that something costs little however much of it there is. A computer that does other things as well, as those
// that run the tests of many people do, has moments when everything takes many times longer: what is slow by itself is
// slow every time.
const TRIES = 4;

/** What `work` takes, in milliseconds of a Mac with nothing else to do: the least of a few tries, or of the first under `most`. */
export function took(work: () => unknown, most: number, slow: () => number = slowness): number {
  let least = Infinity;
  for (let i = 0; i < TRIES && least >= most; i++) {
    const from = performance.now();
    work();
    least = Math.min(least, atRest(performance.now() - from, most, slow));
  }
  return least;
}
