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

/**
 * Whether a view that followed the end (`was`), or didn't, does after it went from `before` to `now`. `alone`: nobody has
 * touched it since it was put there. The browser moves it too: by as much as what is above it has changed, at its end twice.
 */
export function follows(was: boolean, before: Place, now: Place, alone = false): boolean {
  const left = now.height - now.top - now.view, up = before.top - now.top;
  // What is over the field has taken all its room.
  if (now.view === 0) return was;
  if (left <= 1) return true;
  if (up > 0) return was && alone && up <= 2 * Math.abs(now.height - before.height) + 1;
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
  /** Whether the browser is moving the page, for a key or the wheel: put somewhere else, it goes on from there by what was left. */
  isMoving(): boolean;
  /** At once, and again when it has stopped if it was moving. */
  toEnd(): void;
  /** The same by a key. While the page is moving its own way there is gone: only the browser's keys turn it round. */
  byKey(e: { preventDefault(): void }): void;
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
/** The keys the browser moves one with, a little at a time. */
const GLIDES = new Set(['Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', ' ']);
/** The browser's way to an end is over well before this. */
const ARRIVES_MS = 1000;

const placeOf = (el: HTMLElement): Place => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight });

/**
 * Keeps `scroller` at the end of `content` while the person is there, and `room`, what is after it, as tall as what went
 * away by itself. `start`: whether it begins at the end. `as`: how the content is shown; shown another way, it leaves no room.
 * `apart`: it isn't the conversation's last part: where it ends there is nothing to follow.
 */
export function useStick(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, room: RefObject<HTMLElement | null>, { start, as, apart }: { start: boolean; as: string; apart: boolean }): Stick {
  const [following, setFollowing] = useState(start);
  const now = useRef({ following: start, place: { top: 0, height: 0, view: 0 } });
  const theirs = useRef(-Infinity);
  const kept = useRef<{ put: () => void; until: number } | null>(null);
  const went = useRef(-Infinity), alone = useRef(true);
  /** `on`: the page is moving. `since`: when a key or the wheel last set it going. `was`: it was on its way as that came. `ends`: when it was last told to go to its end, whichever way it goes. */
  const glide = useRef({ on: false, since: -Infinity, was: false, ends: -Infinity });
  const far = useRef(apart);
  far.current = apart;
  const isFollowing = useCallback(() => now.current.following, []);
  const settle = useCallback((v: boolean) => { now.current.following = v; setFollowing(v); }, []);
  const put = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    now.current.place = placeOf(el);
    settle(true);
  }, [scroller, settle]);
  const isMoving = useCallback(() => glide.current.on || performance.now() - glide.current.since < GOES_MS, []);
  const toEnd = useCallback(() => {
    glide.current.ends = isMoving() ? performance.now() : -Infinity;
    went.current = -Infinity;
    alone.current = true;
    put();
  }, [isMoving, put]);
  const byKey = useCallback((e: { preventDefault(): void }) => {
    const g = glide.current;
    if (g.was) { g.ends = performance.now(); return; }
    e.preventDefault();
    g.since = -Infinity;
    toEnd();
  }, [toEnd]);
  const hold = useCallback(() => { now.current.following = false; theirs.current = performance.now(); }, []);
  const keep = useCallback((put: () => void) => {
    const el = scroller.current;
    put();
    kept.current = { put, until: performance.now() + KEEP_MS };
    // Whoever was on the way to the end is here now.
    glide.current.ends = -Infinity;
    if (!el) return;
    // Put near the end, it hasn't come down to it: it is where it was put, and follows nothing.
    const place = now.current.place = placeOf(el);
    settle(!far.current && follows(false, place, place));
  }, [scroller, settle]);
  const goes = useCallback(() => { kept.current = null; went.current = performance.now(); alone.current = false; glide.current.ends = -Infinity; }, []);
  const frame = useRef(0);
  const stay = useCallback(() => {
    cancelAnimationFrame(frame.current);
    if (!now.current.following) return;
    // Held at its end, a page that has just been set going would stop there, or short of where it goes.
    if (performance.now() - went.current >= GOES_MS) put(); else frame.current = requestAnimationFrame(stay);
  }, [put]);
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
      const place = placeOf(el), { following: was, place: before } = now.current, v = !far.current && follows(was, before, place, alone.current);
      if (v && place.top < before.top) { put(); return; }
      now.current.place = place;
      settle(v);
    };
    // Told after the page is laid out and before it is painted: the end never shows late.
    const sizes = new ResizeObserver(() => {
      fill();
      if (now.current.following) { stay(); return; }
      if (kept.current && performance.now() < kept.current.until) { kept.current.put(); now.current.place = placeOf(el); } else kept.current = null;
      moved();
    });
    let quiet: ReturnType<typeof setTimeout> | undefined;
    // Turns took their real height on the way: where the end was isn't always where it is.
    const stopped = () => {
      const g = glide.current, { ends } = g;
      clearTimeout(quiet);
      g.on = false;
      if (performance.now() - ends >= ARRIVES_MS) return;
      toEnd();
      // At its end still, the browser's own End is over at once, and only then does the page go where the key before it led.
      g.ends = ends;
    };
    const scrolled = () => {
      glide.current.on = true;
      // The browser doesn't always say that it has stopped.
      clearTimeout(quiet);
      quiet = setTimeout(stopped, GOES_MS);
      // Higher up and at the end at once: the page got shorter. Its new size is looked at in this same frame, with what fills it.
      // So is what it scrolled by itself as the view became of another size.
      const { top, view } = now.current.place;
      if (el.clientHeight !== view || (el.scrollTop < top && atEnd())) return;
      moved();
    };
    const byHand = (e: Event) => {
      glide.current.was = isMoving();
      if (e instanceof KeyboardEvent ? GLIDES.has(e.key) : e.type === 'wheel') glide.current.since = performance.now();
      goes();
    };
    under.style.height = '0px';
    fill();
    sizes.observe(el);
    sizes.observe(inner);
    if (now.current.following) put(); else now.current.place = placeOf(el);
    const off = new AbortController(), passive = { passive: true, signal: off.signal };
    el.addEventListener('scroll', scrolled, passive);
    el.addEventListener('scrollend', stopped, passive);
    for (const e of BY_HAND) el.addEventListener(e, byHand, passive);
    return () => { sizes.disconnect(); cancelAnimationFrame(frame.current); clearTimeout(quiet); off.abort(); };
  }, [scroller, content, room, as, settle, isMoving, put, toEnd, stay, goes]);
  return { following, isFollowing, isMoving, toEnd, byKey, stay, hold, keep, goes };
}
