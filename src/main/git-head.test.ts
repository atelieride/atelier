import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, toOut } from './cpath';
import { expect, test } from 'vitest';
import { headTarget } from './git-head';
import { SINGLE_ROOT, WindowScope } from './window-scope';
import { useMachinePlatform } from '../../tests/support/platform';

useMachinePlatform();

const tmp = (prefix: string) => toOut(realpathSync(mkdtempSync(join(tmpdir(), prefix))));

test('headTarget: a file of an extra folder in its repository; without the folder, none', () => {
  const root = tmp('atl-head-root-');
  const extra = tmp('atl-head-extra-');
  const repo = join(extra, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src', 'a.ts'), '');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'b.ts'), '');
  const scope = new WindowScope();
  scope.set(root, [{ path: extra, color: 2 }]);
  const project = { key: root, repos: [repo, root] };
  expect(headTarget(project, join(repo, 'src', 'a.ts'), scope)).toEqual({ repo, rel: 'src/a.ts' });
  expect(headTarget(project, join(repo, 'src', 'a.ts'), SINGLE_ROOT)).toBeNull();
  expect(headTarget(project, join(root, 'src', 'b.ts'), scope)).toEqual({ repo: root, rel: 'src/b.ts' });
  expect(headTarget(project, join(root, 'src', 'b.ts'))).toEqual({ repo: root, rel: 'src/b.ts' });
});

test('headTarget: a project opened through a link finds its extra folders by the spelling its window uses', () => {
  const base = tmp('atl-head-link-');
  const real = join(base, 'real');
  const link = join(base, 'link');
  mkdirSync(real);
  symlinkSync(real, link, 'junction');
  const extra = tmp('atl-head-extra-');
  writeFileSync(join(extra, 'a.ts'), '');
  const scope = new WindowScope();
  scope.set(link, [{ path: extra, color: 2 }]);
  // git-hub's project: the window's spelling as its key, the real root beside it.
  const project = { key: link, root: real, repos: [extra, real] };
  expect(headTarget(project, join(extra, 'a.ts'), scope)).toEqual({ repo: extra, rel: 'a.ts' });
});
