import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Icon } from '../components/Icon';
import { reducedMotion } from '../motion';
import { drawBlob, CANVAS_SCALE } from './blob-draw';
import { stillReason, type BlobState } from './blob-state';
import { voiceLevels } from './levels';
import { pageLookSources, watchDensity, watchLook } from './look-watch';
import { paletteKey, readPalette, type Palette } from './palette';

/**
 * Who has the floor, as a living shape: a canvas drawn with requestAnimationFrame in the active theme's colours (read
 * from its tokens, again whenever the theme or the system's light/dark changes). It moves only while it can be seen and
 * the microphone is open: no frame loop at all while the window is inactive, under Reduce motion or while muted, when one
 * still shape is drawn for the state and again whenever the state, the size or the colours change. Its size is its
 * box's (CSS); the drawing surface is a little larger around it, for the halo.
 */
export function Blob({ state, onPress, tip, label }: { state: BlobState; onPress?: () => void; tip?: string; label?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const redraw = useRef<() => void>(() => {});
  stateRef.current = state;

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

    const reason = () => stillReason(root, reducedMotion(), stateRef.current);
    const mark = () => {
      el.dataset.blobStill = reason() ?? 'no';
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
      const still = reason() !== null;
      const s = stateRef.current;
      const lv = voiceLevels();
      const target = s === 'speaking' ? lv.voice : s === 'listening' || s === 'hearing' ? lv.you : 0;
      level += (target - level) * 0.25;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // A count of the frames drawn: what a test reads to tell a running loop from a still shape.
      el.dataset.blobFrames = String(++drawn);
      drawBlob(ctx, { S: size, canvas: size * CANVAS_SCALE, dpr }, palette, { state: s, t: (now - t0) / 1000, level, still });
    };
    const frame = (now: number) => {
      raf = 0;
      if (gone) return;
      render(now);
      // The loop runs only while the blob may move.
      if (reason() === null) raf = requestAnimationFrame(frame);
    };
    const schedule = () => { if (!raf && !gone) raf = requestAnimationFrame(frame); };
    // A new state may start or stop the loop (muted stands still): the mark follows it.
    redraw.current = () => { mark(); schedule(); };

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
