import { expect, test } from 'vitest';
import { colorOf } from './palette';

test('the sixteen the theme has, by name', () => {
  expect(['black', 'red', 'white', 'bright-black', 'bright-blue', 'bright-white'].map(colorOf)).toEqual(['var(--ansi-0)', 'var(--ansi-1)', 'var(--ansi-7)', 'var(--ansi-8)', 'var(--ansi-12)', 'var(--ansi-15)']);
});

test('the others of the 256: a cube of six levels, then greys; a value is itself', () => {
  expect(['16', '21', '196', '231', '208', '232', '255', '#a1b2c3'].map(colorOf)).toEqual(['#000000', '#0000ff', '#ff0000', '#ffffff', '#ff8700', '#080808', '#eeeeee', '#a1b2c3']);
});
