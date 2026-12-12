import { afterEach, expect, test } from 'vitest';
import { setTestDefaultPlatform } from '@shared/platform';
import { posixTest } from '../../../tests/support/platform';
import { scmEntries } from './scm-repos';
import type { WorkingTree } from './repos';

// Which of Source Control's entries Hide This Repository applies to, on either platform's paths.

afterEach(() => { setTestDefaultPlatform('darwin'); });

const tree = (root: string, extra: Partial<WorkingTree> = {}): WorkingTree => ({ root, common: `${root}/.git`, gitDir: `${root}/.git`, worktreeOf: null, hidden: false, ...extra });
const hideable = (root: string, trees: WorkingTree[]) => scmEntries(root, trees).filter((e) => e.hideable).map((e) => e.root);

test('macOS: a repository inside the project, not its root, a linked worktree or one outside it', () => {
  expect(hideable('/p', [tree('/p'), tree('/p/agent/repo'), tree('/p/wt', { common: '/p/.git', gitDir: '/p/.git/worktrees/wt' }), tree('/elsewhere/x'),
    tree('/p/.claude/worktrees/x', { common: '/p/.git', gitDir: null, worktreeOf: '/p', hidden: true })])).toEqual(['/p/agent/repo']);
});

test('Windows: the same drive inside the project, never another drive (its path from the project is absolute)', () => {
  setTestDefaultPlatform('win32');
  expect(hideable('C:/dev/p', [tree('C:/dev/p'), tree('C:/dev/p/agent/repo'), tree('D:/x'), tree('C:/dev/other')])).toEqual(['C:/dev/p/agent/repo']);
});

// macOS paths on macOS (on a Windows machine node's own path functions are Windows' ones); Windows' forms below.
posixTest('an extra folder\'s repositories are named by their path inside that folder, never from the project ("../")', () => {
  const entries = scmEntries('/p', [tree('/p'), tree('/w/n8n'), tree('/w/n8n/packages/core'), tree('/w/ab/sdk')], ['/w/n8n', '/w/ab']);
  expect(entries.map((e) => [e.root, e.rel, e.name])).toEqual([
    ['/p', '', 'p'], ['/w/n8n', '', 'n8n'], ['/w/n8n/packages/core', 'packages/core', 'core'], ['/w/ab/sdk', 'sdk', 'sdk']
  ]);
  // Hidden as before: by its own path, below the folder (never the folder's own repository).
  expect(entries.filter((e) => e.hideable).map((e) => e.root)).toEqual(['/w/n8n/packages/core', '/w/ab/sdk']);
});

test('Windows: an extra folder on another drive names its repositories from that folder', () => {
  setTestDefaultPlatform('win32');
  const entries = scmEntries('C:/dev/p', [tree('C:/dev/p'), tree('D:/n8n/core'), tree('D:/n8n/packages/sdk')], ['D:/n8n']);
  expect(entries.map((e) => [e.rel, e.name])).toEqual([['', 'p'], ['core', 'core'], ['packages/sdk', 'sdk']]);
});
