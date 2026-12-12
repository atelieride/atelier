import { afterEach, expect, test } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import type { FolderInfo } from '@shared/folders';
import { folderOf, relIn } from './folder-rel';

afterEach(() => resetPlatformForTests());

const project = { root: '/w/app', realRoot: '/w/app' };
// A project opened through a link: its files come back under the real path.
const linked = { root: '/var/app', realRoot: '/private/var/app' };
const n8n: FolderInfo = { path: '/w/n8n', realPath: '/w/n8n', name: 'n8n', color: 3 };
const viaLink: FolderInfo = { path: '/var/tools', realPath: '/private/var/tools', name: 'tools', color: 5 };

test('with no extra folders, relIn places a path as the primary\'s helpers did: by the window\'s spelling, then the real one', () => {
  expect(relIn(project, [], '/w/app/src/a.ts')).toEqual({ root: '/w/app', rel: 'src/a.ts' });
  expect(relIn(project, [], '/w/app')).toEqual({ root: '/w/app', rel: '' });
  expect(relIn(project, [], '/w/app-twin/a.ts')).toBeNull();
  expect(relIn(project, [], '/elsewhere/a.ts')).toBeNull();
  expect(relIn(linked, [], '/var/app/a.ts')).toEqual({ root: '/var/app', rel: 'a.ts' });
  expect(relIn(linked, [], '/private/var/app/lib/b.ts')).toEqual({ root: '/private/var/app', rel: 'lib/b.ts' });
});

test('a path in an extra folder: that folder, by its spelling or its real path, the folder itself included', () => {
  expect(relIn(project, [n8n], '/w/n8n/docs/a.md')).toEqual({ root: '/w/n8n', rel: 'docs/a.md', folder: n8n });
  expect(relIn(project, [n8n], '/w/n8n')).toEqual({ root: '/w/n8n', rel: '', folder: n8n });
  expect(relIn(project, [n8n, viaLink], '/private/var/tools/x.ts')).toEqual({ root: '/private/var/tools', rel: 'x.ts', folder: viaLink });
  expect(relIn(project, [n8n, viaLink], '/var/tools/x.ts')).toEqual({ root: '/var/tools', rel: 'x.ts', folder: viaLink });
  // The primary first, whatever the extra folders.
  expect(relIn(project, [n8n], '/w/app/a.ts')).toEqual({ root: '/w/app', rel: 'a.ts' });
  expect(relIn(project, [n8n], '/w/n8n-old/a.ts')).toBeNull();
  expect(folderOf([n8n, viaLink], '/w/n8n/sub')).toBe(n8n);
  expect(folderOf([n8n, viaLink], '/private/var/tools')).toBe(viaLink);
  expect(folderOf([n8n], '/w/app/a.ts')).toBeNull();
  expect(folderOf([], '/w/n8n')).toBeNull();
});

test('Windows: either case and either separator place a path, and the rel keeps forward slashes', () => {
  initPlatform('win32');
  const p = { root: 'C:/Work/App', realRoot: 'C:/Work/App' };
  const x: FolderInfo = { path: 'D:/Tools', realPath: 'D:/Tools', name: 'Tools', color: 1 };
  expect(relIn(p, [x], 'c:/work/app/src/a.ts')).toEqual({ root: 'C:/Work/App', rel: 'src/a.ts' });
  expect(relIn(p, [x], 'd:\\tools\\bin\\run.ps1')).toEqual({ root: 'D:/Tools', rel: 'bin/run.ps1', folder: x });
  expect(folderOf([x], 'D:/TOOLS')).toBe(x);
});
