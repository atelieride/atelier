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
  /** What to draw, when it is not the state's own look: a blend on the way from the state before. */
  look?: Look;
  /** The body's wobble and its colour's turn, in radians, kept by the caller so a change of pace never jumps them. */
  phase?: number;
  turn?: number;
}

/**
 * How a state looks, as numbers a change of state blends from one to the next. The parts that only some states draw
 * (`ripples`, `orbit`, `ring`, `spinner`, `edge`) are weights: 1 drawn in full, 0 not at all, in between fading.
 */
export interface Look {
  /** The body's size, 1 at rest. */
  scale: number;
  /** The halo's strength, and how far its colours have gone from the brand's to the waiting amber's. */
  halo: number;
  amber: number;
  /** How far the body is drained of colour, and its opacity. */
  gray: number;
  fade: number;
  /** The voice's ripples, Claude's orbit, the dialog's ring, the start's turning arc, the edge of someone speaking. */
  ripples: number;
  orbit: number;
  ring: number;
  spinner: number;
  edge: number;
  /** How much the body breathes. */
  breathe: number;
  /** The periods, in seconds, of the body's wobble and of its colour's turn. */
  morph: number;
  spin: number;
}

const REST: Look = { scale: 1, halo: 1, amber: 0, gray: 0, fade: 1, ripples: 0, orbit: 0, ring: 0, spinner: 0, edge: 0, breathe: 0, morph: 9, spin: 16 };

const LOOKS: Record<BlobState, Look> = {
  // Getting ready: small, faded, drained, a slow wobble, an arc turning round it. The person can't talk yet.
  starting: { ...REST, scale: 0.78, halo: 0.25, gray: 0.75, fade: 0.55, spinner: 1, morph: 14, spin: 24 },
  listening: { ...REST, breathe: 1 },
  hearing: { ...REST, edge: 1, morph: 6, spin: 10 },
  thinking: { ...REST, scale: 0.9, halo: 0.7, morph: 3.2, spin: 2.6 },
  speaking: { ...REST, ripples: 1, morph: 5, spin: 8 },
  working: { ...REST, orbit: 1, morph: 12, spin: 22 },
  needs: { ...REST, amber: 1, ring: 1 },
  // Muted: faded and drained of colour, so it reads as resting on a dark theme and a light one alike (darkening it would
  // leave a smudge on a light ground).
  muted: { ...REST, halo: 0.15, gray: 1, fade: 0.45 }
};

export function lookOf(state: BlobState): Look {
  return LOOKS[state];
}

/** The look `k` of the way (0…1) from `a` to `b`. */
export function blend(a: Look, b: Look, k: number): Look {
  const out = { ...a };
  for (const key of Object.keys(a) as (keyof Look)[]) out[key] = a[key] + (b[key] - a[key]) * k;
  return out;
}

/**
 * The body's wobble and colour turn `dt` seconds on, at the pace of `look`. Kept by the caller rather than worked out
 * from the clock: a state's pace differs, and the clock over a new period would jump the shape. A long gap (a hidden
 * window) moves them by no more than a frame's worth.
 */
export function advance(p: { morph: number; spin: number }, dt: number, look: Look): { morph: number; spin: number } {
  const step = Math.min(Math.max(dt, 0), 0.05);
  return { morph: (p.morph + (step / look.morph) * TAU) % (TAU * 1000), spin: (p.spin + (step / look.spin) * TAU) % TAU };
}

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

/** Under this weight a part is not drawn at all. */
const SHOWN = 0.01;

/**
 * Draws one frame. `S` is the body's diameter and `canvas` the square the context covers, both in CSS px (the caller
 * scaled the context by the device pixel ratio `dpr`, which only the shadows need to know).
 */
export function drawBlob(ctx: CanvasRenderingContext2D, o: { S: number; canvas: number; dpr: number }, p: Palette, f: Frame): void {
  const { S, canvas, dpr } = o;
  const c = canvas / 2;
  const t = f.still ? 0 : f.t;
  const lvl = f.still ? 0 : Math.max(0, Math.min(1, f.level));
  const look = f.look ?? LOOKS[f.state];
  ctx.clearRect(0, 0, canvas, canvas);

  // The halo: the brand's glow behind the body (amber and rose while a dialog waits), swelling with the level.
  if (look.halo > SHOWN) {
    const R = S * 0.88 * (1 + lvl * 0.22);
    const g = ctx.createRadialGradient(c, c, 0, c, c, R);
    const a = look.amber;
    const [inner, outer] = a <= 0 ? [rgba(p.pink, 0.34), rgba(p.violet, 0.2)]
      : a >= 1 ? [rgba(p.waiting, 0.22), rgba(p.pink, 0.18)]
        : [rgba(mix(p.pink, p.waiting, a), 0.34 - 0.12 * a), rgba(mix(p.violet, p.pink, a), 0.2 - 0.02 * a)];
    g.addColorStop(0, inner);
    g.addColorStop(0.55, outer);
    g.addColorStop(0.74, rgba(p.violet, 0));
    g.addColorStop(1, rgba(p.violet, 0));
    ctx.save();
    ctx.globalAlpha = look.halo;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas, canvas);
    ctx.restore();
  }

  // Ripples while the voice speaks (one still ring under Reduce motion).
  if (look.ripples > SHOWN) {
    ctx.save();
    ctx.lineWidth = 1.5;
    for (const lag of f.still ? [-1] : [0, 0.5]) {
      const phase = lag < 0 ? 0.35 : (((t / 1.8 + lag) % 1) + 1) % 1;
      ctx.strokeStyle = rgba(p.soft, 0.6 * look.ripples * (lag < 0 ? 0.9 : 0.9 * (1 - phase)));
      ctx.beginPath();
      ctx.arc(c, c, (S / 2) * (1 + 0.55 * ease(phase)), 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Claude's own work: a dashed orbit with a dot going round it, slow and independent of the conversation.
  if (look.orbit > SHOWN) {
    const r = S * 0.66;
    ctx.save();
    ctx.globalAlpha = look.orbit;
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
  if (look.ring > SHOWN) {
    const breathe = f.still ? 1 : 0.5 + 0.5 * Math.sin((t / 2.2) * TAU);
    ctx.save();
    ctx.globalAlpha = look.ring;
    ctx.strokeStyle = rgba(p.waiting, 0.85 + 0.15 * breathe);
    ctx.lineWidth = 2;
    ctx.shadowColor = rgba(p.waiting, 0.55);
    ctx.shadowBlur = Math.max(10, S * 0.15) * dpr;
    ctx.beginPath();
    ctx.arc(c, c, S * 0.61 * (1 + 0.04 * breathe), 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  // Getting ready: a short arc turning round the body, as a loading indicator does (a fixed one under Reduce motion).
  if (look.spinner > SHOWN) {
    const from = f.still ? -Math.PI / 2 : -Math.PI / 2 + (t / 1.4) * TAU;
    ctx.save();
    ctx.globalAlpha = look.spinner;
    ctx.strokeStyle = rgba(p.soft, 0.75);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(c, c, S * 0.56, from, from + TAU * 0.28);
    ctx.stroke();
    ctx.restore();
  }

  // The body.
  const breathing = look.breathe > SHOWN && !f.still ? 1 + 0.035 * look.breathe * (0.5 + 0.5 * Math.sin((t / 4.5) * TAU)) : 1;
  const scale = look.scale * (1 + lvl * 0.07) * breathing;
  const r = (S / 2) * scale;
  const wobble = 0.045 + lvl * 0.05;
  const phase = f.phase ?? (t / look.morph) * TAU;
  ctx.save();
  if (look.gray > SHOWN) ctx.filter = `grayscale(${Math.round(look.gray * 100) / 100})`;
  if (look.fade < 1 - SHOWN) ctx.globalAlpha = look.fade;

  // Its glow underneath.
  ctx.save();
  ctx.shadowColor = look.edge <= 0 ? rgba(p.pink, 0.55) : look.edge >= 1 ? rgba(p.soft, 0.6) : rgba(mix(p.pink, p.soft, look.edge), 0.55 + 0.05 * look.edge);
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
  const turn = f.turn ?? ((t / look.spin) % 1) * TAU;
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
  if (look.edge > SHOWN) {
    ctx.strokeStyle = rgba(p.soft, 0.55 * look.edge);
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
