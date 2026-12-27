// Own worktrees and Land on real git: a session's worktree made and taken away, a merge tried apart and then done, and
// everything that stops it. Through GitOps, as the IPC calls it.
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterAll, describe, expect, test } from 'vitest';
import { join, relative, toOut } from '../../src/main/cpath';
import { GitOps, type GitOpsDeps, type GitOpsSettings, READ_ONLY_MESSAGE } from '../../src/main/git-ops';
import { probeDefaultRef, mergeAgainst } from '../../src/main/git/compare';
import { readRefs } from '../../src/main/git/history';
import { listScmRepos } from '../../src/main/git/scm-repos';
import { disposeTrace2Dir } from '../../src/main/git/trace2';
import { tryMerge } from '../../src/main/git/try-merge';
import { runWrite } from '../../src/main/git/write';
import { WriteQueue } from '../../src/main/git/write-queue';
import { isHiddenRel } from '../../src/shared/hidden-repos';
import { initPlatform, resetPlatformForTests } from '../../src/shared/platform';
import type { LandCheck, LandPlan, WorktreeLeave } from '../../src/shared/own-worktree';
import { commit, git } from '../support/git-fixture';
import { isWin, posixTest, useMachinePlatform } from '../support/platform';

// Real folders with native paths: the app's platform switch reads the machine's (win32 on Windows).
useMachinePlatform();

afterAll(() => disposeTrace2Dir());
const tmp = () => toOut(realpathSync(mkdtempSync(join(tmpdir(), 'atl-land-'))));
const K = 'project';

function repo(files: Record<string, string> = { 'a.ts': 'one\ntwo\nthree\nfour\nfive\n', 'keep.ts': 'k\n' }): string {
  const dir = join(tmp(), 'acme-store');
  mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Ada');
  git(dir, 'config', 'user.email', 'ada@example.com');
  commit(dir, 'chore: start', files);
  return dir;
}

interface World { settings?: Partial<GitOpsSettings>; terminals?: { id: string; title: string; projectRoot: string }[]; run?: GitOpsDeps['run']; unlisted?: (root: string) => boolean; looking?: boolean }
/** GitOps in a window on `project`, over the working trees that are in it now, found and listed as the app does. */
function opsFor(project: string, o: World = {}) {
  const settings: GitOpsSettings = { gitActions: 'on', commitMessages: 'off', commitUsePrompts: false, commitLanguage: 'commits', ...o.settings };
  const entries = async () => {
    if (!existsSync(project)) return [];
    const bare = git(project, 'worktree', 'list', '--porcelain').split('\n\n').filter((b) => !/^bare$/m.test(b)).join('\n');
    const all = [...new Set([project, ...bare.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9)).filter((r) => r.startsWith(`${project}/`))])];
    return (await listScmRepos(project, all.filter((r) => r === project || !isHiddenRel(relative(project, r))))).filter((e) => !o.unlisted?.(e.root));
  };
  const queue = new WriteQueue();
  return new GitOps({
    settings: () => settings,
    git: { info: () => ({ root: project, status: new Map() }), keep: () => () => {}, requestStatus: () => {}, whenListed: async () => !o.looking },
    scm: {
      entryFor: async (_k, r) => (await entries()).find((e) => e.root === r) ?? null, entries, refs: (_k, r) => readRefs(r),
      refsMoved: () => {}, fetchNow: async () => ({ state: null, outcome: 'ok' })
    },
    queue, sessions: () => ({ attributions: [], terminals: [] }), accountDir: () => undefined, terminalsIn: async () => o.terminals ?? [], trash: async () => ({ ok: true }),
    userEnv: async () => { const env = { ...process.env }; delete env.EMAIL; return { env, captured: true }; },
    claude: () => null, emit: () => {}, retryDelaysMs: [20], ...(o.run ? { run: o.run } : {})
  });
}

const head = (dir: string) => git(dir, 'rev-parse', 'HEAD').trim();
const read = (...p: string[]) => readFileSync(join(...p), 'utf8');
const planOf = (c: LandCheck): LandPlan => { if (!c.ok) throw new Error(c.reason); return c.plan; };
const leaveOf = (c: LandCheck): WorktreeLeave => { if (c.ok || c.reason !== 'nothing') throw new Error(c.ok ? 'to land' : c.reason); return c.leave; };
/** Nothing left to merge, nothing in the way. */
const GOES: WorktreeLeave = { base: 'main', branch: true, stays: null, ignored: [], hidden: [], terminals: [] };
/** As the app does things there; the links are this system's own. */
const onWindows = async <T,>(run: () => Promise<T>): Promise<T> => { initPlatform('win32'); try { return await run(); } finally { resetPlatformForTests(); } };
const objects = (dir: string) => git(dir, 'count-objects', '-v');

/** A repository that ignores its worktrees, with a session's on `billing`, one commit in it. */
async function withWorktree(files: Record<string, string> = { 'b.ts': 'new\n' }, o: World = {}) {
  const dir = repo();
  writeFileSync(join(dir, '.git', 'info', 'exclude'), '.claude/\n');
  const ops = opsFor(dir, o);
  const made = await ops.sessionWorktree(K, { root: dir, name: 'Billing' });
  if (!made.worktree) throw new Error(made.message);
  const wt = made.worktree.path;
  commit(wt, 'feat: billing', files);
  return { dir, wt, ops, check: async () => planOf(await ops.landCheck(K, { root: wt })), leave: async () => leaveOf(await ops.landCheck(K, { root: wt })), land: (p: LandPlan) => ops.land(K, { root: wt, ...p.at }) };
}

describe('a session\'s own worktree', () => {
  test('from the default branch, whatever is checked out; the name taken goes on; the folder asked for inside it', async () => {
    const dir = repo({ 'a.ts': 'a\n', 'packages/api/x.ts': 'x\n' });
    const first = head(dir);
    git(dir, 'switch', '-q', '-c', 'other');
    commit(dir, 'on other', { 'a.ts': 'other\n' });
    const ops = opsFor(dir);
    expect(await ops.worktreeBases(K, {})).toEqual({ bases: [{ root: dir, name: 'acme-store', base: 'main', ignored: false }], why: null });
    writeFileSync(join(dir, '.git', 'info', 'exclude'), '.claude/\n');
    expect(await ops.worktreeBases(K, {})).toEqual({ bases: [{ root: dir, name: 'acme-store', base: 'main', ignored: true }], why: null });
    const one = await ops.sessionWorktree(K, { root: dir, name: 'Billing tests', folder: join(dir, 'packages', 'api') });
    expect(one).toMatchObject({ outcome: 'ok', worktree: { branch: 'billing-tests', base: 'main', path: join(dir, '.claude', 'worktrees', 'billing-tests') } });
    expect(one.worktree!.cwd).toBe(join(one.worktree!.path, 'packages', 'api'));
    expect(head(one.worktree!.path)).toBe(first);
    expect(git(dir, 'config', '--list')).not.toContain('branch.billing-tests.');
    const two = await ops.sessionWorktree(K, { root: dir, name: 'billing tests', folder: join(dir, 'not-in-git') });
    expect(two.worktree).toMatchObject({ branch: 'billing-tests-2', cwd: two.worktree!.path });
    // A folder left there by something else, and a branch that is that name's folder.
    mkdirSync(join(dir, '.claude', 'worktrees', 'fix'), { recursive: true });
    git(dir, 'branch', 'docs/x');
    expect((await ops.sessionWorktree(K, { root: dir, name: 'fix' })).worktree?.branch).toBe('fix-2');
    expect((await ops.sessionWorktree(K, { root: dir, name: 'docs' })).worktree?.branch).toBe('docs-2');
  });

  test('one just made can go again before the window lists it: another project\'s window can\'t take it', async () => {
    const dir = repo();
    const ops = opsFor(dir, { unlisted: (r) => r !== dir });
    const { path } = (await ops.sessionWorktree(K, { root: dir, name: 'x' })).worktree!;
    expect(await ops.worktreeRemove('other', { root: path })).toMatchObject({ outcome: 'error', message: 'Unknown repository' });
    expect(await ops.worktreeRemove(K, { root: path })).toMatchObject({ outcome: 'ok', branch: { name: 'x' } });
    expect([existsSync(path), git(dir, 'branch', '--format=%(refname:short)').trim()]).toEqual([false, 'main']);
    expect(await ops.worktreeRemove(K, { root: path })).toMatchObject({ outcome: 'error', message: 'Unknown repository' });
  });

  test('refused with Read-only, in an unknown repository, with no default branch, while they are being looked for: and it says so', async () => {
    const dir = repo();
    const none = async (o: World, at = dir) => (await opsFor(at, o).worktreeBases(K, {}));
    expect(await none({ settings: { gitActions: 'read-only' } })).toEqual({ bases: [], why: 'read-only' });
    expect(await none({ unlisted: () => true })).toEqual({ bases: [], why: null });
    expect(await none({ unlisted: () => true, looking: true })).toEqual({ bases: [], why: 'reading' });
    // Found already, though others are still being looked for.
    expect((await opsFor(dir, { looking: true }).worktreeBases(K, { folder: dir })).bases).toHaveLength(1);
    expect(await opsFor(dir, { settings: { gitActions: 'read-only' } }).sessionWorktree(K, { root: dir, name: 'x' })).toEqual({ outcome: 'error', message: READ_ONLY_MESSAGE });
    expect(await opsFor(dir).sessionWorktree(K, { root: '/elsewhere', name: 'x' })).toMatchObject({ outcome: 'error' });
    git(dir, 'branch', '-m', 'main', 'trunk');
    expect(await none({})).toEqual({ bases: [], why: 'no-base' });
    expect(await opsFor(dir).sessionWorktree(K, { root: dir, name: 'x' })).toMatchObject({ outcome: 'state' });
    expect(existsSync(join(dir, '.claude'))).toBe(false);
  });

  test('always from the main checkout, never inside another worktree, wherever that one is; nothing when the window has not got it', async () => {
    const dir = repo();
    const [shown, hidden] = [join(dir, 'trees', 'shown'), join(dir, '.worktrees', 'hidden')];
    git(dir, 'worktree', 'add', '-q', '-b', 'shown', shown);
    git(dir, 'worktree', 'add', '-q', '-b', 'hidden', hidden);
    const ops = opsFor(dir);
    for (const folder of [undefined, dir, shown, hidden]) expect((await ops.worktreeBases(K, { folder })).bases.map((b) => b.root), folder).toEqual([dir]);
    for (const root of [shown, hidden]) expect(await ops.sessionWorktree(K, { root, name: 'inner' })).toMatchObject({ outcome: 'error' });
    expect((await ops.sessionWorktree(K, { root: dir, name: 'x', folder: shown })).worktree?.path).toBe(join(dir, '.claude', 'worktrees', 'x'));
    // A window opened on the worktree's own folder.
    expect(await opsFor(shown).worktreeBases(K, {})).toEqual({ bases: [], why: 'outside' });
  });

  test('a submodule is a repository like any other: its worktrees, and Land, in its own checkout', async () => {
    const lib = repo({ 'l.ts': 'l\n' });
    const dir = repo();
    git(dir, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', lib, 'lib');
    const sub = join(dir, 'lib');
    git(sub, 'config', 'user.name', 'Ada');
    git(sub, 'config', 'user.email', 'ada@example.com');
    const ops = opsFor(sub);
    expect((await ops.worktreeBases(K, { folder: sub })).bases).toEqual([{ root: sub, name: expect.any(String), base: 'main', ignored: false }]);
    const { path } = (await ops.sessionWorktree(K, { root: sub, name: 'x' })).worktree!;
    expect(path).toBe(join(sub, '.claude', 'worktrees', 'x'));
    commit(path, 'feat: x', { 'x.ts': 'x\n' });
    const plan = planOf(await ops.landCheck(K, { root: path }));
    expect(plan).toMatchObject({ into: sub, stop: null });
    expect(await ops.land(K, { root: path, ...plan.at })).toMatchObject({ outcome: 'ok' });
    expect(read(sub, 'x.ts')).toBe('x\n');
    expect(await ops.worktreeRemove(K, { root: path })).toMatchObject({ outcome: 'ok', branch: { name: 'x' } });
  });
});

describe('trying a merge apart', () => {
  posixTest('a merge driver never runs: its file reads as a conflict, unless it only keeps ours; git\'s own union still merges', async () => {
    const dir = repo({ 'a.ts': 'one\n', 'lock': 'one\n', 'log.md': 'one\n', '.gitattributes': 'a.ts merge=mine\nlock merge=ours\nlog.md merge=union\n' });
    const ran = join(dir, '..', 'ran');
    git(dir, 'config', 'merge.mine.driver', `touch '${ran}'; exit 0`);
    git(dir, 'config', 'merge.ours.driver', 'true');
    git(dir, 'switch', '-q', '-c', 'x');
    const x = commit(dir, 'x', { 'lock': 'x\n', 'log.md': 'one\nx\n' });
    const both = commit(dir, 'x too', { 'a.ts': 'x\n' });
    git(dir, 'switch', '-q', 'main');
    const main = commit(dir, 'm', { 'a.ts': 'm\n', 'lock': 'm\n', 'log.md': 'one\nm\n' });
    expect(await tryMerge(dir, main, x)).toEqual({ conflicts: [], changes: [{ rel: 'log.md', does: 'write', to: expect.stringMatching(/^100644 [0-9a-f]{40}$/) }] });
    expect(await tryMerge(dir, main, both)).toEqual({ conflicts: ['a.ts'], changes: [] });
    expect(existsSync(ran)).toBe(false);
  });

  test('what it changes: added, taken away, written; a rename is one of each', async () => {
    const dir = repo({ 'a.ts': 'one\n', 'old/name.ts': 'a file long enough to be the same one\nunder another name\n', 'gone.ts': 'x\n' });
    const base = head(dir);
    git(dir, 'switch', '-q', '-c', 'x');
    mkdirSync(join(dir, 'new'));
    git(dir, 'mv', 'old/name.ts', 'new/name.ts');
    git(dir, 'rm', '-q', 'gone.ts');
    const x = commit(dir, 'x', { 'a.ts': 'x\n' });
    const to = (rel: string) => `100644 ${git(dir, 'rev-parse', `x:${rel}`).trim()}`;
    const none = `000000 ${'0'.repeat(40)}`;
    expect(await tryMerge(dir, base, x)).toEqual({ conflicts: [], changes: [{ rel: 'a.ts', does: 'write', to: to('a.ts') }, { rel: 'gone.ts', does: 'remove', to: none }, { rel: 'new/name.ts', does: 'add', to: to('new/name.ts') }, { rel: 'old/name.ts', does: 'remove', to: none }] });
  });

  test('clean or the files in conflict, and nothing of it left in the repository', async () => {
    const dir = repo();
    const base = head(dir);
    git(dir, 'switch', '-q', '-c', 'x');
    const x = commit(dir, 'x', { 'a.ts': 'one\nX\nthree\nfour\nfive\n', 'è b.ts': 'x\n' });
    git(dir, 'switch', '-q', 'main');
    const clean = commit(dir, 'm', { 'a.ts': 'one\ntwo\nthree\nfour\nM\n' });
    const clash = commit(dir, 'm2', { 'a.ts': 'one\nM\nthree\nfour\nM\n', 'è b.ts': 'm\n' });
    const before = objects(dir);
    expect((await tryMerge(dir, base, x))?.conflicts).toEqual([]);
    expect((await tryMerge(dir, clean, x))?.conflicts).toEqual([]);
    expect((await tryMerge(dir, clash, x))!.conflicts.sort()).toEqual(['a.ts', 'è b.ts']);
    expect(objects(dir)).toBe(before);
    expect(git(dir, 'status', '--porcelain')).toBe('');
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith('atl-merge-'))).toEqual([]);
    await expect(tryMerge(dir, 'main', x)).rejects.toThrow();
  });
});

describe('Land', () => {
  test('what there is to land, then the merge in the checkout of main; then its worktree and its branch go', async () => {
    const { dir, wt, ops, check, land } = await withWorktree();
    commit(dir, 'docs: meanwhile', { 'keep.ts': 'k2\n' });
    const plan = await check();
    expect(plan).toEqual({ branch: 'billing', base: 'main', into: dir, at: { branch: head(wt), base: head(dir) }, commits: 1, files: 1, conflicts: [], stop: null });
    // Work under way elsewhere in main's checkout stays as it is.
    writeFileSync(join(dir, 'keep.ts'), 'in progress\n');
    writeFileSync(join(dir, 'scratch.ts'), 'untracked\n');
    const r = await land(plan);
    expect(r).toMatchObject({ outcome: 'ok', sha: head(dir) });
    expect(read(dir, 'b.ts')).toBe('new\n');
    expect([read(dir, 'keep.ts'), read(dir, 'scratch.ts')]).toEqual(['in progress\n', 'untracked\n']);
    expect(git(dir, 'log', '-1', '--format=%s').trim()).toBe("Merge branch 'billing'");
    expect(await ops.landCheck(K, { root: wt })).toEqual({ ok: false, reason: 'nothing', leave: GOES });
    expect(await ops.worktreeRemove(K, { root: wt })).toMatchObject({ outcome: 'ok', branch: { name: 'billing' } });
    expect(existsSync(wt)).toBe(false);
    expect(git(dir, 'branch', '--list', 'billing')).toBe('');
  });

  test('a branch main never moved from is fast-forwarded, unless the user asks for merge commits', async () => {
    const one = await withWorktree();
    const tip = head(one.wt);
    expect(await one.land(await one.check())).toMatchObject({ outcome: 'ok', sha: tip });
    const two = await withWorktree();
    git(two.dir, 'config', 'merge.ff', 'false');
    // Nor does a branch's own option leave the merge half done.
    git(two.dir, 'config', 'branch.main.mergeOptions', '--squash');
    expect(await two.land(await two.check())).toMatchObject({ outcome: 'ok' });
    expect(git(two.dir, 'log', '-1', '--format=%p').trim().split(' ')).toHaveLength(2);
    expect(git(two.dir, 'status', '--porcelain', '--untracked-files=no')).toBe('');
  });

  test('conflicts name the files and land nothing; once Claude merged main into the branch, it lands', async () => {
    const { dir, wt, check, land } = await withWorktree({ 'a.ts': 'one\nBRANCH\nthree\nfour\nfive\n' });
    commit(dir, 'main too', { 'a.ts': 'one\nMAIN\nthree\nfour\nfive\n' });
    const plan = await check();
    expect(plan).toMatchObject({ conflicts: ['a.ts'], stop: null });
    const before = head(dir);
    expect(await land(plan)).toMatchObject({ outcome: 'stale' });
    expect(head(dir)).toBe(before);
    try { git(wt, 'merge', 'main'); } catch { /* the conflict */ }
    expect(await check()).toMatchObject({ stop: { why: 'state', root: wt, state: 'merge' } });
    commit(wt, 'merge main', { 'a.ts': 'one\nBOTH\nthree\nfour\nfive\n' });
    const again = await check();
    expect(again).toMatchObject({ conflicts: [], stop: null, commits: 2 });
    expect(await land(again)).toMatchObject({ outcome: 'ok' });
    expect(read(dir, 'a.ts')).toBe('one\nBOTH\nthree\nfour\nfive\n');
  });

  test('what stops it: changes left behind, main\'s own in the way or staged, main nowhere or outside', async () => {
    const { dir, wt, check, land } = await withWorktree({ 'keep.ts': 'theirs\n', 'b.ts': 'new\n' });
    const plan = await check();
    const stopped = async (stop: unknown) => {
      expect((await check()).stop).toEqual(stop);
      const before = head(dir);
      expect(await land(plan)).toMatchObject({ outcome: 'stale' });
      expect(head(dir)).toBe(before);
    };
    writeFileSync(join(wt, 'left.ts'), 'x\n');
    await stopped({ why: 'uncommitted', files: ['left.ts'] });
    git(wt, 'clean', '-fq');
    writeFileSync(join(dir, 'keep.ts'), 'mine\n');
    writeFileSync(join(dir, 'b.ts'), 'mine, untracked\n');
    await stopped({ why: 'overwrites', root: dir, files: ['b.ts', 'keep.ts'] });
    git(dir, 'checkout', '-q', '--', 'keep.ts');
    git(dir, 'clean', '-fq');
    writeFileSync(join(dir, 'a.ts'), 'staged\n');
    git(dir, 'add', 'a.ts');
    await stopped({ why: 'staged', root: dir, files: ['a.ts'] });
    git(dir, 'reset', '-q', '--hard');
    git(dir, 'switch', '-q', '-c', 'elsewhere');
    await stopped({ why: 'away' });
    git(dir, 'switch', '-q', 'main');
    expect(await opsFor(wt).landCheck(K, { root: wt })).toMatchObject({ plan: { into: null, stop: { why: 'outside', path: dir } } });
  });

  test('a file git ignores in main\'s checkout, where the merge puts its own, stops it: git would write over it', async () => {
    const { dir, check, land } = await withWorktree({ '.env.sample': 'theirs\n', 'data/seed.json': 'theirs\n', 'made/x.ts': 'theirs\n', 'plain/y.ts': 'theirs\n' });
    const plan = await check();
    expect(plan.stop).toBeNull();
    writeFileSync(join(dir, '.git', 'info', 'exclude'), '.claude/\n.env.sample\nmade\ndata/\n');
    writeFileSync(join(dir, '.env.sample'), 'mine\n');
    writeFileSync(join(dir, 'made'), 'a file where a folder goes\n');
    mkdirSync(join(dir, 'data', 'seed.json'), { recursive: true });
    mkdirSync(join(dir, 'plain'));
    // An empty folder is in nobody's way.
    expect((await check()).stop).toEqual({ why: 'ignored', root: dir, files: ['.env.sample', 'made'] });
    // Those git lists go first: once they are committed, or gone, the ignored ones are still in the way.
    writeFileSync(join(dir, 'plain', 'y.ts'), 'mine\n');
    expect((await check()).stop).toEqual({ why: 'overwrites', root: dir, files: ['plain/y.ts'] });
    rmSync(join(dir, 'plain', 'y.ts'));
    writeFileSync(join(dir, 'data', 'seed.json', 'mine'), 'a folder where a file goes\n');
    expect((await check()).stop).toEqual({ why: 'ignored', root: dir, files: ['.env.sample', 'data/seed.json', 'made'] });
    expect(await land(plan)).toMatchObject({ outcome: 'stale' });
    expect([read(dir, '.env.sample'), read(dir, 'made')]).toEqual(['mine\n', 'a file where a folder goes\n']);
  });

  test('a file renamed on the branch: main\'s own changes to the old one are in the way; a name that only changes case is not', async () => {
    const long = 'a file long enough to be the same one\nunder another name\nwhatever happens\n';
    const { dir, wt, check } = await withWorktree({ 'long.ts': long });
    git(dir, 'merge', '-q', 'billing');
    git(wt, 'mv', 'long.ts', 'Long.ts');
    commit(wt, 'case', {});
    expect((await check()).stop).toBeNull();
    git(wt, 'mv', 'Long.ts', 'other.ts');
    commit(wt, 'name', {});
    writeFileSync(join(dir, 'long.ts'), 'mine\n');
    expect((await check()).stop).toEqual({ why: 'overwrites', root: dir, files: ['long.ts'] });
  });

  test('merged on the remote before here: nothing to land, and the branch goes; squashed there, it stays', async () => {
    const { dir, wt, ops, leave } = await withWorktree();
    const remote = join(dir, '..', 'remote.git');
    git(dir, 'init', '-q', '--bare', '-b', 'main', remote);
    git(dir, 'remote', 'add', 'origin', remote);
    git(dir, 'push', '-q', 'origin', 'billing:main');
    git(dir, 'fetch', '-q');
    git(dir, 'remote', 'set-head', 'origin', 'main');
    expect(await leave()).toEqual({ ...GOES, base: 'origin/main' });
    expect(await ops.worktreeRemove(K, { root: wt })).toMatchObject({ outcome: 'ok', branch: { name: 'billing' } });
    expect(git(dir, 'branch', '--list', 'billing')).toBe('');

    const made = (await ops.sessionWorktree(K, { root: dir, name: 'more' })).worktree!;
    commit(made.path, 'one', { 'c.ts': 'c\n' });
    commit(made.path, 'two', { 'd.ts': 'd\n' });
    git(dir, 'switch', '-q', '--detach', 'origin/main');
    commit(dir, 'squashed', { 'c.ts': 'c\n', 'd.ts': 'd\n' });
    git(dir, 'push', '-q', 'origin', 'HEAD:main');
    git(dir, 'switch', '-q', 'main');
    expect(leaveOf(await ops.landCheck(K, { root: made.path }))).toEqual({ ...GOES, base: 'origin/main', branch: false });
    const r = await ops.worktreeRemove(K, { root: made.path });
    expect([r.outcome, r.branch, r.warning]).toEqual(['ok', undefined, undefined]);
    expect(git(dir, 'branch', '--list', 'more').trim()).toBe('more');
  });

  test('landed and not pushed yet: against the remote its commits are still to merge, and it says they landed', async () => {
    const { dir, wt, ops, check, land, leave } = await withWorktree();
    const remote = join(dir, '..', 'remote.git');
    git(dir, 'init', '-q', '--bare', '-b', 'main', remote);
    git(dir, 'remote', 'add', 'origin', remote);
    git(dir, 'push', '-q', 'origin', 'main');
    git(dir, 'remote', 'set-head', 'origin', 'main');
    const summary = async () => mergeAgainst(wt, (await probeDefaultRef(wt))!);
    expect(await summary()).toEqual({ base: 'main', commits: 1, files: ['b.ts'], truncated: 0, merged: false });
    expect(await land(await check())).toMatchObject({ outcome: 'ok' });
    expect(await summary()).toEqual({ base: 'main', commits: 1, files: ['b.ts'], truncated: 0, merged: false, landed: true });
    expect(await leave()).toEqual(GOES);
    // Its commits are in main here: the branch goes with it, whatever the remote has.
    expect(await ops.worktreeRemove(K, { root: wt })).toMatchObject({ outcome: 'ok', branch: { name: 'billing' } });
  });

  test('either side moved since it was shown: nothing lands', async () => {
    const { dir, wt, check, land } = await withWorktree();
    const plan = await check();
    commit(wt, 'one more', { 'c.ts': 'c\n' });
    expect(await land(plan)).toMatchObject({ outcome: 'stale' });
    const second = await check();
    const main = commit(dir, 'main moved', { 'keep.ts': 'k2\n' });
    expect(await land(second)).toMatchObject({ outcome: 'stale' });
    expect(head(dir)).toBe(main);
    expect(await land(await check())).toMatchObject({ outcome: 'ok' });
  });

  posixTest('what somebody else is doing in main\'s checkout is never taken back', async () => {
    const { dir, wt, check, land } = await withWorktree();
    commit(dir, 'meanwhile', { 'keep.ts': 'k2\n' });
    const plan = await check();
    const hook = join(dir, '.git', 'hooks', 'pre-merge-commit');
    mkdirSync(join(dir, '.git', 'hooks'), { recursive: true });
    // Something staged while the hook ran, by whoever: an abort would take it away.
    writeFileSync(hook, '#!/bin/sh\necho work > mine.ts; git add mine.ts; echo "not today" >&2; exit 1\n');
    chmodSync(hook, 0o755);
    const r = await land(plan);
    expect(r.outcome).toBe('hook');
    expect(r.message).toMatch(/not today[\s\S]*still under way in acme-store/);
    expect([read(dir, 'mine.ts'), existsSync(join(dir, '.git', 'MERGE_HEAD'))]).toEqual(['work\n', true]);
    git(dir, 'merge', '--abort');
    // Or in a file the merge itself changes: staged again, and only edited.
    for (const [body, kept] of [['echo mine > b.ts; git add b.ts', 'mine\n'], ['echo mine > b.ts', 'mine\n']] as const) {
      writeFileSync(hook, `#!/bin/sh\n${body}; exit 1\n`);
      expect((await land(plan)).message, body).toContain('still under way');
      expect(read(dir, 'b.ts'), body).toBe(kept);
      git(dir, 'checkout', '-q', '-f', 'HEAD', '--', '.');
      git(dir, 'reset', '-q', '--hard');
    }
    // The same merge started by hand, just before Atelier's.
    writeFileSync(hook, '#!/bin/sh\nexit 1\n');
    const o = opsFor(dir, { run: async (root, inv, x) => {
      if (inv.args[0] === 'merge') { try { git(dir, 'merge', '-q', '-m', 'mine', head(wt)); } catch { /* the hook */ } }
      return runWrite(root, inv, x);
    } });
    expect(await o.land(K, { root: wt, ...plan.at })).toMatchObject({ outcome: 'state' });
    expect(existsSync(join(dir, '.git', 'MERGE_HEAD'))).toBe(true);
  });

  test('not offered: detached, on main itself, nothing to merge, squash merged, Read-only', async () => {
    const { dir, wt, ops, check } = await withWorktree();
    const why = async (root: string, o = ops) => { const c = await o.landCheck(K, { root }); return c.ok ? 'ok' : c.reason; };
    expect(await why(dir)).toBe('on-base');
    expect(await why('/elsewhere')).toBe('gone');
    expect(await why(wt, opsFor(dir, { settings: { gitActions: 'read-only' } }))).toBe('read-only');
    const { at } = await check();
    git(wt, 'checkout', '-q', '--detach');
    expect(await why(wt)).toBe('detached');
    git(wt, 'switch', '-q', 'billing');
    commit(dir, 'squashed', { 'b.ts': 'new\n' });
    expect(await why(wt)).toBe('nothing');
    expect(await opsFor(dir, { settings: { gitActions: 'read-only' } }).land(K, { root: wt, ...at })).toEqual({ outcome: 'error', message: READ_ONLY_MESSAGE });
  });

  // Hooks need a shell script to run.
  posixTest('a hook that refuses the merge leaves main as it was; one that fails after it is told', async () => {
    const { dir, check, land } = await withWorktree();
    commit(dir, 'meanwhile', { 'keep.ts': 'k2\n' });
    writeFileSync(join(dir, 'a.ts'), 'in progress\n');
    const hook = (name: string, body: string) => { const p = join(dir, '.git', 'hooks', name); mkdirSync(join(dir, '.git', 'hooks'), { recursive: true }); writeFileSync(p, `#!/bin/sh\n${body}\n`); chmodSync(p, 0o755); };
    hook('pre-merge-commit', 'echo "tests are red" >&2; exit 1');
    const before = head(dir);
    const r = await land(await check());
    expect(r).toMatchObject({ outcome: 'hook' });
    expect(r.message).toContain('tests are red');
    expect(head(dir)).toBe(before);
    expect(existsSync(join(dir, '.git', 'MERGE_HEAD'))).toBe(false);
    expect([read(dir, 'a.ts'), existsSync(join(dir, 'b.ts'))]).toEqual(['in progress\n', false]);
    hook('pre-merge-commit', 'exit 0');
    hook('post-merge', 'echo "install failed" >&2; exit 1');
    expect(await land(await check())).toMatchObject({ outcome: 'ok' });
    expect(read(dir, 'b.ts')).toBe('new\n');
  });
});

describe('taking the worktree away', () => {
  test('what it takes with it is told: ignored files nothing makes again, unless main has the same; the terminals in it', async () => {
    const terminals = [{ id: 'sh', title: 'Terminal 1', projectRoot: K }];
    const { dir, wt, ops, leave } = await withWorktree({ '.gitignore': '.env*\nnode_modules/\ndata/\n*.log\n.claude/\n' }, { terminals });
    git(dir, 'merge', '-q', 'billing');
    expect(await leave()).toEqual({ ...GOES, terminals: ['sh'] });
    writeFileSync(join(dir, '.env'), 'KEY=1\n');
    copyFileSync(join(dir, '.env'), join(wt, '.env'));
    symlinkSync(join(dir, '.env'), join(wt, '.env.linked'));
    writeFileSync(join(wt, '.env.local'), 'KEY=2\n');
    writeFileSync(join(wt, 'run.log'), 'x\n');
    for (const f of ['node_modules/a/i.js', 'data/x.db', '.claude/settings.local.json']) { mkdirSync(join(wt, f, '..'), { recursive: true }); writeFileSync(join(wt, f), 'x\n'); }
    // An empty folder is nobody's work, whatever its name.
    mkdirSync(join(wt, '.claude', 'worktrees'));
    mkdirSync(join(wt, '.env.d'));
    expect((await leave()).ignored).toEqual(['.env.local', 'data/']);
    writeFileSync(join(wt, '.env'), 'KEY=9\n');
    expect((await leave()).ignored).toEqual(['.env', '.env.local', 'data/']);
    // Notes Claude left, and a repository somebody works in among what an install put there.
    mkdirSync(join(wt, '.claude', 'plans'));
    writeFileSync(join(wt, '.claude', 'plans', 'plan.md'), 'x\n');
    mkdirSync(join(wt, 'node_modules', '@acme', 'ui'), { recursive: true });
    git(join(wt, 'node_modules', '@acme', 'ui'), 'init', '-q');
    expect((await leave()).ignored).toEqual(['.claude/', '.env', '.env.local', 'data/', 'node_modules/']);
    expect((await ops.landCheck(K, { root: wt })).ok).toBe(false);
  });

  test('a file changed there that git was told not to look at is told too; one only marked is not', async () => {
    const { dir, wt, leave } = await withWorktree({ 'b.ts': 'x\n', 'c.ts': 'x\ny\n', 'gone.ts': 'x\n' });
    git(dir, 'merge', '-q', 'billing');
    // Checked out with Windows' line ends.
    git(dir, 'config', 'core.autocrlf', 'true');
    rmSync(join(wt, 'c.ts'));
    git(wt, 'checkout', '-q', '--', 'c.ts');
    expect(read(wt, 'c.ts')).toBe('x\r\ny\r\n');
    git(wt, 'update-index', '--skip-worktree', 'keep.ts', 'c.ts', 'gone.ts');
    git(wt, 'update-index', '--assume-unchanged', 'a.ts', 'b.ts');
    rmSync(join(wt, 'gone.ts'));
    expect(await leave()).toEqual(GOES);
    writeFileSync(join(wt, 'keep.ts'), 'mine\n');
    writeFileSync(join(wt, 'a.ts'), 'mine\n');
    expect(await leave()).toEqual({ ...GOES, hidden: ['a.ts', 'keep.ts'] });
  });

  test('a merge under way in it, with nothing left to commit: it stays until that is over', async () => {
    const { dir, wt, ops, leave } = await withWorktree();
    git(dir, 'merge', '-q', 'billing');
    commit(dir, 'more', { 'keep.ts': 'k2\n' });
    git(wt, 'merge', '-q', '--no-commit', '--no-ff', '-s', 'ours', 'main');
    expect(git(wt, 'status', '--porcelain')).toBe('');
    expect((await leave()).stays).toEqual({ why: 'state', state: 'merge' });
    expect(await ops.worktreeRemove(K, { root: wt })).toMatchObject({ outcome: 'error', message: expect.stringContaining('merge') });
  });

  test('Windows: a link in it to a folder outside keeps it, or that folder would be emptied with it', async () => {
    const { dir, wt, ops, leave } = await withWorktree({ '.gitignore': 'node_modules\n.claude/\n', 'packages/ui/i.js': 'x\n' });
    git(dir, 'merge', '-q', 'billing');
    // Empty, git takes a link to it for an empty folder on Windows, and has nothing to say: nothing is lost there.
    mkdirSync(join(dir, 'node_modules'));
    writeFileSync(join(dir, 'node_modules', 'made.js'), 'x\n');
    mkdirSync(join(wt, 'node_modules'));
    // One of its own folders: a workspace's package.
    symlinkSync(join(wt, 'packages', 'ui'), join(wt, 'node_modules', 'ui'), 'junction');
    expect((await onWindows(leave)).stays).toBeNull();
    symlinkSync(join(dir, 'packages'), join(wt, 'node_modules', 'far'), 'junction');
    expect((await onWindows(leave)).stays).toEqual({ why: 'linked', path: 'node_modules/far' });
    expect(await onWindows(() => ops.worktreeRemove(K, { root: wt }))).toMatchObject({ outcome: 'error' });
    rmSync(join(wt, 'node_modules'), { recursive: true });
    symlinkSync(join(dir, 'node_modules'), join(wt, 'node_modules'), 'junction');
    expect((await onWindows(leave)).stays).toEqual({ why: 'linked', path: 'node_modules' });
    // Elsewhere a link is only a link.
    if (!isWin) expect((await leave()).stays).toBeNull();
  });

  test('why it stays is known before anything closes: at work elsewhere, not committed, locked, another worktree inside', async () => {
    const terminals = [{ id: 'o', title: 'Other window', projectRoot: '/elsewhere' }];
    const { dir, wt, ops, leave } = await withWorktree({ 'b.ts': 'x\n' }, { terminals });
    git(dir, 'merge', '-q', 'billing');
    const stays = async (why: WorktreeLeave['stays'], outcome = 'error') => {
      expect((await leave()).stays).toEqual(why);
      expect(await ops.worktreeRemove(K, { root: wt })).toMatchObject({ outcome });
      expect(existsSync(wt)).toBe(true);
    };
    await stays({ why: 'used', titles: ['Other window'] }, 'conflict');
    terminals.length = 0;
    writeFileSync(join(wt, 'left.ts'), 'x\n');
    await stays({ why: 'uncommitted', files: ['left.ts'] }, 'conflict');
    git(wt, 'clean', '-fq');
    git(dir, 'worktree', 'lock', wt);
    await stays({ why: 'locked' });
    git(dir, 'worktree', 'unlock', wt);
    // Ignored, so git itself would delete it with all that is in it.
    const inner = join(wt, '.claude', 'worktrees', 'inner');
    git(wt, 'worktree', 'add', '-q', '-b', 'inner', inner);
    writeFileSync(join(inner, 'work.ts'), 'not committed\n');
    await stays({ why: 'holds', path: inner });
    expect(read(inner, 'work.ts')).toBe('not committed\n');
    git(wt, 'worktree', 'remove', '--force', inner);
    expect((await leave()).stays).toBeNull();
  });

  test('submodules checked out in it: git won\'t, so it says so first', async () => {
    const lib = repo({ 'l.ts': 'l\n' });
    const { dir, wt, ops, leave } = await withWorktree();
    const sub = (cwd: string, ...a: string[]) => git(cwd, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', ...a);
    sub(dir, 'add', lib, 'lib');
    commit(dir, 'lib', {});
    git(wt, 'merge', '-q', 'main');
    git(dir, 'merge', '-q', 'billing');
    expect((await leave()).stays).toBeNull();
    sub(wt, 'update', '--init');
    expect((await leave()).stays).toEqual({ why: 'submodules' });
    expect(await ops.worktreeRemove(K, { root: wt })).toMatchObject({ outcome: 'error' });
    // Not checked out any more, but its repository is still in the worktree's part of .git: git refuses all the same.
    sub(wt, 'deinit', '-f', 'lib');
    expect((await leave()).stays).toEqual({ why: 'submodules' });
    expect(() => git(dir, 'worktree', 'remove', wt)).toThrow();
  });

  test('a repository inside it, committed as a link with no submodule about it, keeps it as well', async () => {
    const { dir, wt, ops, leave } = await withWorktree();
    const inner = join(wt, 'inner');
    mkdirSync(inner);
    git(inner, 'init', '-q', '-b', 'main');
    git(inner, 'config', 'user.name', 'Ada');
    git(inner, 'config', 'user.email', 'ada@example.com');
    commit(inner, 'in', { 'i.ts': 'i\n' });
    commit(wt, 'link', {});
    git(dir, 'merge', '-q', 'billing');
    expect((await leave()).stays).toEqual({ why: 'submodules' });
    expect(await ops.worktreeRemove(K, { root: wt })).toMatchObject({ outcome: 'error' });
  });

  test('a commit that comes while it goes keeps the branch', async () => {
    const { dir, wt, ops } = await withWorktree({ 'b.ts': 'x\n' }, { run: async (root, inv, x) => {
      const r = await runWrite(root, inv, x);
      if (inv.args[1] === 'remove') git(dir, 'update-ref', 'refs/heads/billing', git(dir, 'commit-tree', '-p', 'billing', '-m', 'late', 'billing^{tree}').trim());
      return r;
    } });
    git(dir, 'merge', '-q', 'billing');
    const r = await ops.worktreeRemove(K, { root: wt });
    expect([r.outcome, r.branch]).toEqual(['ok', undefined]);
    expect(git(dir, 'log', '-1', '--format=%s', 'billing').trim()).toBe('late');
  });

  test('a bare repository\'s worktrees go too, from one of the others; its last one stays', async () => {
    const dir = repo();
    const home = join(dir, '..', 'home');
    mkdirSync(home);
    git(dir, 'clone', '-q', '--bare', dir, join(home, '.bare'));
    git(join(home, '.bare'), 'worktree', 'add', '-q', join(home, 'main'), 'main');
    git(join(home, '.bare'), 'worktree', 'add', '-q', '-b', 'x', join(home, 'x'));
    const ops = opsFor(join(home, 'x'));
    expect(await opsFor(join(home, 'main')).worktreeBases(K, {})).toEqual({ bases: [], why: 'outside' });
    expect(leaveOf(await ops.landCheck(K, { root: join(home, 'x') }))).toEqual(GOES);
    expect(await ops.worktreeRemove(K, { root: join(home, 'x') })).toMatchObject({ outcome: 'ok', branch: { name: 'x' } });
    expect(await opsFor(join(home, 'main')).worktreeRemove(K, { root: join(home, 'main') })).toMatchObject({ outcome: 'error' });
    expect(existsSync(join(home, 'main', 'a.ts'))).toBe(true);
  });

  test('never with something uncommitted; a branch not merged stays; never the main checkout', async () => {
    const { dir, wt, ops } = await withWorktree();
    writeFileSync(join(wt, 'left.ts'), 'x\n');
    expect(await ops.worktreeRemove(K, { root: wt })).toMatchObject({ outcome: 'conflict' });
    expect(existsSync(join(wt, 'left.ts'))).toBe(true);
    git(wt, 'clean', '-fq');
    expect(await ops.worktreeRemove(K, { root: dir })).toMatchObject({ outcome: 'error' });
    const r = await ops.worktreeRemove(K, { root: wt });
    expect(r).toMatchObject({ outcome: 'ok' });
    expect(r.branch).toBeUndefined();
    expect(existsSync(wt)).toBe(false);
    expect(git(dir, 'branch', '--list', 'billing').trim()).toBe('billing');
  });
});
