import { beforeEach, expect, test } from 'vitest';
import type { RepoStatus } from '@shared/git';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { worktreeMenu } from './menus';
import { useApp } from './store';

// Land… in a worktree's menu: only with own worktrees on (this project's setting counts), and never in Read-only.

const wt = (o: Partial<RepoStatus> = {}) => ({
  root: '/p/w', name: 'w', branch: 'w', detached: false, ahead: 0, behind: 0, changes: [], oid: 'a', checkedAt: 0, truncated: 0, worktreeOf: '/p',
  merge: { base: 'main', commits: 2, merged: false, files: ['a'], truncated: 0 }, ...o
}) as unknown as RepoStatus;
const own = (w = wt()) => worktreeMenu(w).filter((i) => i !== 'sep').filter((i) => /-worktree$/.test(i.id) && i.id !== 'review-worktree');

beforeEach(() => useApp.setState({ project: { root: '/p', name: 'p' } as never, settings: DEFAULT_SETTINGS, repos: [], gitSheet: null }));

test('off as shipped: no trace of it', () => {
  expect(own()).toEqual([]);
});

test('on, or on for this project alone: Land…, or Remove Worktree… once nothing is left to merge', () => {
  useApp.setState({ settings: { ...DEFAULT_SETTINGS, projects: { '/p': { worktree: 'offer' } } } });
  const [item] = own();
  expect(item!.label).toBe('Land…');
  item!.run!();
  expect(useApp.getState().gitSheet).toEqual({ kind: 'land', root: '/p/w' });
  const merge = { base: 'main', commits: 0, merged: false, files: [], truncated: 0 };
  expect(own(wt({ merge })).map((i) => i.label)).toEqual(['Remove Worktree…']);
  // Landed here, not on the remote yet.
  expect(own(wt({ merge: { ...merge, commits: 2, files: ['a'], landed: true } })).map((i) => i.label)).toEqual(['Remove Worktree…']);
  // The default branch in a worktree of its own (or no answer yet) has nothing to merge anywhere, and stays.
  expect(own(wt({ merge: null }))).toEqual([]);
  useApp.setState({ settings: { ...DEFAULT_SETTINGS, sessionWorktree: 'on', gitActions: 'read-only' } });
  expect(own()).toEqual([]);
  useApp.setState({ settings: { ...DEFAULT_SETTINGS, sessionWorktree: 'on', projects: { '/p': { worktree: 'off' } } } });
  expect(own()).toEqual([]);
});
