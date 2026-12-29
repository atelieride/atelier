import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { contrast } from '../../src/renderer/contrast';
import { parseThemeCss, resolveToken } from '../../src/shared/theme-resolve';
import { THEMES } from '../../src/shared/themes';

// The chat's words read, in every theme: what says something is never as faint as the marks beside it.
const read = (f: string) => readFileSync(join(__dirname, '../../src/renderer', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const blocks = parseThemeCss(['theme.css', 'themes.css', 'themes-docsy.css'].map(read).join('\n'));
const css = ['chat/chat.css', 'chat/markdown/words.css'].map(read).join('\n');
const hex = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
/** So much of one color in another, as `color-mix(in srgb, …)` and a color seen through do it. */
const mixed = (a: string, much: number, b: string) => `#${hex(a).map((x, i) => Math.round(x * much + hex(b)[i]! * (1 - much)).toString(16).padStart(2, '0')).join('')}`;

test('only marks are faint, and the time beside a message', () => {
  const faint = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /(^|[;\s])color:\s*var\(--text-4\)/.test(body!)).map(([, selector]) => selector!.trim().replace(/\s+/g, ' '));
  expect(faint.sort()).toEqual([
    '.chat-cv', '.chat-dgap', '.chat-fold > summary::marker', '.chat-l > svg', '.chat-lead', '.chat-now-w > svg', '.chat-ops', '.chat-pic-off > svg', '.chat-said svg', '.chat-words li::marker'
  ]);
});

test.each(THEMES.map((t) => t.id))('%s: what is dimmed, and the names of the notices, read too', (id) => {
  const c = (n: string) => resolveToken(blocks, id, n), page = c('--bg-2');
  const seen = Number(/\.chat-left \.chat-turn \{ opacity: ([\d.]+); \}/.exec(css)![1]);
  for (const t of ['--text', '--text-2', '--text-3']) expect(contrast(mixed(c(t), seen, page), page), `${t} of a turn taken back`).toBeGreaterThanOrEqual(4.5);
  const [, much] = /\.chat-alert-name \{[^}]*[^-]color: color-mix\(in srgb, var\(--alert\) (\d+)%, var\(--text\)\)/.exec(css)!, [, tint] = /\.chat-alert \{[^}]*background: color-mix\(in srgb, var\(--alert\) (\d+)%, transparent\)/.exec(css)!;
  for (const a of ['--working', '--done', '--violet-soft', '--waiting', '--error']) {
    expect(contrast(mixed(c(a), Number(much) / 100, c('--text')), mixed(c(a), Number(tint) / 100, page)), `${a}, a notice's name`).toBeGreaterThanOrEqual(4.5);
  }
});
