import { describe, expect, test } from 'vitest';
import { branchTries, cleanSetUp, defaultWorktreePath, madeAgain, mergePrompt, sessionBranch, worktreeSlug } from './own-worktree';
import { validBranchName } from './git-write';

const day = new Date(2026, 11, 27);

describe('a session\'s branch', () => {
  test('its name as a branch; a name that can\'t be one gives the day', () => {
    const of = (name: string) => sessionBranch(name, day);
    expect(of('Billing tests')).toBe('billing-tests');
    expect(of('  Perché è rotto?! ')).toBe('perche-e-rotto');
    expect(of('fix/Login flow')).toBe('fix/login-flow');
    expect(of('v1.2 — notes')).toBe('v1.2-notes');
    for (const name of ['', '   ', '数据库', '---', '...', '/', 'HEAD~', '.lock', '-p', '@']) expect(validBranchName(of(name)), name).toBe(true);
    expect(of('')).toBe('session-dec-27');
    expect(of('数据库')).toBe('session-dec-27');
    expect(of('a.lock')).toBe('session-dec-27');
    expect(of('x'.repeat(200))).toHaveLength(60);
    expect(of(`${'x'.repeat(59)} y`)).toBe('x'.repeat(59));
    expect(of('/a//b/./c/')).toBe('a/b/c');
  });

  test('taken names go on with a number, each still a branch and a folder', () => {
    expect(branchTries('a').slice(0, 3)).toEqual(['a', 'a-2', 'a-3']);
    for (const [branch, folder] of [['fix/login', 'fix-login'], ['Fix/üñí code//two', 'Fix-code-two'], ['.hidden', 'hidden'], ['///', 'worktree']] as const) expect(worktreeSlug(branch)).toBe(folder);
    expect(defaultWorktreePath('/p', 'feat/x')).toBe('/p/.claude/worktrees/feat-x');
  });
});

test('the set-up command is kept as one line with nothing a terminal would take for a key', () => {
  expect(cleanSetUp(' npm ci\n&& npm run build\x1b[A ')).toBe('npm ci && npm run build [A');
  expect(cleanSetUp('x'.repeat(2000))).toHaveLength(1000);
});

test('the hand-over names the branches and the files, at most twenty', () => {
  const p = mergePrompt({ branch: 'billing', base: 'main', conflicts: ['src/a.ts', 'src/b.ts'] });
  expect(p).toContain('Merge the branch `main` into this worktree\'s branch, `billing`');
  expect(p).toContain('- src/a.ts\n- src/b.ts\n\n');
  expect(p).toContain('don\'t push');
  const many = mergePrompt({ branch: 'b', base: 'main', conflicts: Array.from({ length: 23 }, (_, i) => `f${i}.ts`) });
  expect(many).toContain('- f19.ts\n- and 3 more');
  expect(many).not.toContain('f20.ts');
});

test('what a worktree can take with it without a word: only what a tool makes again', () => {
  for (const rel of ['node_modules/', 'web/node_modules/', 'dist/', 'web/.next/', 'run.log', 'a/b.tsbuildinfo', '.DS_Store', '.claude/settings.local.json']) expect(madeAgain(rel), rel).toBe(true);
  for (const rel of ['tmp/', 'tmp/analysis.md', 'out/', 'bin/', 'vendor/', 'logs/', 'release/', '.claude/', '.claude/plans/plan.md', '.vscode/', '.env', 'notes.md', '.notes.md.swp', 'distance/']) expect(madeAgain(rel), rel).toBe(false);
});
