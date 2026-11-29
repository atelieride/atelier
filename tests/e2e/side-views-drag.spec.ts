import { expect, test, type Locator, type Page } from '@playwright/test';
import { rested } from './layout';
import { look } from './shots';
import { ACT_VIEWS, launch, savedViews, settings, size, stop, tabsOf, type Views } from './side-views-fixture';

// Dragging a view between the Sidebar and the Second sidebar: an activity-bar icon or a tab, pressed and moved 4 px,
// follows the pointer as a chip; a caret shows where it lands and the container glows (rose where it can't go). Released
// across, the view moves there with an Undo; inside its own container it only reorders. Esc, a blur or a release
// outside the window leave everything as it was; a press that never moved is still a click.

type Point = { x: number; y: number };

const DEFAULT: Views = { sidebar: ['sessions', 'files', 'search', 'services', 'scm'], second: ['changes'] };
const SCM_BESIDE: Views = { sidebar: ['sessions', 'files', 'search', 'services'], second: ['changes', 'scm'] };

const icon = (win: Page, v: string) => win.locator(`.activity-bar [data-act="${v}"]`);
const tab = (win: Page, v: string) => win.locator(`.second-sidebar .dock-tabs [data-act="${v}"]`);
const second = (win: Page) => win.locator('.body > .second-sidebar');
const chip = (win: Page) => win.locator('.view-drag-chip');
const toast = (win: Page) => win.locator('.toast');
const TAB_NAMES = (win: Page) => tabsOf(win).evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').replace(/ · .*$/, '')));

async function center(l: Locator): Promise<Point> {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Pressed on `from` and moved in several steps to `to`, still held: the drag is on. */
async function lift(win: Page, from: Locator, to: Point) {
  const p = await center(from);
  await win.mouse.move(p.x, p.y);
  await win.mouse.down();
  await win.mouse.move(p.x + 6, p.y + 6, { steps: 3 });
  await win.mouse.move(to.x, to.y, { steps: 6 });
}

/** Between two activity-bar icons: the middle of the gap above `below`. */
async function above(l: Locator): Promise<Point> {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y - 2 };
}

/** Over a tab, left of its middle: the drop lands before it. */
async function leftOf(l: Locator): Promise<Point> {
  const b = (await l.boundingBox())!;
  return { x: b.x + 3, y: b.y + b.height / 2 };
}

/** Nothing of a drag left on the page: no chip, caret, glow or dragging class. */
async function noDrag(win: Page) {
  await expect(chip(win)).toHaveCount(0);
  await expect(win.locator(':is(.act, .dock-tab):is(.is-caret-before, .is-caret-after)')).toHaveCount(0);
  await expect(win.locator('.is-drop-target, .is-drop-refused')).toHaveCount(0);
  expect(await win.evaluate(() => document.documentElement.classList.contains('is-view-dragging'))).toBe(false);
}

/** Records every click the page hears, by the view of the control it reached (or the class of what it reached). */
async function listen(win: Page): Promise<() => Promise<string[]>> {
  await win.evaluate(() => {
    const w = window as unknown as { heard: string[] };
    w.heard = [];
    document.addEventListener('click', (e) => { const el = e.target as Element; w.heard.push(el.closest('[data-act]')?.getAttribute('data-act') ?? el.className); });
  });
  return () => win.evaluate(() => (window as unknown as { heard: string[] }).heard);
}

/** `read` keeps giving `want` for `ms`. */
async function stays<T>(read: () => Promise<T>, want: T, ms = 500): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    expect(await read() as unknown).toEqual(want);
    if (Date.now() >= end) return;
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('icon to the tab row', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await expect(second(win)).toBeVisible();
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    // Over the Second sidebar's body, where Changes is alone: the chip names the view, the container glows.
    await lift(win, icon(win, 'scm'), await center(second(win)));
    await expect(chip(win)).toHaveCount(1);
    await expect(chip(win)).toHaveText('Source Control');
    await expect(chip(win).locator('svg')).toHaveCount(1);
    await expect(second(win)).toHaveClass(/\bis-drop-target\b/);
    await expect(win.locator('.activity-bar')).not.toHaveClass(/\bis-drop-target\b/);
    expect(await win.evaluate(() => document.documentElement.classList.contains('is-view-dragging'))).toBe(true);
    await win.mouse.up();
    // Released: a row of tabs with it in front, its icon gone from the bar, the toast with Undo.
    await expect.poll(() => TAB_NAMES(win)).toEqual(['Changes', 'Source Control']);
    await expect(tab(win, 'scm')).toHaveAttribute('aria-selected', 'true');
    await expect(icon(win, 'scm')).toHaveCount(0);
    await expect(toast(win)).toContainText('Moved Source Control to the second sidebar');
    await expect(toast(win).getByRole('button', { name: 'Undo' })).toBeVisible();
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('tab back to the bar between icons', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: SCM_BESIDE });
    await expect(tabsOf(win)).toHaveCount(2);
    await lift(win, tab(win, 'scm'), await above(icon(win, 'search')));
    // The caret between Files and Find in Files, the Sidebar lit (its bar and its body).
    await expect(icon(win, 'search')).toHaveClass(/\bis-caret-before\b/);
    await expect(win.locator('.act.is-caret-before, .act.is-caret-after')).toHaveCount(1);
    await expect(win.locator('.activity-bar')).toHaveClass(/\bis-drop-target\b/);
    await expect(win.locator('.body > .sidebar')).toHaveClass(/\bis-drop-target\b/);
    await expect(second(win)).not.toHaveClass(/\bis-drop-target\b/);
    await look(win, 'test-results/side-views-drag-bar-caret.png', { animations: 'disabled' });
    await win.mouse.up();
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Files', 'Source Control', 'Find in Files']);
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    await expect(win.locator('.body > aside.sidebar.is-scm')).toBeVisible();
    await expect(toast(win)).toContainText('Moved Source Control to the sidebar');
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('reorder in the bar', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await expect(icon(win, 'sessions')).toHaveAttribute('aria-pressed', 'true');
    await lift(win, icon(win, 'search'), await above(icon(win, 'files')));
    await expect(icon(win, 'files')).toHaveClass(/\bis-caret-before\b/);
    await win.mouse.up();
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Find in Files', 'Files', 'Source Control']);
    expect(await savedViews(win)).toEqual({ sidebar: ['sessions', 'search', 'files', 'services', 'scm'], second: ['changes'] });
    // A reorder: no toast, the Sidebar still on Sessions.
    await stays(() => toast(win).count(), 0);
    await expect(icon(win, 'sessions')).toHaveAttribute('aria-pressed', 'true');
    await expect(win.locator('.body > aside.sidebar.is-sessions')).toBeVisible();
    await noDrag(win);

    // Another control holds the keyboard: the press takes it, and that control's blur is not the window's (it doesn't
    // cancel the drag). Files back above Find in Files.
    await icon(win, 'sessions').focus();
    await lift(win, icon(win, 'files'), await above(icon(win, 'search')));
    await expect(chip(win)).toHaveCount(1);
    await expect(icon(win, 'search')).toHaveClass(/\bis-caret-before\b/);
    await win.mouse.up();
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Files', 'Find in Files', 'Source Control']);
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('reorder in the tab row', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: SCM_BESIDE });
    await expect(tabsOf(win)).toHaveCount(2);
    await expect(tab(win, 'changes')).toHaveAttribute('aria-selected', 'true');
    await lift(win, tab(win, 'scm'), await leftOf(tab(win, 'changes')));
    await expect(tab(win, 'changes')).toHaveClass(/\bis-caret-before\b/);
    await expect(second(win)).toHaveClass(/\bis-drop-target\b/);
    await look(win, 'test-results/side-views-drag-tab-row.png', { animations: 'disabled' });
    await win.mouse.up();
    await expect.poll(() => TAB_NAMES(win)).toEqual(['Source Control', 'Changes']);
    // A reorder: no toast, Changes still in front.
    await stays(() => toast(win).count(), 0);
    await expect(tab(win, 'changes')).toHaveAttribute('aria-selected', 'true');
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('refused', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    const views: Views = { sidebar: ['sessions', 'services'], second: ['changes', 'files', 'search', 'scm'] };
    await settings(win, { sidebarViews: views });
    await expect(tabsOf(win)).toHaveCount(4);
    // Sessions is the Sidebar's last view drawn for good: over the Second sidebar the drop says no.
    await lift(win, icon(win, 'sessions'), await center(second(win)));
    await expect(second(win)).toHaveClass(/\bis-drop-refused\b/);
    await expect(second(win)).not.toHaveClass(/\bis-drop-target\b/);
    await expect(win.locator('.dock-tab:is(.is-caret-before, .is-caret-after)')).toHaveCount(0);
    await win.mouse.up();
    await expect(toast(win)).toContainText('The sidebar needs at least one view besides Services');
    expect(await savedViews(win)).toEqual(views);
    await expect(icon(win, 'sessions')).toBeVisible();
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('a click is still a click', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    const heard = await listen(win);
    // A press and a release under 4 px apart: Files in front, as a click does.
    const files = await center(icon(win, 'files'));
    await win.mouse.move(files.x, files.y);
    await win.mouse.down();
    await win.mouse.move(files.x + 2, files.y + 1);
    await win.mouse.up();
    await expect(win.locator('.body > aside.sidebar.is-files')).toBeVisible();
    await expect(icon(win, 'files')).toHaveAttribute('aria-pressed', 'true');
    await expect(chip(win)).toHaveCount(0);
    expect(await heard()).toEqual(['files']);

    // A real drag that ends back on its own icon: nothing moves, and the click it ends with reaches nothing (on the
    // icon, it would hide the Sidebar: Files is in front).
    await lift(win, icon(win, 'files'), await center(icon(win, 'scm')));
    await expect(chip(win)).toHaveCount(1);
    await win.mouse.move(files.x, files.y, { steps: 6 });
    await win.mouse.up();
    await stays(async () => [await win.locator('.body > aside.sidebar.is-files').count(), await icon(win, 'files').getAttribute('aria-pressed'), await heard()], [1, 'true', ['files']]);
    expect(await savedViews(win)).toEqual(DEFAULT);
    await noDrag(win);

    // On the tab in front a click changes nothing.
    await settings(win, { sidebarViews: SCM_BESIDE });
    await expect(tabsOf(win)).toHaveCount(2);
    await tab(win, 'changes').click();
    await stays(async () => [await TAB_NAMES(win), await tab(win, 'changes').getAttribute('aria-selected'), await second(win).count()], [['Changes', 'Source Control'], 'true', 1]);
  } finally {
    await stop(app, home);
  }
});

test('cancel leaves nothing', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    const unchanged = async () => {
      await noDrag(win);
      expect(await savedViews(win)).toEqual(DEFAULT);
      expect(await ACT_VIEWS(win)).toEqual(['Sessions', 'Files', 'Find in Files', 'Source Control']);
      await expect(toast(win)).toHaveCount(0);
    };
    // Esc mid-drag: the drag ends at once; the release after it does nothing.
    await lift(win, icon(win, 'scm'), await center(second(win)));
    await expect(second(win)).toHaveClass(/\bis-drop-target\b/);
    await win.keyboard.press('Escape');
    await noDrag(win);
    await win.mouse.up();
    await unchanged();

    // Released outside the window: the chip hides while out, and nothing lands.
    await lift(win, icon(win, 'scm'), await center(second(win)));
    await expect(second(win)).toHaveClass(/\bis-drop-target\b/);
    await win.mouse.move(-50, 300, { steps: 4 });
    await expect(chip(win)).toHaveClass(/\bis-out\b/);
    await expect(second(win)).not.toHaveClass(/\bis-drop-target\b/);
    await win.mouse.up();
    await unchanged();

    // The window loses the focus mid-drag.
    await lift(win, icon(win, 'scm'), await center(second(win)));
    await expect(chip(win)).toHaveCount(1);
    await win.evaluate(() => window.dispatchEvent(new Event('blur')));
    await noDrag(win);
    await win.mouse.up();
    await unchanged();

    // Cancelled, then released where it was pressed: the control gets no click. On the icon of the view in front it
    // would hide the Sidebar; on a tab not in front it would bring it there.
    const heard = await listen(win);
    const sessions = await center(icon(win, 'sessions'));
    const sidebarOnSessions = async () => [await win.locator('.body > aside.sidebar.is-sessions').count(), await icon(win, 'sessions').getAttribute('aria-pressed'), await heard()];
    for (const cancel of [() => win.keyboard.press('Escape'), () => win.evaluate(() => window.dispatchEvent(new Event('blur')))]) {
      await lift(win, icon(win, 'sessions'), { x: sessions.x + 10, y: sessions.y });
      await expect(chip(win)).toHaveCount(1);
      await cancel();
      await noDrag(win);
      await win.mouse.move(sessions.x, sessions.y);
      await win.mouse.up();
      await stays(sidebarOnSessions, [1, 'true', []]);
      await unchanged();
    }
    await settings(win, { sidebarViews: SCM_BESIDE });
    await expect(tabsOf(win)).toHaveCount(2);
    await expect(tab(win, 'changes')).toHaveAttribute('aria-selected', 'true');
    const scm = await center(tab(win, 'scm'));
    await lift(win, tab(win, 'scm'), { x: scm.x + 10, y: scm.y });
    await expect(chip(win)).toHaveCount(1);
    await win.keyboard.press('Escape');
    await win.mouse.move(scm.x, scm.y);
    await win.mouse.up();
    await stays(async () => [await tab(win, 'changes').getAttribute('aria-selected'), await heard()], ['true', []]);
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('narrow tabs', async () => {
  const { app, home, win } = await launch();
  try {
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['sessions'], second: ['changes', 'files', 'search', 'services', 'scm'] } });
    await size(app, win, 960, 700);
    const edge = win.getByRole('separator', { name: 'Resize second sidebar' });
    await edge.focus();
    for (let i = 0; i < 4; i++) await win.keyboard.press('ArrowRight');
    await expect(edge).toHaveAttribute('aria-valuenow', '240');
    await expect(tabsOf(win)).toHaveCount(5);
    await rested(win);
    // Five tabs as icons: the third dragged before the first, the caret drawn on the first tab's left edge.
    await lift(win, tab(win, 'search'), await leftOf(tab(win, 'changes')));
    await expect(tab(win, 'changes')).toHaveClass(/\bis-caret-before\b/);
    await expect(win.locator('.dock-tab:is(.is-caret-before, .is-caret-after)')).toHaveCount(1);
    const caret = await tab(win, 'changes').evaluate((el) => {
      const s = getComputedStyle(el, '::after');
      const row = el.parentElement!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { shown: s.content !== 'none', width: s.width, inRow: r.left + parseFloat(s.left) >= row.left };
    });
    expect(caret).toEqual({ shown: true, width: '2px', inRow: true });
    await win.mouse.up();
    await expect.poll(() => TAB_NAMES(win)).toEqual(['Find in Files', 'Changes', 'Files', 'Services', 'Source Control']);
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});
