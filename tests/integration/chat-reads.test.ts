import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { contrast } from '../../src/renderer/contrast';
import { parseThemeCss, resolveHex, resolveToken } from '../../src/shared/theme-resolve';
import { THEMES } from '../../src/shared/themes';

// The chat's words read, in every theme: what says something is never as faint as the marks beside it.
const read = (f: string) => readFileSync(join(__dirname, '../../src/renderer', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const blocks = parseThemeCss(['theme.css', 'themes.css', 'themes-docsy.css'].map(read).join('\n'));
const css = ['chat/chat.css', 'chat/markdown/words.css'].map(read).join('\n');
const hex = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
/** So much of one color in another, as `color-mix(in srgb, …)` and a color seen through do it. */
const mixed = (a: string, much: number, b: string) => `#${hex(a).map((x, i) => Math.round(x * much + hex(b)[i]! * (1 - much)).toString(16).padStart(2, '0')).join('')}`;

test('only marks are faint, the time beside a message, and a button that does nothing now', () => {
  const faint = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /(^|[;\s])color:\s*var\(--text-4\)/.test(body!)).map(([, selector]) => selector!.trim().replace(/\s+/g, ' '));
  expect(faint.sort()).toEqual([
    '.chat-cv', '.chat-dgap', '.chat-fold > summary::marker', '.chat-ib:disabled', '.chat-l > svg', '.chat-lead', '.chat-now-w > svg', '.chat-ops', '.chat-pic-off > svg', '.chat-said svg',
    '.chat-send[aria-disabled="true"]', '.chat-words li::marker'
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

test.each(THEMES.map((t) => t.id))('%s: what is said of a message that didn\'t go in, and of a paste in one, reads too', (id) => {
  const c = (n: string) => resolveToken(blocks, id, n), page = c('--bg-2');
  expect(contrast(c('--text-error'), page), 'why it is not sent').toBeGreaterThanOrEqual(4.5);
  const [, much] = /\.chat-chip \{[^}]*background: color-mix\(in srgb, var\(--violet\) (\d+)%, var\(--bg-3\)\)/.exec(css)!, chip = mixed(c('--violet'), Number(much) / 100, c('--bg-3'));
  expect(contrast(c('--text-2'), chip), 'a paste, and how long it is').toBeGreaterThanOrEqual(4.5);
  const [, sign] = /\.is-shell \.chat-write > b \{[^}]*color: var\((--[\w-]+)\)/.exec(css)!, [, ring] = /\.chat-field\.is-shell \{[^}]*var\((--[\w-]+)\)/.exec(css)!;
  expect(contrast(c(sign!), page), 'the sign of a line for the shell').toBeGreaterThanOrEqual(4.5);
  // Its field is not taken for any other: another color than the one a field has.
  expect(ring).toBe(sign);
  expect(c(ring!)).not.toBe(c('--violet'));
});

test.each(THEMES.map((t) => t.id))('%s: what the person wrote reads, a command\'s name too, and as well while it is on its way', (id) => {
  const c = (n: string) => resolveToken(blocks, id, n), page = c('--bg-2');
  const [, much] = /\.chat-bub \{[^}]*background: color-mix\(in srgb, var\(--violet\) (\d+)%, var\(--bg-3\)\)/.exec(css)!, bubble = mixed(c('--violet'), Number(much) / 100, c('--bg-3'));
  const [, name, some, other] = /\.chat-bub code \{[^}]*[^-]color: color-mix\(in srgb, var\((--[\w-]+)\) (\d+)%, var\((--[\w-]+)\)\)/.exec(css)!;
  for (const words of [c('--text'), mixed(c(name!), Number(some) / 100, c(other!))]) expect(contrast(words, bubble)).toBeGreaterThanOrEqual(4.5);
  // Seen through: over the page, as what is behind them. What would be too faint for that has another color until it is there.
  const pale = (color: string) => mixed(color, Number(/\.is-going \{ opacity: ([\d.]+); \}/.exec(css)![1]), page);
  const its = (what: string) => c(new RegExp(`\\.is-going ${what.replaceAll('.', '\\.')} \\{ color: var\\((--[\\w-]+)\\); \\}`).exec(css)![1]!);
  for (const [what, color, ground] of [['its words', c('--text'), bubble], ['a command\'s name', its('.chat-bub code'), bubble], ['a line for the shell', its('.chat-l'), page], ['a paste in it', c('--text-2'), page]] as const) {
    expect(contrast(pale(color), pale(ground)), what).toBeGreaterThanOrEqual(4.5);
  }
});

test.each(THEMES.map((t) => t.id))('%s: the mode reads, each in its own color', (id) => {
  const c = (n: string) => resolveToken(blocks, id, n), rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]():*]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)![1]!;
  const colorOf = (body: string) => {
    const mix = /(?:^|[;\s])color: color-mix\(in srgb, var\((--[\w-]+)\) (\d+)%, var\((--[\w-]+)\)\)/.exec(body);
    return mix ? mixed(c(mix[1]!), Number(mix[2]) / 100, c(mix[3]!)) : c(/(?:^|[;\s])color: var\((--[\w-]+)\)/.exec(body)![1]!);
  };
  const ground = c(/background: var\((--[\w-]+)\)/.exec(rule('.chat-mode'))![1]!);
  const all = [rule('.chat-mode'), ...['acceptEdits', 'plan', 'auto', 'bypassPermissions'].map((m) => rule(`.chat-mode[data-mode="${m}"]`))].map(colorOf);
  for (const [i, color] of all.entries()) expect(contrast(color, ground), `mode ${i}`).toBeGreaterThanOrEqual(4.5);
  expect(new Set(all).size).toBe(all.length);
  const [, much, under] = /background: color-mix\(in srgb, var\(--violet\) (\d+)%, var\((--[\w-]+)\)\)/.exec(rule('button.chat-mode:is(:hover, .is-on):not([aria-disabled="true"])'))!;
  expect(contrast(c('--text'), mixed(c('--violet'), Number(much) / 100, c(under!))), 'under the pointer').toBeGreaterThanOrEqual(4.5);
  expect(contrast(colorOf(rule('.chat-shell, .chat-effort')), c('--bg-2')), 'how hard Claude thinks').toBeGreaterThanOrEqual(4.5);
});

test.each(THEMES.map((t) => t.id))('%s: what the field offers reads, the row that is lit too', (id) => {
  const c = (n: string) => resolveToken(blocks, id, n), rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)![1]!;
  const colorOf = (selector: string) => c(/(?:^|[;\s])color: var\((--[\w-]+)\)/.exec(rule(selector))![1]!);
  // Seen through a little: over the page behind it.
  const float = resolveHex(blocks, id, '--bg-float'), over = mixed(float.slice(0, 7), float.length > 7 ? parseInt(float.slice(7), 16) / 255 : 1, c('--bg-2'));
  for (const what of ['.chat-option', '.chat-option b', '.chat-option b i', '.is-file > svg']) expect(contrast(colorOf(what), over), what).toBeGreaterThanOrEqual(4.5);
  const [, much, ground] = /background: color-mix\(in srgb, var\(--violet\) (\d+)%, var\((--[\w-]+)\)\)/.exec(rule('.chat-option[aria-selected="true"]'))!, lit = mixed(c('--violet'), Number(much) / 100, c(ground!));
  for (const what of ['.chat-option b', '.chat-option[aria-selected="true"]', '.chat-option[aria-selected="true"] b i']) expect(contrast(colorOf(what), lit), `${what}, lit`).toBeGreaterThanOrEqual(4.5);
});

test.each(THEMES.map((t) => t.id))('%s: the head of the terminal over the chat reads on the terminal’s own ground', (id) => {
  const c = (n: string) => resolveToken(blocks, id, n), rule = (selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.[\]]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)![1]!;
  const colorOf = (selector: string, what = 'color') => c(new RegExp(`(?:^|[;\\s])${what}: var\\((--[\\w-]+)\\)`).exec(rule(selector))![1]!), ground = colorOf('.chat-peek > div', 'background');
  for (const what of ['.chat-peek header', '.chat-peek .chat-btn']) expect(contrast(colorOf(what), ground), what).toBeGreaterThanOrEqual(4.5);
  expect(contrast(colorOf('.chat-peek .chat-btn:hover'), colorOf('.chat-peek .chat-btn:hover', 'background')), 'under the pointer').toBeGreaterThanOrEqual(4.5);
});
