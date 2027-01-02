import { createElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Worded } from './Worded';
import { WhereProvider } from './context';

// None is known to be there.
vi.mock('./markdown/found', () => ({ useFound: () => null }));

// What a person wrote, with what it names there to be opened: the words stay the ones they wrote.

const g = globalThis as { window?: unknown; location?: unknown };
beforeEach(() => { g.window = { atelier: { files: { resolve: vi.fn(async () => null) } } }; });
afterEach(() => { delete g.window; });

const drawn = (text: string, o: { opens?: boolean; cut?: boolean } = {}) => renderToStaticMarkup(createElement(WhereProvider, {
  value: { terminalId: 't', key: 'k', cwd: '/shop', hold: () => {}, look: () => {}, aloud: () => {}, since: 0, past: false },
  children: createElement(Worded, { text, pastes: [], opens: true, ...o })
}));
const links = (html: string) => [...html.matchAll(/<a [^>]*?(?:href="([^"]*)")?[^>]*>(.*?)<\/a>/g)].map((m) => m[2]!.replace(/<[^>]*>/g, ''));
const words = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&');

test('an address is a link, and so is a file from elsewhere; one of the project only once it is known to be there', () => {
  const text = 'See https://example.com/a?b=1&c=2, ~/notes/plan.md and src/cart/total.ts.';
  const html = drawn(text);
  expect(links(html)).toEqual(['https://example.com/a?b=1&amp;c=2', '~/notes/plan.md']);
  expect(html).toContain('href="https://example.com/a?b=1&amp;c=2"');
  expect(words(html)).toBe(text);
});

test('where nothing can be pressed they are words', () => { expect(links(drawn('See https://example.com/a', { opens: false }))).toEqual([]); });

test('the address a shortened message ends with isn’t the one that was written', () => {
  expect(links(drawn('First https://example.com/a and then https://example.com/lon…', { cut: true }))).toEqual(['https://example.com/a']);
  expect(links(drawn('Is it https://example.com/a…'))).toEqual(['https://example.com/a']);
});
