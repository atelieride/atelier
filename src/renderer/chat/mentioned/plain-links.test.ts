import { describe, expect, test } from 'vitest';
import { took } from '../../../../tests/support/in-time';
import { plainLinks } from './plain-links';

/** What is found: the words of the text, and where they lead. */
const found = (text: string) => plainLinks(text).map((l) => [text.slice(l.from, l.to), l.url ?? l.path, ...(l.line === null ? [] : [l.line])]);

describe('the addresses in what a person writes', () => {
  test('up to where the sentence goes on', () => {
    expect(found('see https://example.com/a. Then')).toEqual([['https://example.com/a', 'https://example.com/a']]);
    expect(found('(https://example.com/a)')).toEqual([['https://example.com/a', 'https://example.com/a']]);
    expect(found('https://example.com/cart_(shop)')).toEqual([['https://example.com/cart_(shop)', 'https://example.com/cart_(shop)']]);
    expect(found('(see https://example.com/cart_(shop)).')).toEqual([['https://example.com/cart_(shop)', 'https://example.com/cart_(shop)']]);
    expect(found('"https://example.com/a?b=1&c=2#d", and')).toEqual([['https://example.com/a?b=1&c=2#d', 'https://example.com/a?b=1&c=2#d']]);
    expect(found('<https://example.com/a>!')).toEqual([['https://example.com/a', 'https://example.com/a']]);
    expect(found('«https://example.com/a»')).toEqual([['https://example.com/a', 'https://example.com/a']]);
  });
  test('the signs of other scripts end one too, and what can’t be seen is none of it', () => {
    for (const words of ['https://example.com/a。', 'https://example.com/a，然后', '（https://example.com/a）', '「https://example.com/a」、', 'https://example.com/a\u200b', 'https://example.com/a\u202e/b']) expect(found(words), JSON.stringify(words)).toEqual([['https://example.com/a', 'https://example.com/a']]);
  });
  test('two with a comma between them are two', () => {
    expect(found('https://example.com/a,https://example.com/b;www.example.com/c')).toEqual([['https://example.com/a', 'https://example.com/a'], ['https://example.com/b', 'https://example.com/b'], ['www.example.com/c', 'http://www.example.com/c']]);
    expect(found('https://example.com/?to=https://example.org/a,b')).toEqual([['https://example.com/?to=https://example.org/a,b', 'https://example.com/?to=https://example.org/a,b']]);
  });
  test('right behind other words, and in a link written by hand', () => {
    expect(found('see:https://example.com/a')).toEqual([['https://example.com/a', 'https://example.com/a']]);
    expect(found('[the docs](https://example.com/a)')).toEqual([['https://example.com/a', 'https://example.com/a']]);
    expect(found('xhttps://example.com')).toEqual([]);
  });
  test('without what an address begins with, as Claude’s are', () => {
    expect(found('www.example.com/a, ok')).toEqual([['www.example.com/a', 'http://www.example.com/a']]);
    expect(found('www. and www')).toEqual([]);
  });
  test('only pages', () => { expect(found('mailto:me@example.com me@example.com https:// ftp://example.com/a')).toEqual([]); });
});

describe('the files', () => {
  test('a path, with its line', () => {
    expect(found('look at src/cart/total.ts:12, then')).toEqual([['src/cart/total.ts:12', 'src/cart/total.ts', 12]]);
    expect(found('`src/a.ts` and "src/b.ts".')).toEqual([['src/a.ts', 'src/a.ts'], ['src/b.ts', 'src/b.ts']]);
    expect(found('~/notes/a.md and /Users/me/b.md and ./c.md')).toEqual([['~/notes/a.md', '~/notes/a.md'], ['/Users/me/b.md', '/Users/me/b.md'], ['./c.md', './c.md']]);
    expect(found('app/(shop)/[id]/page.tsx')).toEqual([['app/(shop)/[id]/page.tsx', 'app/(shop)/[id]/page.tsx']]);
    expect(found('(app/[id]/page.tsx)')).toEqual([['app/[id]/page.tsx', 'app/[id]/page.tsx']]);
    expect(found('src/a.ts,src/b.ts')).toEqual([['src/a.ts', 'src/a.ts'], ['src/b.ts', 'src/b.ts']]);
  });
  test('one given to Claude with its sign, blanks and all', () => {
    expect(found('read @src/a.ts#L1-20 please')).toEqual([['@src/a.ts#L1-20', 'src/a.ts', 1]]);
    expect(found('read @"my notes/a b.md" please')).toEqual([['@"my notes/a b.md"', 'my notes/a b.md']]);
    expect(found('@README')).toEqual([['@README', 'README']]);
  });
  test('a name with a known ending', () => { expect(found('total.ts, and package.json.')).toEqual([['total.ts', 'total.ts'], ['package.json', 'package.json']]); });
  test('words are words', () => { expect(found('and/or 1/2 README user.name e.g. v1.2.3 a/b @someone TCP/IP 10/10/2026 … /review /api/users')).toEqual([]); });
});

test('what was pasted among the words stands for one sign: an address, or a name, ends at it', () => {
  expect(found('https://example.com/a\u0000 and src/a.ts\u0000')).toEqual([['https://example.com/a', 'https://example.com/a'], ['src/a.ts', 'src/a.ts']]);
});

test('a long text, or one made to take long, costs little', () => {
  for (const s of ['('.repeat(200_000), 'https://'.repeat(40_000), `https://example.com/${'('.repeat(200_000)}${')'.repeat(200_000)}`, 'www.'.repeat(60_000), '@"'.repeat(100_000), 'a/'.repeat(100_000), `${'a,'.repeat(100_000)}`, '.'.repeat(200_000), `${'('.repeat(399)} `.repeat(500), `${'('.repeat(199)}${')'.repeat(199)} `.repeat(500), 'src/a.ts '.repeat(20_000)]) {
    expect(took(() => plainLinks(s), 400), s.slice(0, 20)).toBeLessThan(400);
  }
});
