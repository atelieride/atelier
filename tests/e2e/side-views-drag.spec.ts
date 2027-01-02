import { expect, test, type Locator, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rested } from './layout';
import { look } from './shots';
import { ACT_VIEWS, boxOf, command, launch, savedViews, settings, size, stop, tabsOf, type Views } from './side-views-fixture';

// Dragging a view between the Sidebar and the Second sidebar: an activity-bar icon or a tab, pressed and moved 4 px,
// follows the pointer as a chip; a caret shows where it lands and the container glows (rose where it can't go). Released
// across, the view moves there with an Undo; inside its own container it only reorders. Esc, a blur or a release
// outside the window leave everything as it was; a press that never moved is still a click.

type Point = { x: number; y: number };

const DEFAULT: Views = { sidebar: ['sessions', 'files', 'search', 'services', 'scm'], second: ['changes', 'mentioned'] };
const SCM_BESIDE: Views = { sidebar: ['sessions', 'files', 'search', 'services'], second: ['changes', 'mentioned', 'scm'] };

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

/** Pressed on `from` (a control's middle, or a point) and moved in several steps to `to`, still held: the drag is on. */
async function lift(win: Page, from: Locator | Point, to: Point) {
  const p = 'x' in from ? from : await center(from);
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

/** A container's ring, as drawn: the drag's stylesheet comes with its first press. */
const ring = (l: Locator) => l.evaluate((el) => getComputedStyle(el).outlineStyle);
/** How a touch on `l` is taken: `none` lets a finger drag it rather than pan what is under it. */
const touch = (l: Locator) => l.evaluate((el) => getComputedStyle(el).touchAction);
/** Elements placed against the window's body row (absolutely positioned, `.body` their offset parent). */
const placedOnBody = (win: Page) => win.evaluate(() => {
  const body = document.querySelector('.body');
  return [...document.querySelectorAll('.body *')].filter((el) => el instanceof HTMLElement && el.offsetParent === body && getComputedStyle(el).position === 'absolute').map((el) => el.className);
});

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
    // The first drag since launch is drawn in full: the chip floats with its icon at size, the target's ring is on,
    // the pointer grabs.
    expect(await chip(win).evaluate((el) => [getComputedStyle(el).position, getComputedStyle(el.querySelector('svg')!).width])).toEqual(['fixed', '16px']);
    expect(await ring(second(win))).toBe('solid');
    expect(await win.evaluate(() => getComputedStyle(document.body).cursor)).toBe('grabbing');
    await win.mouse.up();
    // Released: a row of tabs with it in front, its icon gone from the bar, the toast with Undo.
    await expect.poll(() => TAB_NAMES(win)).toEqual(['Changes', 'Source Control']);
    await expect(tab(win, 'scm')).toHaveAttribute('aria-selected', 'true');
    await expect(icon(win, 'scm')).toHaveCount(0);
    await expect(toast(win)).toContainText('Moved Source Control to the second sidebar');
    await expect(toast(win).getByRole('button', { name: 'Undo' })).toBeVisible();
    await noDrag(win);
    expect(await ring(second(win))).toBe('none');
    expect(await placedOnBody(win)).toEqual([]);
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
    // Drawn on the first drag since launch: a 2 px line above the icon.
    expect(await icon(win, 'search').evaluate((el) => { const s = getComputedStyle(el, '::after'); return [s.content !== 'none', s.height, s.top]; })).toEqual([true, '2px', '-3px']);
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
    expect(await savedViews(win)).toEqual({ sidebar: ['sessions', 'search', 'files', 'services', 'scm'], second: ['changes', 'mentioned'] });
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
    // A finger drags a view's icon or tab rather than panning; with tabs, the view's own head is no handle.
    expect([await touch(icon(win, 'files')), await touch(tab(win, 'scm')), await touch(win.locator('.second-sidebar .changes-head'))]).toEqual(['none', 'none', 'auto']);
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

test('over its own container\'s body: nothing', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    const quiet = async (carets: string) => {
      await expect(chip(win)).toHaveCount(1);
      await expect(win.locator(carets)).toHaveCount(0);
      await stays(async () => [await win.locator(carets).count(), await win.locator('.is-drop-target, .is-drop-refused').count()], [0, 0], 300);
    };
    // Files over the Sidebar's own list (Sessions in front): within its container a view moves only by the bar's
    // positions, so no caret, no glow, and released there nothing moves.
    await lift(win, icon(win, 'files'), await center(win.locator('.body > .sidebar')));
    await quiet('.act:is(.is-caret-before, .is-caret-after)');
    await win.mouse.up();
    await noDrag(win);
    await stays(async () => [await ACT_VIEWS(win), await toast(win).count()], [['Sessions', 'Files', 'Find in Files', 'Source Control'], 0], 300);
    expect(await savedViews(win)).toEqual(DEFAULT);

    // A tab over its own container's body, below the row: the same.
    await settings(win, { sidebarViews: SCM_BESIDE });
    await expect(tabsOf(win)).toHaveCount(2);
    await lift(win, tab(win, 'changes'), await center(second(win)));
    await quiet('.dock-tab:is(.is-caret-before, .is-caret-after)');
    await win.mouse.up();
    await noDrag(win);
    await stays(async () => [await TAB_NAMES(win), await toast(win).count()], [['Changes', 'Source Control'], 0], 300);
    expect(await savedViews(win)).toEqual(SCM_BESIDE);
  } finally {
    await stop(app, home);
  }
});

test('refused', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    const views: Views = { sidebar: ['sessions', 'services'], second: ['changes', 'mentioned', 'files', 'search', 'scm'] };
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
    await settings(win, { showServices: true, sidebarViews: { sidebar: ['sessions'], second: ['changes', 'mentioned', 'files', 'search', 'services', 'scm'] } });
    await size(app, win, 960, 700);
    const edge = win.getByRole('separator', { name: 'Resize second sidebar' });
    await edge.focus();
    for (let i = 0; i < 4; i++) await win.keyboard.press('ArrowRight');
    await expect(edge).toHaveAttribute('aria-valuenow', '240');
    await expect(tabsOf(win)).toHaveCount(5);
    await rested(win);
    expect(await win.locator('.second-sidebar .dock-tab-name').evaluateAll((els) => els.map((e) => getComputedStyle(e).display))).toEqual(Array(5).fill('none'));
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

const strip = (win: Page) => win.locator('.body > .dock-drop-strip');
const head = (win: Page) => win.locator('.second-sidebar .changes-head');
/** A spot on head `h` with nothing of its own: the middle of its empty stretch, between its label and its buttons. */
async function gapIn(h: Locator): Promise<Point> {
  const b = (await h.boundingBox())!;
  const grow = (await h.locator(':scope > .grow').boundingBox())!;
  return { x: grow.x + grow.width / 2, y: b.y + b.height / 2 };
}

test('hidden Second sidebar: a strip to drop on', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await expect(strip(win)).toHaveCount(0);
    await expect(second(win)).toBeVisible();
    await command(app, 'toggle-changes');
    await expect(second(win)).toHaveCount(0);
    const workspace = await boxOf(win.locator('.workspace'));
    await lift(win, icon(win, 'files'), { x: 600, y: 400 });
    // On the right edge of the work area, over it: no column moves.
    await expect(strip(win)).toHaveCount(1);
    const s = (await strip(win).boundingBox())!;
    expect(Math.round(s.width)).toBe(56);
    expect(Math.round(s.x + s.width)).toBe(1280);
    expect(await boxOf(win.locator('.workspace'))).toEqual(workspace);
    await expect(strip(win)).toHaveAttribute('aria-hidden', 'true');
    // The first drag since launch: the strip is an overlay, dashed until the pointer is over it, solid and ringed then;
    // nothing but it is placed against the body row.
    const lines = () => strip(win).evaluate((el) => `${getComputedStyle(el).position} ${getComputedStyle(el).borderTopStyle}`);
    expect(await lines()).toBe('absolute dashed');
    expect(await placedOnBody(win)).toEqual(['dock-drop-strip']);
    await win.mouse.move(s.x + 28, s.y + s.height / 2, { steps: 5 });
    await expect(strip(win)).toHaveClass(/\bis-drop-target\b/);
    expect(await lines()).toBe('absolute solid');
    expect(await ring(strip(win))).toBe('solid');
    await look(win, 'test-results/side-views-drag-strip.png', { animations: 'disabled' });
    expect(await boxOf(win.locator('.workspace'))).toEqual(workspace);
    await win.mouse.up();
    await expect(tab(win, 'files')).toHaveAttribute('aria-selected', 'true');
    await expect(second(win).locator('[data-view="files"]')).toBeVisible();
    await expect.poll(() => savedViews(win)).toEqual({ sidebar: ['sessions', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'files'] });
    await expect(strip(win)).toHaveCount(0);
    await noDrag(win);
    expect(await placedOnBody(win)).toEqual([]);
  } finally {
    await stop(app, home);
  }
});

test('empty Second sidebar', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'scm', 'changes', 'mentioned'], second: [] } });
    await expect(second(win)).toHaveCount(0);
    await expect(strip(win)).toHaveCount(0);
    await lift(win, icon(win, 'scm'), { x: 600, y: 400 });
    await expect(strip(win)).toHaveCount(1);
    const s = (await strip(win).boundingBox())!;
    await win.mouse.move(s.x + 28, s.y + 300, { steps: 5 });
    await expect(strip(win)).toHaveClass(/\bis-drop-target\b/);
    await win.mouse.up();
    await expect(second(win).locator('[data-view="scm"]')).toBeVisible();
    expect((await savedViews(win)).second).toEqual(['scm']);
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('the lone view\'s head', async () => {
  const { app, home, win, project } = await launch();
  try {
    await size(app, win, 1280, 800);
    // A change, so Review has something to open.
    writeFileSync(join(project, 'a.ts'), 'export const a = 2;\n');
    await expect(head(win).locator('.count')).toHaveText('1');
    // A click on the empty area does nothing.
    const gap = await gapIn(head(win));
    await win.mouse.click(gap.x, gap.y);
    await stays(async () => [await second(win).count(), await chip(win).count(), await toast(win).count()], [1, 0, 0]);

    // A press on its buttons never starts a drag, and a click on them does their job.
    const pressAndMove = async (p: Point) => {
      await win.mouse.move(p.x, p.y);
      await win.mouse.down();
      await win.mouse.move(p.x - 40, p.y + 60, { steps: 5 });
      await expect(chip(win)).toHaveCount(0);
      await win.mouse.up();
    };
    const review = win.locator('.second-sidebar .changes-review');
    await pressAndMove(await center(review));
    await win.keyboard.press('Escape');
    const funnel = win.locator('.second-sidebar .changes-head .cf-funnel');
    await pressAndMove(await center(funnel));
    await win.keyboard.press('Escape');
    await review.click();
    await expect(win.locator('.review-view')).toBeVisible();
    await funnel.click();
    const pop = win.locator('.second-sidebar .cf-pop');
    await expect(pop).toBeVisible();

    // The Filters popover sits inside the head: a press on its padding or its section names is its own, as a
    // right-click there is (no view menu).
    const b = (await pop.boundingBox())!;
    await pressAndMove({ x: b.x + 6, y: b.y + 6 });
    await pressAndMove(await center(pop.locator('.cf-k').first()));
    await expect(pop).toBeVisible();
    await win.mouse.click(b.x + 6, b.y + 6, { button: 'right' });
    await stays(async () => [await win.getByRole('menuitem', { name: 'Move to Sidebar' }).count(), await pop.count()], [0, 1], 300);
    await win.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);

    // The context menu: Changes' view menu.
    await win.mouse.click(gap.x, gap.y, { button: 'right' });
    await expect(win.getByRole('menuitem', { name: 'Move to Sidebar' })).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(win.getByRole('menuitem', { name: 'Move to Sidebar' })).toHaveCount(0);

    // Dragged by its head onto the bar between Sessions and Files.
    // A finger drags it rather than panning.
    expect(await touch(head(win))).toBe('none');
    await lift(win, gap, await above(icon(win, 'files')));
    await expect(chip(win)).toHaveText('Changes');
    await expect(chip(win).locator('svg')).toHaveCount(1);
    await expect(icon(win, 'files')).toHaveClass(/\bis-caret-before\b/);
    await look(win, 'test-results/side-views-drag-lone-head.png', { animations: 'disabled' });
    await win.mouse.up();
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Changes', 'Files', 'Find in Files', 'Source Control']);
    await expect(second(win)).toHaveCount(0);
    // Mentioned, which isn't drawn without the chat, was nobody's to move: it is where it was for when it is.
    expect(await savedViews(win)).toEqual({ sidebar: ['sessions', 'changes', 'files', 'search', 'services', 'scm'], second: ['mentioned'] });
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('a lone view whose head sits deeper in its root: Source Control', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'changes', 'mentioned'], second: ['scm'] } });
    const scmHead = win.locator('.second-sidebar .scm-sidebar > .sidebar-head');
    await expect(scmHead).toBeVisible();
    await expect(win.locator('.second-sidebar .dock-tabs')).toHaveCount(0);
    const gap = await gapIn(scmHead);
    // Its view menu on the head.
    await win.mouse.click(gap.x, gap.y, { button: 'right' });
    await expect(win.getByRole('menuitem', { name: 'Move to Sidebar' })).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(win.getByRole('menuitem', { name: 'Move to Sidebar' })).toHaveCount(0);
    // Dragged by its head onto the bar between Sessions and Files; a finger drags it too.
    expect(await touch(scmHead)).toBe('none');
    await lift(win, gap, await above(icon(win, 'files')));
    await expect(chip(win)).toHaveText('Source Control');
    await expect(icon(win, 'files')).toHaveClass(/\bis-caret-before\b/);
    await win.mouse.up();
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Source Control', 'Files', 'Find in Files', 'Changes']);
    await expect(second(win)).toHaveCount(0);
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('swapped', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { swapSidePanels: true });
    await expect(win.locator('.body.is-swapped')).toHaveCount(1);
    await expect(second(win)).toBeVisible();
    await command(app, 'toggle-changes');
    await expect(second(win)).toHaveCount(0);
    await lift(win, icon(win, 'files'), { x: 600, y: 400 });
    await expect(strip(win)).toHaveCount(1);
    const s = (await strip(win).boundingBox())!;
    expect(Math.round(s.x)).toBe(0);
    expect(Math.round(s.width)).toBe(56);
    // Dropped on the strip: Files in front of the Second sidebar, which is back on the left.
    await win.mouse.move(s.x + 28, s.y + s.height / 2, { steps: 5 });
    await expect(strip(win)).toHaveClass(/\bis-drop-target\b/);
    await win.mouse.up();
    await expect(tab(win, 'files')).toHaveAttribute('aria-selected', 'true');
    await expect(second(win).locator('[data-view="files"]')).toBeVisible();
    expect((await boxOf(second(win))).x).toBe(0);
    await expect.poll(() => savedViews(win)).toEqual({ sidebar: ['sessions', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'files'] });
    await noDrag(win);
    await settings(win, { sidebarViews: SCM_BESIDE });
    await expect(tabsOf(win)).toHaveCount(2);
    // The tab row's Source Control onto the bar (on the right now), between Files and Find in Files.
    await lift(win, tab(win, 'scm'), await above(icon(win, 'search')));
    await expect(icon(win, 'search')).toHaveClass(/\bis-caret-before\b/);
    await win.mouse.up();
    await expect.poll(() => ACT_VIEWS(win)).toEqual(['Sessions', 'Files', 'Source Control', 'Find in Files']);
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});

test('from another space', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    await settings(win, { showDocker: 'always' });
    await win.locator('.activity-bar .act-docker').click();
    await expect(win.locator('.activity-bar .act-docker')).toHaveAttribute('aria-pressed', 'true');
    await expect(second(win)).toHaveCount(0);
    await lift(win, icon(win, 'files'), { x: 600, y: 400 });
    await expect(strip(win)).toHaveCount(1);
    const s = (await strip(win).boundingBox())!;
    await win.mouse.move(s.x + 28, s.y + 300, { steps: 5 });
    await expect(strip(win)).toHaveClass(/\bis-drop-target\b/);
    await win.mouse.up();
    // Sessions' space in front again: its Sidebar on Sessions, the Second sidebar on Files.
    await expect(win.locator('.activity-bar .act-docker')).not.toHaveAttribute('aria-pressed', 'true');
    await expect(win.locator('.body > .sidebar.is-docker')).toHaveCount(0);
    await expect(win.locator('.body > aside.sidebar.is-sessions')).toBeVisible();
    await expect(icon(win, 'sessions')).toHaveAttribute('aria-pressed', 'true');
    await expect(second(win).locator('[data-view="files"]')).toBeVisible();
    await noDrag(win);
  } finally {
    await stop(app, home);
  }
});
