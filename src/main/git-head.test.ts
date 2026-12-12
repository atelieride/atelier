import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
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
  expect(headTarget(root, [repo, root], join(repo, 'src', 'a.ts'), scope)).toEqual({ repo, rel: 'src/a.ts' });
  expect(headTarget(root, [repo, root], join(repo, 'src', 'a.ts'), SINGLE_ROOT)).toBeNull();
  expect(headTarget(root, [repo, root], join(root, 'src', 'b.ts'), scope)).toEqual({ repo: root, rel: 'src/b.ts' });
  expect(headTarget(root, [repo, root], join(root, 'src', 'b.ts'))).toEqual({ repo: root, rel: 'src/b.ts' });
});
