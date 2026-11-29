import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems, NO_PROBLEMS, rested } from './layout';
import { look } from './shots';

// Two side containers: the Sidebar (beside the activity bar) and the Second sidebar (opposite it), between which the
// views move. With the default arrangement the window is drawn as it always was: Changes alone on the right, no tabs.
// With two views or more the Second sidebar has a row of tabs; Docker and the other spaces hide it, as they hide Changes.

type Box = { x: number; y: number; w: number; h: number };
type Views = { sidebar: string[]; second: string[] };

async function launch(): Promise<{ app: ElectronApplication; home: string; win: Page }> {
  const project = mkdtempSync(join(tmpdir(), 'atl-prj-'));
  execFileSync('git', ['init', '-q', '-b', 'main', project]);
  writeFileSync(join(project, 'a.ts'), 'export const a = 1;\n');
  const { env, home } = e2eEnv();
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  return { app, home, win: await app.firstWindow() };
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
    await expect(tabs).toHaveText(['Changes', 'Source Control']);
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
    await expect(tabsOf(win)).toHaveText(['Changes', 'Sessions']);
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
    await expect(win.getByRole('separator', { name: 'Resize Changes' })).toHaveCount(0);
    await command(app, 'view-sessions');
    await expect(win.locator('.second-sidebar > .sidebar.is-scm')).toBeVisible();
    await expect(tabsOf(win).nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect(win.getByRole('separator', { name: 'Resize Changes' })).toHaveCount(1);
  } finally {
    await stop(app, home);
  }
});

test('Services off while its tab is in front: Changes alone again, no tab row', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['sessions', 'files', 'search', 'scm'], second: ['changes', 'services'] } });
    await expect(tabsOf(win)).toHaveText(['Changes', 'Services']);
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

    const edge = win.getByRole('separator', { name: 'Resize Changes' });
    await drag(win, edge, 60);
    await expect(edge).toHaveAttribute('aria-valuenow', '364');
    await expect.poll(async () => (await boxOf(win.locator('.body > .second-sidebar'))).w).toBe(364);
    await look(win, 'test-results/side-views-swapped.png', { animations: 'disabled' });
  } finally {
    await stop(app, home);
  }
});

test('narrow window, five tabs: one line, inside the Second sidebar, names cut with an ellipsis', async () => {
  const { app, home, win } = await launch();
  try {
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['sessions'], second: ['changes', 'files', 'search', 'services', 'scm'] } });
    await size(app, win, 960, 700);
    const edge = win.getByRole('separator', { name: 'Resize Changes' });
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
    // One line each, nothing over another, nothing cut without its ellipsis.
    expect(await layoutProblems(row, ['[role="tab"]', '.dock-tab-name'])).toEqual(NO_PROBLEMS);
    const names = await row.locator('.dock-tab-name').evaluateAll((els) => els.map((e) => getComputedStyle(e).textOverflow));
    expect(names).toEqual(Array(5).fill('ellipsis'));
    await look(win, 'test-results/side-views-five-tabs.png', { animations: 'disabled' });
    await look(row, 'test-results/side-views-five-tabs-row.png', { animations: 'disabled' });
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
  } finally {
    await stop(app, home);
  }
});
