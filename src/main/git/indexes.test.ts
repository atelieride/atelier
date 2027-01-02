// ⌘K's file index and the folder pickers' index over every folder of a window: the primary's entries first, as they
// always were, then each extra folder's, marked with that folder, under one cap.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { git } from '../../../tests/support/git-fixture';
import { posixTest as test } from '../../../tests/support/platform';
import { buildFileIndex, buildFileIndexes, buildFolderIndex, buildFolderIndexes } from './service';

function folder(files: string[]): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-idx-')));
  for (const rel of files) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), '');
  }
  return root;
}

test('files: the primary first, as one root lists it; then each extra folder, its entries carrying the folder', async () => {
  const p = folder(['a.ts', 'src/b.ts']);
  const x = folder(['n.ts', 'lib/m.ts']);
  const shown = `${x}-as-kept`;
  const files = await buildFileIndexes([{ root: p, repos: [], hidden: [] }, { root: x, repos: [], hidden: [], as: shown }]);
  expect(files.slice(0, 2)).toEqual(await buildFileIndex(p, []));
  expect(files.slice(2)).toEqual([
    { path: join(x, 'lib', 'm.ts'), rel: 'lib/m.ts', root: shown },
    { path: join(x, 'n.ts'), rel: 'n.ts', root: shown }
  ]);
  // One window alone: the same as ever, entry for entry.
  expect(await buildFileIndexes([{ root: p, repos: [], hidden: [] }])).toEqual(await buildFileIndex(p, []));
});

test('files: one cap for every folder, the primary served first', async () => {
  const p = folder(['a.ts', 'b.ts']);
  const x = folder(['n.ts', 'o.ts']);
  const files = await buildFileIndexes([{ root: p, repos: [], hidden: [] }, { root: x, repos: [], hidden: [], as: x }], 3);
  expect(files.map((f) => f.rel)).toEqual(['a.ts', 'b.ts', 'n.ts']);
  expect(await buildFileIndexes([{ root: p, repos: [], hidden: [] }, { root: x, repos: [], hidden: [], as: x }], 2)).toHaveLength(2);
});

test('folders: the primary first, as one root lists it; then each extra folder\'s, carrying it; one cap for all', async () => {
  const p = folder(['docs/a.md']);
  const x = folder(['lib/deep/m.ts']);
  const folders = await buildFolderIndexes([{ root: p, repos: [], hidden: [] }, { root: x, repos: [], hidden: [], as: x }]);
  expect(folders[0]).toEqual((await buildFolderIndex(p, []))[0]);
  expect(folders.slice(1)).toEqual([
    { path: join(x, 'lib'), rel: 'lib', root: x },
    { path: join(x, 'lib', 'deep'), rel: 'lib/deep', root: x }
  ]);
  expect(await buildFolderIndexes([{ root: p, repos: [], hidden: [] }])).toEqual(await buildFolderIndex(p, []));
  expect((await buildFolderIndexes([{ root: p, repos: [], hidden: [] }, { root: x, repos: [], hidden: [], as: x }], undefined, 2)).map((f) => f.rel)).toEqual(['docs', 'lib']);
});

test('a hidden folder of an extra folder is never listed', async () => {
  const p = folder(['a.ts']);
  const x = folder(['vendor/mirror/z.ts', 'n.ts']);
  const files = await buildFileIndexes([{ root: p, repos: [], hidden: [] }, { root: x, repos: [], hidden: [join(x, 'vendor', 'mirror')], as: x }]);
  expect(files.map((f) => f.rel)).toEqual(['a.ts', 'n.ts']);
});

test('files: the env files git ignores are found by name, in a repository and outside one', async () => {
  const p = folder(['.gitignore', 'a.ts', '.env', 'web/.env.local', 'debug.log', 'node_modules/pkg/.env']);
  writeFileSync(join(p, '.gitignore'), '.env*\n*.log\nnode_modules\n');
  git(p, 'init', '-q', '-b', 'main');
  expect((await buildFileIndex(p, [p])).map((f) => f.rel).sort()).toEqual(['.env', '.gitignore', 'a.ts', 'web/.env.local']);
  // A folder by that name (a Python environment) is a hidden folder like the others.
  const plain = folder(['a.ts', '.env', '.hidden', 'web/.env.local', 'node_modules/pkg/.env', 'py/.env/lib/site.py']);
  expect((await buildFileIndex(plain, [])).map((f) => f.rel).sort()).toEqual(['.env', 'a.ts', 'web/.env.local']);
  // Past the cap, files are left out before them.
  expect((await buildFileIndex(p, [p], [], 2)).map((f) => f.rel).sort()).toEqual(['.env', 'web/.env.local']);
});
