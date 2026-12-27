import { expect, test, type Page } from '@playwright/test';
import { command, launch, size, stop } from './side-views-fixture';
import { look } from './shots';

// A terminal's WebGL renderer holds tens of MB of GPU memory, seen or not, and a page has room for 16 of their contexts.
// Only the terminals on screen have one, with the one just left; coming back to the others they take one again, at the
// size they had, with their program told nothing.

type Contexts = { webgl: WebGL2RenderingContext[] };

/**
 * From here on the page says it is no automated one (an automated page gets the DOM renderer, whose text a test can
 * read), and remembers every WebGL context it makes. False on a machine without WebGL.
 */
const likePeople = (win: Page) => win.evaluate(() => {
  Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
  if (!document.createElement('canvas').getContext('webgl2')) return false;
  const g = globalThis as unknown as Contexts;
  g.webgl = [];
  const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...a: unknown[]) => unknown;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
    const c = get.apply(this, a);
    if (c instanceof WebGL2RenderingContext && !g.webgl.includes(c)) g.webgl.push(c);
    return c;
  } as typeof HTMLCanvasElement.prototype.getContext;
  return true;
});
/** The page's WebGL contexts: still holding GPU memory, and made so far. */
const contexts = (win: Page) => win.evaluate(() => {
  const all = (globalThis as unknown as Contexts).webgl;
  return { live: all.filter((c) => !c.isContextLost()).length, made: all.length };
});
const cols = async (win: Page) => Number(/(\d+)×/.exec(await win.locator('.foot-dim', { hasText: '×' }).innerText())?.[1] ?? 0);

test('only the terminals on screen, and the one just left, hold a WebGL renderer; the others take one when shown again', async () => {
  const { app, home, win } = await launch();
  try {
    await size(app, win, 1280, 800);
    test.skip(!await likePeople(win), 'no WebGL on this machine');
    const tabs = win.locator('.tab');
    const slot = win.locator('.terminal-slot:visible');
    /** On the WebGL renderer: the DOM one's rows are not there. */
    const onWebgl = async () => { await expect(slot.locator('.xterm-screen canvas').first()).toBeVisible(); await expect(slot.locator('.xterm-rows')).toHaveCount(0); };

    await win.getByRole('button', { name: 'Open a terminal' }).click();
    await onWebgl();
    await expect.poll(() => cols(win)).toBeGreaterThan(40);
    const fitted = await cols(win);
    await win.locator('.xterm-helper-textarea:visible').focus();
    await win.keyboard.type('printf "first terminal\\n%.0s" 1 2 3 4 5\n');
    for (let n = 2; n <= 5; n++) {
      await command(app, 'new-terminal');
      await expect(tabs).toHaveCount(n, { timeout: 10000 });
      await onWebgl();
    }
    await expect.poll(() => contexts(win)).toEqual({ live: 2, made: 5 });

    // Back to the first: a renderer again, the size it had, no word to its program.
    await app.evaluate(({ ipcMain }) => {
      const g = globalThis as unknown as { sizes: string[] };
      g.sizes = [];
      ipcMain.on('term:resize', (_e, a: { cols: number; rows: number }) => { g.sizes.push(`${a.cols}x${a.rows}`); });
    });
    await tabs.first().click();
    await onWebgl();
    await expect.poll(() => contexts(win)).toEqual({ live: 2, made: 6 });
    expect(await cols(win)).toBe(fitted);
    expect(new Set(await app.evaluate(() => (globalThis as unknown as { sizes: string[] }).sizes)).size, 'one size at most: the one it had').toBeLessThanOrEqual(1);
    await look(win, 'test-results/terminal-webgl/back-to-the-first.png', { settle: 300 });

    // The one just left is as it was: back and forth makes nothing new.
    for (const i of [4, 0, 4, 0]) { await tabs.nth(i).click(); await onWebgl(); }
    expect(await contexts(win)).toEqual({ live: 2, made: 6 });

    // A closed terminal's goes with it.
    await command(app, 'close-tab');
    await expect(tabs).toHaveCount(4, { timeout: 10000 });
    await expect.poll(async () => (await contexts(win)).live).toBeLessThanOrEqual(2);
  } finally { await stop(app, home); }
});
