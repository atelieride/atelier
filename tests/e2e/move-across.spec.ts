// Moving a Claude session, a workspace or an activity to another project's window: by Move to Window ›, by dragging a
// workspace's head over the other window. The target asks first (what comes, the folder it adds); Move moves it, still
// running; Move Back undoes it and takes the folder out again; a refused move leaves both windows as they were. The
// test cursor (ATELIER_TEST_CURSOR) stands for the real one, never moved.
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems, NO_PROBLEMS } from './layout';
import { look } from './shots';

const SHOTS = 'test-results';

async function launch() {
  const alpha = mkdtempSync(join(tmpdir(), 'atl-prj-alpha-'));
  const beta = mkdtempSync(join(tmpdir(), 'atl-prj-beta-'));
  mkdirSync(join(alpha, 'n8n'));
  writeFileSync(join(alpha, 'n8n', 'flow.json'), '{}\n');
  writeFileSync(join(beta, 'readme.md'), 'Beta\n');
  const e = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'), ATELIER_TEST_CURSOR: '1' });
  e.env.ATELIER_TEST_ADD_FOLDER = join(e.home, 'add-folder.txt');
  writeFileSync(join(e.home, 'ui-state.json'), JSON.stringify({ openProjects: [alpha, beta], recent: [alpha, beta], quitInfoShown: true }));
  const app = await electron.launch({ args: ['out/main/index.js'], env: e.env });
  await expect.poll(() => app.windows().length).toBe(2);
  const pages: Record<string, Page> = {};
  for (const page of app.windows()) {
    await expect(page.locator('.header')).toBeVisible({ timeout: 15000 });
    const text = await page.locator('.header').innerText();
    const root = [alpha, beta].find((r) => text.includes(basename(r)));
    if (root) pages[root] = page;
  }
  const a = pages[alpha]!;
  const b = pages[beta]!;
  // Side by side, apart (alpha left, beta right): the point over beta is never over alpha.
  await (await app.browserWindow(a)).evaluate((w) => w.setBounds({ x: 0, y: 40, width: 1000, height: 700 }));
  await (await app.browserWindow(b)).evaluate((w) => w.setBounds({ x: 1100, y: 40, width: 1000, height: 700 }));
  return { app, a, b, alpha, beta, home: e.home };
}

async function stop(app: ElectronApplication, home: string) {
  await app.evaluate(() => { process.env.ATELIER_TEST_UNSAVED_ANSWER = 'discard'; }).catch(() => {});
  await app.close().catch(() => {});
  try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

/** An app menu item, clicked for that page's window (synthetic keys don't go through NSMenu). */
async function menuIn(app: ElectronApplication, page: Page, label: string) {
  const target = await app.browserWindow(page);
  await target.evaluate((w) => { (globalThis as { __menuTarget?: unknown }).__menuTarget = w; });
  await app.evaluate(({ Menu }, l) => {
    const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const it of items) { if (it.label === l && it.visible) return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
      return undefined;
    };
    walk(Menu.getApplicationMenu()!.items)!.click(undefined, (globalThis as { __menuTarget?: Electron.BrowserWindow }).__menuTarget);
  }, label);
}

const setCursor = (app: ElectronApplication, x: number, y: number) => app.evaluate((_, p) => { (globalThis as { __atelierTestCursor?: { x: number; y: number } }).__atelierTestCursor = p; }, { x, y });
const group = (win: Page, name: string) => win.locator('.ws-group', { has: win.locator('.ws-name', { hasText: new RegExp(`^${name}$`) }) });
const act = (win: Page, name: string) => win.locator('.wsa-group', { has: win.locator('.wsa-name', { hasText: new RegExp(`^${name}$`) }) });
const still = (win: Page) => win.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; } .xterm-cursor-layer { display: none !important; }' });
const sections = (win: Page) => win.locator('.files-section').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));

async function showFiles(page: Page) {
  const files = page.getByRole('button', { name: /^Files/ });
  if ((await files.getAttribute('aria-pressed')) !== 'true') await files.click();
}
async function showSessions(page: Page) {
  const s = page.getByRole('button', { name: /^Sessions/ });
  if ((await s.getAttribute('aria-pressed')) !== 'true') await s.click();
}

/** A Claude session named `name`, from New (in the workspace in front), once it has started. */
async function newSession(page: Page, name: string): Promise<string> {
  await page.locator('.btn-new').click();
  await page.getByRole('menuitem', { name: 'Claude Session' }).click();
  await page.getByPlaceholder('Session name (optional)').fill(name);
  await page.keyboard.press('Enter');
  await showSessions(page);
  const row = page.locator('.session-row', { hasText: name });
  await expect(row).toBeVisible({ timeout: 15000 });
  await expect.poll(() => row.getAttribute('class'), { timeout: 15000 }).not.toMatch(/is-starting/);
  return (await row.getAttribute('data-term-row'))!;
}

/** Workspaces on, then File › New Workspace… "n8n" in the folder n8n/, starting with a terminal. */
async function n8nWorkspace(app: ElectronApplication, page: Page) {
  await menuIn(app, page, 'Toggle Workspaces for This Project');
  await expect(page.locator('.ws-group.is-active')).toContainText('Workspace 1');
  await menuIn(app, page, 'New Workspace…');
  const sheet = page.getByRole('dialog', { name: 'New Workspace' });
  await sheet.getByRole('radio', { name: 'Terminal' }).click();
  await sheet.getByRole('button', { name: 'Change…' }).click();
  await sheet.getByRole('listbox', { name: 'Folder' }).getByRole('option', { name: /n8n\// }).click();
  await sheet.locator('.nws-input').first().fill('n8n');
  await sheet.locator('.nws-input').first().press('Enter');
  await expect(group(page, 'n8n')).toHaveClass(/is-active/);
  await expect(page.locator('.tab-strip .tab')).toHaveCount(1, { timeout: 10000 });
}

/** Adds `dir` to the window as Add Folder to Window… does, its open panel answered by the test's file. */
async function addFolder(page: Page, home: string, dir: string) {
  writeFileSync(join(home, 'add-folder.txt'), `${dir}\n`);
  expect(await page.evaluate(() => (window as unknown as { atelier: { folders: { add(): Promise<unknown> } } }).atelier.folders.add())).toMatchObject({ ok: true });
}

/** Files › the folder's section › Remove Folder from Window…: the sheet asking about what uses it. */
async function removeFolder(page: Page, name: string): Promise<Locator> {
  await showFiles(page);
  await page.locator(`.files-section[aria-label="${name}"]`).getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Remove Folder from Window…' }).click();
  const sheet = page.getByRole('dialog', { name: `Remove “${name}” from this window?` });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Right-click `target` › Move to Window › `to`. */
async function moveByMenu(page: Page, target: Locator, to: string) {
  await target.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to Window' }).click();
  await page.getByRole('menuitem', { name: to }).click();
}

test('a Claude session by Move to Window: the other window asks, adds the folder it works in, and it keeps running there', async () => {
  const t = await launch();
  const { app, a, b } = t;
  try {
    const id = await newSession(a, 'Mover');
    await moveByMenu(a, a.locator('.tab', { hasText: 'Mover' }), basename(t.beta));
    const sheet = b.getByRole('dialog', { name: 'Move “Mover” to this window?' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(`From ${basename(t.alpha)}`);
    await expect(sheet).toContainText('1 Claude session: it keeps running, nothing restarts');
    await expect(sheet).toContainText(`Adds the folder ${basename(t.alpha)}`);
    // Nothing moved yet; this window can't start another move meanwhile.
    await expect(a.locator(`[data-term-row="${id}"]`)).toBeVisible();
    await sheet.getByRole('button', { name: 'Move' }).click();
    await expect(sheet).toHaveCount(0);
    // The same terminal, here now, still a session (nothing restarted); gone from alpha.
    await showSessions(b);
    await expect(b.locator(`[data-term-row="${id}"]`)).toBeVisible({ timeout: 10000 });
    await expect(b.locator(`[data-term-row="${id}"]`)).not.toHaveClass(/is-starting/);
    await expect(a.locator(`[data-term-row="${id}"]`)).toHaveCount(0);
    await expect(b.locator('.toast')).toContainText(`Moved “Mover” here from ${basename(t.alpha)}`);
    await showFiles(b);
    await expect.poll(() => sections(b)).toEqual([basename(t.beta), basename(t.alpha)]);

    // A pinned session's tab torn off and released over beta, which holds its folder now: it moves with no question,
    // still pinned.
    const other = await newSession(a, 'Dragged');
    await a.locator(`[data-term-row="${other}"]`).click({ button: 'right' });
    await a.getByRole('menuitem', { name: 'Pin', exact: true }).click();
    await expect(a.locator(`[data-term-row="${other}"] .row-pin`)).toHaveAttribute('aria-pressed', 'true');
    const ac = await (await app.browserWindow(a)).evaluate((w) => w.getContentBounds());
    const bc = await (await app.browserWindow(b)).evaluate((w) => w.getContentBounds());
    const body = (await b.locator('.workspace-body').boundingBox())!;
    const tab = (await a.locator('.tab', { hasText: 'Dragged' }).boundingBox())!;
    await setCursor(app, ac.x + tab.x + tab.width / 2, ac.y + tab.y + tab.height / 2);
    await a.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2);
    await a.mouse.down();
    await a.mouse.move(tab.x + tab.width / 2 + 12, tab.y + tab.height / 2, { steps: 3 });
    await expect(a.locator('.tab-drag-chip')).toHaveCount(1);
    const over = { x: bc.x + Math.round(body.x + body.width / 2), y: bc.y + Math.round(body.y + body.height / 2) };
    await setCursor(app, over.x, over.y);
    await a.mouse.move(over.x - ac.x, over.y - ac.y, { steps: 2 });
    await expect(b.locator('.pane-drop')).toContainText('Move here');
    await a.mouse.up();
    await showSessions(b);
    await expect(b.locator(`[data-term-row="${other}"]`)).toBeVisible({ timeout: 10000 });
    await expect(b.locator(`[data-term-row="${other}"] .row-pin`)).toHaveAttribute('aria-pressed', 'true');
    await expect(a.locator(`[data-term-row="${other}"]`)).toHaveCount(0);
    await expect(b.getByRole('dialog')).toHaveCount(0);
    // No pop-out opened for it.
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isFocusable() && w.getMinimumSize()[0] === 480).length)).toBe(0);
  } finally {
    await stop(app, t.home);
  }
});

test('a workspace dragged over the other window: "Move here", the question, then it lands last with its activity, shown; Move Back undoes it all', async () => {
  const t = await launch();
  const { app, a, b } = t;
  try {
    await n8nWorkspace(app, a);
    await menuIn(app, a, 'Activities Inside Workspaces');
    await group(a, 'n8n').locator('.ws-head').hover();
    await group(a, 'n8n').locator('.ws-plus').click();
    await a.getByRole('menuitem', { name: 'New Activity…' }).click();
    const input = a.locator('.wsa-head .rename-input');
    await input.fill('Fixes');
    await input.press('Enter');
    await expect(act(a, 'Fixes')).toBeVisible();

    // Drag n8n's head: over beta, beta lights up "Move here"; released there, beta asks.
    const head = group(a, 'n8n').locator('.ws-head');
    const dt = await a.evaluateHandle(() => new DataTransfer());
    await head.dispatchEvent('dragstart', { dataTransfer: dt });
    const bc = await (await app.browserWindow(b)).evaluate((w) => w.getContentBounds());
    const body = (await b.locator('.workspace-body').boundingBox())!;
    await setCursor(app, bc.x + Math.round(body.x + body.width / 2), bc.y + Math.round(body.y + body.height / 2));
    await expect(b.locator('.pane-drop')).toContainText('Move here');
    await still(b);
    await look(b, `${SHOTS}/move-across-hint.png`);
    await head.dispatchEvent('dragend', { dataTransfer: dt });
    await expect(b.locator('.pane-drop')).toHaveCount(0);
    const sheet = b.getByRole('dialog', { name: 'Move “n8n” to this window?' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('Turns on workspaces in this window');
    await expect(sheet).toContainText('Adds the folder n8n');
    await look(b, `${SHOTS}/move-across-sheet.png`);
    await sheet.getByRole('button', { name: 'Move' }).click();

    // Beta: workspaces on, "Workspace 1" with its own tabs, then n8n with Fixes, in front. Alpha: n8n gone.
    await showSessions(b);
    await expect(group(b, 'n8n')).toHaveClass(/is-active/, { timeout: 10000 });
    await expect(b.locator('.ws-group .ws-name')).toHaveText(['Workspace 1', 'n8n']);
    await expect(act(b, 'Fixes')).toBeVisible();
    await expect(b.locator('.tab-strip .tab')).toHaveCount(1);
    await expect(group(a, 'n8n')).toHaveCount(0);
    await expect(a.locator('.ws-group .ws-name')).toHaveText(['Workspace 1']);
    await showFiles(b);
    await expect.poll(() => sections(b)).toEqual([basename(t.beta), 'n8n']);

    // Move Back: alpha has it again (last), beta drops it and the folder it added.
    await b.locator('.toast').getByRole('button', { name: 'Move Back' }).click();
    await showSessions(a);
    await expect(a.locator('.ws-group .ws-name')).toHaveText(['Workspace 1', 'n8n'], { timeout: 10000 });
    await expect(act(a, 'Fixes')).toBeVisible();
    await showSessions(b);
    await expect(b.locator('.ws-group .ws-name')).toHaveText(['Workspace 1']);
    await showFiles(b);
    await expect.poll(() => sections(b)).toEqual([]);
  } finally {
    await stop(app, t.home);
  }
});

test('refused: a session in the workspace works outside the folder the move adds — nothing moves, a toast says why', async () => {
  const t = await launch();
  const { app, a, b } = t;
  try {
    await n8nWorkspace(app, a);
    // A session started in Workspace 1 (in the project's folder), then put in n8n.
    await group(a, 'Workspace 1').locator('.ws-name-btn').click();
    const id = await newSession(a, 'Elsewhere');
    await a.locator('.tab', { hasText: 'Elsewhere' }).click({ button: 'right' });
    await a.getByRole('menuitem', { name: /Move to Workspace/ }).hover();
    await a.getByRole('menuitem', { name: 'n8n' }).click();
    await expect(group(a, 'n8n').locator(`[data-term-row="${id}"]`)).toBeVisible();
    await moveByMenu(a, group(a, 'n8n').locator('.ws-head'), basename(t.beta));
    // (After the toast the move to n8n left, which keeps its 8 s.)
    await expect(a.locator('.toast')).toContainText(`“Elsewhere” works in ${basename(t.alpha)}, which that window doesn’t have.`, { timeout: 12000 });
    await expect(b.getByRole('dialog')).toHaveCount(0);
    await expect(a.locator('.ws-group .ws-name')).toHaveText(['Workspace 1', 'n8n']);
    await expect(b.locator('.ws-group')).toHaveCount(0);
    await showFiles(b);
    await expect.poll(() => sections(b)).toEqual([]);
  } finally {
    await stop(app, t.home);
  }
});

test('at the narrowest window: the question fits, nothing overlaps, wraps or is cut', async () => {
  const t = await launch();
  const { app, a, b } = t;
  try {
    await n8nWorkspace(app, a);
    await (await app.browserWindow(b)).evaluate((w) => { const [mw, mh] = w.getMinimumSize(); w.setBounds({ x: 1100, y: 40, width: mw || 480, height: Math.max(mh, 520) }); });
    await moveByMenu(a, group(a, 'n8n').locator('.ws-head'), basename(t.beta));
    const sheet = b.getByRole('dialog', { name: 'Move “n8n” to this window?' });
    await expect(sheet).toBeVisible();
    await still(b);
    expect(await layoutProblems(sheet, ['.fd-title', '.ms-line', '.fd-actions .btn-ghost', '.fd-actions .btn-primary'])).toEqual(NO_PROBLEMS);
    await look(b, `${SHOTS}/move-across-sheet-narrow.png`);
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(a.locator('.ws-group .ws-name')).toHaveText(['Workspace 1', 'n8n']);
  } finally {
    await stop(app, t.home);
  }
});

test('removing a folder in use, Move to Its Own Window: the folder opens in a window of its own with its workspace and session, still running; it leaves this window', async () => {
  const t = await launch();
  const { app, b } = t;
  const gamma = realpathSync(mkdtempSync(join(tmpdir(), 'atl-prj-gamma-')));
  const name = basename(gamma);
  try {
    await addFolder(b, t.home, gamma);
    await menuIn(app, b, 'Toggle Workspaces for This Project');
    await menuIn(app, b, 'New Workspace…');
    const ns = b.getByRole('dialog', { name: 'New Workspace' });
    await ns.getByRole('radio', { name: 'Claude session' }).click();
    await ns.getByRole('button', { name: 'Change…' }).click();
    await ns.getByRole('listbox', { name: 'Folder' }).getByRole('option', { name: new RegExp(name) }).first().click();
    await ns.locator('.nws-input').first().fill('Gamma');
    await ns.locator('.nws-input').first().press('Enter');
    // Its first session, named as New Session names one.
    await b.getByPlaceholder('Session name (optional)').fill('Gamma work');
    await b.keyboard.press('Enter');
    await showSessions(b);
    const row = group(b, 'Gamma').locator('.session-row');
    await expect(row).toHaveCount(1, { timeout: 15000 });
    await expect.poll(() => row.getAttribute('class'), { timeout: 15000 }).not.toMatch(/is-starting/);
    const id = (await row.getAttribute('data-term-row'))!;

    const sheet = await removeFolder(b, name);
    // No open window holds it: its own window, the button the keyboard is on.
    const move = sheet.getByRole('button', { name: 'Move to Its Own Window' });
    await expect(move).toBeFocused();
    await still(b);
    await look(sheet, `${SHOTS}/remove-folder-move-own.png`);
    await move.click();
    await expect(sheet).toHaveCount(0, { timeout: 15000 });
    await expect.poll(() => app.windows().length, { timeout: 15000 }).toBe(3);
    const g = app.windows().find((p) => p !== t.a && p !== b)!;
    await expect(g.locator('.header')).toContainText(name, { timeout: 15000 });
    await showSessions(g);
    // The same terminal, a session still (nothing restarted), in its workspace (workspaces on there for it).
    await expect(group(g, 'Gamma').locator(`[data-term-row="${id}"]`)).toBeVisible({ timeout: 15000 });
    await expect(g.locator(`[data-term-row="${id}"]`)).not.toHaveClass(/is-starting/);
    await expect(b.locator(`[data-term-row="${id}"]`)).toHaveCount(0);
    await expect(group(b, 'Gamma')).toHaveCount(0);
    await expect(b.locator('.toast')).toContainText(`Moved what used “${name}” to its own window`);
    await showFiles(b);
    await expect.poll(() => sections(b)).toEqual([]);
  } finally {
    await stop(app, t.home);
  }
});

test('removing a folder another open window holds: Move to “that window” names it, fits at the narrowest window, and takes its open file there', async () => {
  const t = await launch();
  const { app, a, b } = t;
  try {
    await addFolder(b, t.home, realpathSync(join(t.alpha, 'n8n')));
    await showFiles(b);
    const section = b.locator('.files-section[aria-label="n8n"]');
    await section.locator('.tree-row', { hasText: 'flow.json' }).dblclick();
    await expect(b.getByRole('tab', { name: /^flow\.json/ })).toHaveCount(1);
    await (await app.browserWindow(b)).evaluate((w) => { const [mw, mh] = w.getMinimumSize(); w.setBounds({ x: 1100, y: 40, width: mw || 480, height: Math.max(mh, 520) }); });
    const sheet = await removeFolder(b, 'n8n');
    const move = sheet.getByRole('button', { name: `Move to “${basename(t.alpha)}”` });
    await expect(move).toBeFocused();
    await still(b);
    expect(await layoutProblems(sheet, ['.fd-title', '.rf-use', '.rf-move', '.rf-cancel', '.fd-actions .btn-danger'])).toEqual(NO_PROBLEMS);
    await look(b, `${SHOTS}/remove-folder-move-named.png`);
    await move.click();
    await expect(sheet).toHaveCount(0, { timeout: 15000 });
    await expect(a.getByRole('tab', { name: /^flow\.json/ })).toHaveCount(1, { timeout: 15000 });
    await expect(b.getByRole('tab', { name: /^flow\.json/ })).toHaveCount(0);
    await expect(b.locator('.toast')).toContainText(`Moved what used “n8n” to “${basename(t.alpha)}”`);
    await expect.poll(() => sections(b)).toEqual([]);
    expect(app.windows()).toHaveLength(2);
  } finally {
    await stop(app, t.home);
  }
});
