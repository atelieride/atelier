import { describe, expect, test } from 'vitest';
import { took } from '../../../tests/support/in-time';
import { aroundOf, labelOf, pageOf, titled } from './mentions';

const page = (url: string) => { const p = pageOf(url); return p && { in: p.in, name: p.name, under: p.under, id: p.id }; };

describe('what an address leads to', () => {
  test('a pull request or an issue, whatever follows it', () => {
    const one = { in: 'code', name: 'acme/shop#128', under: 'github.com', id: 'code:github.com/acme/shop#128' };
    for (const url of ['https://github.com/acme/shop/pull/128', 'https://github.com/acme/shop/pull/128/files', 'https://github.com/Acme/shop/issues/128#issuecomment-1', 'https://www.github.com/acme/shop/pull/128?w=1']) {
      expect(page(url)?.id, url).toBe(one.id);
    }
    expect(page('https://github.com/acme/shop/pull/128')).toEqual(one);
    expect(page('https://gitlab.com/acme/web/shop/-/merge_requests/7/diffs')).toEqual({ in: 'code', name: 'acme/web/shop!7', under: 'gitlab.com', id: 'code:gitlab.com/acme/web/shop!7' });
    expect(page('https://git.example.com/acme/shop/-/issues/9')).toMatchObject({ in: 'code', name: 'acme/shop#9', under: 'git.example.com' });
  });

  test('a repository, its commits and its list of issues are pages', () => {
    for (const url of ['https://github.com/acme/shop', 'https://github.com/acme/shop/issues', 'https://github.com/acme/shop/commit/abc', 'https://example.com/acme/shop/pull/3']) expect(page(url)?.in, url).toBe('web');
  });

  test('a task, by the shape of its address', () => {
    expect(page('https://app.clickup.com/t/86abc12')).toEqual({ in: 'tasks', name: '86abc12', under: 'app.clickup.com', id: 'tasks:app.clickup.com/86abc12' });
    expect(page('https://app.clickup.com/t/9000/SHOP-4')).toMatchObject({ in: 'tasks', name: 'SHOP-4' });
    expect(page('https://acme.atlassian.net/browse/SHOP-12?focusedId=1')).toEqual({ in: 'tasks', name: 'SHOP-12', under: 'acme.atlassian.net', id: 'tasks:acme.atlassian.net/SHOP-12' });
    expect(page('https://app.clickup.com/9000/v/li/1')?.in).toBe('web');
    expect(page('https://www.notion.so/acme/Plan-0123')?.in).toBe('web');
    expect(page('https://acme.atlassian.net.example.com/browse/SHOP-12')?.in).toBe('web');
  });

  test('an artifact, by either of its addresses', () => {
    expect(page('https://claude.ai/artifact/abcdef123')).toEqual({ in: 'artifacts', name: 'Artifact abcdef', under: 'claude.ai', id: 'artifacts:abcdef123' });
    expect(page('https://claude.ai/code/artifact/abcdef123?x=1#top')?.id).toBe('artifacts:abcdef123');
    expect(page('https://claude.ai/chat/abcdef123')?.in).toBe('web');
  });

  test('any other page: one row whatever its part, or the slash it ends with', () => {
    const id = page('https://example.com/docs/guide')!.id;
    for (const url of ['https://example.com/docs/guide/', 'https://example.com/docs/guide#top', 'https://EXAMPLE.com/docs/guide/#top']) expect(page(url)?.id, url).toBe(id);
    expect(page('https://example.com/docs/guide?a=1')?.id).not.toBe(id);
    expect(page('http://example.com/docs/guide')?.id).not.toBe(id);
    expect(page('https://example.com/docs/guide')).toMatchObject({ in: 'web', name: 'guide', under: 'example.com' });
    expect(page('https://example.com/watch?v=abc')).toMatchObject({ name: 'watch?v=abc' });
    expect(page('https://www.example.com/')).toMatchObject({ name: 'example.com', under: 'https://www.example.com' });
    expect(page('https://example.com/caff%C3%A8')).toMatchObject({ name: 'caffè' });
    expect(page('https://example.com/a%E2%80%AEb')).toMatchObject({ name: 'ab' });
    expect(page('https://example.com/%E0%A4')).toMatchObject({ name: '%E0%A4' });
  });

  test('this computer is no site', () => {
    for (const url of ['http://localhost:5173/cart', 'http://127.0.0.1:5173/cart', 'http://[::1]:5173/cart', 'http://app.localhost:5173/cart']) expect(pageOf(url)?.here, url).toBe(true);
    expect(pageOf('http://localhost:5173/cart')).toMatchObject({ in: 'web', name: 'localhost:5173/cart' });
    expect(pageOf('https://localhost.example.com/')?.here).toBe(false);
  });

  test('behind a name and a password it is the host that counts; what is no page is none', () => {
    expect(page('https://github.com@example.com/acme/shop/pull/1')).toMatchObject({ in: 'web', under: 'example.com' });
    for (const url of ['mailto:me@example.com', 'vscode://file/a', 'javascript:alert(1)', 'https://', 'a word']) expect(pageOf(url), url).toBeNull();
  });
});

describe('what a row says', () => {
  const of = (url: string, label: string | null) => titled(pageOf(url)!, label);
  test('the words it was linked with, and under them where it leads for certain', () => {
    expect(of('https://github.com/acme/shop/pull/128', null)).toEqual({ name: 'acme/shop#128', under: 'github.com' });
    expect(of('https://github.com/acme/shop/pull/128', 'The sidebar')).toEqual({ name: 'The sidebar', under: 'acme/shop#128' });
    expect(of('https://git.example.com/acme/shop/-/issues/9', 'The sidebar')).toEqual({ name: 'The sidebar', under: 'acme/shop#9 · git.example.com' });
    expect(of('https://acme.atlassian.net/browse/SHOP-12', 'The cart')).toEqual({ name: 'The cart', under: 'SHOP-12 · acme.atlassian.net' });
    expect(of('https://example.com/docs', 'github.com')).toEqual({ name: 'github.com', under: 'example.com' });
  });
  test('words that only say the address are none', () => {
    const url = 'https://www.example.com/docs/';
    for (const words of ['https://www.example.com/docs/', 'https://www.example.com/docs', 'www.example.com/docs', 'example.com/docs', ' ', '\u200b']) expect(labelOf(words, url), words).toBeNull();
    expect(labelOf('the docs', url)).toBe('the docs');
    expect(labelOf('the\n\u202edocs  here', url)).toBe('the docs here');
    expect(labelOf('x'.repeat(500), url)).toHaveLength(200);
  });
});

describe('the words around', () => {
  const said = (text: string, words: string) => { const from = text.indexOf(words), a = aroundOf(text, { from, to: from + words.length }); return [a.text, a.text.slice(a.from, a.to)]; };
  test('a short text is all there', () => {
    expect(said('The total is in cart.ts now.', 'cart.ts')).toEqual(['The total is in cart.ts now.', 'cart.ts']);
    expect(said('cart.ts', 'cart.ts')).toEqual(['cart.ts', 'cart.ts']);
  });
  test('of a long one, what is near, from a word to a word', () => {
    const [text, words] = said(`${'before '.repeat(60)}cart.ts${' after'.repeat(60)}`, 'cart.ts');
    expect(words).toBe('cart.ts');
    expect(text).toMatch(/^…before .* after…$/);
    expect(text!.length).toBeLessThanOrEqual(160);
    // Most of the room is for what comes after: two short lines have the name in them.
    expect(text!.indexOf('cart.ts')).toBeLessThan(30);
  });
  test('on one line, with nothing that hides or turns the letters around', () => {
    expect(said('one\n\n  two\u202e cart.ts\tthree\u0000four', 'cart.ts')).toEqual(['one two cart.ts three four', 'cart.ts']);
  });
  test('a name longer than the room', () => {
    const [text, words] = said(`see ${'x'.repeat(400)} then`, 'x'.repeat(400));
    expect(text!.length).toBeLessThanOrEqual(160);
    expect(words).toMatch(/^x+…$/);
  });
  test('never half a character', () => { expect(said(`${'😀'.repeat(300)} cart.ts ${'😀'.repeat(300)}`, 'cart.ts')[0]).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/); });
  test('however long the text, it costs the same', () => {
    const text = `${'a '.repeat(500_000)}cart.ts${' b'.repeat(500_000)}`, from = text.indexOf('cart.ts');
    expect(took(() => { for (let i = 0; i < 500; i++) aroundOf(text, { from, to: from + 7 }); }, 100)).toBeLessThan(100);
  });
});
