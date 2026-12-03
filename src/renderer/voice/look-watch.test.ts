import { expect, test } from 'vitest';
import { watchDensity, watchLook, type LookSources } from './look-watch';

/** A media query that can be told to change. */
function fakeMedia() {
  const ls = new Set<() => void>();
  return {
    ls,
    addEventListener: (_: string, l: () => void) => { ls.add(l); },
    removeEventListener: (_: string, l: () => void) => { ls.delete(l); },
    fire: () => { for (const l of [...ls]) l(); }
  };
}

function sources() {
  const dark = fakeMedia();
  const motion = fakeMedia();
  let root: (() => void) | null = null;
  const src: LookSources = {
    watchRoot: (cb) => { root = cb; return () => { root = null; }; },
    media: [dark as unknown as LookSources['media'][number], motion as unknown as LookSources['media'][number]]
  };
  return { src, dark, motion, changeRoot: () => root?.(), rootWatched: () => root !== null };
}

test('the colours are read again when the system switches between light and dark', () => {
  const s = sources();
  let reads = 0;
  watchLook(s.src, () => { reads++; });
  s.dark.fire();
  expect(reads).toBe(1);
  s.motion.fire();
  expect(reads).toBe(2);
});

test('the colours are read again when the theme, the window or Reduce motion change on the root', () => {
  const s = sources();
  let reads = 0;
  watchLook(s.src, () => { reads++; });
  s.changeRoot();
  expect(reads).toBe(1);
});

test('stopping the watch lets go of the root and of every media query', () => {
  const s = sources();
  let reads = 0;
  const stop = watchLook(s.src, () => { reads++; });
  stop();
  s.dark.fire();
  s.motion.fire();
  s.changeRoot();
  expect(reads).toBe(0);
  expect(s.dark.ls.size + s.motion.ls.size).toBe(0);
  expect(s.rootWatched()).toBe(false);
});

test('moving to a screen of another pixel density refits the drawing, and the next move is watched from the new density', () => {
  let dpr = 1;
  const queries = new Map<string, ReturnType<typeof fakeMedia>>();
  const media = (q: string) => { const m = fakeMedia(); queries.set(q, m); return m as unknown as MediaQueryList; };
  let fits = 0;
  const stop = watchDensity(media, () => dpr, () => { fits++; });
  expect([...queries.keys()]).toEqual(['(resolution: 1dppx)']);
  dpr = 2;
  queries.get('(resolution: 1dppx)')!.fire();
  expect(fits).toBe(1);
  // The old query is let go; the new one is for 2×.
  expect(queries.get('(resolution: 1dppx)')!.ls.size).toBe(0);
  expect(queries.get('(resolution: 2dppx)')!.ls.size).toBe(1);
  dpr = 1;
  queries.get('(resolution: 2dppx)')!.fire();
  expect(fits).toBe(2);
  stop();
  for (const m of queries.values()) expect(m.ls.size).toBe(0);
});
