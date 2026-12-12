// A window with more than one folder: the chips that say which folder a thing lives in, the Files sections, adding and
// removing folders. Each test builds on the window the ones before left.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { e2eEnv } from './env';
import { groupChanges } from './changes-filters';
import { look } from './shots';

test.describe.configure({ mode: 'serial' });

let app: ElectronApplication;
let win: Page;
let home: string;
let project: string;
let n8n: string;

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
/** A repository with one commit, then `changed` written after it (a change to show). */
function repoAt(dir: string, files: Record<string, string>, changed: Record<string, string> = {}): string {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  for (const [rel, body] of Object.entries(files)) { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), body); }
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'first');
  for (const [rel, body] of Object.entries(changed)) writeFileSync(join(dir, rel), body);
  return dir;
}
type Win = { atelier: AtelierApi };
async function menu(label: string) {
  await app.evaluate(({ Menu, BrowserWindow }, l) => {
    const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const it of items) { if (it.label === l && it.visible) return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
      return undefined;
    };
    walk(Menu.getApplicationMenu()!.items)!.click(undefined, BrowserWindow.getAllWindows()[0]);
  }, label);
}
/** Adds `dir` to the window as "Add Folder to Window…" does, its open panel answered by the test's file. */
async function addFolder(dir: string): Promise<void> {
  writeFileSync(join(home, 'add-folder.txt'), `${dir}\n`);
  expect(await win.evaluate(() => (window as unknown as Win).atelier.folders.add())).toMatchObject({ ok: true });
}
const still = (w: Page) => w.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });

test.beforeAll(async () => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'atl-prj-')));
  repoAt(project, { 'README.md': '# web\n', 'src/app.ts': 'export const app = 1;\n' }, { 'README.md': '# web, changed\n' });
  const extra = realpathSync(mkdtempSync(join(tmpdir(), 'atl-extra-')));
  n8n = repoAt(join(extra, 'n8n'), { 'workflows/README.md': '# workflows\n' }, { 'workflows/README.md': '# workflows, changed\n' });
  const e = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl') });
  home = e.home;
  e.env.ATELIER_TEST_ADD_FOLDER = join(home, 'add-folder.txt');
  app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env: e.env });
  win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 800));
  await expect(win.locator('.sidebar')).toBeVisible();
  await still(win);
});

test.afterAll(async () => {
  await app.close();
  try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
});

test('rows, results and repositories in an extra folder wear its chip; the window\'s own carry none, as before', async () => {
  await addFolder(n8n);
  // A terminal in the window's folder and one in the extra folder.
  await win.evaluate(() => (window as unknown as Win).atelier.terminals.create({ cols: 100, rows: 30, name: 'web shell' }));
  await win.evaluate((cwd) => (window as unknown as Win).atelier.terminals.create({ cwd, cols: 100, rows: 30, name: 'n8n shell' }), n8n);
  const row = (name: string) => win.locator('.term-row', { hasText: name });
  await expect(row('n8n shell').locator('.cwd-chip.is-folder')).toHaveText('n8n', { timeout: 15000 });
  await expect(row('n8n shell').locator('.cwd-chip')).toHaveAttribute('data-tip', n8n);
  await expect(row('web shell')).toBeVisible();
  await expect(row('web shell').locator('.cwd-chip')).toHaveCount(0);

  // Source Control: the extra folder's repository by its own name (never "../…"), after the window's, with its chip.
  await menu('Source Control');
  const all = win.getByRole('radio', { name: 'All Repositories' });
  await expect(all).toBeVisible({ timeout: 15000 });
  await all.click();
  const blocks = win.locator('.scm-all-list > [role="listitem"]');
  await expect.poll(() => blocks.evaluateAll((els) => els.map((e) => e.querySelector('.ab-name')?.textContent)), { timeout: 15000 }).toEqual([basename(project), 'n8n']);
  await expect(blocks.nth(1).locator('.wf-chip')).toHaveText('n8n');
  await expect(blocks.nth(1).locator('.wf-chip')).toHaveAttribute('data-tip', n8n);
  await expect(blocks.nth(0).locator('.wf-chip')).toHaveCount(0);
  await look(win.locator('.sidebar'), 'test-results/folders-chip-scm.png', { settle: 200 });

  // Changes, by repository: the same.
  const panel = win.locator('aside.changes');
  if (!(await panel.isVisible())) await win.getByRole('button', { name: /^Changes/ }).click();
  await expect(panel).toBeVisible();
  await groupChanges(panel, 'repo');
  const head = (name: string) => panel.locator('.change-group-head').filter({ has: win.locator('.change-group-title', { hasText: new RegExp(`^${name}$`) }) });
  await expect(head('n8n').locator('.wf-chip')).toHaveText('n8n', { timeout: 15000 });
  await expect(head(basename(project)).locator('.wf-chip')).toHaveCount(0);

  // The palette's files: the extra folder's README with its chip, the window's without.
  await win.getByRole('button', { name: 'Search' }).click();
  await win.locator('.palette input').first().fill('README');
  const item = (hint: string) => win.locator('.palette-item', { has: win.locator('.palette-hint', { hasText: new RegExp(`^${hint}$`) }) });
  await expect(item('workflows/README.md').locator('.wf-chip')).toHaveText('n8n', { timeout: 15000 });
  await expect(item('README.md').locator('.wf-chip')).toHaveCount(0);
  await look(win, 'test-results/folders-chip-palette.png', { settle: 200 });
  await win.keyboard.press('Escape');

  // Recolored, the chips follow.
  await win.getByRole('button', { name: /^Sessions/ }).first().click();
  const fc = () => row('n8n shell').locator('.cwd-chip').evaluate((el) => (el as HTMLElement).style.getPropertyValue('--fc'));
  const before = await fc();
  expect(await win.evaluate((p) => (window as unknown as Win).atelier.folders.color(p, 9), n8n)).toBe(true);
  await expect.poll(fc).toBe('var(--ws-9)');
  expect(before).not.toBe('var(--ws-9)');
  await look(win.locator('.sidebar'), 'test-results/folders-chip-rows.png', { settle: 200 });
});
