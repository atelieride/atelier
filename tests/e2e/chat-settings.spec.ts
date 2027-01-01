import { expect, test, type Page } from '@playwright/test';
import type { AtelierApi } from '../../src/shared/api';
import { Story, cart, chatter } from '../support/chat-story';
import { SHOTS, chat, claudeSession, entry, field, fromEnd, launch, palette, reading, stop, type Launched } from './chat-app';
import { talking } from './chat-talk';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// What Settings has of the chat: how wide it is, and what a new session shows first.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const sheet = (win: Page) => win.getByRole('dialog', { name: 'Settings' });
/** Settings, at the chat's section. */
async function settings(win: Page): Promise<void> {
  await win.getByRole('button', { name: 'Settings' }).click();
  await sheet(win).getByRole('navigation').getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(sheet(win).getByRole('heading', { name: 'Chat', exact: true })).toBeVisible();
}
const choice = (win: Page, of: string, name: string) => sheet(win).getByRole('radiogroup', { name: of }).getByRole('radio', { name, exact: true });
const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);

const page = (win: Page) => chat(win).getByRole('log');
/** The chat is this wide: the window less what is beside it. */
async function wide(l: Launched, px: number): Promise<void> {
  await l.app.evaluate(({ BrowserWindow }, w) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w, 900); }, 618 + px);
  await expect.poll(async () => Math.round((await chat(l.win).boundingBox())!.width)).toBe(px);
  await rested(l.win);
}
/** How much room is left of it and right of it in the chat. */
const beside = (win: Page, what: string) => chat(win).evaluate((e, what) => {
  const all = e.getBoundingClientRect(), it = e.querySelector(what)!.getBoundingClientRect();
  return [Math.round(it.left - all.left), Math.round(all.right - it.right)];
}, what);
const both = async (win: Page) => ({ words: await beside(win, '.chat-col'), field: await beside(win, '.chat-field') });

test('as wide as lines are easy to read, or as its pane: chosen in Settings, or from the palette', async () => {
  const l = await launch({ size: [1600, 900] });
  try {
    const { win } = l;
    await reading(l, 'Checkout', (o) => cart(o).toString());
    await wide(l, 1000);
    expect(await both(win)).toEqual({ words: [140, 140], field: [128, 128] });

    await settings(win);
    await expect(choice(win, 'Chat width', 'Fixed')).toBeChecked();
    await choice(win, 'Chat width', 'Wide').click();
    await expect(choice(win, 'Chat width', 'Wide')).toBeChecked();
    await look(win, `${SHOTS}/settings-chat.png`, { settle: 300 });
    await win.keyboard.press('Escape');
    // All of it but for the marks' own room, at the right.
    await expect.poll(() => both(win)).toEqual({ words: [34, 46], field: [22, 22] });
    await look(win, `${SHOTS}/wide-1000.png`, { settle: 300 });

    const toggle = async (was: string) => {
      await palette(l, 'wide chat');
      await expect(entry(win, 'Wide chat')).toContainText(was);
      await win.keyboard.press('Enter');
    };
    await toggle('on');
    await expect.poll(() => both(win)).toEqual({ words: [140, 140], field: [128, 128] });
    await expect(field(win)).toBeFocused();
    await toggle('Wide chat');
    await expect.poll(() => both(win)).toEqual({ words: [34, 46], field: [22, 22] });
  } finally { await stop(l); }
});

test('wide, everything of it holds together, from a sliver to a whole screen; where a pane is narrow nothing changes', async () => {
  const l = await launch({ size: [1600, 900], prefs: { chatWidth: 'wide', interfaceSize: 'default' } });
  try {
    const { win } = l;
    await reading(l, 'Checkout', (o) => chatter(cart(o), 60).toString());
    await expect(chat(win).locator('.chat-tick').first()).toBeVisible();
    for (const px of [1500, 1000, 820, 819, 700, 548, 400, 280]) {
      await wide(l, px);
      const marks = px >= 820, side = px > 560 ? 22 : 14;
      expect(await both(win), `${px}`).toEqual({ words: marks ? [34, 46] : [side, px > 560 ? 22 : 14], field: [side, side] });
      if (px <= 700) {
        await set(win, { chatWidth: 'fixed' });
        await rested(win);
        expect(await both(win), `${px}, fixed`).toEqual({ words: [side, side], field: [side, side] });
        await set(win, { chatWidth: 'wide' });
        await rested(win);
      }
      for (const at of ['its end', 'further up']) {
        if (at !== 'its end') await page(win).evaluate((e) => { e.scrollTop = 400; });
        await rested(win);
        // (What a question asks may take more lines, wide or not.)
        for (const what of ['.chat-turn', '.chat-dock']) expect(await layoutProblems(chat(win), ['.chat-marks', what]), `${px}, ${at}`).toEqual({ ...NO_PROBLEMS, wrapped: expect.any(Array) });
        expect(await page(win).evaluate((e) => e.scrollWidth - e.clientWidth), `${px}, ${at}: sideways`).toBe(0);
        await look(win, `${SHOTS}/wide-${px}-${at === 'its end' ? 'end' : 'up'}.png`, { settle: 200 });
      }
      await page(win).evaluate((e) => { e.scrollTop = e.scrollHeight; });
    }
  } finally { await stop(l); }
});

test('what is being read stays there as the width changes, and so does the end', async () => {
  const l = await launch({ size: [1600, 900] });
  try {
    const { win } = l;
    await reading(l, 'A long one', (o) => chatter(new Story(o), 60).toString());
    await wide(l, 1100);
    await set(win, { chatWidth: 'wide' });
    await expect.poll(() => beside(win, '.chat-field')).toEqual([22, 22]);
    await expect.poll(() => fromEnd(win)).toBe(0);
    // Somewhere in the middle of it: the line being read stays at the point it was at.
    const line = (put?: number) => page(win).evaluate((e, put) => {
      const row = [...e.querySelectorAll<HTMLElement>('[data-row^="prompt:"]')].find((r) => r.textContent?.startsWith('Prompt 40.'))!, at = () => row.getBoundingClientRect().top - e.getBoundingClientRect().top;
      if (put !== undefined) { e.dispatchEvent(new WheelEvent('wheel')); e.scrollTop += at() - put; }
      return Math.round(at());
    }, put);
    // Turns above it take their real height as they are drawn for the first time.
    await expect.poll(async () => { const was = await line(); if (was !== 60) await line(60); await rested(win); return was; }).toBe(60);
    for (const to of ['fixed', 'wide', 'fixed']) {
      await set(win, { chatWidth: to });
      await expect.poll(() => beside(win, '.chat-field')).toEqual(to === 'wide' ? [22, 22] : [178, 178]);
      await rested(win);
      expect(Math.abs(await line() - 60), to).toBeLessThanOrEqual(1);
    }
  } finally { await stop(l); }
});

test('off until it is turned on in Settings: then the session in front has both faces, and off again only its terminal', async () => {
  const l = await launch({ on: false });
  try {
    const { win } = l, on = sheet(win).getByRole('switch', { name: 'Chat view' }), faces = win.getByRole('radiogroup', { name: 'Show this session as' });
    await claudeSession(win, 'Checkout');
    await expect(faces).toHaveCount(0);
    await settings(win);
    await expect(sheet(win).locator('.beta-chip')).toHaveText('Beta');
    await expect(on).not.toBeChecked();
    await expect(sheet(win).getByRole('radiogroup')).toHaveCount(0);
    await look(win, `${SHOTS}/settings-chat-off.png`, { settle: 300 });
    await on.click();
    await expect(on).toBeChecked();
    await expect(on).toBeFocused();
    await expect(choice(win, 'New sessions open in', 'Terminal')).toBeChecked();
    await expect(choice(win, 'Chat width', 'Fixed')).toBeChecked();
    expect(await layoutProblems(sheet(win), ['.set-content'])).toEqual({ ...NO_PROBLEMS, wrapped: expect.any(Array) });
    await look(win, `${SHOTS}/settings-chat-on.png`, { settle: 300 });
    await win.keyboard.press('Escape');
    await expect(faces).toBeVisible();

    await settings(win);
    await on.click();
    await expect(sheet(win).getByRole('radiogroup')).toHaveCount(0);
    await expect(on).toBeFocused();
    await win.keyboard.press('Escape');
    await expect(faces).toHaveCount(0);
    await expect(win.locator('.toast')).toHaveCount(0);
  } finally { await stop(l); }
});

test('turned off with messages in line, it says they were not sent; turned on again, they are there to send', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, waiting = chat(win).locator('.chat-wait');
    const t = await talking(l, 'Checkout', (o) => cart(o));
    t.box.opens('dialog open');
    for (const [n, words] of ['Round it at the end', 'In the receipts too'].entries()) {
      await field(win).fill(words);
      await win.keyboard.press('Enter');
      await expect(waiting).toHaveCount(n + 1);
    }
    await settings(win);
    const on = sheet(win).getByRole('switch', { name: 'Chat view' });
    await on.click();
    await expect(win.locator('.toast')).toContainText('2 messages waiting in the chat were not sent. Turn it on again to send them.');
    await expect(win.locator('.toast')).toHaveClass(/is-info/);
    await look(win, `${SHOTS}/settings-chat-left.png`, { settle: 300 });
    await on.click();
    await win.keyboard.press('Escape');
    await expect(waiting).toHaveCount(2);
    await expect(chat(win).getByRole('button', { name: 'Send', exact: true })).toBeVisible();
    await look(win, `${SHOTS}/settings-chat-again.png`, { settle: 300 });
  } finally { await stop(l); }
});
