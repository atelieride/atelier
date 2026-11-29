import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems, NO_PROBLEMS, rested } from './layout';
import { gitWritesProject, launchGitApp } from './git-writes-fixture';
import { look } from './shots';

// Two side containers: the Sidebar (beside the activity bar) and the Second sidebar (opposite it), between which the
// views move. With the default arrangement the window is drawn as it always was: Changes alone on the right, no tabs.
// With two views or more the Second sidebar has a row of tabs; Docker and the other spaces hide it, as they hide Changes.

type Box = { x: number; y: number; w: number; h: number };
type Views = { sidebar: string[]; second: string[] };

/** A repository with one committed file, `a.ts`: a clean tree, so the changed-files count starts at none. */
function gitProject(prefix = 'atl-prj-'): string {
  const project = mkdtempSync(join(tmpdir(), prefix));
  execFileSync('git', ['init', '-q', '-b', 'main', project]);
  writeFileSync(join(project, 'a.ts'), 'export const a = 1;\n');
  execFileSync('git', ['-C', project, 'add', '.']);
  execFileSync('git', ['-C', project, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'init']);
  return project;
}

async function launch(extra: Record<string, string> = {}): Promise<{ app: ElectronApplication; home: string; win: Page; project: string }> {
  const project = gitProject();
  const { env, home } = e2eEnv(extra);
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  return { app, home, win: await app.firstWindow(), project };
}

async function stop(app: ElectronApplication, home: string) {
  await app.close();
  try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

/** A menu command, as the native menu sends it (Playwright's keys never reach macOS's menu). */
const command = (app: ElectronApplication, cmd: string) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0]!.webContents.send('ev:command', c), cmd);
const settings = (win: Page, patch: Record<string, unknown>) => win.evaluate((p) => (window as unknown as { atelier: { settings: { set(p: Record<string, unknown>): Promise<unknown> } } }).atelier.settings.set(p), patch);

async function size(app: ElectronApplication, win: Page, w: number, h: number) {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0]!.setContentSize(cw!, ch!), [w, h]);
  await expect.poll(() => win.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([w, h]);
}

const boxOf = async (l: Locator): Promise<Box> => {
  const b = (await l.boundingBox())!;
  return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
};

/** The columns of the window's body, left to right as laid out. */
async function columns(win: Page) {
  return {
    bar: await boxOf(win.locator('.activity-bar')),
    sidebar: await boxOf(win.locator('.body > .sidebar')),
    work: await boxOf(win.locator('.body > .workspace')),
    second: await boxOf(win.locator('.body > .second-sidebar'))
  };
}

/** An edge dragged `dx` px sideways and let go. */
async function drag(win: Page, edge: Locator, dx: number) {
  const b = (await edge.boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await win.mouse.move(x, y);
  await win.mouse.down();
  await win.mouse.move(x + dx / 2, y);
  await win.mouse.move(x + dx, y);
  await win.mouse.up();
}

// The window as drawn before there were two containers (activity bar, sessions sidebar, work area, Changes), measured
// on that build: the same boxes, to the pixel, with the default arrangement.
const TODAY_1280x800 = {
  bar: { x: 0, y: 46, w: 50, h: 728 }, sidebar: { x: 50, y: 46, w: 264, h: 728 },
  work: { x: 314, y: 46, w: 662, h: 728 }, second: { x: 976, y: 46, w: 304, h: 728 }
};
const TODAY_960x700 = {
  bar: { x: 0, y: 46, w: 50, h: 628 }, sidebar: { x: 50, y: 46, w: 264, h: 628 },
  work: { x: 314, y: 46, w: 342, h: 628 }, second: { x: 656, y: 46, w: 304, h: 628 }
};
// Both panels saved at their widest in the smallest window: the right panel gives way first, down to 240 px, then the
// sidebar; the work area keeps 240 px.
const TODAY_SQUEEZED = {
  bar: { x: 0, y: 46, w: 50, h: 628 }, sidebar: { x: 50, y: 46, w: 430, h: 628 },
  work: { x: 480, y: 46, w: 240, h: 628 }, second: { x: 720, y: 46, w: 240, h: 628 }
};

const SCM_BESIDE: Views = { sidebar: ['sessions', 'files', 'search', 'services'], second: ['changes', 'scm'] };
const tabsOf = (win: Page) => win.locator('.second-sidebar .dock-tabs [role="tab"]');

test('default arrangement draws today\'s layout', async () => {
  const { app, home, win } = await launch();
  try {
    const second = win.locator('.body > .second-sidebar');
    await size(app, win, 1280, 800);
    await expect(second).toBeVisible();
    // Changes alone: its own root, its own head, no tab row; the Sidebar on Sessions, as always.
    await expect(second.locator(':scope > aside.changes')).toHaveCount(1);
    await expect(second.locator('.changes-head')).toBeVisible();
    await expect(second.locator('.dock-tabs')).toHaveCount(0);
    await expect(second).toHaveAttribute('data-dock', 'second');
    await expect(win.locator('.body > aside.sidebar.is-sessions')).toHaveAttribute('data-view', 'sessions');
    // Today's landmarks: the sidebar and Changes, the container around Changes none of its own.
    await expect(win.getByRole('complementary')).toHaveCount(2);
    await expect(win.getByRole('complementary', { name: 'Changes' })).toHaveCount(1);
    await expect(win.getByRole('complementary', { name: 'Second sidebar' })).toHaveCount(0);
    await rested(win);
    expect(await columns(win)).toEqual(TODAY_1280x800);
    await look(win, 'test-results/side-views-default.png', { animations: 'disabled' });

    await size(app, win, 960, 700);
    await expect.poll(() => columns(win)).toEqual(TODAY_960x700);

    // Both panels at their widest in the smallest window: the same give-way order, the edges say what is drawn.
    await win.evaluate(() => localStorage.setItem('atelier.panels', JSON.stringify({ sidebar: 480, changes: 560 })));
    await win.reload();
    await expect(second).toBeVisible({ timeout: 10000 });
    await expect.poll(() => columns(win)).toEqual(TODAY_SQUEEZED);
    const sideEdge = win.getByRole('separator', { name: 'Resize sessions bar' });
    const secondEdge = win.getByRole('separator', { name: 'Resize Changes' });
    await expect(sideEdge).toHaveAttribute('aria-valuenow', '430');
    await expect(secondEdge).toHaveAttribute('aria-valuenow', '240');

    // The edges' limits, dragged well past each end: the sidebar 200–480, the Second sidebar 240–560.
    await win.evaluate(() => localStorage.removeItem('atelier.panels'));
    await win.reload();
    await expect(second).toBeVisible({ timeout: 10000 });
    await size(app, win, 1600, 1000);
    await expect(secondEdge).toHaveAttribute('aria-valuenow', '304');
    await drag(win, sideEdge, 600);
    await expect(sideEdge).toHaveAttribute('aria-valuenow', '480');
    await drag(win, sideEdge, -400);
    await expect(sideEdge).toHaveAttribute('aria-valuenow', '200');
    await drag(win, secondEdge, -600);
    await expect(secondEdge).toHaveAttribute('aria-valuenow', '560');
    await expect.poll(async () => (await boxOf(second)).w).toBe(560);
    await drag(win, secondEdge, 400);
    await expect(secondEdge).toHaveAttribute('aria-valuenow', '240');
    await expect.poll(async () => (await boxOf(second)).w).toBe(240);
  } finally {
    await stop(app, home);
  }
});

test('Source Control as a second tab next to Changes', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: SCM_BESIDE });
    const tabs = tabsOf(win);
    await expect(tabs).toHaveText([/^Changes\d*$/, 'Source Control']);
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveAttribute('role', 'tablist');
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'false');
    await expect(win.locator('.second-sidebar > aside.changes')).toBeVisible();

    await tabs.nth(1).click();
    await expect(win.locator('.second-sidebar > aside.sidebar.is-scm')).toHaveAttribute('data-view', 'scm');
    await expect(win.locator('.second-sidebar > aside.changes')).toHaveCount(0);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(win.locator('.body > .sidebar.is-sessions')).toBeVisible();
    // The tab in front clicked again: nothing changes, the Second sidebar stays.
    await tabs.nth(1).click();
    await expect(win.locator('.second-sidebar > .sidebar.is-scm')).toBeVisible();
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');

    // One Tab stop, the tab in front; ←/→ wrap, Home and End go to the ends, each picking its view.
    await expect(tabs.nth(1)).toHaveAttribute('tabindex', '0');
    await expect(tabs.nth(0)).toHaveAttribute('tabindex', '-1');
    await tabs.nth(1).focus();
    await win.keyboard.press('ArrowLeft');
    await expect(tabs.nth(0)).toBeFocused();
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(win.locator('.second-sidebar > aside.changes')).toBeVisible();
    await win.keyboard.press('ArrowLeft');
    await expect(tabs.nth(1)).toBeFocused();
    await expect(win.locator('.second-sidebar > .sidebar.is-scm')).toBeVisible();
    await win.keyboard.press('Home');
    await expect(tabs.nth(0)).toBeFocused();
    await win.keyboard.press('End');
    await expect(tabs.nth(1)).toBeFocused();
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await rested(win);
    await look(win, 'test-results/side-views-scm-tab.png', { animations: 'disabled' });
  } finally {
    await stop(app, home);
  }
});

test('Sessions in the Second sidebar', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: { sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'sessions'] } });
    // The Sidebar's view went to the other container: the Sidebar shows its first view.
    await expect(win.locator('.body > aside.sidebar.is-files')).toHaveAttribute('data-view', 'files');
    await win.getByRole('button', { name: 'Open a terminal' }).click();
    await command(app, 'view-sessions');
    await expect(win.locator('.second-sidebar .sidebar.is-sessions [data-term-row]').first()).toBeVisible({ timeout: 10000 });
    await expect(tabsOf(win)).toHaveText([/^Changes\d*$/, 'Sessions']);
    await expect(tabsOf(win).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(win.locator('.body > .sidebar.is-files')).toBeVisible();
    await expect(win.locator('.body > .sidebar.is-sessions')).toHaveCount(0);
    await rested(win);
    await look(win, 'test-results/side-views-sessions-second.png', { animations: 'disabled' });
  } finally {
    await stop(app, home);
  }
});

test('Changes in the Sidebar', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'scm', 'changes'], second: [] } });
    // Nothing left to draw on the right: no Second sidebar, no edge; the work area reaches the window's edge.
    await expect(win.locator('.second-sidebar')).toHaveCount(0);
    await expect(win.getByRole('separator', { name: 'Resize Changes' })).toHaveCount(0);
    await expect.poll(async () => { const w = await boxOf(win.locator('.body > .workspace')); return w.x + w.w; }).toBe(1280);

    await command(app, 'toggle-changes');
    const changes = win.locator('.body > aside.sidebar.is-changes > aside.changes');
    await expect(changes).toBeVisible();
    await expect(win.locator('.body > .sidebar.is-changes')).toHaveAttribute('data-view', 'changes');
    // One landmark, Changes' own: the Sidebar's element around it has none.
    await expect(win.getByRole('complementary')).toHaveCount(1);
    await expect(win.getByRole('complementary', { name: 'Changes' })).toHaveCount(1);
    // At the Sidebar's width, with the Sidebar's own edge.
    expect((await boxOf(win.locator('.body > .sidebar'))).w).toBe(264);
    await expect(win.getByRole('separator', { name: 'Resize sessions bar' })).toHaveCount(1);
    await rested(win);
    await look(win, 'test-results/side-views-changes-sidebar.png', { animations: 'disabled' });
  } finally {
    await stop(app, home);
  }
});

test('Docker hides the Second sidebar; Sessions brings it back with the same tab in front', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: SCM_BESIDE });
    await tabsOf(win).nth(1).click();
    await expect(win.locator('.second-sidebar > .sidebar.is-scm')).toBeVisible();
    await command(app, 'view-docker');
    await expect(win.locator('.body > .sidebar.is-docker')).toBeVisible();
    await expect(win.locator('.second-sidebar')).toHaveCount(0);
    await expect(win.getByRole('separator', { name: 'Resize second sidebar' })).toHaveCount(0);
    await command(app, 'view-sessions');
    await expect(win.locator('.second-sidebar > .sidebar.is-scm')).toBeVisible();
    await expect(tabsOf(win).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(win.getByRole('separator', { name: 'Resize second sidebar' })).toHaveCount(1);

    // A toast in Docker sits at the window's edge: no Second sidebar on screen to make way for.
    await command(app, 'view-docker');
    await expect(win.locator('.second-sidebar')).toHaveCount(0);
    await command(app, 'reset-sidebar-layout');
    const toast = win.locator('.toast');
    await expect(toast).toContainText('Sidebar layout reset');
    await expect.poll(async () => { const b = await boxOf(toast); return 1280 - (b.x + b.w); }).toBe(16);
  } finally {
    await stop(app, home);
  }
});

test('Find in Files\' tab: a click puts the caret in its field, the arrows stay in the tab row', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'services', 'scm'], second: ['changes', 'search'] } });
    await expect(tabsOf(win)).toHaveCount(2);
    const field = win.getByRole('textbox', { name: 'Search files' });
    // The arrows pick it in front and leave the keyboard on its tab.
    await tabsOf(win).nth(0).focus();
    await win.keyboard.press('ArrowRight');
    await expect(win.locator('.second-sidebar > aside.sidebar.is-search')).toHaveAttribute('data-view', 'search');
    await expect(field).toBeVisible();
    await expect(tabsOf(win).nth(1)).toBeFocused();
    // A click on its tab, in front already or not, puts the caret in its field.
    await tabsOf(win).nth(1).click();
    await expect(field).toBeFocused();
    await tabsOf(win).nth(0).click();
    await expect(win.locator('.second-sidebar > aside.changes')).toBeVisible();
    await tabsOf(win).nth(1).click();
    await expect(field).toBeFocused();
  } finally {
    await stop(app, home);
  }
});

test('Services off while its tab is in front: Changes alone again, no tab row', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['sessions', 'files', 'search', 'scm'], second: ['changes', 'services'] } });
    await expect(tabsOf(win)).toHaveText([/^Changes\d*$/, 'Services']);
    await tabsOf(win).nth(1).click();
    await expect(win.locator('.second-sidebar > aside.sidebar.is-services')).toHaveAttribute('data-view', 'services');
    await settings(win, { showServices: false });
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    await expect(win.locator('.second-sidebar > aside.changes')).toBeVisible();
    await expect(win.locator('.second-sidebar .sidebar.is-services')).toHaveCount(0);
  } finally {
    await stop(app, home);
  }
});

test('swapped with a custom arrangement: the Second sidebar on the left, its edge drags the mirrored way', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { swapSidePanels: true, sidebarViews: SCM_BESIDE });
    await expect(win.locator('.body')).toHaveClass(/is-swapped/);
    await expect(tabsOf(win)).toHaveCount(2);
    await rested(win);
    const c = await columns(win);
    expect(c.second.x + c.second.w).toBeLessThanOrEqual(c.work.x);
    expect(c.bar.x + c.bar.w).toBe(1280);
    expect(c.sidebar.x + c.sidebar.w).toBe(c.bar.x);
    // Each container's line on its side toward the work area.
    const borders = (sel: string) => win.locator(sel).evaluate((el) => { const s = getComputedStyle(el); return [s.borderLeftWidth, s.borderRightWidth]; });
    expect(await borders('.body > .second-sidebar')).toEqual(['0px', '1px']);
    expect(await borders('.body > .sidebar')).toEqual(['1px', '0px']);
    expect(await borders('.second-sidebar > .changes')).toEqual(['0px', '0px']);

    const edge = win.getByRole('separator', { name: 'Resize second sidebar' });
    await drag(win, edge, 60);
    await expect(edge).toHaveAttribute('aria-valuenow', '364');
    await expect.poll(async () => (await boxOf(win.locator('.body > .second-sidebar'))).w).toBe(364);
    await look(win, 'test-results/side-views-swapped.png', { animations: 'disabled' });
  } finally {
    await stop(app, home);
  }
});

test('narrow window, five tabs: one line, inside the Second sidebar', async () => {
  const { app, home, win } = await launch();
  try {
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['sessions'], second: ['changes', 'files', 'search', 'services', 'scm'] } });
    await size(app, win, 960, 700);
    const edge = win.getByRole('separator', { name: 'Resize second sidebar' });
    await edge.focus();
    for (let i = 0; i < 4; i++) await win.keyboard.press('ArrowRight');
    await expect(edge).toHaveAttribute('aria-valuenow', '240');
    const row = win.locator('.second-sidebar .dock-tabs');
    const tabs = tabsOf(win);
    await expect(tabs).toHaveCount(5);
    await rested(win);
    const rowBox = (await row.boundingBox())!;
    for (const b of await tabs.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }))) {
      expect(b.x).toBeGreaterThanOrEqual(rowBox.x - 0.5);
      expect(b.x + b.w).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
      expect(b.y).toBeGreaterThanOrEqual(rowBox.y - 0.5);
      expect(b.y + b.h).toBeLessThanOrEqual(rowBox.y + rowBox.height + 0.5);
    }
    const fit = await row.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(fit.scroll).toBeLessThanOrEqual(fit.client + 1);
    // One line each, nothing over another.
    expect(await layoutProblems(row, ['[role="tab"]'])).toEqual(NO_PROBLEMS);
    await look(win, 'test-results/side-views-five-tabs.png', { animations: 'disabled' });
    await look(row, 'test-results/side-views-five-tabs-row.png', { animations: 'disabled' });
  } finally {
    await stop(app, home);
  }
});

test('below 300 px the tabs show only their icon; wider, their names; each keeps its accessible name', async () => {
  const { app, home, win } = await launch();
  try {
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['sessions'], second: ['changes', 'files', 'search', 'services', 'scm'] } });
    await size(app, win, 960, 700);
    const edge = win.getByRole('separator', { name: 'Resize second sidebar' });
    await edge.focus();
    for (let i = 0; i < 4; i++) await win.keyboard.press('ArrowRight');
    await expect(edge).toHaveAttribute('aria-valuenow', '240');
    const row = win.locator('.second-sidebar .dock-tabs');
    const tabs = tabsOf(win);
    await rested(win);
    await expect(tabs).toHaveCount(5);
    const nameWidths = () => row.locator('.dock-tab-name').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    expect((await nameWidths()).every((w) => w === 0)).toBe(true);
    expect(await layoutProblems(row, ['[role="tab"]'])).toEqual(NO_PROBLEMS);
    const fit = await row.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(fit.scroll).toBeLessThanOrEqual(fit.client + 1);
    for (const [i, name] of ['Changes', 'Files', 'Find in Files', 'Services', 'Source Control'].entries()) {
      await expect(tabs.nth(i)).toHaveAccessibleName(name);
      await expect(tabs.nth(i)).toHaveAttribute('data-tip', name);
    }
    await look(row, 'test-results/side-views-icon-tabs.png', { animations: 'disabled' });

    await size(app, win, 1280, 800);
    await win.evaluate(() => localStorage.setItem('atelier.panels', JSON.stringify({ sidebar: 264, changes: 364 })));
    await win.reload();
    await expect(tabs).toHaveCount(5, { timeout: 10000 });
    await rested(win);
    await expect.poll(async () => (await boxOf(win.locator('.body > .second-sidebar'))).w).toBe(364);
    expect((await nameWidths()).every((w) => w > 0)).toBe(true);
  } finally {
    await stop(app, home);
  }
});

test('the keyboard leaves the Second sidebar when it hides', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: SCM_BESIDE });
    await win.getByRole('button', { name: 'Open a terminal' }).click();
    await expect(win.locator('.body > .sidebar [data-term-row]').first()).toBeVisible({ timeout: 10000 });
    const tab = tabsOf(win).nth(0);
    await tab.focus();
    await expect(tab).toBeFocused();
    await command(app, 'toggle-changes');
    await expect(win.locator('.second-sidebar')).toHaveCount(0);
    await expect.poll(() => win.evaluate(() => !!document.activeElement?.closest('.workspace'))).toBe(true);
    // From its edge too.
    await command(app, 'toggle-changes');
    const edge = win.getByRole('separator', { name: 'Resize second sidebar' });
    await edge.focus();
    await expect(edge).toBeFocused();
    await command(app, 'toggle-changes');
    await expect(win.locator('.second-sidebar')).toHaveCount(0);
    await expect.poll(() => win.evaluate(() => !!document.activeElement?.closest('.workspace'))).toBe(true);
  } finally {
    await stop(app, home);
  }
});

const ACT_VIEWS = (win: Page) => win.locator('.activity-bar .act:not(.act-bottom)').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').replace(/ \(.*\)$/, '')));

test('the activity bar follows the arrangement', async () => {
  const { app, home, win, project } = await launch();
  try {
    await size(app, win, 1280, 800);
    // Default: Services is off, and Changes has no button (its panel is on the right).
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Files', 'Find in Files', 'Source Control']);

    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'changes'], second: ['scm'] } });
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Files', 'Find in Files', 'Changes']);
    const changes = win.getByRole('button', { name: /^Changes/ });
    await expect(changes.locator('.act-count')).toHaveCount(0);
    writeFileSync(join(project, 'b.ts'), 'export const b = 2;\n');
    await expect(changes.locator('.act-count')).toHaveText('1', { timeout: 15000 });
    await expect(changes).toHaveAttribute('data-kbd', '⌘⇧M');
    await changes.click();
    await expect(win.locator('.body > aside.sidebar.is-changes > aside.changes')).toBeVisible();
    await expect(changes).toHaveAttribute('aria-pressed', 'true');
    await rested(win);
    await look(win.locator('.activity-bar'), 'test-results/side-views-activity-bar.png', { animations: 'disabled' });
    await look(win, 'test-results/side-views-activity-changes.png', { animations: 'disabled' });
  } finally {
    await stop(app, home);
  }
});

test('badges follow the view', async () => {
  const { app, home, win, project } = await launch({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl') });
  try {
    await size(app, win, 1280, 800);
    await win.locator('.btn-new').click();
    await win.getByRole('menuitem', { name: 'Claude Session' }).click();
    await win.getByPlaceholder('Session name (optional)').fill('Asking');
    await win.keyboard.press('Enter');
    await expect(win.locator('[data-term-row].state-waiting')).toHaveCount(1, { timeout: 20000 });
    // In the Sidebar the dot is on the activity bar; moved to the Second sidebar it is on its tab.
    await expect(win.locator('.activity-bar .act-dot.is-waiting')).toHaveCount(1);
    await settings(win, { sidebarViews: { sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'sessions'] } });
    await expect(tabsOf(win)).toHaveText([/^Changes\d*$/, 'Sessions']);
    await expect(tabsOf(win).nth(1).locator('.act-dot.is-waiting')).toHaveCount(1);
    // The badge is in the tab's accessible name; its tip stays the plain name.
    await expect(tabsOf(win).nth(1)).toHaveAccessibleName('Sessions · 1 waiting');
    await expect(tabsOf(win).nth(1)).toHaveAttribute('data-tip', 'Sessions');
    await expect(win.locator('.activity-bar .act-dot.is-waiting')).toHaveCount(0);
    await expect(tabsOf(win).nth(0).locator('.act-dot')).toHaveCount(0);
    // Changes' tab shows the count.
    await expect(tabsOf(win).nth(0).locator('.act-count')).toHaveCount(0);
    writeFileSync(join(project, 'c.ts'), 'export const c = 3;\n');
    await expect(tabsOf(win).nth(0).locator('.act-count')).toHaveText('1', { timeout: 15000 });
    await expect(tabsOf(win).nth(0)).toHaveAccessibleName('Changes · 1 changed');
    await rested(win);
    await look(win.locator('.second-sidebar .dock-tabs'), 'test-results/side-views-badges.png', { animations: 'disabled' });
  } finally {
    await stop(app, home);
  }
});

test('the tab strip toggle', async () => {
  const { app, home, win, project } = await launch();
  try {
    await size(app, win, 1280, 800);
    const toggle = win.locator('.changes-toggle');
    // Default: Changes' own toggle, with its count, its tip and ⌘⇧M.
    writeFileSync(join(project, 'd.ts'), 'export const d = 4;\n');
    await expect(toggle.locator('span')).toHaveText('1', { timeout: 15000 });
    await expect(toggle.locator('svg circle')).toHaveCount(3);
    await expect(toggle).toHaveAttribute('data-tip', 'Show or hide Changes');
    await expect(toggle).toHaveAttribute('data-kbd', '⌘⇧M');
    await toggle.click();
    await expect(win.locator('.second-sidebar')).toHaveCount(0);
    await toggle.click();
    await expect(win.locator('.second-sidebar')).toBeVisible();

    // Changes behind Source Control: a click brings Changes in front, the Second sidebar stays.
    await settings(win, { sidebarViews: SCM_BESIDE });
    await tabsOf(win).nth(1).click();
    await expect(win.locator('.second-sidebar > .sidebar.is-scm')).toBeVisible();
    await toggle.click();
    await expect(win.locator('.second-sidebar > aside.changes')).toBeVisible();
    await expect(tabsOf(win).nth(0)).toHaveAttribute('aria-selected', 'true');

    // Changes in the Sidebar: the side-panel icon, no count, and a click toggles the Second sidebar (Source Control).
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'changes'], second: ['scm'] } });
    await expect(win.locator('.second-sidebar > .sidebar.is-scm')).toBeVisible();
    await expect(toggle.locator('svg rect')).toHaveCount(1);
    await expect(toggle.locator('svg circle')).toHaveCount(0);
    await expect(toggle.locator('span')).toHaveCount(0);
    await expect(toggle).toHaveAttribute('data-tip', 'Second sidebar');
    expect(await toggle.getAttribute('data-kbd')).toBe(null);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    await expect(win.locator('.second-sidebar')).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(win.locator('.second-sidebar > .sidebar.is-scm')).toBeVisible();

    // Nothing in the Second sidebar: no toggle.
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'scm', 'changes'], second: [] } });
    await expect(toggle).toHaveCount(0);
  } finally {
    await stop(app, home);
  }
});

test('the tab row is labelled, its front view is a tab panel, and Services turned off falls back to a view the Sidebar draws', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: SCM_BESIDE });
    await expect(win.locator('aside.second-sidebar')).toHaveAttribute('aria-label', 'Second sidebar');
    await expect(win.getByRole('complementary', { name: 'Second sidebar' }).getByRole('tablist', { name: 'Second sidebar' })).toHaveCount(1);
    // Its edge is named after the container, now that it holds more than Changes.
    await expect(win.getByRole('separator', { name: 'Resize second sidebar' })).toHaveCount(1);
    await expect(win.getByRole('separator', { name: 'Resize Changes' })).toHaveCount(0);
    const panel = win.locator('.second-sidebar [role="tabpanel"]');
    await expect(panel).toHaveCount(1);
    const id = await panel.getAttribute('id');
    expect(id).toBeTruthy();
    await expect(tabsOf(win).nth(0)).toHaveAttribute('aria-controls', id!);
    await expect(panel).toHaveAttribute('data-view', 'changes');
    await expect(panel).toHaveAttribute('aria-labelledby', 'dock-tab-changes');
    // Alone, no tab row and no panel wrapper; no landmark of its own around Changes'; the edge named after Changes.
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'scm'], second: ['changes'] } });
    await expect(win.locator('.second-sidebar [role="tabpanel"]')).toHaveCount(0);
    await expect(win.locator('.second-sidebar > aside.changes')).toBeVisible();
    await expect(win.getByRole('complementary', { name: 'Second sidebar' })).toHaveCount(0);
    await expect(win.getByRole('separator', { name: 'Resize Changes' })).toHaveCount(1);
    // Source Control alone there: no landmark of its own either, and the edge named after the container.
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'changes'], second: ['scm'] } });
    await expect(win.locator('.second-sidebar > aside.sidebar.is-scm')).toBeVisible();
    await expect(win.getByRole('complementary', { name: 'Second sidebar' })).toHaveCount(0);
    await expect(win.getByRole('separator', { name: 'Resize second sidebar' })).toHaveCount(1);
    // Its own landmark is named after it, told apart from the Sidebar's (unnamed, as it always was).
    await expect(win.getByRole('complementary', { name: 'Source Control' })).toHaveCount(1);
    await expect(win.getByRole('complementary')).toHaveCount(2);

    // Sessions in the Second sidebar, Services in front of the Sidebar, then Services off: the Sidebar's first view.
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'sessions'] } });
    await win.getByRole('button', { name: /^Services/ }).click();
    await expect(win.locator('.body > .sidebar.is-services')).toBeVisible();
    await settings(win, { showServices: false });
    await expect(win.locator('.body > aside.sidebar.is-files')).toBeVisible();
    await expect(win.locator('.body > .sidebar.is-services')).toHaveCount(0);
  } finally {
    await stop(app, home);
  }
});

test('move through the context menu', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    const scm = win.getByRole('button', { name: /^Source Control/ });
    const toast = win.locator('.toast');
    // Right-click: the menu moves it across, a row of tabs appears with it in front, and the toast offers Undo.
    await scm.click({ button: 'right' });
    await expect(win.getByRole('menuitem')).toHaveText(['Move to Second Sidebar', 'Move Up', 'Move Down', 'Reset Sidebar Layout']);
    // Each with its icon, as the app's other menus; nothing to reset at the default.
    for (const item of await win.getByRole('menuitem').all()) await expect(item.locator('svg')).toHaveCount(1);
    await expect(win.getByRole('menuitem', { name: 'Reset Sidebar Layout' })).toBeDisabled();
    await look(win, 'test-results/side-views-menu.png', { animations: 'disabled' });
    await win.getByRole('menuitem', { name: 'Move to Second Sidebar' }).click();
    await expect(tabsOf(win)).toHaveText([/^Changes\d*$/, /^Source Control/]);
    await expect(tabsOf(win).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(win.locator('.second-sidebar > aside.sidebar.is-scm')).toBeVisible();
    await expect(toast).toContainText('Moved Source Control to the second sidebar');
    await rested(win);
    await look(win, 'test-results/side-views-moved-toast.png', { animations: 'disabled' });
    // Undo puts it back as it was.
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    await expect(scm).toBeVisible();
    await expect.poll(() => win.evaluate(() => (window as unknown as { atelier: { settings: { get(): Promise<{ sidebarViews: Views }> } } }).atelier.settings.get().then((s) => s.sidebarViews.second))).toEqual(['changes']);

    // The same by keyboard: focus the icon, Shift+F10, Escape gives the focus back to the icon, then arrows and Enter.
    await scm.focus();
    await win.keyboard.press('Shift+F10');
    await expect(win.getByRole('menu')).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(win.getByRole('menu')).toHaveCount(0);
    await expect(scm).toBeFocused();
    await win.keyboard.press('Shift+F10');
    await win.keyboard.press('ArrowDown');
    await win.keyboard.press('ArrowDown');
    await win.keyboard.press('ArrowUp');
    await expect(win.getByRole('menuitem', { name: 'Move to Second Sidebar' })).toHaveClass(/is-active/);
    await win.keyboard.press('Enter');
    // The effect: the icon left the bar and the tab row has it in front.
    await expect(tabsOf(win)).toHaveText([/^Changes\d*$/, /^Source Control/]);
    await expect(tabsOf(win).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(win.locator('.activity-bar').getByRole('button', { name: /^Source Control/ })).toHaveCount(0);
    await expect(win.getByRole('menu')).toHaveCount(0);
    // Focus follows the view to its new tab.
    await expect(tabsOf(win).nth(1)).toBeFocused();

    // Move Up from the keyboard keeps the focus on the icon: Files up past Sessions.
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'scm'], second: ['changes'] } });
    const files = win.locator('.activity-bar [data-act="files"]');
    await files.focus();
    await win.keyboard.press('Shift+F10');
    await win.keyboard.press('ArrowDown');
    await win.keyboard.press('ArrowDown');
    await expect(win.getByRole('menuitem', { name: 'Move Up' })).toHaveClass(/is-active/);
    await win.keyboard.press('Enter');
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Files', 'Sessions', 'Find in Files', 'Source Control']);
    await rested(win);
    await expect(files).toBeFocused();
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services'], second: ['changes', 'scm'] } });

    // On its tab the menu reads Left and Right, and brings it back to the Sidebar.
    await tabsOf(win).nth(1).click({ button: 'right' });
    await expect(win.getByRole('menuitem')).toHaveText(['Move to Sidebar', 'Move Left', 'Move Right', 'Reset Sidebar Layout']);
    await win.getByRole('menuitem', { name: 'Move to Sidebar' }).click();
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    await expect(win.locator('.body > aside.sidebar.is-scm')).toBeVisible();

    // Reset from the keyboard on a tab: the view goes back to the Sidebar, the keyboard with it to its icon.
    await settings(win, { sidebarViews: SCM_BESIDE });
    await expect(tabsOf(win)).toHaveCount(2);
    // The pointer away from where the menu opens (the last menu's item was clicked there): it would pick the item under it.
    await win.mouse.move(640, 700);
    await tabsOf(win).nth(1).focus();
    await win.keyboard.press('Shift+F10');
    // The menu first: an End pressed before it opens goes to the tab row (its last tab).
    await expect(win.getByRole('menu')).toBeVisible();
    await win.keyboard.press('End');
    await expect(win.getByRole('menuitem', { name: 'Reset Sidebar Layout' })).toHaveClass(/is-active/);
    await win.keyboard.press('Enter');
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    await expect(win.locator('.activity-bar [data-act="scm"]')).toBeFocused();
  } finally {
    await stop(app, home);
  }
});

test('a space\'s icon has no move menu', async () => {
  const { app, home, win } = await launch();
  try {
    await settings(win, { showDocker: 'always' });
    await win.getByRole('button', { name: /^Docker/ }).click({ button: 'right' });
    await expect(win.getByRole('menu')).toHaveCount(0);
  } finally {
    await stop(app, home);
  }
});

test('View menu commands', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    const second = win.locator('.body > .second-sidebar');
    // Second Sidebar shows and hides the container.
    await expect(second).toBeVisible();
    await command(app, 'second-sidebar');
    await expect(second).toHaveCount(0);
    await command(app, 'second-sidebar');
    await expect(second).toBeVisible();

    // Move View to Other Sidebar…: the palette on the move-view: prefix lists the drawn views; picking one moves it.
    await command(app, 'move-view');
    await expect(win.locator('.palette-input')).toHaveValue('move-view:');
    await expect(win.locator('.palette-item .palette-label')).toHaveText(['Sessions', 'Files', 'Find in Files', 'Source Control', 'Changes']);
    await win.locator('.palette-item', { hasText: 'Source Control' }).click();
    await expect(win.locator('.palette-input')).toHaveCount(0);
    await expect(tabsOf(win)).toHaveText([/^Changes\d*$/, /^Source Control/]);
    await expect(win.locator('.activity-bar').getByRole('button', { name: /^Source Control/ })).toHaveCount(0);

    // The palette's own commands: the toggle and the picker found by "move"; no reset among them (the picker has it).
    await command(app, 'open-palette');
    const labels = win.locator('.palette-item .palette-label');
    await win.locator('.palette-input').fill('>second sidebar');
    await expect(labels.filter({ hasText: /^Show or hide the second sidebar$/ })).toHaveCount(1);
    await win.locator('.palette-input').fill('>move');
    await expect(labels.filter({ hasText: /^Move a view to the other side panel…$/ })).toHaveCount(1);
    await expect(labels.filter({ hasText: /^Move Source Control/ })).toHaveCount(0);
    await win.locator('.palette-input').fill('>reset sidebar');
    await expect(labels.filter({ hasText: /^Reset/ })).toHaveCount(0);
    await win.keyboard.press('Escape');

    // Reset Sidebar Layout gives today's activity bar back.
    await command(app, 'reset-sidebar-layout');
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Files', 'Find in Files', 'Source Control']);
  } finally {
    await stop(app, home);
  }
});

test('the palette: >sidebar still hides the Sidebar off the default; the move list resets, offers only what can move', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    const labels = win.locator('.palette-item .palette-label');
    // The default: the move list has the drawn views and nothing to reset.
    await expect(win.locator('.body > .sidebar')).toBeVisible();
    await command(app, 'move-view');
    await expect(labels).toHaveText(['Sessions', 'Files', 'Find in Files', 'Source Control', 'Changes']);
    await win.keyboard.press('Escape');

    // Off the default, >sidebar + Enter still hides the Sidebar, and the arrangement stays.
    await settings(win, { sidebarViews: SCM_BESIDE });
    await expect(tabsOf(win)).toHaveCount(2);
    await command(app, 'open-palette');
    await win.locator('.palette-input').fill('>sidebar');
    await expect(labels.first()).toHaveText('Show or hide the sidebar');
    await win.keyboard.press('Enter');
    await expect(win.locator('.body > .sidebar')).toHaveCount(0);
    await expect(tabsOf(win)).toHaveCount(2);

    // The move list off the default: the views, then the reset; picking it gives the default back.
    await command(app, 'move-view');
    await expect(labels).toHaveText(['Sessions', 'Files', 'Find in Files', 'Changes', 'Source Control', 'Reset to the default layout']);
    await rested(win);
    await look(win, 'test-results/side-views-move-list.png', { animations: 'disabled' });
    await win.locator('.palette-item', { hasText: 'Reset to the default layout' }).click();
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    await expect(win.locator('.toast')).toContainText('Sidebar layout reset');

    // A view that can't go is not offered: Sessions, the Sidebar's last view besides Services.
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'services'], second: ['changes', 'files', 'search', 'scm'] } });
    await command(app, 'move-view');
    await expect(labels).toHaveText(['Changes', 'Files', 'Find in Files', 'Source Control', 'Reset to the default layout']);
    await win.keyboard.press('Escape');

    // Nothing drawn in the Second sidebar: its toggle doesn't say "on".
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'scm', 'changes'], second: [] } });
    await expect(win.locator('.second-sidebar')).toHaveCount(0);
    await command(app, 'open-palette');
    await win.locator('.palette-input').fill('>second sidebar');
    const toggle = win.locator('.palette-item', { has: win.locator('.palette-label', { hasText: /^Show or hide the second sidebar$/ }) });
    await expect(toggle).toHaveCount(1);
    await expect(toggle.locator('.palette-hint')).toHaveText('');
  } finally {
    await stop(app, home);
  }
});

test('the commit drawer from Source Control in the Second sidebar', async () => {
  const p = gitWritesProject(['acme-store', 'billing']);
  const { win, stop: close } = await launchGitApp(p.root);
  try {
    await win.setViewportSize({ width: 1280, height: 800 });
    await settings(win, { sidebarViews: SCM_BESIDE });
    // Source Control in front beside Changes, one staged file.
    await tabsOf(win).nth(1).click();
    writeFileSync(join(p.repo('acme-store'), 'README.md'), '# changed\n');
    execFileSync('git', ['-C', p.repo('acme-store'), 'add', 'README.md']);
    const scm = win.locator('.second-sidebar > aside.sidebar.is-scm');
    await scm.getByRole('radio', { name: 'All Repositories' }).click();
    const block = scm.getByRole('listitem', { name: 'acme-store', exact: true });
    await expect(block.locator('.ab-main')).toHaveText('Commit 1 file', { timeout: 15000 });
    await block.locator('.ab-btn.is-commit .ab-more').click();
    await win.getByRole('menuitem', { name: 'Open in Commit Drawer' }).click();
    // Changes comes in front, its drawer open.
    await expect(tabsOf(win).nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(win.locator('.second-sidebar > aside.changes .git-drawer')).toBeVisible();
    await rested(win);
    await look(win, 'test-results/side-views-commit-drawer.png', { animations: 'disabled' });
  } finally {
    await close();
  }
});

/** Settings › Appearance, the sheet's body. */
async function appearance(app: ElectronApplication, win: Page) {
  await expect(win.locator('.body > .sidebar')).toBeVisible();
  await command(app, 'open-settings');
  await win.locator('.set-nav-item', { hasText: 'Appearance' }).click();
  return win.locator('.set-body');
}

test('Settings › Appearance › Sidebar layout lists the views, moves them, keeps the last one, resets', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { showServices: true });
    const body = await appearance(app, win);
    const rows = body.locator('.sv-row');
    // One row per drawn view, each with its container choice and Move up / down.
    await expect(rows).toHaveCount(6);
    await expect(body.getByRole('radiogroup', { name: 'Source Control: container' }).getByRole('radio')).toHaveText(['Sidebar', 'Second sidebar']);
    await expect(body.getByRole('button', { name: 'Move Source Control up' })).toBeEnabled();
    // The ends of a container can't step past it.
    await expect(body.getByRole('button', { name: 'Move Source Control down' })).toBeDisabled();
    await expect(body.getByRole('button', { name: 'Move Sessions up' })).toBeDisabled();
    await expect(body.getByRole('button', { name: 'Move Files down' })).toBeEnabled();
    await body.locator('.sv-title').scrollIntoViewIfNeeded();
    await look(win, 'test-results/side-views-settings-default.png', { animations: 'disabled' });

    // Services off: five rows.
    await settings(win, { showServices: false });
    await expect(rows).toHaveCount(5);

    // Source Control to the Second sidebar: the bar loses it and a tab appears.
    await body.getByRole('radiogroup', { name: 'Source Control: container' }).getByRole('radio', { name: 'Second sidebar' }).click();
    await expect(win.locator('.activity-bar').getByRole('button', { name: /^Source Control/ })).toHaveCount(0);
    await expect(tabsOf(win)).toHaveText([/^Changes\d*$/, /^Source Control/]);
    await expect(body.getByRole('radiogroup', { name: 'Source Control: container' }).getByRole('radio', { name: 'Second sidebar' })).toHaveAttribute('aria-checked', 'true');
    await look(win, 'test-results/side-views-settings-scm-second.png', { animations: 'disabled' });

    // Move down steps within the container (Changes and Source Control swap tabs).
    await body.getByRole('button', { name: 'Move Changes down' }).click();
    await expect(tabsOf(win)).toHaveText([/^Source Control/, /^Changes\d*$/]);

    // Reset gives today's arrangement.
    await body.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Files', 'Find in Files', 'Source Control']);
    await expect(body.getByRole('button', { name: 'Reset', exact: true })).toBeDisabled();
  } finally {
    await stop(app, home);
  }
});

test('Settings › Appearance: the Sidebar layout rows come with the section; the rows under them never move', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await expect(win.locator('.body > .sidebar')).toBeVisible();
    // The Services row's place in the section the first time it is drawn (offsetTop: the sheet's entrance scales it).
    await win.evaluate(() => {
      const w = window as unknown as { firstTop: number | null };
      w.firstTop = null;
      const mo = new MutationObserver(() => {
        const label = [...document.querySelectorAll<HTMLElement>('.set-body .set-label')].find((l) => l.textContent === 'Services (tmux)');
        if (!label) return;
        mo.disconnect();
        w.firstTop = label.closest<HTMLElement>('.set-row')!.offsetTop;
      });
      mo.observe(document.body, { childList: true, subtree: true });
    });
    const body = await appearance(app, win);
    await expect(body.locator('.sv-row')).toHaveCount(5);
    const first = await win.evaluate(() => (window as unknown as { firstTop: number | null }).firstTop);
    expect(first).not.toBe(null);
    const now = await body.locator('.set-row').filter({ has: win.locator('.set-label', { hasText: /^Services \(tmux\)$/ }) }).evaluate((el) => (el as HTMLElement).offsetTop);
    expect(now).toBe(first);
  } finally {
    await stop(app, home);
  }
});

/** The Sidebar layout block as read: its subheads and its rows' views, in order. */
const layoutRows = (body: Locator) => body.locator('.sv-sub, .sv-row, .sv-empty').evaluateAll((els) =>
  els.map((e) => (e.classList.contains('sv-row') ? e.getAttribute('data-view') : e.classList.contains('sv-sub') ? `# ${e.textContent}` : '(empty)')));

test('Settings: the rows under their container, focus kept on a row that moves, the window behind left as it is', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await expect(win.locator('.body > .sidebar')).toBeVisible();
    await settings(win, { showDocker: 'always' });
    await win.getByRole('button', { name: /^Docker/ }).click();
    await expect(win.locator('.body > .sidebar.is-docker')).toBeVisible();
    await command(app, 'open-settings');
    await win.locator('.set-nav-item', { hasText: 'Appearance' }).click();
    const body = win.locator('.set-body');
    await expect.poll(() => layoutRows(body)).toEqual(['# Sidebar', 'sessions', 'files', 'search', 'scm', '# Second sidebar', 'changes']);

    // By keyboard: Source Control to the Second sidebar, its row under that head now, the keyboard still on its choice.
    const scm = body.getByRole('radiogroup', { name: 'Source Control: container' });
    await scm.getByRole('radio', { name: 'Sidebar', exact: true }).focus();
    await win.keyboard.press('ArrowRight');
    await expect.poll(() => layoutRows(body)).toEqual(['# Sidebar', 'sessions', 'files', 'search', '# Second sidebar', 'changes', 'scm']);
    await expect(scm.getByRole('radio', { name: 'Second sidebar' })).toBeFocused();
    await expect(win.locator('.toast')).toContainText('Moved Source Control to the second sidebar');
    await expect(win.locator('.toast').getByRole('button', { name: 'Undo' })).toBeVisible();
    // Move down from the keyboard: the button keeps the keyboard as its row moves; at the end, Move up takes it.
    const down = body.getByRole('button', { name: 'Move Sessions down' });
    await down.focus();
    await win.keyboard.press('Enter');
    await expect.poll(() => layoutRows(body)).toEqual(['# Sidebar', 'files', 'sessions', 'search', '# Second sidebar', 'changes', 'scm']);
    await expect(down).toBeFocused();
    await win.keyboard.press('Enter');
    await expect.poll(() => layoutRows(body)).toEqual(['# Sidebar', 'files', 'search', 'sessions', '# Second sidebar', 'changes', 'scm']);
    await expect(down).toBeDisabled();
    await expect(body.getByRole('button', { name: 'Move Sessions up' })).toBeFocused();
    // Changes to the Sidebar: the Second sidebar is empty, and says so.
    await body.getByRole('radiogroup', { name: 'Changes: container' }).getByRole('radio', { name: 'Sidebar', exact: true }).click();
    await body.getByRole('radiogroup', { name: 'Source Control: container' }).getByRole('radio', { name: 'Sidebar', exact: true }).click();
    await expect.poll(() => layoutRows(body)).toEqual(['# Sidebar', 'files', 'search', 'sessions', 'changes', 'scm', '# Second sidebar', '(empty)']);
    await body.locator('.sv-title').scrollIntoViewIfNeeded();
    await look(win, 'test-results/side-views-settings-groups.png', { animations: 'disabled' });

    // Docker stayed in front behind the sheet the whole time.
    await win.keyboard.press('Escape');
    await expect(win.locator('.settings')).toHaveCount(0);
    await expect(win.locator('.body > .sidebar.is-docker')).toBeVisible();
    await expect(win.locator('.second-sidebar')).toHaveCount(0);
  } finally {
    await stop(app, home);
  }
});

test('Settings: the container already chosen, clicked, leaves the view where it is and the keyboard where it goes next', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    const body = await appearance(app, win);
    await expect(body.locator('.sv-row')).toHaveCount(5);
    // Sessions' "Sidebar", checked already: nothing moves, nothing is said.
    await body.getByRole('radiogroup', { name: 'Sessions: container' }).getByRole('radio', { name: 'Sidebar', exact: true }).click();
    await expect.poll(() => layoutRows(body)).toEqual(['# Sidebar', 'sessions', 'files', 'search', 'scm', '# Second sidebar', 'changes']);
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Files', 'Find in Files', 'Source Control']);
    expect(await win.evaluate(() => (window as unknown as { atelier: { settings: { get(): Promise<{ sidebarViews: unknown }> } } }).atelier.settings.get().then((s) => s.sidebarViews)))
      .toEqual({ sidebar: ['sessions', 'files', 'search', 'services', 'scm'], second: ['changes'] });
    await expect(win.locator('.toast')).toHaveCount(0);
    // The same on Source Control, then another setting turned on: the keyboard stays on that setting's switch.
    await body.getByRole('radiogroup', { name: 'Source Control: container' }).getByRole('radio', { name: 'Sidebar', exact: true }).click();
    const services = body.getByRole('switch', { name: 'Services (tmux)' });
    await services.click();
    await expect(body.locator('.sv-row')).toHaveCount(6);
    await expect(services).toBeFocused();
  } finally {
    await stop(app, home);
  }
});

test('Settings: the Sidebar\'s last always-drawn view cannot go to the Second sidebar; arrows skip the disabled option', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['sessions', 'services'], second: ['changes', 'files', 'search', 'scm'] } });
    const body = await appearance(app, win);
    const group = body.getByRole('radiogroup', { name: 'Sessions: container' });
    const second = group.getByRole('radio', { name: 'Second sidebar' });
    await expect(second).toBeDisabled();
    await expect(body.locator('.sv-row[data-view="sessions"] .set-hint')).toHaveText('The sidebar needs at least one view besides Services');
    // Services, in the Sidebar too, can still go: Sessions is the one that stays.
    await expect(body.getByRole('radiogroup', { name: 'Services: container' }).getByRole('radio', { name: 'Second sidebar' })).toBeEnabled();
    // Arrows skip the disabled option: the choice stays, and nothing moves.
    await group.getByRole('radio', { name: 'Sidebar', exact: true }).focus();
    await win.keyboard.press('ArrowRight');
    await win.keyboard.press('ArrowLeft');
    await expect(group.getByRole('radio', { name: 'Sidebar', exact: true })).toHaveAttribute('aria-checked', 'true');
    // No refusal toast either: the arrow never tried the move, and the focus stayed.
    await expect(win.locator('.toast')).toHaveCount(0);
    await expect(group.getByRole('radio', { name: 'Sidebar', exact: true })).toBeFocused();
    expect(await win.evaluate(() => (window as unknown as { atelier: { settings: { get(): Promise<{ sidebarViews: unknown }> } } }).atelier.settings.get().then((s) => s.sidebarViews)))
      .toEqual({ sidebar: ['sessions', 'services'], second: ['changes', 'files', 'search', 'scm'] });
  } finally {
    await stop(app, home);
  }
});

test('Settings: the swap copy names the second sidebar; no overflow at the narrowest width', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 960, 700);
    const body = await appearance(app, win);
    await expect(body.locator('.set-row', { hasText: 'Swap side panels' }).locator('.set-hint'))
      .toHaveText('The second sidebar on the left; the activity bar and the sidebar on the right.');
    // Measured once the Sidebar layout rows are in (they load a moment after the section): one per drawn view.
    await expect(body.locator('.sv-control')).toHaveCount(5);
    const overflow = await body.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
    expect(overflow.sw).toBeLessThanOrEqual(overflow.cw);
    // Every row's controls sit inside the body.
    const bb = (await body.boundingBox())!;
    for (const c of await body.locator('.sv-control').all()) {
      const b = (await c.boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(bb.x + bb.width + 1);
    }
    await win.keyboard.press('Escape');
    await command(app, 'open-palette');
    await win.locator('.palette-input').fill('>swap side');
    await expect(win.locator('.palette-item .palette-label')).toHaveText(['Swap side panels (second sidebar left, sidebar right)']);
  } finally {
    await stop(app, home);
  }
});

const sessionRow = (scope: Locator, name: string) =>
  scope.locator('.session-row').filter({ has: scope.page().locator('.session-title', { hasText: new RegExp(`^${name}$`) }) });

test('Sessions in the Second sidebar, used for real', async () => {
  const { app, home, win } = await launch({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl') });
  // Whatever the page throws or logs as an error on the way: a lookup that went to the wrong sidebar.
  const errors: string[] = [];
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: { sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'sessions'] } });
    await tabsOf(win).filter({ hasText: 'Sessions' }).click();
    const sessions = win.locator('.second-sidebar > aside.sidebar.is-sessions');
    await expect(sessions).toBeVisible();

    // New Session: the spark lands on the new row, in the Second sidebar, and the row is the selected one.
    await win.evaluate(() => {
      const w = window as unknown as { ringAt: number[] | null };
      w.ringAt = null;
      const mo = new MutationObserver(() => {
        const ring = document.querySelector<HTMLElement>('.motion-ring');
        if (!ring) return;
        mo.disconnect();
        w.ringAt = [parseFloat(ring.style.left), parseFloat(ring.style.top)];
      });
      mo.observe(document.body, { childList: true, subtree: true });
    });
    await win.locator('.btn-new').click();
    await win.getByRole('menuitem', { name: 'Claude Session' }).click();
    await win.getByPlaceholder('Session name (optional)').fill('Asking');
    await win.keyboard.press('Enter');
    const row = sessionRow(sessions, 'Asking');
    await expect(row).toHaveClass(/is-selected/, { timeout: 20000 });
    const ring = (await (await win.waitForFunction(() => (window as unknown as { ringAt: number[] | null }).ringAt)).jsonValue())!;
    const second = await boxOf(win.locator('.body > .second-sidebar'));
    expect(ring[0]!).toBeGreaterThan(second.x);
    expect(ring[0]!).toBeLessThan(second.x + second.w);
    await rested(win);
    await look(win, 'test-results/side-views-sessions-second-session.png', { animations: 'disabled' });

    // A terminal in front, Changes in front on the right: the session's notification answered brings Sessions in front
    // there, its row selected and in view.
    const id = await row.getAttribute('data-term-row');
    await command(app, 'new-terminal');
    await expect(row).not.toHaveClass(/is-selected/, { timeout: 10000 });
    await tabsOf(win).first().click();
    await expect(win.locator('.second-sidebar > aside.changes')).toBeVisible();
    await app.evaluate(({ BrowserWindow }, tid) => BrowserWindow.getAllWindows()[0]!.webContents.send('ev:select', tid), id);
    await expect(tabsOf(win).filter({ hasText: 'Sessions' })).toHaveAttribute('aria-selected', 'true');
    await expect(row).toHaveClass(/is-selected/);
    await expect(row).toBeInViewport();

    // A file on the shelf, cleared from its row's menu: the keyboard stays in the Second sidebar's Sessions, on a row.
    await win.locator('.body > .sidebar.is-files .tree-row', { hasText: 'a.ts' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Add to Shelf' }).click();
    const shelfRow = sessions.locator('.shelf-row .row-main');
    await expect(shelfRow).toHaveCount(1);
    await shelfRow.focus();
    await win.keyboard.press('Shift+F10');
    await win.getByRole('menuitem', { name: 'Clear Shelf' }).click();
    await expect(sessions.locator('.shelf')).toHaveCount(0);
    await expect.poll(() => win.evaluate(() => {
      const el = document.activeElement;
      return !!el?.matches('.row-main') && !!el.closest('.second-sidebar > .sidebar.is-sessions [data-term-row]');
    })).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await stop(app, home);
  }
});

test('the arrangement survives a restart and reaches a second window live', async () => {
  const one = gitProject('atl-prj-one-');
  const two = gitProject('atl-prj-two-');
  const { env, home } = e2eEnv();
  writeFileSync(join(home, 'ui-state.json'), JSON.stringify({ openProjects: [one, two], recent: [one, two], quitInfoShown: true }));
  /** Each project's window, by the project its header names. */
  const windows = async (a: ElectronApplication) => {
    await expect.poll(() => a.windows().length).toBe(2);
    const out: Record<string, Page> = {};
    for (const page of a.windows()) {
      await expect(page.locator('.body > .sidebar')).toBeVisible({ timeout: 15000 });
      out[(await page.locator('.header').innerText()).includes(basename(one)) ? 'one' : 'two'] = page;
    }
    return out as { one: Page; two: Page };
  };
  const moveToSecond = async (page: Page, view: string) => {
    await page.locator(`.activity-bar [data-act="${view}"]`).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to Second Sidebar' }).click();
  };
  let app = await electron.launch({ args: ['out/main/index.js'], env });
  try {
    let w = await windows(app);
    // Source Control moved in the first window: the second's activity bar loses it at once, a tab takes its place.
    await moveToSecond(w.one, 'scm');
    await expect.poll(() => ACT_VIEWS(w.two)).toEqual(['Sessions', 'Files', 'Find in Files']);
    await expect(tabsOf(w.two)).toHaveText([/^Changes\d*$/, /^Source Control/]);
    // Each window its own front: the moved view in the window that moved it, the other keeps Changes.
    await expect(tabsOf(w.one).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(tabsOf(w.two).nth(0)).toHaveAttribute('aria-selected', 'true');
    // Source Control picked in the second, then Files moved in the first: each keeps what it shows.
    await tabsOf(w.two).nth(1).click();
    await moveToSecond(w.one, 'files');
    await expect.poll(() => ACT_VIEWS(w.two)).toEqual(['Sessions', 'Find in Files']);
    await expect(tabsOf(w.two)).toHaveText([/^Changes\d*$/, /^Source Control/, /^Files/]);
    await expect(tabsOf(w.one).nth(2)).toHaveAttribute('aria-selected', 'true');
    await expect(tabsOf(w.two).nth(1)).toHaveAttribute('aria-selected', 'true');

    // Quit and launch again: both windows draw the arrangement.
    await app.close();
    app = await electron.launch({ args: ['out/main/index.js'], env });
    w = await windows(app);
    for (const page of [w.one, w.two]) {
      await expect.poll(() => ACT_VIEWS(page)).toEqual(['Sessions', 'Find in Files']);
      await expect(tabsOf(page)).toHaveText([/^Changes\d*$/, /^Source Control/, /^Files/]);
    }
  } finally {
    await stop(app, home);
  }
});

// Narrower than the window's own minimum (960 px): what a larger interface size draws in it (960 px at 125% is 768 CSS
// px). Both panels at their usual widths, measured on the build before there were two containers: at 800 only the
// right panel has given way; at 760 it stops at 240 and the sidebar gives the rest; the work area keeps its 240.
const TODAY_800x600 = {
  bar: { x: 0, y: 46, w: 50, h: 528 }, sidebar: { x: 50, y: 46, w: 264, h: 528 },
  work: { x: 314, y: 46, w: 240, h: 528 }, second: { x: 554, y: 46, w: 246, h: 528 }
};
const TODAY_760x600 = {
  bar: { x: 0, y: 46, w: 50, h: 528 }, sidebar: { x: 50, y: 46, w: 230, h: 528 },
  work: { x: 280, y: 46, w: 240, h: 528 }, second: { x: 520, y: 46, w: 240, h: 528 }
};

test('narrow windows keep today\'s shrinking order', async () => {
  const { app, home, win } = await launch();
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setMinimumSize(640, 480));
    await size(app, win, 800, 600);
    await rested(win);
    await expect.poll(() => columns(win)).toEqual(TODAY_800x600);
    await size(app, win, 760, 600);
    await expect.poll(() => columns(win)).toEqual(TODAY_760x600);
    /** How far the body and each container's content reach past their own box (none: 0). */
    const spill = () => win.evaluate(() => ['.body', '.body > .sidebar', '.body > .second-sidebar'].map((sel) => {
      const el = document.querySelector(sel)!;
      return el.scrollWidth - el.clientWidth;
    }));
    const today = await spill();

    // Custom arrangements: the same boxes at both sizes, nothing past the body's edge, no container fuller than today.
    const same = async (shot: string) => {
      await expect.poll(() => columns(win)).toEqual(TODAY_760x600);
      await size(app, win, 800, 600);
      await expect.poll(() => columns(win)).toEqual(TODAY_800x600);
      await size(app, win, 760, 600);
      await expect.poll(() => columns(win)).toEqual(TODAY_760x600);
      const now = await spill();
      expect(now[0]).toBe(0);
      expect(now[1]).toBeLessThanOrEqual(today[1]!);
      expect(now[2]).toBeLessThanOrEqual(today[2]!);
      await rested(win);
      await look(win, shot, { animations: 'disabled' });
    };
    // Five tabs on the right.
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['sessions'], second: ['changes', 'files', 'search', 'services', 'scm'] } });
    await expect(tabsOf(win)).toHaveCount(5);
    await same('test-results/side-views-narrow.png');
    // Changes in front in the Sidebar, Files in front on the right: a view's root inside the other container.
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'changes', 'services'], second: ['files', 'search', 'scm'] } });
    await command(app, 'toggle-changes');
    await expect(win.locator('.body > aside.sidebar.is-changes > aside.changes')).toBeVisible();
    await expect(win.locator('.second-sidebar > aside.sidebar.is-files')).toBeVisible();
    await same('test-results/side-views-narrow-changes.png');
  } finally {
    await stop(app, home);
  }
});
