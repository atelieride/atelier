import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ProjectInfo } from '@shared/api';
import type { FolderInfo } from '@shared/folders';
import { useApp } from '../../store';
import { folderOf, isElsewhere } from './lists';

// Where a file a session names is looked for, and which ones nobody looks for.

const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
beforeEach(() => {
  g.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  g.window = { addEventListener: () => {}, atelier: {} };
  const folder = { path: '/Users/me/api', realPath: '/Users/me/api', name: 'api' } as FolderInfo;
  useApp.setState({
    project: { root: '/Users/me/shop', realRoot: '/Volumes/Work/shop', name: 'shop' } as ProjectInfo, folders: [folder],
    terminals: [{ id: 'main', cwd: '/Users/me/shop/src' }, { id: 'other', cwd: '/Users/me/api/lib' }] as never
  });
});
afterEach(() => { delete g.window; delete g.localStorage; });

test('a whole path is looked for in the folder of the window it is in, whatever folder the session works in', () => {
  for (const id of ['main', 'other']) {
    expect([folderOf('/Users/me/shop/src/a.ts', id), folderOf('/Volumes/Work/shop/a.ts', id), folderOf('/Users/me/api/lib/b.ts', id)], id).toEqual(['/Users/me/shop', '/Users/me/shop', '/Users/me/api']);
  }
  expect([folderOf('a.ts', 'main'), folderOf('a.ts', 'other'), folderOf('/tmp/a.ts', 'other')]).toEqual(['/Users/me/shop/src', '/Users/me/api/lib', '/Users/me/api/lib']);
});

test('elsewhere: what says so by itself, and any whole path that is a file for certain and in no folder of the window', () => {
  const paths = ['~/a.ts', '/tmp/a.ts', '/srv/a.ts', '/Users/me/api/a.ts', '/Volumes/Work/shop/a.ts', 'src/a.ts'];
  expect(paths.map((p) => [isElsewhere(p, false), isElsewhere(p, true)])).toEqual([[true, true], [true, true], [false, true], [false, false], [false, false], [false, false]]);
});
