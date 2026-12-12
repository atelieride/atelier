import { expect, test } from 'vitest';
import { crumbDirs, isExternal, outsideDir } from './external';

test('breadcrumb folders: an absolute path has no empty first step; ~ is one', () => {
  expect(crumbDirs('src/a.ts')).toEqual(['src']);
  expect(crumbDirs('a.ts')).toEqual([]);
  expect(crumbDirs('~/Downloads/x.json')).toEqual(['~', 'Downloads']);
  expect(crumbDirs('/private/var/x.log')).toEqual(['private', 'var']);
});

test('a file outside the project real root is external; project files, untitled tabs and no project are not', () => {
  expect(isExternal('/Users/me/x.json', '/p')).toBe(true);
  expect(isExternal('/p-twin/a.ts', '/p')).toBe(true);
  expect(isExternal('/p/src/a.ts', '/p')).toBe(false);
  expect(isExternal('/p/src/a.ts', '/p/')).toBe(false);
  expect(isExternal('untitled:1', '/p')).toBe(false);
  expect(isExternal('/Users/me/x.json', null)).toBe(false);
});

test("a file in one of the window's extra folders is not external, by the folder's spelling or its real path", () => {
  const n8n = { path: '/w/n8n', realPath: '/private/w/n8n', name: 'n8n', color: 3 };
  expect(isExternal('/w/n8n/docs/a.md', '/p', [n8n])).toBe(false);
  expect(isExternal('/private/w/n8n/docs/a.md', '/p', [n8n])).toBe(false);
  expect(isExternal('/w/n8n-old/a.md', '/p', [n8n])).toBe(true);
  expect(isExternal('/w/n8n/docs/a.md', '/p')).toBe(true);
});

test("an outside file's tab hint is the folder holding it: ~ for the home, / for the disk root", () => {
  expect(outsideDir('~/Downloads/README.md')).toBe('Downloads');
  expect(outsideDir('~/Documents/repos/shop/README.md')).toBe('shop');
  expect(outsideDir('~/.zshrc')).toBe('~');
  expect(outsideDir('/etc/hosts')).toBe('etc');
  expect(outsideDir('/x.log')).toBe('/');
});
