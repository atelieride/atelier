import { expect, test } from 'vitest';
import { THEME_IDS } from '@shared/themes';
import { resolveToken } from '@shared/theme-resolve';
import { THEME_BLOCKS } from '../theme-source';
import { hexOf, mix, paletteKey, parseColor, PALETTE_TOKENS, rgba, type Palette, type RGB } from './palette';

test('a computed colour of any spelling reads as rgb: hex, rgb(), rgba(), and the color(srgb …) a colour-mix resolves to', () => {
  expect(parseColor('#8B5CF6')).toEqual([139, 92, 246]);
  expect(parseColor('#fff')).toEqual([255, 255, 255]);
  expect(parseColor('rgb(236, 72, 153)')).toEqual([236, 72, 153]);
  expect(parseColor('rgba(18, 18, 32, 0.86)')).toEqual([18, 18, 32]);
  expect(parseColor('rgb(10 20 30 / 50%)')).toEqual([10, 20, 30]);
  expect(parseColor('color(srgb 0.5 0.25 1)')).toEqual([128, 64, 255]);
  expect(parseColor('color(srgb 0.5 0.25 1 / 0.4)')).toEqual([128, 64, 255]);
  expect(parseColor('linear-gradient(red, blue)')).toBeNull();
  expect(parseColor('')).toBeNull();
});

test('the palette reads only theme tokens: every part names one, and no part is a colour of its own', () => {
  for (const token of Object.values(PALETTE_TOKENS)) expect(token).toMatch(/^--[a-z0-9-]+$/);
  expect(new Set(Object.values(PALETTE_TOKENS)).size).toBe(Object.keys(PALETTE_TOKENS).length);
  // The state colours and the brand stops are the tokens the rest of the app paints those states and the brand with.
  expect(PALETTE_TOKENS).toMatchObject({ violet: '--violet', pink: '--pink', working: '--working', waiting: '--waiting-mark' });
});

test('the palette as text tells one theme from another', () => {
  const base = Object.fromEntries(Object.keys(PALETTE_TOKENS).map((k) => [k, [1, 2, 3] as RGB])) as unknown as Palette;
  const ember = { ...base, violet: [249, 115, 22] as RGB };
  expect(paletteKey(base)).toContain('violet=010203');
  expect(paletteKey(ember)).toContain('violet=f97316');
  expect(paletteKey(ember)).not.toBe(paletteKey(base));
});

test('mix, hex and rgba', () => {
  expect(hexOf([139, 92, 246])).toBe('8b5cf6');
  expect(mix([0, 0, 0], [200, 100, 50], 0.5)).toEqual([100, 50, 25]);
  expect(rgba([1, 2, 3], 0.5)).toBe('rgba(1,2,3,0.500)');
  expect(rgba([1, 2, 3], 7)).toBe('rgba(1,2,3,1.000)');
});

test('every theme resolves every token the blob reads, and the themes\' blobs are not the same', () => {
  const palettes = new Map<string, string>();
  for (const theme of THEME_IDS) {
    const colours = Object.values(PALETTE_TOKENS).map((token) => parseColor(resolveToken(THEME_BLOCKS, theme, token)));
    expect(colours.every((c) => c !== null), theme).toBe(true);
    palettes.set(theme, JSON.stringify(colours));
  }
  // Each theme's brand and ground make its own blob (Aurora's violet and pink, Ember's orange, a light theme's paper…).
  expect(new Set(palettes.values()).size).toBeGreaterThan(THEME_IDS.length - 2);
  expect(palettes.get('aurora')).not.toBe(palettes.get('ember'));
});
