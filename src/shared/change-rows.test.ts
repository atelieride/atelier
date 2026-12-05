import { expect, test } from 'vitest';
import type { RepoStatus } from './git';
import type { Attribution } from './attribution';
import { buildRows, hideWorktreeFolders } from './change-rows';

const repo = (name: string, changes: Partial<RepoStatus['changes'][number]>[]): RepoStatus => ({
  root: `/p/${name}`, name, branch: 'dev', detached: false, ahead: 0, behind: 0, oid: 'abc', checkedAt: 0, truncated: 0,
  changes: changes.map((c) => ({ path: `/p/${name}/${c.rel}`, rel: c.rel!, kind: c.kind ?? 'M', stage: 'none' as const, added: 1, removed: 0 }))
});
const at = (path: string, terminalId: string, title = terminalId): Attribution => ({ path, terminalId, sessionId: 's', color: '#' + terminalId, title, at: 1 });

const repos = [repo('app-ui', [{ rel: 'src/App.tsx' }, { rel: 'serve.json' }, { rel: 'package-lock.json' }]), repo('storage', []), repo('email-worker', [{ rel: 'job.ts', kind: '?' }])];
const attrs = [at('/p/app-ui/src/App.tsx', 't1', 'Interlocutori'), at('/p/app-ui/src/App.tsx', 't2', 'Cache'), at('/p/app-ui/serve.json', 't2', 'Cache'), at('/p/email-worker/job.ts', 't3', 'Solleciti'), at('/p/app-ui/pulito.ts', 't1')];

test('lines with who touched them; attributions of clean files ignored', () => {
  const rows = buildRows(repos, attrs);
  expect(rows.map((r) => [r.rel, r.by.map((b) => b.terminalId)])).toEqual([
    ['src/App.tsx', ['t1', 't2']], ['serve.json', ['t2']], ['package-lock.json', []], ['job.ts', ['t3']]
  ]);
});

test('a linked worktree\'s folder is that worktree\'s group, never an untracked file of its repository (the phone\'s list and the desktop\'s alike)', () => {
  const main = repo('app', [{ rel: '.claude/worktrees/feature/', kind: '?' }, { rel: '.claude/worktrees/feature-notes.md', kind: '?' }, { rel: 'a.ts' }]);
  const wt = { ...repo('app/.claude/worktrees/feature', [{ rel: 'b.ts' }]), worktreeOf: '/p/app' };
  const shown = hideWorktreeFolders([main, wt]);
  expect(shown[0]!.changes.map((c) => c.rel)).toEqual(['.claude/worktrees/feature-notes.md', 'a.ts']);
  // Nothing to hide: the very same objects.
  expect(shown[1]).toBe(wt);
  expect(hideWorktreeFolders([wt])[0]).toBe(wt);
});
