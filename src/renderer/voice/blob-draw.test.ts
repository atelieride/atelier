import { expect, test } from 'vitest';
import { advance, blend, drawBlob, lookOf, CANVAS_SCALE } from './blob-draw';
import type { BlobState } from './blob-state';
import type { Palette, RGB } from './palette';

const STATES: BlobState[] = ['starting', 'listening', 'hearing', 'thinking', 'speaking', 'working', 'needs', 'muted'];
/** A palette whose every part is told apart in the colours a context is asked to paint with. */
const palette = Object.fromEntries(['violet', 'pink', 'soft', 'ground', 'working', 'waiting', 'shade', 'sheen']
  .map((k, i) => [k, [10 + i, 20 + i, 30 + i] as RGB])) as unknown as Palette;

/** A 2D context that records the colours painted with, the calls made and the filter in force when something was filled. */
function recorder() {
  const colours = new Set<string>();
  const calls: string[] = [];
  const painted: { alpha: number; filter: string }[] = [];
  const stack: unknown[][] = [];
  const gradient = { addColorStop: (_o: number, c: string) => { colours.add(c); } };
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get: (t, k: string) => {
      if (k in t) return t[k];
      if (k === 'createRadialGradient' || k === 'createConicGradient') return (...a: number[]) => { calls.push(k); void a; return gradient; };
      // save and restore keep the alpha and the filter, as a real context does.
      if (k === 'save') return () => { calls.push(k); stack.push([t.globalAlpha, t.filter]); };
      if (k === 'restore') return () => { calls.push(k); const top = stack.pop(); if (top) [t.globalAlpha, t.filter] = top; };
      if (k === 'fill' || k === 'fillRect' || k === 'stroke') return (...a: unknown[]) => { calls.push(k); void a; painted.push({ alpha: typeof t.globalAlpha === 'number' ? t.globalAlpha : 1, filter: String(t.filter ?? 'none') }); };
      return (...a: unknown[]) => { calls.push(k); void a; };
    },
    set: (t, k: string, v: unknown) => {
      t[k] = v;
      if (/Style$|^shadowColor$/.test(k) && typeof v === 'string') colours.add(v);
      if (k === 'filter') calls.push(`filter:${String(v)}`);
      return true;
    }
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, colours, calls, painted };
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

test('the muted blob is faded and drained of colour, never darkened (a light theme would get a smudge); the others are not', () => {
  const muted = recorder();
  drawBlob(muted.ctx, size, palette, frame('muted', { still: true }));
  const filters = muted.calls.filter((c) => c.startsWith('filter:'));
  expect(filters.some((c) => c.startsWith('filter:grayscale'))).toBe(true);
  expect(filters.join(' ')).not.toMatch(/brightness|contrast/);
  // The body (everything painted under the grayscale) is faded too.
  const body = muted.painted.filter((p) => p.filter.startsWith('grayscale'));
  expect(body.length).toBeGreaterThan(0);
  expect(body.every((p) => p.alpha <= 0.6)).toBe(true);
  const live = recorder();
  drawBlob(live.ctx, size, palette, frame('listening'));
  expect(live.calls.some((c) => c.startsWith('filter:'))).toBe(false);
});

test('every part of the palette shows in some state: a part no state draws is not read', () => {
  const states = (p: Palette) => {
    const out: string[] = [];
    for (const state of STATES) {
      const r = recorder();
      drawBlob(r.ctx, size, p, frame(state));
      out.push([...r.colours].sort().join(' '));
    }
    return out.join('|');
  };
  const base = states(palette);
  for (const part of Object.keys(palette) as (keyof Palette)[]) {
    const moved = { ...palette, [part]: [200, 200, 200] as RGB };
    expect(states(moved), part).not.toBe(base);
  }
});

test('starting is a small, faded, drained body with an arc turning round it: nothing like the blob that listens', () => {
  const starting = recorder();
  drawBlob(starting.ctx, size, palette, frame('starting'));
  const body = starting.painted.filter((p) => p.filter.startsWith('grayscale'));
  expect(body.length).toBeGreaterThan(0);
  expect(body.every((p) => p.alpha <= 0.6)).toBe(true);
  // The arc: a stroke, which the listening blob never draws.
  expect(starting.calls).toContain('stroke');
  const listening = recorder();
  drawBlob(listening.ctx, size, palette, frame('listening'));
  expect(listening.calls).not.toContain('stroke');
  expect(lookOf('starting').scale).toBeLessThan(lookOf('listening').scale * 0.85);
});

test('a change of state is a blend: its first frame is the old look, its last the new one, halfway between them', () => {
  const draw = (o: Partial<Parameters<typeof drawBlob>[3]>) => {
    const r = recorder();
    drawBlob(r.ctx, size, palette, { ...frame('muted'), ...o });
    return r;
  };
  const listening = lookOf('listening');
  const muted = lookOf('muted');
  // The ends are the states themselves.
  expect(draw({ state: 'muted', look: blend(listening, muted, 0) }).calls).toEqual(draw({ state: 'listening' }).calls);
  expect(draw({ state: 'muted', look: blend(listening, muted, 1) }).calls).toEqual(draw({ state: 'muted' }).calls);
  // Halfway the body is half drained and half faded.
  const half = draw({ state: 'muted', look: blend(listening, muted, 0.5) });
  expect(half.calls).toContain('filter:grayscale(0.5)');
  const body = half.painted.filter((p) => p.filter.startsWith('grayscale'));
  expect(body.every((p) => p.alpha > muted.fade && p.alpha < 1)).toBe(true);
  // An overlay fades with its state: the ripples of speaking are fainter halfway out.
  const speaking = lookOf('speaking');
  expect(blend(speaking, listening, 0.5).ripples).toBeCloseTo(0.5);
});

test('the body turns on at its own pace through a change of state: its phase never jumps', () => {
  const p0 = { morph: 1.2, spin: 2.4 };
  // A frame's step is the time since the last one over the period of the look in force: small for a small step,
  // whatever the state was before.
  for (const look of [lookOf('thinking'), lookOf('listening'), blend(lookOf('thinking'), lookOf('listening'), 0.3)]) {
    const p1 = advance(p0, 1 / 60, look);
    expect(p1.morph - p0.morph).toBeGreaterThan(0);
    expect(p1.morph - p0.morph).toBeLessThan(0.05);
    expect(p1.spin - p0.spin).toBeLessThan(0.05);
  }
  // A long pause (a window that was hidden) moves it by no more than a frame's worth.
  expect(advance(p0, 30, lookOf('thinking')).morph - p0.morph).toBeLessThan(0.3);
});
