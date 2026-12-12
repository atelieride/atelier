import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, openSync, closeSync, constants, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { posixTest, useMachinePlatform } from '../../../tests/support/platform';
import { commit, git } from '../../../tests/support/git-fixture';
import type { ChangeBy, ChangeRow } from '@shared/change-rows';
import type { Attribution } from '@shared/attribution';
import type { RepoStatus } from '@shared/git';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { runGitBytes } from '../git/exec';
import { changeCounts, changeKeyOf, changeRowsOf, findChange, openChangeFile, phoneChangeList, phoneDiff, readChangeFile, readChangeHead, readChangeSides, repoIdOf } from './changes';

const by = (terminalId: string, o: Partial<ChangeBy> = {}): ChangeBy => ({ terminalId, color: '#60A5FA', title: `T ${terminalId}`, ...o });
const row = (repo: string, rel: string, o: Partial<ChangeRow> = {}): ChangeRow => ({
  path: `${repo}/${rel}`, rel, kind: 'M', stage: 'none', added: 1, removed: 0, repo, by: [], ...o
});
const repo = (root: string, o: Partial<RepoStatus> = {}): RepoStatus => ({
  root, name: root.split('/').at(-1)!, branch: 'main', detached: false, ahead: 0, behind: 0, changes: [], oid: null, checkedAt: 0, truncated: 0, ...o
});
const MiB = 1024 * 1024;

// The readers work on real files: the app's platform switch reads the machine's, so on Windows they compare native
// C:\ paths as Windows does (forced to macOS, a file in a folder of the repository would read as outside it).
useMachinePlatform();

test('counts: a session\'s files sure or as a candidate, added/removed summed, a file without counts adds only a file', () => {
  const rows = [
    row('/w/app', 'a.ts', { added: 3, removed: 1, by: [by('A')] }),
    // Two sessions ran commands while it changed: each is a candidate.
    row('/w/app', 'b.ts', { added: 2, removed: 0, by: [by('A', { unclear: ['T A', 'T B'] }), by('B', { unclear: ['T A', 'T B'] })] }),
    // Untracked or binary: git counts no lines.
    row('/w/app', 'logo.png', { kind: '?', added: null, removed: null, by: [by('B', { maybe: true })] }),
    // A hand edit: the project's, nobody's.
    row('/w/app', 'README.md', { added: 1, removed: 1 })
  ];
  const c = changeCounts(rows);
  expect(c.project).toEqual({ files: 4, added: 6, removed: 2 });
  expect(c.sessions.get('A')).toEqual({ files: 2, added: 5, removed: 1 });
  expect(c.sessions.get('B')).toEqual({ files: 2, added: 2, removed: 0 });
  expect([...c.sessions.keys()].sort()).toEqual(['A', 'B']);
  expect(changeCounts([])).toEqual({ project: null, sessions: new Map() });
  // Files git's status left out past its limit count for the project, with no lines (nobody is known to have made
  // them).
  expect(changeCounts(rows, 7).project).toEqual({ files: 11, added: 6, removed: 2 });
  expect(changeCounts(rows, 7).sessions.get('A')).toEqual({ files: 2, added: 5, removed: 1 });
  expect(changeCounts([], 3).project).toEqual({ files: 3, added: 0, removed: 0 });
});

test('a repository of an extra folder of the window is one of the project\'s: listed with the same fields, its paths relative to it', () => {
  const app = '/w/app';
  const n8n = '/x/n8n';
  const list = phoneChangeList('p1', [repo(app), repo(n8n)], [row(app, 'a.ts'), row(n8n, 'flows/b.json', { by: [by('A')] })]);
  expect(list.repos).toEqual([{ id: repoIdOf(app), name: 'app', branch: 'main' }, { id: repoIdOf(n8n), name: 'n8n', branch: 'main' }]);
  expect(list.files).toEqual([
    { key: changeKeyOf(n8n, 'flows/b.json'), repo: repoIdOf(n8n), path: 'flows/b.json', kind: 'M', added: 1, removed: 0, by: [{ id: 'A', color: '#60A5FA', title: 'T A' }] },
    { key: changeKeyOf(app, 'a.ts'), repo: repoIdOf(app), path: 'a.ts', kind: 'M', added: 1, removed: 0, by: [] }
  ]);
});

test('the list: rows some session touched first, capped at 500 with more, paths relative with "/", by deduplicated with unsure only when every entry is', () => {
  const app = '/w/app';
  const wt = '/w/app/.claude/worktrees/feature';
  const repos = [repo(app), repo('/w/lib'), repo(wt, { name: 'feature', branch: 'worktree-feature', worktreeOf: app })];
  const rows = [
    row(app, 'z.ts'),
    row(wt, 'src/b.ts', { by: [by('B', { maybe: true })] }),
    row(app, 'src/new-name.ts', { kind: 'R', origRel: 'src/old-name.ts', added: null, removed: null, by: [by('A', { unclear: ['T A', 'T B'] }), by('A'), by('B', { unclear: ['T A', 'T B'] }), by('C', { color: 'teal', title: 'x'.repeat(80) })] }),
    row(app, 'a.md', { added: 4, removed: 2 })
  ];
  const list = phoneChangeList('p1', repos, rows);
  expect(list.project).toBe('p1');
  // Only the repositories a listed file is in, in the project's order.
  expect(list.repos).toEqual([
    { id: repoIdOf(app), name: 'app', branch: 'main' },
    { id: repoIdOf(wt), name: 'feature', branch: 'worktree-feature', worktree: true }
  ]);
  expect(list.files.map((f) => [f.repo, f.path])).toEqual([
    [repoIdOf(app), 'src/new-name.ts'], [repoIdOf(wt), 'src/b.ts'], [repoIdOf(app), 'a.md'], [repoIdOf(app), 'z.ts']
  ]);
  expect(list.files[0]).toEqual({
    key: changeKeyOf(app, 'src/new-name.ts'), repo: repoIdOf(app), path: 'src/new-name.ts', from: 'src/old-name.ts', kind: 'R',
    by: [
      // A sure entry beside a candidate one: sure.
      { id: 'A', color: '#60A5FA', title: 'T A' },
      { id: 'B', color: '#60A5FA', title: 'T B', unsure: true },
      // A color that isn't #RRGGBB: the first session color; a long title cut at 60 characters.
      { id: 'C', color: '#B794F6', title: `${'x'.repeat(59)}…` }
    ]
  });
  expect(list.files[1]!.by).toEqual([{ id: 'B', color: '#60A5FA', title: 'T B', unsure: true }]);
  expect(list.files[2]).toEqual({ key: changeKeyOf(app, 'a.md'), repo: repoIdOf(app), path: 'a.md', kind: 'M', added: 4, removed: 2, by: [] });
  expect(list.more).toBeUndefined();
  expect(JSON.stringify(list)).not.toContain('/w/');

  // Past 500 files: the first 500 in that order, and how many were left out.
  const many = Array.from({ length: 503 }, (_, n) => row(app, `f${String(n).padStart(3, '0')}.ts`, n === 502 ? { by: [by('A')] } : {}));
  const capped = phoneChangeList('p1', repos, many);
  expect(capped.files).toHaveLength(500);
  expect(capped.more).toBe(3);
  expect(capped.files[0]!.path).toBe('f502.ts');
  expect(capped.files[1]!.path).toBe('f000.ts');
  expect(phoneChangeList('p1', repos, many, 2).files.map((f) => f.path)).toEqual(['f502.ts', 'f000.ts']);
  // Files the status itself left out past its limit are among those not listed, and `truncated` says how many of
  // them: no session is known to have made those.
  const truncated = [repo(app, { truncated: 40 }), repo('/w/lib', { truncated: 2 })];
  expect(phoneChangeList('p1', truncated, many)).toMatchObject({ more: 45, truncated: 42 });
  expect(phoneChangeList('p1', truncated, rows)).toMatchObject({ more: 42, truncated: 42 });
  expect(capped.truncated).toBeUndefined();

  // A path longer than 512 characters keeps its end, the file's name.
  const deep = `${'d/'.repeat(300)}name.ts`;
  const long = phoneChangeList('p1', repos, [row(app, deep)]).files[0]!;
  expect(long.path).toHaveLength(512);
  expect(long.path.startsWith('…')).toBe(true);
  expect(long.path.endsWith('/name.ts')).toBe(true);
  expect(long.key).toBe(changeKeyOf(app, deep));
});

test('the rows as Changes builds them: a linked worktree\'s folder is never an untracked file of its repository', () => {
  const app = '/w/app';
  const wt = '/w/app/.claude/worktrees/feature';
  const change = (root: string, rel: string, kind: '?' | 'M') => ({ path: `${root}/${rel}`, rel, kind, stage: 'none' as const, added: null, removed: null });
  const repos = [
    repo(app, { changes: [change(app, '.claude/worktrees/feature/', '?'), change(app, 'a.ts', 'M')] }),
    repo(wt, { worktreeOf: app, changes: [change(wt, 'b.ts', 'M')] })
  ];
  const attributions: Attribution[] = [{ path: `${wt}/b.ts`, terminalId: 'A', sessionId: 's', color: '#60A5FA', title: 'T A', at: 1 }];
  const rows = changeRowsOf(repos, attributions);
  expect(rows.map((r) => [r.repo, r.rel, r.by.map((b) => b.terminalId)])).toEqual([[app, 'a.ts', []], [wt, 'b.ts', ['A']]]);
});

test('keys: stable for the same repo and path, 22 chars of [A-Za-z0-9_-], different for another repo', () => {
  const key = changeKeyOf('/w/app', 'src/a.ts');
  expect(key).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(changeKeyOf('/w/app', 'src/a.ts')).toBe(key);
  expect(key).toBe(createHash('sha256').update('atelier-change-v1\0/w/app\0src/a.ts', 'utf8').digest('base64url').slice(0, 22));
  expect(changeKeyOf('/w/lib', 'src/a.ts')).not.toBe(key);
  expect(changeKeyOf('/w/app', 'src/b.ts')).not.toBe(key);
  const id = repoIdOf('/w/app');
  expect(id).toMatch(/^[A-Za-z0-9_-]{16}$/);
  expect(id).toBe(createHash('sha256').update('atelier-repo-v1\0/w/app', 'utf8').digest('base64url').slice(0, 16));
  expect(repoIdOf('/w/lib')).not.toBe(id);
});

test('findChange: the row of a key among the current rows, null once it is gone', () => {
  const a = row('/w/app', 'a.ts');
  const b = row('/w/lib', 'a.ts');
  expect(findChange([a, b], changeKeyOf('/w/lib', 'a.ts'))).toBe(b);
  expect(findChange([a], changeKeyOf('/w/lib', 'a.ts'))).toBeNull();
  expect(findChange([a, b], 'A'.repeat(22))).toBeNull();
});

test('diff: hunks with 3 context lines as " "/"+"/"-" strings; a new file all "+", a deleted one all "-"', () => {
  const lines = Array.from({ length: 20 }, (_, n) => `line ${n + 1}`);
  const before = `${lines.join('\n')}\n`;
  const after = `${lines.map((l) => (l === 'line 10' ? 'line ten' : l)).join('\n')}\nline 21\n`;
  expect(phoneDiff(before, after)).toEqual({
    hunks: [
      { old: 7, new: 7, lines: [' line 7', ' line 8', ' line 9', '-line 10', '+line ten', ' line 11', ' line 12', ' line 13'] },
      { old: 18, new: 18, lines: [' line 18', ' line 19', ' line 20', '+line 21'] }
    ]
  });
  expect(phoneDiff(null, 'a\nb\n')).toEqual({ hunks: [{ old: 0, new: 1, lines: ['+a', '+b'] }] });
  expect(phoneDiff('a\nb\n', null)).toEqual({ hunks: [{ old: 1, new: 0, lines: ['-a', '-b'] }] });
  expect(phoneDiff('same\n', 'same\n')).toEqual({ hunks: [] });
});

test('diff: a file with CRLF line endings sends its lines without the "\\r"; a lone "\\r" inside a line stays', () => {
  expect(phoneDiff('a\r\nb\r\nc\r\n', 'a\r\nB\r\nc\r\n')).toEqual({ hunks: [{ old: 1, new: 1, lines: [' a', '-b', '+B', ' c'] }] });
  expect(phoneDiff(null, 'one\r\ntwo\r\n')).toEqual({ hunks: [{ old: 0, new: 1, lines: ['+one', '+two'] }] });
  // Only one "\r" at the line's end goes: one inside it (or a second at the end) is the line's own text.
  expect(phoneDiff(null, 'x\ry\r\r\n').hunks[0]!.lines).toEqual(['+x\ry\r']);
});

test('diff: a NUL makes it binary, over 1 MiB large, over 2000 lines cut, a line over 1000 chars cut with "…"', () => {
  expect(phoneDiff('a\0b\n', 'c\n')).toEqual({ hunks: [], binary: true });
  expect(phoneDiff(null, 'PNG\0\0\0')).toEqual({ hunks: [], binary: true });
  // Only the first 8 KiB are looked at.
  expect(phoneDiff(null, `${'x'.repeat(9000)}\0\n`).binary).toBeUndefined();

  // 1 MiB is shown; a byte more, on either side, is not (counted in UTF-8 bytes).
  expect(phoneDiff(null, `${'a'.repeat(MiB - 1)}\n`).large).toBeUndefined();
  expect(phoneDiff(`${'a'.repeat(MiB)}\n`, 'b\n')).toEqual({ hunks: [], large: true });
  expect(phoneDiff('b\n', 'é'.repeat(MiB / 2 + 1))).toEqual({ hunks: [], large: true });

  const many = Array.from({ length: 2500 }, (_, n) => `l${n}`).join('\n');
  const cut = phoneDiff(null, many);
  expect(cut.cut).toBe(true);
  expect(cut.hunks.reduce((n, h) => n + h.lines.length, 0)).toBe(2000);
  expect(phoneDiff(null, Array.from({ length: 2000 }, (_, n) => `l${n}`).join('\n')).cut).toBeUndefined();
  // Several hunks share the 2000 lines: the one that reaches them is cut, the rest left out.
  const kept = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const block = (name: string, n: number) => Array.from({ length: n }, (_, k) => `${name}${k}`);
  const spread = phoneDiff(`${kept.join('\n')}\n`, `${[...block('x', 1500), ...kept, ...block('y', 1000)].join('\n')}\n`);
  expect(spread.cut).toBe(true);
  expect(spread.hunks.map((h) => h.lines.length)).toEqual([1503, 497]);
  expect(spread.hunks[1]).toMatchObject({ old: 8, new: 1508 });

  const long = phoneDiff(null, `${'x'.repeat(1500)}\n${'y'.repeat(1000)}\n`);
  expect(long.hunks[0]!.lines).toEqual([`+${'x'.repeat(999)}…`, `+${'y'.repeat(1000)}`]);
  expect(long.cut).toBeUndefined();
  // Whole characters only: an emoji is never split.
  expect(phoneDiff(null, '😀'.repeat(1200)).hunks[0]!.lines).toEqual([`+${'😀'.repeat(999)}…`]);
});

/** A repository folder for the reads, and a folder outside it holding a secret. */
function folders() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'atl-changes-')));
  const root = join(base, 'repo');
  const outside = join(base, 'outside');
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.txt'), 'TOP SECRET\n');
  return { root, outside };
}

test('reading a changed file: never through a link nor out of its repository, at most 1 MiB, a missing one is none', async () => {
  const { root, outside } = folders();
  writeFileSync(join(root, 'src', 'a.ts'), 'const a = 1;\n');
  symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt'));
  symlinkSync(outside, join(root, 'out'), 'junction');
  writeFileSync(join(root, 'big.txt'), 'x'.repeat(MiB + 1));
  writeFileSync(join(root, 'edge.txt'), 'x'.repeat(MiB));
  expect(await readChangeFile(root, 'src/a.ts')).toEqual({ text: 'const a = 1;\n' });
  expect(await readChangeFile(root, 'link.txt')).toEqual({ text: null, binary: true });
  expect(await readChangeFile(root, 'out/secret.txt')).toEqual({ text: null, binary: true });
  expect(await readChangeFile(root, '../outside/secret.txt')).toEqual({ text: null, binary: true });
  expect(await readChangeFile(root, join(outside, 'secret.txt'))).toEqual({ text: null, binary: true });
  expect(await readChangeFile(root, 'src/a.ts\0')).toEqual({ text: null, binary: true });
  // A folder (an untracked one git lists whole) is no file to show.
  expect(await readChangeFile(root, 'src')).toEqual({ text: null, binary: true });
  expect(await readChangeFile(root, 'big.txt')).toEqual({ text: null, large: true });
  expect((await readChangeFile(root, 'edge.txt')).text).toHaveLength(MiB);
  expect(await readChangeFile(root, 'gone.txt')).toEqual({ text: null });
});

test('reading a changed file as Windows does (either separator, any case): one in a folder of the repository reads; a backslash path, a drive, a link and a folder leading out stay unread', async () => {
  const { root, outside } = folders();
  writeFileSync(join(root, 'src', 'a.ts'), 'const a = 1;\n');
  symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt'));
  symlinkSync(outside, join(root, 'out'), 'junction');
  initPlatform('win32');
  try {
    expect(await readChangeFile(root, 'src/a.ts')).toEqual({ text: 'const a = 1;\n' });
    // Git prints `/` on Windows too: a `\` or a drive in a repository path is no file it listed.
    expect(await readChangeFile(root, 'src\\a.ts')).toEqual({ text: null, binary: true });
    expect(await readChangeFile(root, 'C:/outside/secret.txt')).toEqual({ text: null, binary: true });
    expect(await readChangeFile(root, 'link.txt')).toEqual({ text: null, binary: true });
    expect(await readChangeFile(root, 'out/secret.txt')).toEqual({ text: null, binary: true });
  } finally {
    resetPlatformForTests();
  }
});

test('both sides of a change: HEAD by its old name, none for a new file, no disk for a deleted one, nothing at all past a link', async () => {
  const { root, outside } = folders();
  writeFileSync(join(root, 'src', 'new.ts'), 'now\n');
  symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt'));
  const asked: string[] = [];
  const head = async (repoRoot: string, rel: string) => { asked.push(`${repoRoot === root ? '' : repoRoot}:${rel}`); return { text: 'then\n' }; };
  expect(await readChangeSides(row(root, 'src/new.ts', { kind: 'R', origRel: 'src/old.ts' }), head)).toEqual({ original: 'then\n', current: 'now\n' });
  expect(await readChangeSides(row(root, 'src/new.ts', { kind: '?' }), head)).toEqual({ original: null, current: 'now\n' });
  expect(await readChangeSides(row(root, 'src/new.ts', { kind: 'A' }), head)).toEqual({ original: null, current: 'now\n' });
  expect(await readChangeSides(row(root, 'src/gone.ts', { kind: 'D' }), head)).toEqual({ original: 'then\n', current: null });
  expect(asked).toEqual([':src/old.ts', ':src/gone.ts']);
  asked.length = 0;
  expect(await readChangeSides(row(root, 'link.txt', { kind: 'M' }), head)).toEqual({ original: null, current: null, binary: true });
  expect(await readChangeSides(row(root, 'sub', { kind: 'M', submodule: true }), head)).toEqual({ original: null, current: null, binary: true });
  expect(asked).toEqual([]);
  // HEAD's side too large or binary: so is the diff.
  expect(await readChangeSides(row(root, 'src/new.ts'), async () => ({ large: true }))).toEqual({ original: null, current: null, large: true });
  expect(await readChangeSides(row(root, 'src/gone.ts', { kind: 'D' }), async () => ({ binary: true }))).toEqual({ original: null, current: null, binary: true });
  // A path HEAD doesn't have (a conflict deleted on this side, an unborn HEAD): no old side, as Changes shows it.
  expect(await readChangeSides(row(root, 'src/new.ts', { kind: 'U' }), async () => ({ absent: true }))).toEqual({ original: null, current: 'now\n' });
  expect(await readChangeSides(row(root, 'src/gone.ts', { kind: 'D' }), async () => ({ absent: true }))).toEqual({ original: null, current: null });
  // HEAD that can't be read is a failure, never a file with no old side (all "+", or an empty diff for a deleted one).
  const failing = async () => { throw new Error('git show: timed out'); };
  await expect(readChangeSides(row(root, 'src/gone.ts', { kind: 'D' }), failing)).rejects.toThrow('timed out');
  await expect(readChangeSides(row(root, 'src/new.ts'), failing)).rejects.toThrow('timed out');
});

test('HEAD\'s side: through git\'s read-only show, at most 1 MiB, a NUL binary, a path git never prints unread, absent when HEAD has none, a failure thrown', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-changes-head-')));
  git(root, 'init', '-q');
  // HEAD unborn (no commit yet): no file has a HEAD side.
  writeFileSync(join(root, 'first.ts'), 'soon\n');
  expect(await readChangeHead(root, 'first.ts')).toEqual({ absent: true });
  commit(root, 'first', {
    'src/a.ts': 'const a = 1;\n', 'edge.txt': 'x'.repeat(MiB), 'big.txt': 'x'.repeat(MiB + 1), 'logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
    'lost.ts': 'gone from the object store\n'
  });
  expect(await readChangeHead(root, 'src/a.ts')).toEqual({ text: 'const a = 1;\n' });
  expect((await readChangeHead(root, 'edge.txt') as { text: string }).text).toHaveLength(MiB);
  expect(await readChangeHead(root, 'big.txt')).toEqual({ large: true });
  expect(await readChangeHead(root, 'logo.png')).toEqual({ binary: true });
  expect(await readChangeHead(root, '../outside.txt')).toEqual({ binary: true });
  expect(await readChangeHead(root, '/etc/hosts')).toEqual({ binary: true });
  // Never committed, whether on disk or not: absent, as git says (not a failure).
  writeFileSync(join(root, 'on-disk.ts'), 'new\n');
  expect(await readChangeHead(root, 'on-disk.ts')).toEqual({ absent: true });
  expect(await readChangeHead(root, 'never-committed.ts')).toEqual({ absent: true });
  expect(await readChangeHead(root, 'deep/never/committed.ts')).toEqual({ absent: true });
  // A blob the repository lost: a real failure, thrown.
  const blob = git(root, 'rev-parse', 'HEAD:lost.ts').trim();
  rmSync(join(root, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
  await expect(readChangeHead(root, 'lost.ts')).rejects.toThrow();
});

test('HEAD\'s side when the status gave HEAD\'s commit: its size asked first, so a blob past 1 MiB is large without git inflating all of it for a show cut at 1 MiB', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-changes-size-')));
  git(root, 'init', '-q');
  commit(root, 'first', { 'big.bin': 'x'.repeat(MiB + 1), 'small.ts': 'small\n' });
  const oid = git(root, 'rev-parse', 'HEAD').trim();
  const asked: string[] = [];
  const run: typeof runGitBytes = (repo, args, opts) => { asked.push(args[0]!); return runGitBytes(repo, args, opts); };
  // Past 1 MiB (a file deleted on disk has no disk side to stop it first): large, never shown.
  expect(await readChangeHead(root, 'big.bin', oid, run)).toEqual({ large: true });
  expect(asked).toEqual(['cat-file']);
  // Within it: shown as before.
  asked.length = 0;
  expect(await readChangeHead(root, 'small.ts', oid, run)).toEqual({ text: 'small\n' });
  expect(asked).toEqual(['cat-file', 'show']);
  // A path the commit doesn't have, or no commit given: the show alone says what it is.
  asked.length = 0;
  expect(await readChangeHead(root, 'never.ts', oid, run)).toEqual({ absent: true });
  expect(await readChangeHead(root, 'small.ts', null, run)).toEqual({ text: 'small\n' });
  expect(asked).toEqual(['cat-file', 'show', 'show']);
});

// POSIX: Windows has no FIFOs reached by a path.
posixTest('a FIFO swapped in after the file was looked at opens at once, and is no file to read', async () => {
  const { root } = folders();
  const fifo = join(root, 'pipe');
  execFileSync('mkfifo', [fifo]);
  // Opened without O_NONBLOCK, a FIFO waits for a writer: one is opened after a second, so a wait can't hang the run.
  let writer: number | null = null;
  const release = setTimeout(() => { writer = openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK); }, 1000);
  const t0 = Date.now();
  const fh = await openChangeFile(fifo);
  clearTimeout(release);
  try {
    expect(Date.now() - t0).toBeLessThan(1000);
    expect((await fh.stat()).isFile()).toBe(false);
  } finally {
    await fh.close();
    if (writer !== null) closeSync(writer);
  }
  expect(await readChangeFile(root, 'pipe')).toEqual({ text: null, binary: true });
});
