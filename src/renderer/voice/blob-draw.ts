// The blob's drawing: one frame of a canvas 2D context for a state, a time, and the level of whoever has the floor. No
// colour is written here: everything is the palette the theme gave (palette.ts), mixed and made translucent.
import type { BlobState } from './blob-state';
import { mix, rgba, type Palette } from './palette';

const TAU = Math.PI * 2;

/** The canvas is this many times the body's diameter: room for the halo, the ripples, the orbit and the amber ring. */
export const CANVAS_SCALE = 1.9;

export interface Frame {
  state: BlobState;
  /** Seconds on the animation's clock; ignored when `still`. */
  t: number;
  /** The level (0…1) of the microphone or of the voice, smoothed by the caller. */
  level: number;
  /** A still shape in the state's colours: no time, no level. */
  still: boolean;
}

/** The period, in seconds, of the body's wobble and of the colour's turn, per state. */
const MORPH: Record<BlobState, number> = { listening: 9, hearing: 6, thinking: 3.2, speaking: 5, working: 12, needs: 9, muted: 9 };
const SPIN: Record<BlobState, number> = { listening: 16, hearing: 10, thinking: 2.6, speaking: 8, working: 22, needs: 16, muted: 16 };

/** The body's outline: a circle whose radius wobbles with three slow waves, livelier with the level. */
function outline(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, phase: number, wobble: number): void {
  const steps = 120;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * TAU;
    const k = 1 + wobble * (0.5 * Math.sin(2 * a + phase) + 0.35 * Math.sin(3 * a - phase * 1.3) + 0.15 * Math.sin(5 * a + phase * 0.7));
    const x = cx + Math.cos(a) * r * k;
    const y = cy + Math.sin(a) * r * k;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * Draws one frame. `S` is the body's diameter and `canvas` the square the context covers, both in CSS px (the caller
 * scaled the context by the device pixel ratio `dpr`, which only the shadows need to know).
 */
export function drawBlob(ctx: CanvasRenderingContext2D, o: { S: number; canvas: number; dpr: number }, p: Palette, f: Frame): void {
  const { S, canvas, dpr } = o;
  const c = canvas / 2;
  const t = f.still ? 0 : f.t;
  const lvl = f.still ? 0 : Math.max(0, Math.min(1, f.level));
  const state = f.state;
  ctx.clearRect(0, 0, canvas, canvas);

  const needs = state === 'needs';
  const muted = state === 'muted';
  const thinking = state === 'thinking';

  // The halo: the brand's glow behind the body (amber and rose while a dialog waits), swelling with the level.
  {
    const R = S * 0.88 * (1 + lvl * 0.22);
    const g = ctx.createRadialGradient(c, c, 0, c, c, R);
    const [inner, outer] = needs ? [rgba(p.waiting, 0.22), rgba(p.pink, 0.18)] : [rgba(p.pink, 0.34), rgba(p.violet, 0.2)];
    g.addColorStop(0, inner);
    g.addColorStop(0.55, outer);
    g.addColorStop(0.74, rgba(p.violet, 0));
    g.addColorStop(1, rgba(p.violet, 0));
    ctx.save();
    ctx.globalAlpha = muted ? 0.15 : thinking ? 0.7 : 1;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas, canvas);
    ctx.restore();
  }

  // Ripples while the voice speaks (one still ring under Reduce motion).
  if (state === 'speaking') {
    ctx.save();
    ctx.lineWidth = 1.5;
    for (const lag of f.still ? [-1] : [0, 0.5]) {
      const phase = lag < 0 ? 0.35 : (((t / 1.8 + lag) % 1) + 1) % 1;
      ctx.strokeStyle = rgba(p.soft, 0.6 * (lag < 0 ? 0.9 : 0.9 * (1 - phase)));
      ctx.beginPath();
      ctx.arc(c, c, (S / 2) * (1 + 0.55 * ease(phase)), 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Claude's own work: a dashed orbit with a dot going round it, slow and independent of the conversation.
  if (state === 'working') {
    const r = S * 0.66;
    ctx.save();
    ctx.strokeStyle = rgba(p.working, 0.22);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(c, c, r, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    const a = -Math.PI / 2 + (t / 7) * TAU;
    const dot = Math.max(3.5, S * 0.034);
    ctx.shadowColor = rgba(p.working, 0.9);
    ctx.shadowBlur = 14 * dpr;
    ctx.fillStyle = rgba(p.working, 1);
    ctx.beginPath();
    ctx.arc(c + Math.cos(a) * r, c + Math.sin(a) * r, dot, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 4 * dpr;
    ctx.shadowColor = rgba(p.sheen, 1);
    ctx.fillStyle = rgba(p.working, 1);
    ctx.fill();
    ctx.restore();
  }

  // A dialog waits for the person: the amber ring, breathing.
  if (needs) {
    const breathe = f.still ? 1 : 0.5 + 0.5 * Math.sin((t / 2.2) * TAU);
    ctx.save();
    ctx.strokeStyle = rgba(p.waiting, 0.85 + 0.15 * breathe);
    ctx.lineWidth = 2;
    ctx.shadowColor = rgba(p.waiting, 0.55);
    ctx.shadowBlur = Math.max(10, S * 0.15) * dpr;
    ctx.beginPath();
    ctx.arc(c, c, S * 0.61 * (1 + 0.04 * breathe), 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  // The body.
  const breathing = state === 'listening' && !f.still ? 1 + 0.035 * (0.5 + 0.5 * Math.sin((t / 4.5) * TAU)) : 1;
  const scale = (thinking ? 0.9 : 1) * (1 + lvl * 0.07) * breathing;
  const r = (S / 2) * scale;
  const wobble = 0.045 + lvl * 0.05;
  const phase = (t / MORPH[state]) * TAU;
  ctx.save();
  // Muted: faded and drained of colour, so it reads as resting on a dark theme and a light one alike (darkening it would
  // leave a smudge on a light ground).
  if (muted) {
    ctx.filter = 'grayscale(1)';
    ctx.globalAlpha = 0.45;
  }

  // Its glow underneath.
  ctx.save();
  ctx.shadowColor = state === 'hearing' ? rgba(p.soft, 0.6) : rgba(p.pink, 0.55);
  ctx.shadowBlur = S * 0.3 * dpr;
  ctx.shadowOffsetY = S * 0.12 * dpr;
  ctx.fillStyle = rgba(p.violet, 1);
  outline(ctx, c, c, r, phase, wobble);
  ctx.fill();
  ctx.restore();

  // Its colour: the brand's stops turning round a point below the middle, a highlight above and a shade below.
  ctx.save();
  outline(ctx, c, c, r, phase, wobble);
  ctx.clip();
  const turn = ((t / SPIN[state]) % 1) * TAU;
  const g = ctx.createConicGradient(turn, c + S * 0.12 * scale, c + S * 0.18 * scale);
  const stops = [p.violet, p.pink, mix(p.pink, p.sheen, 0.3), p.soft, mix(p.violet, p.working, 0.4), p.violet];
  stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), rgba(s, 1)));
  ctx.fillStyle = g;
  ctx.fillRect(c - r * 1.5, c - r * 1.5, r * 3, r * 3);
  const hi = ctx.createRadialGradient(c - r * 0.36, c - r * 0.52, 0, c - r * 0.36, c - r * 0.52, r * 0.84);
  hi.addColorStop(0, rgba(p.sheen, 0.5));
  hi.addColorStop(0.38, rgba(mix(p.pink, p.sheen, 0.5), 0.28));
  hi.addColorStop(1, rgba(p.sheen, 0));
  ctx.fillStyle = hi;
  ctx.fillRect(c - r, c - r, r * 2, r * 2);
  const lo = ctx.createRadialGradient(c + r * 0.36, c + r * 0.68, 0, c + r * 0.36, c + r * 0.68, r * 1.16);
  lo.addColorStop(0, rgba(mix(p.ground, p.shade, 0.5), 0.5));
  lo.addColorStop(1, rgba(p.ground, 0));
  ctx.fillStyle = lo;
  ctx.fillRect(c - r, c - r, r * 2, r * 2);
  ctx.restore();

  // Someone is speaking: a thin violet edge on the body.
  if (state === 'hearing') {
    ctx.strokeStyle = rgba(p.soft, 0.55);
    ctx.lineWidth = 2;
    outline(ctx, c, c, r, phase, wobble);
    ctx.stroke();
  }
  ctx.restore();
}

/** An ease-out for the ripples' growth. */
function ease(x: number): number {
  return 1 - (1 - x) * (1 - x);
}
