import { beforeEach, expect, test, vi } from 'vitest';
import type { WorktreeBase } from '@shared/own-worktree';
import { tw } from './i18n/worktree';
import type { Bases } from './session-worktree';

const git = { sessionWorktree: vi.fn(), worktreeBases: vi.fn(), worktreeRemove: vi.fn() };
vi.stubGlobal('window', { atelier: { git } });
const { readBases, worktreeFor } = await import('./session-worktree');

const base: WorktreeBase = { root: '/p', name: 'p', base: 'main', ignored: true };
const made = { path: '/p/.claude/worktrees/x', cwd: '/p/.claude/worktrees/x', branch: 'x', base: 'main' };
beforeEach(() => { vi.resetAllMocks(); git.sessionWorktree.mockResolvedValue({ outcome: 'ok', worktree: made }); });

test('a session wanted in a worktree waits for the repositories to be read: never in the shared checkout meanwhile', async () => {
  let read!: (b: Bases) => void;
  const r = worktreeFor('X', null, new Promise((resolve) => { read = resolve; }), () => true);
  await Promise.resolve();
  expect(git.sessionWorktree).not.toHaveBeenCalled();
  read({ bases: [base], base, why: null });
  expect(await r).toEqual({ made });
  expect(git.sessionWorktree).toHaveBeenCalledWith({ root: '/p', name: 'X' });
  // No repository here at all: there is nothing to make one from.
  expect(await worktreeFor('X', null, Promise.resolve({ bases: [], base: null, why: null }), () => true)).toBeNull();
});

test('with repositories here and none it can come from, it never starts without: it says why, and looks again each time', async () => {
  git.worktreeBases.mockResolvedValueOnce({ bases: [], why: 'reading' });
  const first = await readBases();
  expect(first).toEqual({ bases: [], base: null, why: tw.none.reading });
  git.worktreeBases.mockResolvedValueOnce({ bases: [], why: 'no-base' });
  expect(await worktreeFor('X', null, Promise.resolve(first), () => true)).toEqual({ why: tw.none['no-base'] });
  git.worktreeBases.mockRejectedValueOnce(new Error('no window'));
  expect(await worktreeFor('X', null, Promise.resolve(first), () => true)).toEqual({ why: tw.none.error });
  expect(git.sessionWorktree).not.toHaveBeenCalled();
  git.worktreeBases.mockResolvedValueOnce({ bases: [base], why: null });
  expect(await worktreeFor('X', null, Promise.resolve(first), () => true)).toEqual({ made });
});

test('given up before it is there: not made, or taken away again', async () => {
  expect(await worktreeFor('X', base, null, () => false)).toBe('given-up');
  expect(git.sessionWorktree).not.toHaveBeenCalled();

  let wanted = true;
  git.sessionWorktree.mockImplementation(async () => { wanted = false; return { outcome: 'ok', worktree: made }; });
  git.worktreeRemove.mockResolvedValue({ outcome: 'ok' });
  expect(await worktreeFor('X', base, null, () => wanted)).toBe('given-up');
  expect(git.worktreeRemove).toHaveBeenCalledWith(made.path);
  // Still there: its reason is said.
  wanted = true;
  git.worktreeRemove.mockResolvedValue({ outcome: 'error', message: 'in use' });
  expect(await worktreeFor('X', base, null, () => wanted)).toEqual({ why: expect.stringContaining('in use') });
});

test('git\'s reason not to make it', async () => {
  git.sessionWorktree.mockResolvedValue({ outcome: 'error', message: 'no space left' });
  expect(await worktreeFor('X', base, null, () => true)).toEqual({ why: expect.stringContaining('no space left') });
});
