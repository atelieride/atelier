import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv, writePrefs } from './env';
import { layoutProblems, NO_PROBLEMS, rested } from './layout';
import { look } from './shots';

// A session's own worktree and Land: New Session makes the worktree and sets it up, Land… merges its branch into the
// default one, hands a merge with conflicts to Claude, and takes the worktree away.

// Test repos isolated from the user's git configuration (global hooks, commit signing, ...); the merges Atelier makes
// are the repository's own user's.
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, env: gitEnv, encoding: 'utf8' }).trim();
const commit = (cwd: string, file: string, text: string, message: string) => { writeFileSync(join(cwd, file), text); git(cwd, 'add', '.'); git(cwd, 'commit', '-q', '-m', message); };

function repository(name = 'shop'): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'atl-own-'))), name);
  mkdirSync(join(root, 'src'), { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  writeFileSync(join(root, '.gitignore'), 'node_modules/\n.claude/\n');
  commit(root, 'src/login.ts', 'export const tries = 3;\n', 'first');
  return root;
}

interface World { app: ElectronApplication; win: Page; home: string }
async function launch(root: string, prefs: object, extra: Record<string, string> = {}): Promise<World> {
  const { env, home } = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude-prompt.pl'), ...extra });
  writePrefs(home, prefs as Record<string, unknown>);
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${root}`], env });
  const win = await app.firstWindow();
  await expect(win.locator('.project-chip')).toBeVisible({ timeout: 15000 });
  return { app, win, home };
}
async function stop({ app, home }: World) {
  await app.close();
  try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

type Term = { id: string; title: string; cwd: string; session: { state: string } | null };
type Api = { terminals: { list(): Promise<Term[]>; createSession(o: object): Promise<unknown> }; settings: { set(p: object): Promise<unknown> } };
const terminals = (win: Page) => win.evaluate(() => (window as unknown as { atelier: Api }).atelier.terminals.list());
const sessionIn = (win: Page, cwd: string, name: string) => win.evaluate(([c, n]) => (window as unknown as { atelier: Api }).atelier.terminals.createSession({ cols: 80, rows: 24, cwd: c, name: n }), [cwd, name] as const);
const resize = (app: ElectronApplication, w: number) => app.evaluate(({ BrowserWindow }, w) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(320, 400); b.setSize(w, 860); }, w);
const newSession = async (app: ElectronApplication, win: Page) => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send('ev:command', 'new-session'));
  const sheet = win.getByRole('dialog', { name: 'New session' });
  await expect(sheet).toBeVisible();
  return sheet;
};
const command = async (win: Page, text: string) => {
  await win.locator('.header .search').click();
  await win.locator('.palette-input').fill(`>${text}`);
  await win.locator('.palette-item').first().click();
};
const SHEET = ['.git-sheet-title', '.land-branch', '.land-count', '.land-notice', '.git-sheet-file', '.git-sheet-body', '.git-sheet-actions button'];

test('New Session makes the worktree, sets it up, and Claude starts in it; Land merges it and takes it away', async () => {
  const root = repository();
  const gate = join(root, '..', 'gate');
  const w = await launch(root, { projects: { [root]: { setUp: `while [ ! -e '${gate}' ]; do sleep 0.05; done; mkdir -p node_modules && echo ready > node_modules/done` } } });
  const { app, win } = w;
  try {
    // As shipped: no trace of it.
    let sheet = await newSession(app, win);
    await expect.poll(() => win.evaluate(() => (window as unknown as { atelier: { git: { status(): Promise<unknown[]> } } }).atelier.git.status().then((s) => s.length))).toBe(1);
    await expect(sheet.locator('.nsw')).toHaveCount(0);
    await win.keyboard.press('Escape');

    // Offered: off until switched on, or for this once with ⇧↵.
    await win.evaluate(() => (window as unknown as { atelier: Api }).atelier.settings.set({ sessionWorktree: 'offer' }));
    sheet = await newSession(app, win);
    const row = sheet.locator('.nsw');
    await expect(row.getByRole('switch', { name: 'Own worktree' })).toHaveAttribute('aria-checked', 'false');
    await expect(row).toContainText('In the project’s checkout, with the other sessions');
    await win.locator('.palette-input').fill('Login form');
    await rested(win);
    await look(sheet, 'test-results/own-worktree-off.png');
    // Laid out, not as drawn: the sheet may still be growing in.
    const height = await sheet.evaluate((el) => (el as HTMLElement).offsetHeight);
    await row.getByRole('switch').click();
    await expect(row).toContainText('New branch login-form from main');
    await expect(win.locator('.palette-input')).toBeFocused();
    expect(await sheet.evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(height);
    await rested(win);
    await look(sheet, 'test-results/own-worktree-on.png');
    const parts = ['.section-label', '.nsw-text', '.nsw .btn-ghost', '.nsw .switch', '.palette-input', '.popover-hint'];
    expect(await layoutProblems(sheet, parts)).toEqual(NO_PROBLEMS);
    await resize(app, 420);
    await expect.poll(async () => (await sheet.boundingBox())!.width).toBe(420);
    await look(sheet, 'test-results/own-worktree-narrow.png');
    expect(await layoutProblems(sheet, parts)).toEqual(NO_PROBLEMS);
    await resize(app, 1280);
    await win.keyboard.press('Enter');
    await expect(sheet).toHaveCount(0, { timeout: 10000 });

    // Its set-up runs in its terminal, and its row says so; then Claude starts there.
    const tree = join(root, '.claude', 'worktrees', 'login-form');
    const mine = win.locator('.session-row', { hasText: 'Login form' });
    await expect(mine).toContainText('Setting up the worktree…', { timeout: 15000 });
    await rested(win);
    await look(win, 'test-results/own-worktree-set-up.png');
    expect(git(tree, 'branch', '--show-current')).toBe('login-form');
    expect((await terminals(win))[0]).toMatchObject({ cwd: tree, session: null });
    writeFileSync(gate, '');
    await expect.poll(async () => (await terminals(win))[0]?.session?.state, { timeout: 15000 }).toBe('done');
    await expect(mine).not.toContainText('Setting up');
    expect(readFileSync(join(tree, 'node_modules', 'done'), 'utf8')).toBe('ready\n');

    // Its work committed, its group in Changes lands it.
    commit(tree, 'src/form.ts', 'export {};\n', 'feat: the login form');
    const group = win.locator(`.changes .change-wt[data-root="${tree}"]`);
    await group.getByRole('button', { name: 'Land in main…' }).click({ timeout: 15000 });
    const land = win.getByRole('dialog', { name: 'Land login-form' });
    await expect(land).toContainText('1 commit · 1 file');
    await expect(land).toContainText('it merges into main as it is');
    await rested(win);
    await look(win, 'test-results/land-clean.png');
    expect(await layoutProblems(land, SHEET)).toEqual(NO_PROBLEMS);
    await land.getByRole('button', { name: 'Land', exact: true }).click();
    const sha = land.getByText(/^Landed in main · [0-9a-f]{7}$/);
    await expect(sha).toBeVisible({ timeout: 15000 });
    expect(existsSync(join(root, 'src/form.ts'))).toBe(true);
    expect((await sha.textContent())!.endsWith(git(root, 'rev-parse', '--short=7', 'main'))).toBe(true);
    await expect(land).toContainText('closes Login form and deletes its folder and its branch');
    await rested(win);
    await look(win, 'test-results/land-landed.png');
    await land.getByRole('button', { name: 'Remove Worktree' }).click();
    await expect(land).toHaveCount(0, { timeout: 15000 });
    await expect(mine).toHaveCount(0);
    expect([existsSync(tree), git(root, 'branch', '--format=%(refname:short)')]).toEqual([false, 'main']);
  } finally {
    await stop(w);
  }
});

test('a set-up that fails leaves its terminal to read, and starts no Claude; without the worktree, a session starts as ever', async () => {
  const root = repository();
  const w = await launch(root, { sessionWorktree: 'on', projects: { [root]: { setUp: 'echo no such package; false' } } });
  const { app, win } = w;
  try {
    let sheet = await newSession(app, win);
    await expect(sheet.locator('.nsw').getByRole('switch')).toHaveAttribute('aria-checked', 'true', { timeout: 10000 });
    await win.locator('.palette-input').fill('Broken');
    await win.keyboard.press('Enter');
    await expect(win.locator('.toast')).toContainText('Claude wasn’t started', { timeout: 15000 });
    await expect(win.locator('.xterm-rows').first()).toContainText('no such package');
    await rested(win);
    await look(win, 'test-results/own-worktree-failed.png');
    expect((await terminals(win)).map((x) => x.session)).toEqual([null]);

    // ⇧↵: this one in the project's checkout, with nothing to set up.
    sheet = await newSession(app, win);
    await win.locator('.palette-input').fill('Plain');
    await win.keyboard.press('Shift+Enter');
    await expect(sheet).toHaveCount(0);
    await expect.poll(async () => (await terminals(win)).find((x) => x.session)?.cwd, { timeout: 15000 }).toBe(root);
    expect(git(root, 'branch', '--format=%(refname:short)').split('\n')).toEqual(['broken', 'main']);
  } finally {
    await stop(w);
  }
});

test('where no worktree can start the sheet says why and stays: a session asked for in one never starts in the shared checkout', async () => {
  const root = repository();
  git(root, 'branch', '-m', 'main', 'develop');
  const w = await launch(root, { sessionWorktree: 'on' });
  const { app, win } = w;
  try {
    const sheet = await newSession(app, win);
    const why = sheet.locator('.nsw-why');
    await expect(why).toHaveText('The repository has no default branch to start from: main, master, or the one origin/HEAD points to.', { timeout: 10000 });
    await expect(sheet.locator('.nsw')).toContainText('No worktree can be made here');
    await win.locator('.palette-input').fill('Alone');
    await rested(win);
    await look(sheet, 'test-results/own-worktree-nowhere.png');
    const parts = ['.section-label', '.nsw-text', '.nsw .btn-ghost', '.nsw .switch', '.nsw-why', '.palette-input', '.popover-hint'];
    expect(await layoutProblems(sheet, parts)).toEqual(NO_PROBLEMS);
    await win.keyboard.press('Enter');
    await expect(sheet.locator('.nsw')).toContainText('No worktree can be made here');
    await expect(win.locator('.palette-input')).toBeFocused();
    await win.keyboard.press('Escape');
    expect(await terminals(win)).toEqual([]);

    // Settled meanwhile, with the sheet still there: Enter looks again.
    const again = await newSession(app, win);
    await expect(again.locator('.nsw-why')).toBeVisible({ timeout: 10000 });
    git(root, 'branch', 'main');
    await win.locator('.palette-input').fill('Alone');
    await win.keyboard.press('Enter');
    await expect(again).toHaveCount(0, { timeout: 10000 });
    await expect.poll(async () => (await terminals(win)).map((x) => x.cwd), { timeout: 15000 }).toEqual([join(root, '.claude', 'worktrees', 'alone')]);
  } finally {
    await stop(w);
  }
});

test('the sheet closed while git makes the worktree gives it up; one with nothing left says what goes with it, then goes', async () => {
  const root = repository();
  const gate = join(root, '..', 'gate');
  // Only its own files are ignored, not the worktrees' folder; and the repository's hook takes its time.
  commit(root, '.gitignore', '.env\n', 'ignore');
  writeFileSync(join(root, '.git/hooks/post-checkout'), `#!/bin/sh\ntouch '${gate}.waits'\nwhile [ ! -e '${gate}' ]; do sleep 0.05; done\n`, { mode: 0o755 });
  const w = await launch(root, { sessionWorktree: 'on' });
  const { app, win } = w;
  try {
    const sheet = await newSession(app, win);
    await expect(sheet.locator('.nsw-note')).toHaveText('.claude/worktrees isn’t ignored in shop: git will list it there as a new folder.', { timeout: 10000 });
    await win.locator('.palette-input').fill('Slow one');
    await rested(win);
    await look(sheet, 'test-results/own-worktree-not-ignored.png');
    const parts = ['.section-label', '.nsw-text', '.nsw .btn-ghost', '.nsw .switch', '.nsw-note', '.palette-input', '.popover-hint'];
    expect(await layoutProblems(sheet, parts)).toEqual(NO_PROBLEMS);
    await win.keyboard.press('Enter');
    await expect(sheet).toContainText('Making the worktree slow-one…');
    await expect.poll(() => existsSync(`${gate}.waits`)).toBe(true);
    await win.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    writeFileSync(gate, '');
    const tree = join(root, '.claude', 'worktrees', 'slow-one');
    await expect.poll(() => [existsSync(tree), git(root, 'branch', '--format=%(refname:short)')], { timeout: 15000 }).toEqual([false, 'main']);
    expect(await terminals(win)).toEqual([]);

    // One made by hand, whose branch has nothing of its own but a file git ignores.
    const old = join(root, '.claude', 'worktrees', 'old');
    git(root, 'worktree', 'add', '-q', '-b', 'old', old);
    writeFileSync(join(old, '.env'), 'KEY=1\n');
    git(old, 'update-index', '--skip-worktree', 'src/login.ts');
    writeFileSync(join(old, 'src/login.ts'), 'export const tries = 99;\n');
    git(root, 'worktree', 'lock', old);
    await expect(async () => {
      await win.locator('.header .search').click();
      await win.locator('.palette-input').fill('>Remove worktree old');
      await expect(win.locator('.palette-item').first()).toContainText('Remove worktree old', { ignoreCase: true, timeout: 1000 });
    }).toPass({ timeout: 20000 });
    await win.locator('.palette-item').first().click();
    const remove = win.getByRole('dialog', { name: 'Remove worktree old' });
    await expect(remove).toContainText('main has all of its commits');
    // Unlocked in a terminal while the sheet is there: it looks again by itself.
    await expect(remove).toContainText('git keeps this worktree: it is locked');
    await expect(remove.getByRole('button', { name: 'Remove Worktree' })).toHaveCount(0);
    git(root, 'worktree', 'unlock', old);
    await expect(remove).toContainText('Removing it deletes its folder and its branch.');
    await expect(remove).toContainText('.env isn’t in git and will be deleted too');
    await expect(remove).toContainText('Your changes to src/login.ts, which git was told not to look at, will be deleted too');
    await expect(remove.getByRole('button', { name: 'Remove Worktree' })).toBeFocused();
    // The folder git lists there is the worktree's own group in Changes, never a change to count.
    await expect(win.locator('.changes-toggle')).toHaveText('');
    await rested(win);
    await look(win, 'test-results/land-nothing-left.png');
    expect(await layoutProblems(remove, SHEET)).toEqual(NO_PROBLEMS);
    await win.keyboard.press('Enter');
    await expect(remove).toHaveCount(0, { timeout: 15000 });
    await expect(win.locator('.toast')).toContainText('old: worktree and branch removed');
    expect([existsSync(old), git(root, 'branch', '--format=%(refname:short)')]).toEqual([false, 'main']);
  } finally {
    writeFileSync(gate, '');
    await stop(w);
  }
});

test('Land with conflicts: what is in the way first, live; then the merge goes to the session of the worktree', async () => {
  const root = repository();
  const tree = join(root, '.claude', 'worktrees', 'tries');
  git(root, 'worktree', 'add', '-q', '-b', 'tries', tree);
  commit(tree, 'src/login.ts', 'export const tries = 5;\n', 'five tries');
  commit(root, 'src/login.ts', 'export const tries = 4;\n', 'four tries');
  appendFileSync(join(tree, 'src/login.ts'), '// more\n');
  const w = await launch(root, { sessionWorktree: 'offer' });
  const { app, win } = w;
  try {
    await sessionIn(win, tree, 'More tries');
    await expect.poll(async () => (await terminals(win))[0]?.session?.state, { timeout: 15000 }).toBe('done');
    await expect(win.locator(`.changes .change-wt[data-root="${tree}"]`)).toBeVisible({ timeout: 15000 });
    await command(win, 'Land worktree tries');
    const land = win.getByRole('dialog', { name: 'Land tries' });
    await expect(land).toContainText('1 file not committed in the worktree would stay behind');
    await expect(land.getByRole('button', { name: 'Commit Them…' })).toBeVisible();
    await rested(win);
    await look(land, 'test-results/land-uncommitted.png');
    expect(await layoutProblems(land, SHEET)).toEqual(NO_PROBLEMS);

    // Committed under it (as Claude would): the sheet follows by itself.
    git(tree, 'commit', '-q', '-am', 'more');
    await expect(land).toContainText('main changed the same lines in 1 file', { timeout: 15000 });
    await expect(land.locator('.git-sheet-file')).toHaveText('login.tssrc');
    await rested(win);
    await look(win, 'test-results/land-conflicts.png');
    expect(await layoutProblems(land, SHEET)).toEqual(NO_PROBLEMS);
    await resize(app, 420);
    await expect.poll(async () => (await land.boundingBox())!.width).toBe(420);
    await look(win, 'test-results/land-conflicts-narrow.png');
    expect(await layoutProblems(land, SHEET)).toEqual(NO_PROBLEMS);
    await resize(app, 1280);
    // Trying the merge changed nothing anywhere.
    expect([git(root, 'status', '--porcelain'), git(tree, 'status', '--porcelain')]).toEqual(['', '']);

    await land.getByRole('button', { name: 'Hand It to More tries' }).click();
    await expect(land).toHaveCount(0);
    await expect(win.locator('.session-row.is-selected')).toContainText('More tries');
    await expect(win.locator('.xterm-rows').first()).toContainText('FAKE-CLAUDE submitted=Merge the branch `main`', { timeout: 20000 });
  } finally {
    await stop(w);
  }
});
