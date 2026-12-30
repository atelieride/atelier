// Where the conversation stands on screen: at its end it follows what arrives; scrolled up, nothing moves. Nor does it get
// shorter by itself: the room of what goes away stays, for what comes to fill.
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

/** The room under the last turn, once this one, `was` high, is `now` high. */
export const roomLeft = (room: number, was: number, now: number): number => Math.max(0, room + was - now);

export interface Stick {
  /** The view is at the end, and stays there while the conversation grows: when it was drawn last, and at this moment. */
  following: boolean;
  isFollowing(): boolean;
  toEnd(): void;
  /** At the end still, when it was there: something has just come. */
  stay(): void;
  /** The person did something that changes the page's height: it isn't followed, unless the end is still in sight after it. */
  hold(): void;
  /** Puts the page where `put` says, now and for the moment it takes the turns around to have their real height. */
  keep(put: () => void): void;
  /** The person has set the page going: nothing holds it back. */
  goes(): void;
}

/** How long a place is kept, unless the person moves the page before. */
const KEEP_MS = 400;
/** What changes this soon after the person did something is their doing. */
const THEIRS_MS = 200;
/** How long a page may take to begin to move. */
const GOES_MS = 100;
/** What moves a page by hand. */
export const BY_HAND = ['wheel', 'pointerdown', 'keydown'] as const;

const placeOf = (el: HTMLElement): Place => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight });

/**
 * Keeps `scroller` at the end of `content` while the person is there, and `room`, what is after it, as tall as what went
 * away by itself. `start`: whether it begins at the end. `as`: how the content is shown; shown another way, it leaves no room.
 */
export function useStick(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, room: RefObject<HTMLElement | null>, { start, as }: { start: boolean; as: string }): Stick {
  const [following, setFollowing] = useState(start);
  const now = useRef({ following: start, place: { top: 0, height: 0, view: 0 } });
  const theirs = useRef(-Infinity);
  const kept = useRef<{ put: () => void; until: number } | null>(null);
  const went = useRef(-Infinity);
  const isFollowing = useCallback(() => now.current.following, []);
  const settle = useCallback((v: boolean) => { now.current.following = v; setFollowing(v); }, []);
  const toEnd = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    now.current.place = placeOf(el);
    went.current = -Infinity;
    settle(true);
  }, [scroller, settle]);
  const hold = useCallback(() => { now.current.following = false; theirs.current = performance.now(); }, []);
  const keep = useCallback((put: () => void) => { put(); kept.current = { put, until: performance.now() + KEEP_MS }; }, []);
  const goes = useCallback(() => { kept.current = null; went.current = performance.now(); }, []);
  const frame = useRef(0);
  const stay = useCallback(() => {
    cancelAnimationFrame(frame.current);
    if (!now.current.following) return;
    // Held at its end, a page that has just been set going would stop there, or short of where it goes.
    if (performance.now() - went.current >= GOES_MS) toEnd(); else frame.current = requestAnimationFrame(stay);
  }, [toEnd]);
  useLayoutEffect(() => {
    const el = scroller.current, inner = content.current, under = room.current;
    if (!el || !inner || !under) return;
    let left = 0, last: { turn: Element; height: number; width: number } | null = null;
    const leave = (px: number) => { if (px !== left) { left = px; under.style.height = `${px}px`; } };
    /** A new turn takes the room of the one before it. */
    const fill = () => {
      const turn = inner.lastElementChild, width = inner.clientWidth;
      if (!turn) { last = null; leave(0); return; }
      const { bottom, height } = turn.getBoundingClientRect();
      if (last && !last.turn.isConnected) leave(0);
      // Of another width, everything is of another height.
      else if (last?.width === width && performance.now() - theirs.current > THEIRS_MS) leave(roomLeft(left, last.height, bottom - last.turn.getBoundingClientRect().top));
      last = { turn, height, width };
    };
    const atEnd = () => el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
    const moved = () => {
      const place = placeOf(el);
      const v = follows(now.current.following, now.current.place, place);
      now.current.place = place;
      settle(v);
    };
    // Told after the page is laid out and before it is painted: the end never shows late.
    const sizes = new ResizeObserver(() => {
      fill();
      if (now.current.following) { stay(); return; }
      if (kept.current && performance.now() < kept.current.until) kept.current.put(); else kept.current = null;
      moved();
    });
    // Higher up and at the end at once: the page got shorter. Its new size is looked at in this same frame, with what fills it.
    const scrolled = () => { if (el.scrollTop < now.current.place.top && atEnd()) return; moved(); };
    under.style.height = '0px';
    fill();
    sizes.observe(el);
    sizes.observe(inner);
    if (now.current.following) toEnd(); else now.current.place = placeOf(el);
    el.addEventListener('scroll', scrolled, { passive: true });
    for (const e of BY_HAND) el.addEventListener(e, goes, { passive: true });
    return () => { sizes.disconnect(); cancelAnimationFrame(frame.current); el.removeEventListener('scroll', scrolled); for (const e of BY_HAND) el.removeEventListener(e, goes); };
  }, [scroller, content, room, as, settle, toEnd, stay, goes]);
  return { following, isFollowing, toEnd, stay, hold, keep, goes };
}
