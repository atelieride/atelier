import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// The rules by area (.claude/rules): Claude Code loads one when it opens a file its paths match. A path that matches
// nothing any more would leave its rule unread without a word.
const ROOT = resolve(__dirname, '../..');
const RULES = readdirSync(join(ROOT, '.claude/rules')).filter((f) => f.endsWith('.md'));
const tracked = (glob: string) => execFileSync('git', ['ls-files', '--', `:(glob)${glob}`], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);

describe('the rules by area', () => {
  test.each(RULES)('%s: each of its paths matches a file of the repository', (f) => {
    const head = /^---\npaths:\n((?: {2}- "[^"]+"\n)+)---\n/.exec(readFileSync(join(ROOT, '.claude/rules', f), 'utf8'));
    expect(head, 'paths at its top').not.toBeNull();
    const globs = [...head![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    expect(globs.filter((g) => tracked(g).length === 0)).toEqual([]);
  });

  test('CLAUDE.md names every one of them', () => {
    const md = readFileSync(join(ROOT, 'CLAUDE.md'), 'utf8');
    expect(RULES.filter((f) => !md.includes(`\`${f}\``) && !md.includes(`/${f}\``))).toEqual([]);
  });
});
