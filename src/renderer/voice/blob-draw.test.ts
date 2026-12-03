import { expect, test } from 'vitest';
import { drawBlob, CANVAS_SCALE } from './blob-draw';
import type { BlobState } from './blob-state';
import type { Palette, RGB } from './palette';

const STATES: BlobState[] = ['listening', 'hearing', 'thinking', 'speaking', 'working', 'needs', 'muted'];
/** A palette whose every part is told apart in the colours a context is asked to paint with. */
const palette = Object.fromEntries(['violet', 'pink', 'soft', 'pale', 'ground', 'working', 'waiting', 'error', 'shade', 'sheen']
  .map((k, i) => [k, [10 + i, 20 + i, 30 + i] as RGB])) as unknown as Palette;

/** A 2D context that records the colours painted with, the calls made and the filter in force when something was filled. */
function recorder() {
  const colours = new Set<string>();
  const calls: string[] = [];
  const gradient = { addColorStop: (_o: number, c: string) => { colours.add(c); } };
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get: (t, k: string) => {
      if (k in t) return t[k];
      if (k === 'createRadialGradient' || k === 'createConicGradient') return (...a: number[]) => { calls.push(k); void a; return gradient; };
      return (...a: unknown[]) => { calls.push(k); void a; };
    },
    set: (t, k: string, v: unknown) => {
      t[k] = v;
      if (/Style$|^shadowColor$/.test(k) && typeof v === 'string') colours.add(v);
      if (k === 'filter') calls.push(`filter:${String(v)}`);
      return true;
    }
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, colours, calls };
}
const frame = (state: BlobState, o: { still?: boolean; t?: number; level?: number } = {}) => ({ state, t: o.t ?? 1.5, level: o.level ?? 0.5, still: !!o.still });
const size = { S: 100, canvas: 100 * CANVAS_SCALE, dpr: 2 };
const rgbOf = (c: string) => /^rgba\((\d+),(\d+),(\d+),/.exec(c)?.slice(1, 4).join(',');

test('every state draws a frame, moving and still', () => {
  for (const state of STATES) {
    for (const still of [false, true]) {
      const { ctx, calls } = recorder();
      expect(() => drawBlob(ctx, size, palette, frame(state, { still }))).not.toThrow();
      expect(calls).toContain('clearRect');
      expect(calls).toContain('createConicGradient');
    }
  }
});

test('every colour drawn is made of the palette: a different palette gives a different frame, and nothing else paints', () => {
  const allowed = new Set(Object.values(palette).map((c) => c.join(',')));
  const { ctx, colours } = recorder();
  for (const state of STATES) drawBlob(ctx, size, palette, frame(state));
  expect(colours.size).toBeGreaterThan(5);
  for (const c of colours) {
    const rgb = rgbOf(c);
    expect(rgb, c).toBeTruthy();
    // A palette part itself, or a mix of two (the stops between them): every channel stays inside the palette's span.
    const [r, g, b] = rgb!.split(',').map(Number) as [number, number, number];
    expect(r >= 10 && r <= 19 && g >= 20 && g <= 29 && b >= 30 && b <= 39 || allowed.has(rgb!), c).toBe(true);
  }
  const other = Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, [v[0] + 100, v[1] + 100, v[2] + 100]])) as unknown as Palette;
  const a = recorder();
  const b = recorder();
  drawBlob(a.ctx, size, palette, frame('listening'));
  drawBlob(b.ctx, size, other, frame('listening'));
  expect([...a.colours].sort()).not.toEqual([...b.colours].sort());
});

test('a still frame ignores time and level: the same shape whenever it is drawn', () => {
  for (const state of STATES) {
    const a = recorder();
    const b = recorder();
    drawBlob(a.ctx, size, palette, frame(state, { still: true, t: 1, level: 0.9 }));
    drawBlob(b.ctx, size, palette, frame(state, { still: true, t: 40, level: 0 }));
    expect(a.calls, state).toEqual(b.calls);
    expect([...a.colours].sort(), state).toEqual([...b.colours].sort());
  }
});

test('the muted blob is dimmed with a filter; the others are not', () => {
  const muted = recorder();
  drawBlob(muted.ctx, size, palette, frame('muted'));
  expect(muted.calls.some((c) => c.startsWith('filter:grayscale'))).toBe(true);
  const live = recorder();
  drawBlob(live.ctx, size, palette, frame('listening'));
  expect(live.calls.some((c) => c.startsWith('filter:'))).toBe(false);
});
