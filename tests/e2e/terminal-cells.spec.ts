import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { launch, settings, size, stop } from './side-views-fixture';
import { close, command, launchWithPhone, pairPhone, rowIds } from './iphone-fixture';
import { look } from './shots';

// xterm's cells can change size while the pane stays as it is. Its WebGL renderer draws them on whole device pixels (a
// 7.8 px character takes 7 px on a 1× display, 7.5 px on a 2× one); the DOM renderer it gives way to, once a lost WebGL
// context has not come back, draws them at the character's own width. The columns that filled the pane then run past
// it, showing through the Second sidebar beside it, or stop short of it. The terminal is fitted again, and its program
// told its new size: once, also at a pane width where a fit is never the last word, and not while a phone's size is
// drawn.

type Size = { cols: number; rows: number };
type Sizes = { ptySizes: Size[] };

/** The scrollbar's room at the pane's right edge: xterm's columns stop before it. */
const SCROLLBAR = 14;

/**
 * From here on the page says it is no automated one: an automated page gets the DOM renderer, whose text a test can
 * read in the page, and the terminals made after this the WebGL one, as people's do. False on a machine without WebGL,
 * where they are on the DOM renderer anyway.
 */
const likePeople = (win: Page) => win.evaluate(() => {
  Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
  return !!document.createElement('canvas').getContext('webgl2');
});

/** The terminal in front is drawn by the WebGL renderer: on the DOM one these tests would prove nothing. */
async function expectWebgl(slot: Locator): Promise<void> {
  await expect(slot.locator('.xterm-screen')).toBeVisible({ timeout: 15000 });
  await expect(slot.locator('.xterm-rows')).toHaveCount(0);
}

/** Its WebGL context is lost and does not come back: after 3 s xterm reports it and the app drops the WebGL renderer. */
async function loseWebgl(slot: Locator): Promise<void> {
  await slot.evaluate((el) => {
    for (const c of el.querySelectorAll<HTMLCanvasElement>('.xterm-screen canvas')) c.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  });
  await expect(slot.locator('.xterm-rows')).toBeVisible({ timeout: 10000 });
}

/** A window with one terminal on the WebGL renderer (`webgl` false: this machine has none). */
async function open(): Promise<{ app: ElectronApplication; home: string; win: Page; webgl: boolean }> {
  const { app, home, win } = await launch();
  await size(app, win, 1280, 800);
  const webgl = await likePeople(win);
  await win.getByRole('button', { name: 'Open a terminal' }).click();
  if (webgl) await expectWebgl(win.locator('.terminal-slot:visible'));
  await expect.poll(async () => (await viewSize(win)).cols).toBeGreaterThan(40);
  await watchSizes(app);
  return { app, home, win, webgl };
}

/** Every size the window asks atelierd for from here on, as main receives them. */
const watchSizes = (app: ElectronApplication) => app.evaluate(({ ipcMain }) => {
  const g = globalThis as unknown as Sizes;
  g.ptySizes = [];
  ipcMain.on('term:resize', (_e, a: Size) => { g.ptySizes.push({ cols: a.cols, rows: a.rows }); });
});
const sizesSent = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as Sizes).ptySizes);
const lastSent = async (app: ElectronApplication) => (await sizesSent(app)).at(-1) ?? null;

/** The view's size, as the footer shows it ("120×42"). */
async function viewSize(win: Page): Promise<Size> {
  const m = /(\d+)×(\d+)/.exec(await win.locator('.foot-dim', { hasText: '×' }).innerText());
  return { cols: m ? Number(m[1]) : 0, rows: m ? Number(m[2]) : 0 };
}

/** `stty size` in the terminal in front (on the DOM renderer): the size its program was told. */
async function programSize(win: Page): Promise<Size> {
  const rows = win.locator('.terminal-slot:visible .xterm-rows');
  await win.locator('.terminal-slot:visible .xterm-helper-textarea').focus();
  await win.keyboard.type('echo "SZ-$(stty size | tr \' \' x)-END"');
  await win.keyboard.press('Enter');
  const re = /SZ-(\d+)x(\d+)-END/;
  await expect(rows).toContainText(re, { timeout: 5000 });
  const m = re.exec(await rows.innerText())!;
  return { cols: Number(m[2]), rows: Number(m[1]) };
}

const frames = (win: Page, n: number) => win.evaluate((n) => new Promise<void>((done) => {
  const tick = (left: number) => { if (left) requestAnimationFrame(() => tick(left - 1)); else done(); };
  tick(n);
}), n);

/**
 * xterm's screen against its pane, in px. `past`: how far it runs beyond the pane's right edge, `under`: beyond the
 * Second sidebar's left edge (0 or less: it stays clear of them). `spare`: the room for columns it leaves empty.
 * `cell`: one column's width. `host`: the pane's.
 */
async function placed(win: Page): Promise<{ past: number; under: number; spare: number; cell: number; host: number }> {
  const { cols } = await viewSize(win);
  return win.locator('.terminal-slot:visible').evaluate((slot, o) => {
    const host = slot.querySelector('.terminal-host')!.getBoundingClientRect();
    const screen = slot.querySelector('.xterm-screen')!.getBoundingClientRect();
    const second = document.querySelector('.body > .second-sidebar')!.getBoundingClientRect();
    return { past: screen.right - host.right, under: screen.right - second.left, spare: host.width - o.scrollbar - screen.width, cell: screen.width / o.cols, host: host.width };
  }, { cols, scrollbar: SCROLLBAR });
}

/**
 * The terminal fills its pane and ends inside it: as many columns as fit (less than one more column of room left; the
 * screen's width is rounded to a px), clear of what is beside the pane.
 */
async function expectFitted(win: Page): Promise<void> {
  await expect.poll(async () => {
    const p = await placed(win);
    return p.past <= 0.5 && p.under <= 0.5 && p.spare > -1 && p.spare < p.cell + 1 ? 'fitted' : JSON.stringify(p);
  }, { timeout: 5000 }).toBe('fitted');
}

test('a terminal whose WebGL renderer gives way to the DOM one is fitted to its pane again', async () => {
  const { app, home, win, webgl } = await open();
  try {
    test.skip(!webgl, 'no WebGL on this machine: the terminal is on the DOM renderer from the start');
    await expectFitted(win);
    const before = await viewSize(win);

    await loseWebgl(win.locator('.terminal-slot:visible'));

    // Wider cells: fewer columns fit, and the program knows.
    await expect.poll(async () => (await viewSize(win)).cols).toBeLessThan(before.cols);
    await expectFitted(win);
    const after = await viewSize(win);
    await expect.poll(() => lastSent(app)).toEqual(after);
    await look(win, 'test-results/terminal-cells/renderer-swap.png', { settle: 300 });
  } finally { await stop(app, home); }
});

test('a terminal on a display of another density is fitted to its pane again', async () => {
  const { app, home, win, webgl } = await open();
  try {
    test.skip(!webgl, 'no WebGL on this machine: the DOM renderer draws its cells the same at every density');
    await expectFitted(win);
    const before = await viewSize(win);
    const was = await placed(win);

    // Twice the density, as on another display: the window and the pane keep their size, the cells of whole device
    // pixels come out wider (7 → 7.5 px from 1× to 2×, 7.5 → 7.75 px from 2× to 4×).
    const dpr = await win.evaluate(() => window.devicePixelRatio);
    const cdp = await win.context().newCDPSession(win);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: dpr * 2, mobile: false });
    await expect.poll(async () => (await placed(win)).cell, { timeout: 5000 }).toBeGreaterThan(was.cell + 0.1);

    await expect.poll(async () => (await viewSize(win)).cols).toBeLessThan(before.cols);
    await expectFitted(win);
    expect((await placed(win)).host, 'the pane kept its width').toBe(was.host);
    const after = await viewSize(win);
    await expect.poll(() => lastSent(app)).toEqual(after);
    await look(win, 'test-results/terminal-cells/other-density.png', { settle: 300 });
  } finally { await stop(app, home); }
});

/**
 * The DOM renderer's arithmetic. `cols` columns are as wide as their characters' widths summed and rounded to a px,
 * each cell its share of that; a fit proposes as many of those cells as the room holds. A cell's width so depends on
 * how many there are, and at some widths of room a fit at n columns proposes n + 1 and one at n + 1 proposes n.
 */
const proposed = (char: number, dpr: number, room: number, cols: number) => Math.max(2, Math.floor(room / (Math.round(char * dpr * cols / dpr) / cols)));
/** The widest such room narrower than `below` px, if any. */
function restlessRoom(char: number, dpr: number, below: number): number | undefined {
  for (let room = below - 1; room > 300; room--) {
    const about = Math.floor(room / char);
    for (let n = about - 2; n <= about + 1; n++) if (proposed(char, dpr, room, n) === n + 1 && proposed(char, dpr, room, n + 1) === n) return room;
  }
  return undefined;
}

/**
 * What a fit of the terminal in front works with, as xterm's fit takes it from the page: the `room` for columns in px,
 * the columns it would `propose` for the cells drawn now, a character's width as xterm measures it, the density.
 */
async function fitOf(win: Page): Promise<{ room: number; propose: number; char: number; dpr: number }> {
  const { cols } = await viewSize(win);
  return win.locator('.terminal-slot:visible').evaluate((slot, o) => {
    const xterm = slot.querySelector<HTMLElement>('.xterm')!;
    const pad = getComputedStyle(xterm);
    const room = Math.max(0, parseInt(getComputedStyle(xterm.parentElement!).width)) - parseInt(pad.paddingLeft) - parseInt(pad.paddingRight) - o.scrollbar;
    const font = getComputedStyle(slot.querySelector('.xterm-rows')!);
    const pen = new OffscreenCanvas(100, 100).getContext('2d')!;
    pen.font = `${font.fontSize} ${font.fontFamily}`;
    const cell = slot.querySelector('.xterm-screen')!.getBoundingClientRect().width / o.cols;
    return { room, propose: Math.max(2, Math.floor(room / cell)), char: pen.measureText('W').width, dpr: window.devicePixelRatio };
  }, { cols, scrollbar: SCROLLBAR });
}

test('at a pane width where one more fit would change its columns again, a terminal keeps the size its pane gave it', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    // 14 px: an 8.4 px character, whose 56 columns take 470 px and 57 take 479 px.
    await settings(win, { terminalFontSize: 14 });
    await win.getByRole('button', { name: 'Open a terminal' }).click();
    const slot = win.locator('.terminal-slot:visible');
    await expect(slot.locator('.xterm-rows')).toBeVisible({ timeout: 15000 });
    await expect.poll(async () => (await viewSize(win)).cols).toBeGreaterThan(40);
    await watchSizes(app);

    // The pane narrowed to such a width.
    const wide = await fitOf(win);
    const room = restlessRoom(wide.char, wide.dpr, wide.room);
    expect(room, `no pane narrower than ${wide.room} px where a fit is not the last word, for a ${wide.char} px character`).toBeDefined();
    await slot.evaluate((el: HTMLElement, px) => { el.style.right = `${px}px`; }, wide.room - room!);
    await expect.poll(async () => (await fitOf(win)).room).toBe(room);

    // Fitted by its pane, the settled size told to the program: and there it stays, though a fit now would give
    // another size. Nothing more is sent, frame after frame.
    await frames(win, 30);
    const fitted = await viewSize(win);
    expect((await fitOf(win)).propose, 'a fit now would change the columns').not.toBe(fitted.cols);
    const sent = (await sizesSent(app)).length;
    await frames(win, 30);
    expect(await viewSize(win)).toEqual(fitted);
    expect((await sizesSent(app)).slice(sent), 'sizes sent to the program with nothing changing').toEqual([]);
    expect(await lastSent(app)).toEqual(fitted);
    expect((await placed(win)).past).toBeLessThanOrEqual(0.5);
  } finally { await stop(app, home); }
});

test('a terminal whose cells changed while a phone owned its size: back to the window, it fits its pane and its program knows', async () => {
  test.setTimeout(180_000);
  const l = await launchWithPhone({}, { size: [1280, 800] });
  const { app, win, phone } = l;
  try {
    await pairPhone(app, win, phone);
    // The fixture's terminal is on the DOM renderer: a second one, made now, on the WebGL one.
    const first = await rowIds(win);
    test.skip(!await likePeople(win), 'no WebGL on this machine: the terminal is on the DOM renderer from the start');
    await command(app, 'new-terminal');
    await expect(win.locator('.tab')).toHaveCount(2, { timeout: 10000 });
    const slot = win.locator('.terminal-slot:visible');
    await expectWebgl(slot);
    const id = (await rowIds(win)).find((x) => !first.includes(x))!;
    await expectFitted(win);
    const before = await viewSize(win);

    // The phone opens it at its own size: drawn at that size here too.
    await phone.state((s) => (s.sessions as { id: string }[]).some((x) => x.id === id), 10000);
    expect(await phone.attach(id, 50, 12)).toMatchObject({ t: 'snapshot', id });
    await expect(slot.locator('.size-note')).toContainText('Sized for iPhone');
    await expect.poll(() => viewSize(win)).toEqual({ cols: 50, rows: 12 });
    await watchSizes(app);

    // The WebGL renderer gives way meanwhile. The size stays the phone's: the window asks for none.
    await loseWebgl(slot);
    await frames(win, 10);
    expect(await viewSize(win)).toEqual({ cols: 50, rows: 12 });
    await expect(slot.locator('.size-note')).toHaveCount(1);
    expect(await sizesSent(app)).toEqual([]);

    // The phone goes: the pane's size again, of fewer columns than the window last asked for, and the program has it.
    await phone.close();
    await expect(slot.locator('.size-note')).toHaveCount(0, { timeout: 10000 });
    await expectFitted(win);
    const after = await viewSize(win);
    expect(after.cols).toBeLessThan(before.cols);
    expect(await programSize(win)).toEqual(after);
    await look(win, 'test-results/terminal-cells/after-phone.png', { settle: 300 });
  } finally { await close(l); }
});
