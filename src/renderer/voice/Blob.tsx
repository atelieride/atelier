import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Icon } from '../components/Icon';
import { reducedMotion } from '../motion';
import { advance, blend, drawBlob, lookOf, CANVAS_SCALE, type Look } from './blob-draw';
import { phaseLevel, stillReason, type BlobState } from './blob-state';
import { voiceLevels } from './levels';
import { pageLookSources, watchDensity, watchLook } from './look-watch';
import { paletteKey, readPalette, type Palette } from './palette';

/** How long a change of state takes to blend into the new look. */
const BLEND_MS = 500;

/** An ease-in-out for the blend between two looks. */
const easeInOut = (x: number): number => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

/**
 * Who has the floor, as a living shape: a canvas drawn with requestAnimationFrame in the active theme's colours (read
 * from its tokens, again whenever the theme or the system's light/dark changes). It moves only while it can be seen and
 * the microphone is open: no frame loop at all while the window is inactive, under Reduce motion or while muted, when one
 * still shape is drawn for the state and again whenever the state, the size or the colours change. A change of state
 * blends into the new look over half a second (at once where it may not move), the loop running until it is over.
 * Its size is its box's (CSS); the drawing surface is a little larger around it, for the halo. `noLevels`: no levels
 * come (a phone hears and speaks), so it pulses by who has the floor instead.
 */
export function Blob({ state, onPress, tip, label, noLevels = false }: { state: BlobState; onPress?: () => void; tip?: string; label?: string; noLevels?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const pulseRef = useRef(noLevels);
  const redraw = useRef<() => void>(() => {});
  stateRef.current = state;
  pulseRef.current = noLevels;

  // What is drawn changes with the state: one frame at once (the loop, when it runs, picks the state up by itself).
  useEffect(() => { redraw.current(); }, [state]);

  useLayoutEffect(() => {
    const el = box.current;
    const cv = canvas.current;
    if (!el || !cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const root = document.documentElement;
    let palette: Palette = readPalette(el);
    let raf = 0;
    let gone = false;
    const t0 = performance.now();
    let level = 0;
    let drawn = 0;
    let size = 0;
    let dpr = 1;
    // The look drawn last, and the blend in progress: from the look shown when the state changed toward the state's own.
    let to: BlobState = stateRef.current;
    let shown: Look = lookOf(to);
    let from: Look = shown;
    let since = Number.NEGATIVE_INFINITY;
    let phases = { morph: 0, spin: 0 };
    let last = 0;

    const reason = () => stillReason(root, reducedMotion(), stateRef.current);
    const blending = (now: number) => now - since < BLEND_MS;
    const moving = (now: number) => reason() === null || blending(now);
    // A new state blends in from what is shown, unless the blob may not move now: then it shows at once.
    const note = (now: number) => {
      if (stateRef.current === to) return;
      from = shown;
      to = stateRef.current;
      since = reducedMotion() || root.dataset.window === 'inactive' ? Number.NEGATIVE_INFINITY : now;
    };
    const mark = (now = performance.now()) => {
      el.dataset.blobStill = moving(now) ? 'no' : reason() ?? 'no';
      el.dataset.blobPalette = paletteKey(palette);
    };
    const fit = () => {
      const S = el.clientWidth;
      if (S <= 0) return false;
      dpr = window.devicePixelRatio || 1;
      const side = S * CANVAS_SCALE;
      const px = Math.round(side * dpr);
      if (cv.width !== px) { cv.width = px; cv.height = px; }
      size = S;
      return true;
    };
    const render = (now: number) => {
      if (!size && !fit()) return;
      note(now);
      const still = !moving(now);
      const s = stateRef.current;
      const k = blending(now) ? easeInOut(Math.min(1, Math.max(0, (now - since) / BLEND_MS))) : 1;
      shown = k >= 1 ? lookOf(to) : blend(from, lookOf(to), k);
      const dt = last ? (now - last) / 1000 : 0;
      last = now;
      if (!still) phases = advance(phases, dt, shown);
      const lv = voiceLevels();
      const target = pulseRef.current ? phaseLevel(s, (now - t0) / 1000) : s === 'speaking' ? lv.voice : s === 'listening' || s === 'hearing' ? lv.you : 0;
      level += (target - level) * 0.25;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // A count of the frames drawn: what a test reads to tell a running loop from a still shape.
      el.dataset.blobFrames = String(++drawn);
      drawBlob(ctx, { S: size, canvas: size * CANVAS_SCALE, dpr }, palette,
        { state: s, t: (now - t0) / 1000, level, still, look: shown, phase: phases.morph, turn: phases.spin });
    };
    const frame = (now: number) => {
      raf = 0;
      if (gone) return;
      render(now);
      // The loop runs while the blob may move, or a blend is not over; once it stops, the mark says why.
      if (moving(now)) raf = requestAnimationFrame(frame);
      else mark(now);
    };
    const schedule = () => { if (!raf && !gone) raf = requestAnimationFrame(frame); };
    // A new state may start or stop the loop (muted stands still, once its blend is over): the mark follows it.
    redraw.current = () => { const now = performance.now(); note(now); mark(now); schedule(); };

    const refresh = () => {
      palette = readPalette(el);
      mark();
      schedule();
    };
    mark();
    schedule();

    // The theme (data-theme, an inline token), the window's focus and Reduce motion live on the root's attributes; the
    // system's light/dark and motion preference in media queries.
    const unwatch = watchLook(pageLookSources(root), refresh);
    const ro = new ResizeObserver(() => { if (fit()) schedule(); });
    ro.observe(el);
    // Another screen's pixel density: the drawing surface follows it.
    const undensity = watchDensity((q) => window.matchMedia(q), () => window.devicePixelRatio || 1, () => { if (fit()) schedule(); });
    return () => {
      gone = true;
      if (raf) cancelAnimationFrame(raf);
      redraw.current = () => {};
      unwatch();
      undensity();
      ro.disconnect();
    };
  }, []);

  // Pressable (while the voice speaks, it stops it): by click, and by Enter or Space once it has the focus.
  const onKeyDown = onPress ? (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) onPress();
  } : undefined;

  return (
    <div ref={box} className="vv-blob" data-blob-state={state} data-tip={tip} onClick={onPress} onKeyDown={onKeyDown}
      role={onPress ? 'button' : undefined} tabIndex={onPress ? 0 : undefined} aria-label={onPress ? label : undefined}>
      <canvas ref={canvas} className="vv-canvas" aria-hidden="true" />
      {state === 'muted' && <span className="vv-badge" aria-hidden="true"><Icon name="micOff" size={12} stroke={1.8} /></span>}
    </div>
  );
}
