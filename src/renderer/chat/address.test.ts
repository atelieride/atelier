import { expect, test } from 'vitest';
import { addressTip, seen } from './address';

test('an address is told as it is written', () => {
  for (const url of ['https://example.com/a/b?c=1#d', 'http://localhost:5173/', 'https://EXAMPLE.com/A', 'https://example.com:443/', 'https://it.example.org/wiki/Città', 'https://example.com/?to=https://other.example']) expect(addressTip(url)).toBe(url);
});

test('what can\'t be seen in it, or turns around the letters after it, is told by its codes', () => {
  expect(addressTip('https://example.com/\u202egnp.a')).toBe('https://example.com/%E2%80%AEgnp.a');
  expect(addressTip('https://example.com/a\u200b b\u00ad\u0007')).toBe('https://example.com/a%E2%80%8B%20b%C2%AD%07');
  // Half of a character has no code of its own.
  expect(addressTip('https://example.com/\ud83d')).toBe('https://example.com/%EF%BF%BD');
});

test('where the site isn\'t plain to see it is told by itself: behind a name, or in letters that look like others', () => {
  expect(addressTip('https://example.com@evil.example/login')).toBe('https://example.com@evil.example/login\nOpens evil.example');
  expect(addressTip('https://example.com:80@evil.example/')).toBe('https://example.com:80@evil.example/\nOpens evil.example');
  expect(addressTip('https://evil.example.example.com@evil.example/')).toMatch(/\nOpens evil\.example$/);
  // The first letter is a Cyrillic one.
  expect(addressTip('https://\u0430pple.example/')).toBe('https://\u0430pple.example/\nOpens xn--pple-43d.example');
  // Named again further on, where nobody looks.
  expect(addressTip('https://\u0430pple.example/?a=//xn--pple-43d.example')).toMatch(/\nOpens xn--pple-43d\.example$/);
  expect(addressTip('https:\\\\evil.example\\@example.com')).toBe('https:\\\\evil.example\\@example.com\nOpens evil.example');
});

test('of a very long one, its beginning', () => {
  const url = `https://example.com@evil.example/?q=${'a'.repeat(1000)}`;
  expect(addressTip(url)).toBe(`${url.slice(0, 300)}…\nOpens evil.example`);
});

test('what is no address stays as it is', () => { expect(addressTip('not an address')).toBe('not%20an%20address'); });

test('a path is told with the signs nobody sees, its blanks as they are', () => {
  expect(seen('/tmp/My notes/a.ts')).toBe('/tmp/My notes/a.ts');
  expect(seen('/tmp/\u202egnp.ts')).toBe('/tmp/%E2%80%AEgnp.ts');
  expect(seen('/tmp/a\u200b\u00a0b.ts')).toBe('/tmp/a%E2%80%8B%C2%A0b.ts');
});
