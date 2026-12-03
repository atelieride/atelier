import { expect, test } from 'vitest';
import { watchLook, type LookSources } from './look-watch';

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
