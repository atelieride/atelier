// Where the conversation stands on screen: at its end it follows what arrives; scrolled up, nothing moves.
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Coming down, the end is reached this near to it. */
const NEAR = 40;
/** This much of what a row opened is enough to see that it did. */
const ENOUGH = 160;
/** The prompt being read, pinned over the top. */
const PIN = 44;

export interface Place { top: number; height: number; view: number }

/** Whether a view that followed the end (`was`), or didn't, does after it went from `before` to `now`. */
export function follows(was: boolean, before: Place, now: Place): boolean {
  const left = now.height - now.top - now.view;
  if (left <= 1) return true;
  if (now.top < before.top) return false;
  return was || (now.top > before.top && left <= NEAR);
}

interface Span { top: number; bottom: number }

/** How far up a row opened by hand moves so that what it opened, down to `end`, can be seen: only when it can't. */
export function toReveal(row: Span, end: number, view: Span): number {
  if (view.bottom - row.bottom >= ENOUGH) return 0;
  return Math.max(0, Math.min(end - view.bottom, row.top - view.top - PIN));
}

export interface Stick {
  /** The view is at the end, and stays there while the conversation grows. */
  following: boolean;
  toEnd(): void;
  /** The person did something that changes the page's height: it isn't followed, unless the end is still in sight after it. */
  hold(): void;
  /** Puts the page where `put` says, now and for the moment it takes the turns around to have their real height. */
  keep(put: () => void): void;
}

/** How long a place is kept, unless the person moves the page before. */
const KEEP_MS = 400;

const placeOf = (el: HTMLElement): Place => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight });

/** Keeps `scroller` at the end of `content` while the person is there. `start`: whether it begins there. */
export function useStick(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, start: boolean): Stick {
  const [following, setFollowing] = useState(start);
  const now = useRef({ following: start, place: { top: 0, height: 0, view: 0 } });
  const kept = useRef<{ put: () => void; until: number } | null>(null);
  const settle = useCallback((v: boolean) => { now.current.following = v; setFollowing(v); }, []);
  const toEnd = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    now.current.place = placeOf(el);
    settle(true);
  }, [scroller, settle]);
  const hold = useCallback(() => { now.current.following = false; }, []);
  const keep = useCallback((put: () => void) => { put(); kept.current = { put, until: performance.now() + KEEP_MS }; }, []);
  useLayoutEffect(() => {
    const el = scroller.current, inner = content.current;
    if (!el || !inner) return;
    const moved = () => {
      const place = placeOf(el);
      const v = follows(now.current.following, now.current.place, place);
      now.current.place = place;
      settle(v);
    };
    // Told after the page is laid out and before it is painted: the end never shows late.
    const sizes = new ResizeObserver(() => {
      if (now.current.following) { toEnd(); return; }
      if (kept.current && performance.now() < kept.current.until) kept.current.put(); else kept.current = null;
      moved();
    });
    const theirs = () => { kept.current = null; };
    sizes.observe(el);
    sizes.observe(inner);
    if (now.current.following) toEnd(); else now.current.place = placeOf(el);
    el.addEventListener('scroll', moved, { passive: true });
    const BY_HAND = ['wheel', 'pointerdown', 'keydown'] as const;
    for (const e of BY_HAND) el.addEventListener(e, theirs, { passive: true });
    return () => { sizes.disconnect(); el.removeEventListener('scroll', moved); for (const e of BY_HAND) el.removeEventListener(e, theirs); };
  }, [scroller, content, settle, toEnd]);
  return { following, toEnd, hold, keep };
}
