// The colours the blob draws with: the active theme's own tokens, read from the page (never written here), so Aurora,
// Ember, Docsy and the others each get a blob of their own. Resolved to rgb through a probe element, because a token can
// be a hex, a named colour or a colour-mix.

export type RGB = readonly [number, number, number];

/** The blob's palette: brand stops, the ground, the state colours and the two ends of light and shade. */
export interface Palette {
  violet: RGB; pink: RGB; soft: RGB; pale: RGB;
  ground: RGB;
  working: RGB; waiting: RGB; error: RGB;
  shade: RGB; sheen: RGB;
}

/** Which theme token each part of the palette reads. */
export const PALETTE_TOKENS: Record<keyof Palette, string> = {
  violet: '--violet', pink: '--pink', soft: '--violet-soft', pale: '--violet-light',
  ground: '--bg-0',
  working: '--working', waiting: '--waiting-mark', error: '--error',
  shade: '--shade', sheen: '--light'
};

const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

/** A computed CSS colour (hex, rgb()/rgba(), or color(srgb …) as a colour-mix resolves to) as rgb, or null. */
export function parseColor(text: string): RGB | null {
  const s = text.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)?.[1];
  if (hex) {
    if (hex.length === 3 || hex.length === 4) return [0, 1, 2].map((i) => parseInt(hex[i]! + hex[i]!, 16)) as unknown as RGB;
    if (hex.length === 6 || hex.length === 8) return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as RGB;
    return null;
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(s)?.[1];
  if (fn) {
    const n = fn.split(/[\s,/]+/).filter(Boolean).slice(0, 3).map((p) => (p.endsWith('%') ? (parseFloat(p) / 100) * 255 : parseFloat(p)));
    return n.length === 3 && n.every(Number.isFinite) ? [clamp(n[0]!), clamp(n[1]!), clamp(n[2]!)] : null;
  }
  const srgb = /^color\(srgb ([^)]+)\)$/.exec(s)?.[1];
  if (srgb) {
    const n = srgb.split(/[\s/]+/).filter(Boolean).slice(0, 3).map((p) => parseFloat(p) * 255);
    return n.length === 3 && n.every(Number.isFinite) ? [clamp(n[0]!), clamp(n[1]!), clamp(n[2]!)] : null;
  }
  return null;
}

/** The theme's tokens as they resolve under `host` now. A token that doesn't resolve reads as black. */
export function readPalette(host: HTMLElement): Palette {
  const probe = document.createElement('i');
  // No transition: a theme change cross-fades every element's colours, and a probe would answer with where it started.
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:0;height:0;transition:none !important';
  host.append(probe);
  try {
    const out = {} as Record<keyof Palette, RGB>;
    for (const [part, token] of Object.entries(PALETTE_TOKENS) as [keyof Palette, string][]) {
      probe.style.color = '';
      probe.style.color = `var(${token})`;
      out[part] = parseColor(getComputedStyle(probe).color) ?? [0, 0, 0];
    }
    return out;
  } finally {
    probe.remove();
  }
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0');
export const hexOf = (c: RGB): string => c.map(hex2).join('');

/** The palette as text ("violet=8b5cf6 pink=ec4899 …"), what the blob exposes so a test can tell one theme's from another. */
export function paletteKey(p: Palette): string {
  return (Object.keys(PALETTE_TOKENS) as (keyof Palette)[]).map((k) => `${k}=${hexOf(p[k])}`).join(' ');
}

/** `a` a step of `t` (0…1) towards `b`. */
export function mix(a: RGB, b: RGB, t: number): RGB {
  return [clamp(a[0] + (b[0] - a[0]) * t), clamp(a[1] + (b[1] - a[1]) * t), clamp(a[2] + (b[2] - a[2]) * t)];
}

/** A canvas colour: the rgb with an alpha. */
export const rgba = (c: RGB, a: number): string => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
