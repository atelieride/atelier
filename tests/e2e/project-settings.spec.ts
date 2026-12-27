import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems, rested } from './layout';
import { look } from './shots';

// Project Settings…: an account, a theme and a model a project has of its own. They apply at once, to its windows and
// its new sessions alone; the app's stay what they were, and Settings says where this project differs.

type Api = { settings: { get(): Promise<{ theme: string; claudeModel: string; projects: Record<string, object> }> } };

const saved = (win: Page) => win.evaluate(() => (window as unknown as { atelier: Api }).atelier.settings.get());
const theme = (win: Page) => win.evaluate(() => document.documentElement.dataset.theme ?? 'aurora');
/** The theme the page knew before it drew anything. */
const bootTheme = (win: Page) => win.evaluate(() => (window as unknown as { atelier: { bootTheme: string } }).atelier.bootTheme);
const background = (app: ElectronApplication, i: number) => app.evaluate(({ BrowserWindow }, i) => BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[i]!.getBackgroundColor(), i);
const command = (app: ElectronApplication, c: string) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[0]!.webContents.send('ev:command', c), c);
const PARTS = ['.git-sheet-title', '.proj-name', '.proj-close', '.set-label', '.set-hint', '.set-select', '.proj-note'];
const clean = { overlaps: [], outside: [], wrapped: [], clipped: [] };

function projectNamed(name: string): string {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), 'atl-prj-'))), name);
  mkdirSync(root);
  return root;
}

async function stop(app: ElectronApplication, home: string) {
  await app.close();
  try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

/** Chooses `option` of the sheet's `entry`. */
async function choose(win: Page, entry: string, option: string | RegExp) {
  await win.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: new RegExp(`^${entry}: `) }).click();
  await win.getByRole('menuitem', { name: option }).click();
}

test('a project\'s own theme, model and account: its windows and new sessions only, kept over a relaunch', async () => {
  const shop = projectNamed('shop');
  const blog = projectNamed('blog');
  const { env, home } = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl') });
  writeFileSync(join(home, 'preferences.json'), JSON.stringify({ claudeAccounts: {
    list: [{ id: 'default', name: 'Personal', dir: '', color: 1 }, { id: 'work', name: 'Work', dir: join(home, 'cfg', 'claude-work'), color: 2 }], newSession: 'default', dismissed: []
  } }));
  const launch = () => electron.launch({ args: ['out/main/index.js', `--project=${shop}`], env });
  let app = await launch();
  try {
    let win = await app.firstWindow();
    await expect(win.locator('.project-chip')).toBeVisible({ timeout: 15000 });
    const [other] = await Promise.all([app.waitForEvent('window'), app.evaluate(({ app: a }, p) => { a.emit('second-instance', {}, [`--project=${p}`]); }, blog)]);
    await expect(other.locator('.project-chip')).toBeVisible({ timeout: 15000 });

    // From the project chip's menu: every entry is the app's, and says what that is.
    await win.locator('.project-reveal').click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Project Settings…' }).click();
    const sheet = win.getByRole('dialog', { name: 'Project settings' });
    await expect(sheet.locator('.proj-name')).toHaveText('shop');
    await expect(sheet.locator('.set-select')).toHaveText(['App setting · Personal', 'App setting · Aurora', 'App setting · Claude settings', 'App setting · Off']);
    await rested(win);
    await look(win, 'test-results/project-settings.png');

    await choose(win, 'Theme', 'Ember');
    await expect.poll(() => theme(win)).toBe('ember');
    await expect(sheet.locator('.set-select').nth(1)).toHaveText('Ember');
    expect(await theme(other)).toBe('aurora');
    expect([await background(app, 0) === await background(app, 1), (await saved(win)).theme]).toEqual([false, 'aurora']);
    await choose(win, 'Model for new sessions', 'Opus');
    await choose(win, 'Claude account', 'Work');
    await expect(sheet.locator('.set-select')).toHaveText(['Work', 'Ember', 'Opus', 'App setting · Off']);
    expect((await saved(win)).projects).toEqual({ [shop]: { account: 'work', theme: 'ember', model: 'opus' } });
    await rested(win);
    await look(win, 'test-results/project-settings-own.png');
    expect(await layoutProblems(sheet, PARTS)).toEqual(clean);
    await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows().sort((a, z) => a.id - z.id)[0]!; b.setMinimumSize(320, 400); b.setSize(420, 800); });
    await expect.poll(() => sheet.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBeLessThan(400);
    await look(win, 'test-results/project-settings-narrow.png');
    expect(await layoutProblems(sheet, PARTS)).toEqual(clean);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().sort((a, z) => a.id - z.id)[0]!.setSize(1280, 860));
    await win.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    // A new session here opens on the project's account, with its model; the other project's on the app's.
    for (const [w, account] of [[win, 'Work'], [other, 'Personal']] as const) {
      await w.locator('.btn-new').click();
      await w.getByRole('menuitem', { name: 'Claude Session' }).click();
      await expect(w.locator('.new-session-accounts .acct-card[aria-checked="true"]')).toContainText(account);
      await w.getByPlaceholder('Session name (optional)').fill('Hero');
      await w.keyboard.press('Enter');
    }
    await expect(win.locator('.terminal-slot:visible .xterm-rows')).toContainText('--model opus', { timeout: 15000 });
    await expect(other.locator('.terminal-slot:visible .xterm-rows')).toContainText('--name', { timeout: 15000 });
    await expect(other.locator('.terminal-slot:visible .xterm-rows')).not.toContainText('--model');

    // Settings shows and changes the app's, and says what this project has.
    await command(app, 'open-settings');
    const note = win.locator('.set-own');
    await expect(win.getByRole('radio', { name: 'Aurora' })).toBeChecked();
    await expect(note).toHaveText('shop has its own: EmberProject Settings…');
    await rested(win);
    await look(win, 'test-results/project-settings-in-settings.png');
    await win.getByRole('radio', { name: 'Tide' }).click();
    await expect.poll(() => theme(other)).toBe('tide');
    expect(await theme(win)).toBe('ember');
    await win.locator('.set-nav').getByRole('button', { name: 'Claude', exact: true }).click();
    await expect(note).toHaveText(['shop has its own: OpusProject Settings…', 'shop has its own: WorkProject Settings…']);
    await expect(win.getByRole('radiogroup', { name: 'New sessions start with' }).getByRole('radio', { checked: true })).toHaveText('Personal');
    await note.first().getByRole('button').click();
    await expect(win.locator('.set-nav')).toHaveCount(0);
    await expect(sheet).toBeVisible();
    await win.keyboard.press('Escape');

    // Change Theme… from the sheet takes its place, and changes what is on screen: this project's.
    await command(app, 'project-settings');
    await expect(sheet).toBeVisible();
    await command(app, 'change-theme');
    await expect(sheet).toHaveCount(0);
    await expect(win.locator('.theme-sheet .palette-mode')).toHaveText('Theme of shop');
    await expect(win.locator('.theme-item.is-current')).toContainText('Ember');
    await win.locator('.theme-sheet .palette-input').fill('daylight');
    await expect.poll(() => theme(win)).toBe('daylight');
    await win.keyboard.press('Enter');
    await expect.poll(async () => (await saved(win)).projects[shop]).toEqual({ account: 'work', theme: 'daylight', model: 'opus' });
    expect((await saved(win)).theme).toBe('tide');

    // A session of it in a window of its own wears it too, from the first paint, and follows a change.
    await win.locator('.tab', { hasText: 'Hero' }).click({ button: 'right' });
    const [pop] = await Promise.all([app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(pop.locator('.popout-bar')).toBeVisible({ timeout: 15000 });
    expect(await bootTheme(pop)).toBe('daylight');
    await command(app, 'project-settings');
    await choose(win, 'Theme', 'Ember');
    await expect.poll(() => theme(pop)).toBe('ember');
    await choose(win, 'Theme', 'Daylight');
    await expect.poll(() => theme(pop)).toBe('daylight');
    await win.keyboard.press('Escape');

    // A relaunch: each window in its own from the first paint.
    await app.close();
    app = await launch();
    win = await app.firstWindow();
    expect(await bootTheme(win)).toBe('daylight');
    await expect(win.locator('.project-chip')).toBeVisible({ timeout: 15000 });
    expect(await theme(win)).toBe('daylight');

    // Back to the app's: nothing of the project is left in the settings.
    await command(app, 'project-settings');
    await choose(win, 'Theme', /^App setting/);
    await expect.poll(() => theme(win)).toBe('tide');
    await choose(win, 'Model for new sessions', /^App setting/);
    await choose(win, 'Claude account', /^App setting/);
    await expect(win.getByRole('dialog', { name: 'Project settings' }).locator('.set-select')).toHaveText(['App setting · Personal', 'App setting · Tide', 'App setting · Claude settings', 'App setting · Off']);
    expect((await saved(win)).projects).toEqual({});
  } finally { await stop(app, home); }
});
