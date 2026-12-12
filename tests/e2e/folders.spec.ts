// A window with more than one folder: the chips that say which folder a thing lives in, the Files sections, adding and
// removing folders. Each test builds on the window the ones before left.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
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
let extra: string;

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
const files = () => win.locator('.body > aside.sidebar.is-files');
const section = (name: string) => files().locator('.files-section').filter({ has: win.locator('.fs-name', { hasText: new RegExp(`^${name}$`) }) });
async function showFiles(): Promise<void> {
  if (!(await files().isVisible())) await win.locator('.activity-bar .act[aria-label^="Files"]').click();
  await expect(files()).toBeVisible();
}
/** A Finder drop of `paths` on Files, as the page sees it (main reads the paths from the test's file). */
async function dropOnFiles(paths: string[]): Promise<void> {
  writeFileSync(join(home, 'drop-paths.txt'), `${paths.join('\n')}\n`);
  await files().locator('.tree').evaluate((el) => {
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'dropped'));
    const r = el.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2, clientY: r.top + 20 };
    el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true, ...at }));
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, ...at }));
  });
}
/** File › Add Folder to Window… and File › Remove Folder from Window ›: enabled, and the submenu's labels. */
const fileItems = () => app.evaluate(({ Menu }) => {
  const file = Menu.getApplicationMenu()!.items.find((i) => i.label === 'File')!.submenu!.items;
  const add = file.find((i) => i.label === 'Add Folder to Window…')!;
  const remove = file.find((i) => i.label === 'Remove Folder from Window')!;
  return { add: add.enabled, remove: remove.enabled, extras: remove.submenu!.items.map((i) => i.label) };
});
const chip = () => win.locator('.header .win-folders');
const still = (w: Page) => w.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });

test.beforeAll(async () => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'atl-prj-')));
  repoAt(project, { 'README.md': '# web\n', 'src/app.ts': 'export const app = 1;\n' }, { 'README.md': '# web, changed\n' });
  extra = realpathSync(mkdtempSync(join(tmpdir(), 'atl-extra-')));
  n8n = repoAt(join(extra, 'n8n'), { 'workflows/README.md': '# workflows\n' }, { 'workflows/README.md': '# workflows, changed\n' });
  const e = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl') });
  home = e.home;
  e.env.ATELIER_TEST_ADD_FOLDER = join(home, 'add-folder.txt');
  e.env.ATELIER_TEST_DROP_PATHS = join(home, 'drop-paths.txt');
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

test('one folder: Files is today\'s tree, with an Add Folder to Window button in its head', async () => {
  await showFiles();
  await expect(files().locator('.tree > .tree-row').first()).toBeVisible();
  // No sections, no section heads: the rows sit right in the tree, as before.
  await expect(files().locator('.files-section, .fs-head')).toHaveCount(0);
  expect(await files().locator('.tree > *').evaluateAll((els) => els.every((e) => e.classList.contains('tree-row')))).toBe(true);
  expect(await files().locator('.sidebar-head button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label'))))
    .toEqual(['New File…', 'Add Folder to Window', 'Show hidden files', 'Collapse folders']);
  await win.getByRole('button', { name: /^Sessions/ }).first().click();
  // No window chip; File › Add Folder to Window… enabled in a project window, Remove Folder from Window › empty.
  await expect(chip()).toHaveCount(0);
  await expect.poll(fileItems).toEqual({ add: true, remove: false, extras: [] });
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

test('Files: one section per folder, the window\'s first; an extra folder\'s files open and save', async () => {
  await showFiles();
  await expect(files().locator('.fs-name')).toHaveText([basename(project), 'n8n'], { timeout: 15000 });
  await expect(section(basename(project))).toHaveAttribute('data-primary', '');
  await expect(section('n8n').locator('.fs-head')).toHaveAttribute('data-tip', n8n);
  // Folded and unfolded from its head.
  const fold = section('n8n').locator('.fs-fold');
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await fold.click();
  await expect(section('n8n').locator('.tree-row')).toHaveCount(0);
  await fold.click();
  await section('n8n').locator('.tree-row', { hasText: 'workflows' }).click();
  await section('n8n').locator('.tree-row', { hasText: 'README.md' }).click();
  const editor = win.locator('.file-view:visible .cm-content');
  await expect(editor).toContainText('# workflows, changed');
  await editor.click();
  await win.keyboard.press('Meta+ArrowDown');
  await win.keyboard.type('saved from the window');
  await win.keyboard.press('Meta+s');
  await expect.poll(() => readFileSync(join(n8n, 'workflows/README.md'), 'utf8')).toContain('saved from the window');
  await look(files(), 'test-results/folders-files-sections.png', { settle: 200 });
});

test('Add Folder to Window from Files\' head: its section comes into view; removed, a toast\'s Undo brings it back with its color', async () => {
  const other = repoAt(join(extra, 'other'), { 'notes.md': '# notes\n' });
  writeFileSync(join(home, 'add-folder.txt'), `${other}\n`);
  await files().getByRole('button', { name: 'Add Folder to Window' }).click();
  await expect(section('other')).toBeVisible({ timeout: 15000 });
  await expect(section('other').locator('.fs-head')).toBeInViewport();
  await expect(win.locator('.toast')).toHaveCount(0);
  const color = () => section('other').locator('.fs-swatch').evaluate((el) => (el as HTMLElement).style.getPropertyValue('--fc'));
  const was = await color();
  expect(was).toMatch(/^var\(--ws-\d+\)$/);

  await section('other').getByRole('button', { name: 'Actions for other' }).click();
  for (const label of ['New File…', 'New Folder…', 'Find in Folder…', 'Reveal in Finder', 'Copy Path', 'Open in Its Own Window', 'Color', 'Remove Folder from Window…']) {
    await expect(win.getByRole('menuitem', { name: label, exact: true })).toBeVisible();
  }
  await win.getByRole('menuitem', { name: 'Remove Folder from Window…' }).click();
  await expect(section('other')).toHaveCount(0);
  await expect(win.locator('.toast')).toContainText('Removed “other” from this window');
  await win.locator('.toast .toast-action', { hasText: 'Undo' }).click();
  await expect(section('other')).toBeVisible();
  expect(await color()).toBe(was);
  // The window's own folder: no Remove, no other window.
  await section(basename(project)).locator('.fs-head').click({ button: 'right' });
  await expect(win.getByRole('menuitem', { name: 'Find in Folder…' })).toBeVisible();
  await expect(win.getByRole('menuitem', { name: 'Remove Folder from Window…' })).toHaveCount(0);
  await expect(win.getByRole('menuitem', { name: 'Open in Its Own Window' })).toHaveCount(0);
  await win.keyboard.press('Escape');
});

test('Find in Folder searches that folder alone, and its chip goes back to every folder', async () => {
  await section('n8n').getByRole('button', { name: 'Actions for n8n' }).click();
  await win.getByRole('menuitem', { name: 'Find in Folder…' }).click();
  const view = win.locator('.body > aside.sidebar.is-search');
  await expect(view.locator('.fif-scope')).toContainText('In n8n');
  await view.locator('.fif-field input').fill('changed');
  const found = () => view.locator('.fif-row.is-file').evaluateAll((els) => els.map((e) => e.getAttribute('data-rel')).sort());
  await expect.poll(found, { timeout: 15000 }).toEqual(['workflows/README.md']);
  await look(view, 'test-results/folders-find-in-folder.png', { settle: 200 });
  await view.getByRole('button', { name: 'Search every folder' }).click();
  await expect(view.locator('.fif-scope')).toHaveCount(0);
  await expect.poll(found, { timeout: 15000 }).toEqual(['README.md', 'workflows/README.md']);
  await showFiles();
});

test('a folder that left the disk says "missing" and offers Remove Folder from Window…', async () => {
  const gone = repoAt(join(extra, 'gone'), { 'a.md': '# a\n' });
  await addFolder(gone);
  await expect(section('gone')).toBeVisible();
  renameSync(gone, `${gone}-moved`);
  // Recolored: main reads its folders again.
  expect(await win.evaluate((p) => (window as unknown as Win).atelier.folders.color(p, 4), gone)).toBe(true);
  await expect(section('gone').locator('.fs-missing')).toHaveText('missing');
  await expect(section('gone').locator('.tree-row')).toHaveCount(0);
  await look(files(), 'test-results/folders-files-missing.png', { settle: 200 });
  await section('gone').getByRole('button', { name: 'Remove Folder from Window…' }).click();
  await expect(section('gone')).toHaveCount(0);
});

test('a folder dropped on Files asks; Add to Window adds it', async () => {
  const dropped = repoAt(join(extra, 'dropped'), { 'x.md': '# x\n' });
  await dropOnFiles([dropped]);
  const sheet = win.getByRole('dialog', { name: 'Add “dropped” to this window?' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText(`Its files, sessions and repositories show here next to ${basename(project)}.`);
  await look(win, 'test-results/folders-drop-sheet.png', { settle: 200 });
  await sheet.getByRole('button', { name: 'Add to Window' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(section('dropped')).toBeVisible({ timeout: 15000 });
});

test('the window chip: "+n · name", its popover lists the folders, removes one with Undo and adds one; the File menu and the palette too', async () => {
  await expect(chip()).toHaveText('+3 · n8n…');
  const tip = (await chip().getAttribute('data-tip'))!.split('\n');
  expect(tip[0]).toBe('Folders in This Window');
  expect(tip.slice(1).map((l) => l.split(' · ')[0])).toEqual([basename(project), 'n8n', 'other', 'dropped']);
  await expect.poll(fileItems).toEqual({ add: true, remove: true, extras: ['n8n', 'other', 'dropped'] });

  await chip().click();
  const pop = win.getByRole('dialog', { name: 'Folders in This Window' });
  await expect(pop).toBeVisible();
  await expect(chip()).toHaveAttribute('aria-expanded', 'true');
  const rows = pop.locator('.wfp-row');
  await expect(rows.locator('.wfp-name')).toHaveText([basename(project), 'n8n', 'other', 'dropped']);
  await expect(rows.nth(0).locator('.wfp-tag')).toHaveText('Window\'s folder');
  await expect(rows.nth(0).getByRole('button', { name: /^Remove/ })).toHaveCount(0);
  await expect(rows.nth(1).getByRole('button', { name: 'Reveal in Finder' })).toBeVisible();
  await look(win, 'test-results/folders-window-popover.png', { settle: 200 });
  // × removes it at once; the toast's Undo brings it back.
  await rows.nth(3).getByRole('button', { name: 'Remove Folder “dropped” from Window' }).click();
  await expect(rows.locator('.wfp-name')).toHaveText([basename(project), 'n8n', 'other']);
  await expect(win.locator('.toast')).toContainText('Removed “dropped” from this window');
  await win.locator('.toast .toast-action', { hasText: 'Undo' }).click();
  await expect(rows.locator('.wfp-name')).toHaveText([basename(project), 'n8n', 'other', 'dropped']);
  // Escape closes it, the focus back on the chip.
  await win.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(chip()).toBeFocused();

  // Add Folder… at its bottom: the toast says it was added.
  const more = repoAt(join(extra, 'more'), { 'm.md': '# m\n' });
  writeFileSync(join(home, 'add-folder.txt'), `${more}\n`);
  await chip().click();
  await pop.getByRole('button', { name: 'Add Folder…' }).click();
  await expect(win.locator('.toast')).toContainText('Added “more” to this window');
  await expect(chip()).toHaveText('+4 · n8n…');
  await win.keyboard.press('Escape');

  // File › Remove Folder from Window › more: gone; the toast's Undo brings it back.
  await expect.poll(fileItems).toMatchObject({ extras: ['n8n', 'other', 'dropped', 'more'] });
  await menu('more');
  await expect(chip()).toHaveText('+3 · n8n…');
  await expect(win.locator('.toast')).toContainText('Removed “more” from this window');
  await win.locator('.toast .toast-action', { hasText: 'Undo' }).click();
  await expect(chip()).toHaveText('+4 · n8n…');
  // The palette: Remove Folder “more” from Window, the same toast.
  await win.getByRole('button', { name: 'Search' }).click();
  await win.locator('.palette input').first().fill('Remove Folder “more”');
  await win.locator('.palette-item', { hasText: 'Remove Folder “more” from Window' }).click();
  await expect(chip()).toHaveText('+3 · n8n…');
  await expect(win.locator('.toast')).toContainText('Removed “more” from this window');
  await win.locator('.toast .toast-action', { hasText: 'Undo' }).click();
  await expect(chip()).toHaveText('+4 · n8n…');
  // File › Add Folder to Window…: the toast says it was added, as from the chip.
  const last = repoAt(join(extra, 'last'), { 'l.md': '# l\n' });
  writeFileSync(join(home, 'add-folder.txt'), `${last}\n`);
  await menu('Add Folder to Window…');
  await expect(win.locator('.toast')).toContainText('Added “last” to this window');
  await expect(chip()).toHaveText('+5 · n8n…');
  for (const p of [more, last]) expect(await win.evaluate((x) => (window as unknown as Win).atelier.folders.remove(x), p)).toMatchObject({ ok: true });
  await expect(chip()).toHaveText('+3 · n8n…');
});

test('the window chip at 1280 px and at the narrowest window: nothing in the header overlaps, wraps or clips', async () => {
  for (const width of [1280, 960]) {
    await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 800), width);
    await expect.poll(() => win.evaluate(() => window.innerWidth)).toBe(width);
    const bad = await win.locator('.header').evaluate((h) => {
      const out: string[] = [];
      const box = h.getBoundingClientRect();
      const parts = [...h.querySelectorAll<HTMLElement>('.traffic-space, .project-chip, .win-folders, .header-center .search, .usage, .bell-wrap')].filter((k) => k.getClientRects().length);
      for (const k of parts) {
        const r = k.getBoundingClientRect();
        if (r.left < box.left - 0.5 || r.right > box.right + 0.5) out.push(`${k.className} spills`);
        if (r.height > 31) out.push(`${k.className} wraps (${r.height}px)`);
      }
      for (let i = 1; i < parts.length; i++) {
        const a = parts[i - 1]!.getBoundingClientRect(), b = parts[i]!.getBoundingClientRect();
        if (a.right > b.left + 0.5) out.push(`${parts[i - 1]!.className} overlaps ${parts[i]!.className}`);
      }
      const count = h.querySelector<HTMLElement>('.win-folders-count');
      if (!count || count.scrollWidth > count.clientWidth + 0.5) out.push('the count is cut');
      return out;
    });
    expect(bad, `${width} px`).toEqual([]);
    await look(win.locator('.header'), `test-results/folders-window-chip-${width}.png`, { settle: 200 });
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 800));
});

test('New Workspace: the picker groups the folders by folder; a workspace in an extra folder starts its terminal there', async () => {
  await win.getByRole('button', { name: /^Sessions/ }).first().click();
  await menu('Toggle Workspaces for This Project');
  await expect(win.locator('.ws-group.is-active .ws-head')).toContainText('Workspace 1');
  await menu('New Workspace…');
  const sheet = win.getByRole('dialog', { name: 'New Workspace' });
  await sheet.getByRole('button', { name: 'Change…' }).click();
  const picker = sheet.getByRole('listbox', { name: 'Folder' });
  const option = (label: string, folder?: string) => picker.getByRole('option').filter({ has: win.locator('.folder-label', { hasText: new RegExp(`^${label}$`) }) })
    .filter(folder ? { has: win.locator('.wf-chip', { hasText: folder }) } : { hasNot: win.locator('.wf-chip') });
  // The window's folders first, then each extra folder from its own root; an extra folder's folders wear its chip.
  await expect(option('workflows/', 'n8n')).toHaveCount(1, { timeout: 15000 });
  const labels = await picker.locator('.folder-label').allTextContents();
  expect(labels.slice(0, 1)).toEqual([basename(project)]);
  expect(labels.indexOf('src/')).toBeGreaterThan(0);
  expect(labels.indexOf('n8n')).toBeGreaterThan(labels.indexOf('src/'));
  expect(labels.indexOf('workflows/')).toBe(labels.indexOf('n8n') + 1);
  await expect(picker.locator('.folder-item').last()).toHaveText('Add Another Folder to This Window…');
  await look(sheet, 'test-results/folders-new-workspace-picker.png', { settle: 200 });
  // Typing the folder's name finds its folders.
  await sheet.locator('.nws-picker input').fill('n8n/work');
  await expect(picker.locator('.folder-label').first()).toHaveText('workflows/');
  await option('workflows/', 'n8n').click();
  await expect(sheet.locator('.nws-folder')).toHaveText('n8n/workflows');
  await sheet.getByRole('radio', { name: 'Terminal' }).click();
  await sheet.locator('.nws-input').first().fill('Flows');
  await sheet.locator('.nws-input').first().press('Enter');
  await expect(sheet).toHaveCount(0);
  const head = win.locator('.ws-group.is-active .ws-head');
  await expect(head).toContainText('Flows');
  await expect(head.locator('.ws-folder.is-extra')).toHaveText('workflows');
  await expect(head.locator('.ws-folder.is-extra')).toHaveAttribute('data-wf-chip', n8n);
  // Its terminal works in the extra folder: its row says so.
  await expect(win.locator('.ws-group.is-active .term-row .cwd-chip.is-folder')).toHaveText('n8n/workflows', { timeout: 15000 });

  // The picker's last row adds a folder to the window and picks it.
  const fresh = repoAt(join(extra, 'fresh'), { 'f.md': '# f\n' });
  writeFileSync(join(home, 'add-folder.txt'), `${fresh}\n`);
  await menu('New Workspace…');
  await sheet.getByRole('button', { name: 'Change…' }).click();
  await picker.locator('.folder-item').last().click();
  await expect(sheet.locator('.nws-folder')).toHaveText('fresh');
  await win.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(await win.evaluate((x) => (window as unknown as Win).atelier.folders.remove(x), fresh)).toMatchObject({ ok: true });
  await showFiles();
});

test('New Terminal in Folder… starts in an extra folder\'s root; Save As saves into an extra folder\'s folder', async () => {
  await win.getByRole('button', { name: /^Sessions/ }).first().click();
  await menu('New Terminal in Folder…');
  const sheet = win.getByRole('dialog', { name: 'New terminal in folder' });
  const list = sheet.getByRole('listbox');
  const root = list.getByRole('option').filter({ has: win.locator('.folder-label', { hasText: /^other$/ }) });
  await expect(root).toHaveCount(1, { timeout: 15000 });
  await expect(root).toHaveClass(/is-group/);
  await root.click();
  await expect(win.locator('.term-row .cwd-chip.is-folder', { hasText: /^other$/ })).toHaveCount(1, { timeout: 15000 });

  // Save As of an untitled tab: a folder of an extra folder, its chip in the field's bar, the file lands there.
  await menu('New File');
  const editor = win.locator('.file-view:visible .cm-content');
  await expect(editor).toBeVisible();
  await editor.click();
  await win.keyboard.type('saved in n8n');
  await expect(editor).toContainText('saved in n8n');
  await menu('Save');
  const save = win.locator('.save-as-sheet');
  await save.getByRole('option').filter({ has: win.locator('.folder-label', { hasText: /^workflows\/$/ }) }).click();
  await expect(save.locator('.palette-search .wf-chip')).toHaveText('n8n');
  await save.locator('input').pressSequentially('from-save-as.md');
  await expect(save.locator('input')).toHaveValue('workflows/from-save-as.md');
  await save.locator('input').press('Enter');
  await expect.poll(() => { try { return readFileSync(join(n8n, 'workflows', 'from-save-as.md'), 'utf8'); } catch { return null; } }).toBe('saved in n8n');
  await showFiles();
});

test('section heads at 240 px: nothing overlaps, wraps or spills', async () => {
  await win.evaluate(() => (document.querySelector('.body') as HTMLElement).style.setProperty('--sidebar-w', '240px'));
  const heads = files().locator('.fs-head');
  await expect(heads).toHaveCount(4);
  const bad = await heads.evaluateAll((els) => els.flatMap((h) => {
    const box = h.getBoundingClientRect();
    const out: string[] = [];
    if (box.height > 30) out.push(`${h.textContent}: wraps (${box.height}px)`);
    const kids = [...h.querySelectorAll<HTMLElement>('.fs-fold, .fs-swatch, .fs-name, .fs-path, .fs-missing, .fs-more')].filter((k) => k.getClientRects().length);
    for (const k of kids) {
      const r = k.getBoundingClientRect();
      if (r.left < box.left - 0.5 || r.right > box.right + 0.5) out.push(`${h.textContent}: ${k.className} spills`);
    }
    for (let i = 1; i < kids.length; i++) {
      const a = kids[i - 1]!.getBoundingClientRect(), b = kids[i]!.getBoundingClientRect();
      if (!kids[i - 1]!.contains(kids[i]!) && !kids[i]!.contains(kids[i - 1]!) && a.right > b.left + 0.5 && a.top < b.bottom && b.top < a.bottom && a.left < b.left) out.push(`${h.textContent}: ${kids[i - 1]!.className} overlaps ${kids[i]!.className}`);
    }
    return out;
  }));
  expect(bad).toEqual([]);
  await look(files(), 'test-results/folders-files-240.png', { settle: 200 });
  await win.evaluate(() => (document.querySelector('.body') as HTMLElement).style.removeProperty('--sidebar-w'));
});

test('removing a folder in use asks: Cancel changes nothing; Stop and Remove stops what works there, closes its files and sends its workspace back to the window\'s folder', async () => {
  // n8n holds the Flows workspace, two terminals (the n8n shell, Flows' own) and the file Save As wrote: in use.
  await win.getByRole('button', { name: /^Sessions/ }).first().click();
  const flows = win.locator('.ws-group').filter({ has: win.locator('.ws-head', { hasText: 'Flows' }) });
  await expect(flows.locator('.ws-head .ws-folder.is-extra')).toHaveText('workflows');
  const inN8n = win.locator('.term-row .cwd-chip.is-folder', { hasText: /^n8n/ });
  await expect(inN8n).toHaveCount(2);
  await expect(win.getByRole('tab', { name: /^from-save-as\.md/ })).toHaveCount(1);
  await showFiles();
  const sheet = win.getByRole('dialog', { name: 'Remove “n8n” from this window?' });
  const ask = async () => {
    await section('n8n').getByRole('button', { name: 'Actions for n8n' }).click();
    await win.getByRole('menuitem', { name: 'Remove Folder from Window…' }).click();
    await expect(sheet).toBeVisible();
  };
  await ask();
  await expect(sheet).toContainText('Flows');
  await expect(sheet).toContainText('n8n shell');
  await expect(sheet).toContainText('from-save-as.md');
  // Moving what uses it comes with moves between windows: there, not yet usable.
  const move = sheet.getByRole('button', { name: 'Move to Its Own Window' });
  await expect(move).toBeDisabled();
  await expect(move).toHaveAttribute('data-tip', /.+/);
  await look(sheet, 'test-results/folders-remove-in-use.png', { settle: 200 });
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(section('n8n')).toBeVisible();
  await ask();
  await win.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(section('n8n')).toBeVisible();

  await ask();
  await sheet.getByRole('button', { name: 'Stop and Remove' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(section('n8n')).toHaveCount(0, { timeout: 15000 });
  await expect(win.locator('.toast')).toContainText('Removed “n8n” from this window');
  await expect(win.locator('.toast .toast-action', { hasText: 'Undo' })).toHaveCount(0);
  await expect(win.getByRole('tab', { name: /^from-save-as\.md/ })).toHaveCount(0);
  await win.getByRole('button', { name: /^Sessions/ }).first().click();
  await expect(inN8n).toHaveCount(0, { timeout: 15000 });
  await expect(flows.locator('.ws-head')).toBeVisible();
  await expect(flows.locator('.ws-head .ws-folder')).toHaveCount(0);
  // Another folder's terminal kept running.
  await expect(win.locator('.term-row .cwd-chip.is-folder', { hasText: /^other$/ })).toHaveCount(1);
});
