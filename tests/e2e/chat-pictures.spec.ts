import { expect, test, type JSHandle, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { noise, picture, shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, command, face, field, hand, launch, menu, paste, reopen, stop, type Launched } from './chat-app';
import { talking, type Talk } from './chat-talk';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// What is given to the chat's field that is no text: a picture goes with the message, any other file is named in it.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts writes in the chat');

const dock = (win: Page) => chat(win).locator('.chat-dock');
const last = (win: Page) => chat(win).locator('.chat-turn').last();
const button = (win: Page, name: string) => dock(win).getByRole('button', { name, exact: true });
const notice = (win: Page) => dock(win).getByRole('status');
/** The pictures of the message being written, by their names; and one of them. */
const pictures = (win: Page) => dock(win).locator('.chat-chip.is-picture');
const names = (win: Page) => pictures(win).evaluateAll((all) => all.map((e) => e.textContent));
const drawn = (l: Locator) => expect(l.locator('img')).toHaveAttribute('src', /^data:image\/webp;base64,.{100}/);
/** How large they were made. */
const sizes = (win: Page) => pictures(win).locator('img').evaluateAll((all) => all.map((e) => { const { naturalWidth, naturalHeight } = e as HTMLImageElement; return [naturalWidth, naturalHeight]; }));
const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);

/** Whether what is dragged is taken there: the system lets nothing be dropped where it isn't. */
const taken = (on: Locator, type: 'dragover' | 'drop', dataTransfer: JSHandle<DataTransfer>) => on.evaluate((e, { type, dataTransfer }) => !e.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true })), { type, dataTransfer });
const drag = async (on: Locator, type: 'dragstart' | 'dragover' | 'dragleave' | 'drop' | 'dragend', dataTransfer: JSHandle<DataTransfer>) => on.dispatchEvent(type, { dataTransfer });
/** It stays over it, still, for as long as `meanwhile` takes. */
async function held(on: Locator, dataTransfer: JSHandle<DataTransfer>, meanwhile: () => Promise<void>): Promise<void> {
  const over = await on.evaluateHandle((e, dataTransfer) => setInterval(() => e.dispatchEvent(new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true })), 50), dataTransfer);
  await meanwhile();
  await over.evaluate((timer) => clearInterval(timer));
}

/** Some pictures, in a folder beside the project's. */
function drawings(l: Launched): string {
  const pics = join(realpathSync(join(l.project, '..')), 'My pictures');
  mkdirSync(pics);
  // As macOS names a screenshot.
  for (const [name, w, h] of [['cart.png', 960, 600], ['Screenshot 2026-12-30 at 7.09.01\u202fAM.png', 400, 900], ['icon.png', 32, 32]] as const) writeFileSync(join(pics, name), Buffer.from(picture(w, h), 'base64'));
  return pics;
}
/** The shop's session on its chat, and those pictures. */
async function shopped(l: Launched): Promise<{ t: Talk; pics: string }> {
  writeShop(l.project);
  const pics = drawings(l);
  return { t: await talking(l, 'Checkout totals', shop), pics };
}

test('pictures that are pasted go with the message: small over its words, large at a click, and out of it again', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { t, pics } = await shopped(l), [cart, phone, icon] = ['cart.png', 'Screenshot 2026-12-30 at 7.09.01\u202fAM.png', 'icon.png'].map((n) => join(pics, n)) as [string, string, string];
    // A screenshot is no file yet; it is kept as one, for this person alone.
    await paste(win, { shots: [picture(960, 600)] });
    await expect(pictures(win)).toHaveText(['Pasted picture']);
    await drawn(pictures(win));
    const kept = join(l.home, 'chat', 'images'), [its] = readdirSync(kept);
    expect([its, statSync(join(kept, its!)).mode & 0o777]).toEqual([expect.stringMatching(/\.png$/), 0o600]);
    // Files copied in Finder come with their names as text: those aren't words of the message.
    await paste(win, { files: [cart, phone, icon], text: 'cart.png\nScreenshot 2026-12-30 at 7.09.01\u202fAM.png\nicon.png' });
    expect(await names(win)).toEqual(['Pasted picture', 'cart.png', 'Screenshot 2026-12-30 at 7.09.01\u202fAM.png', 'icon.png']);
    for (let i = 1; i < 4; i++) await drawn(pictures(win).nth(i));
    // Made small in their own shape, and a small one left as it is.
    expect(await sizes(win)).toEqual([[400, 250], [400, 250], [178, 400], [32, 32]]);
    await expect(field(win)).toHaveValue('');
    await expect(field(win)).toBeFocused();
    await expect(button(win, 'Send')).toHaveAttribute('aria-disabled', 'false');
    // Cells copied from a sheet come with a picture of them: it is their text that is meant.
    await paste(win, { text: 'Does it look\tlike this?', shots: [picture()] });
    await expect(field(win)).toHaveValue('Does it look\tlike this?');
    expect(await pictures(win).count()).toBe(4);
    await look(win, `${SHOTS}/pictures.png`, { settle: 300 });

    // As large as it is, whichever way it goes; the keyboard is back where it was.
    const large = chat(win).getByRole('dialog');
    await pictures(win).nth(1).getByRole('button').first().click();
    await expect(large.locator('img')).toHaveJSProperty('naturalWidth', 960);
    await look(win, `${SHOTS}/pictures-large.png`, { settle: 300 });
    await win.keyboard.press('Escape');
    await expect(large).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    await pictures(win).nth(2).getByRole('button', { name: 'Take it out' }).click();
    expect(await names(win)).toEqual(['Pasted picture', 'cart.png', 'icon.png']);
    await expect(field(win)).toBeFocused();
    // From the keyboard too: before the words, the last one first.
    await win.keyboard.press('Shift+Tab');
    await win.keyboard.press('Enter');
    expect(await names(win)).toEqual(['Pasted picture', 'cart.png']);
    await expect(field(win)).toBeFocused();

    await win.keyboard.press('Enter');
    await expect(pictures(win)).toHaveCount(0);
    await expect(last(win).locator('.chat-pic img')).toHaveCount(2);
    await look(win, `${SHOTS}/pictures-going.png`, { settle: 100 });
    await t.takes('[Image #1] [Image #2] Does it look\tlike this?', picture(960, 600), picture(960, 600));
    await expect(chat(win).locator('.is-going')).toHaveCount(0);
    await expect(last(win).locator('.chat-pic img')).toHaveCount(2);
    await expect(last(win).locator('.chat-bub')).toHaveText('Does it look\tlike this?');
    expect(t.box.pasted).toEqual([join(kept, its!), cart]);
    await expect(field(win)).toHaveValue('');
  } finally { await stop(l); }
});

test('one that is sent before it is kept goes all the same; those of a message that isn’t sent yet are there after a restart', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { t, pics } = await shopped(l), [broken, heavy] = ['broken.png', 'heavy.png'].map((n) => join(pics, n)) as [string, string];
    writeFileSync(broken, 'none');
    writeFileSync(heavy, Buffer.from(noise(400, 400), 'base64'));
    const shot = await hand(l.win, { shots: [picture(1600, 1000)] });
    // Both in one go: nothing had the time to be kept.
    await field(l.win).evaluate((e, clipboardData) => {
      e.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    }, shot);
    await t.takes('[Image #1]', picture());
    await expect(pictures(l.win)).toHaveCount(0);
    await l.win.keyboard.type('And this one?');
    await paste(l.win, { files: [join(pics, 'cart.png'), broken, heavy] });
    for (const i of [0, 2]) await drawn(pictures(l.win).nth(i));
    // One that would weigh too much is made smaller still.
    expect(await sizes(l.win)).toEqual([[400, 250], [200, 200]]);
    await reopen(l, [1166, 900]);
    await expect(pictures(l.win)).toHaveText(['cart.png', 'broken.png', 'heavy.png'], { timeout: 20_000 });
    for (const i of [0, 2]) await drawn(pictures(l.win).nth(i));
    await expect(field(l.win)).toHaveValue('And this one?');
    // Nothing is left of what couldn't be drawn, and that is said; of the other what was saved is small.
    await pictures(l.win).nth(1).getByRole('button').first().click();
    await expect(l.win.locator('.toast')).toHaveText('This picture can’t be read any more');
    await pictures(l.win).first().getByRole('button').first().click();
    await expect(chat(l.win).getByRole('dialog').locator('img')).toHaveJSProperty('naturalWidth', 400);
  } finally { await stop(l); }
});

test('files dropped anywhere on the chat are in the message: pictures with it, the others by their names', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { pics } = await shopped(l), page = chat(win).getByRole('log'), over = chat(win).locator('.chat-drop');
    await win.keyboard.type('Look at');
    const its = await hand(win, { files: [join(l.project, 'src', 'cart', 'total.ts'), join(pics, 'cart.png'), join(pics, 'icon.png')] });
    // It is the chat's, not the window's, which would open them. It says so without a break, however long that takes.
    await chat(win).evaluate((e) => { const w = window as unknown as { shown: number }; w.shown = 0; new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) if ((n as Element).matches?.('.chat-drop')) w.shown++; }).observe(e, { childList: true }); });
    await held(page, its, async () => {
      await expect(over).toHaveText('Drop to add to your message');
      await expect(win.locator('.file-drop-pill:not(.chat-drop *)')).toHaveCount(0);
      // What says so isn't what it falls on: that is the chat, all of it.
      expect(await over.evaluate((e) => { const { x, y, width, height } = e.getBoundingClientRect(); return !!document.elementFromPoint(x + width / 2, y + height / 2)?.closest('.chat-drop'); })).toBe(false);
      await look(win, `${SHOTS}/pictures-drop.png`, { settle: 400 });
      await win.waitForTimeout(400);
      await expect(over).toHaveCount(1);
    });
    expect(await win.evaluate(() => (window as unknown as { shown: number }).shown)).toBe(1);
    // Gone with the mouse, though nothing tells that it has left the window; and at once where something does.
    await expect(over).toHaveCount(0, { timeout: 2000 });
    /** Whether it still says so, two frames after the mouse went there. */
    const says = (to: 'inside' | 'outside') => page.evaluate(async (e, { to, dataTransfer }) => {
      e.dispatchEvent(new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true }));
      e.dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: to === 'inside' ? e.firstElementChild : document.querySelector('.session-row') }));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      return document.querySelector('.chat-drop') !== null;
    }, { to, dataTransfer: its });
    // One made by a test keeps nothing of what is written there.
    await its.evaluate((d) => { Object.defineProperty(d, 'dropEffect', { value: 'none', writable: true }); });
    await drag(page, 'dragover', its);
    expect(await its.evaluate((d) => d.dropEffect)).toBe('copy');
    expect([await says('inside'), await says('outside')]).toEqual([true, false]);
    expect(await taken(page, 'dragover', its)).toBe(true);
    await expect(over).toHaveCount(1);
    // Wherever the keyboard was, one goes on writing.
    await page.focus();
    expect(await taken(page, 'drop', its)).toBe(true);
    await expect(over).toHaveCount(0, { timeout: 100 });
    await expect(field(win)).toHaveValue('Look at @src/cart/total.ts ');
    expect(await names(win)).toEqual(['cart.png', 'icon.png']);
    await expect(field(win)).toBeFocused();
    await expect(win.locator('.tab', { hasText: 'total.ts' })).toHaveCount(0);
    // What is selected stays, and what was dropped is undone as what is typed.
    await field(win).evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(0, 4));
    await drag(field(win), 'drop', await hand(win, { files: [join(l.project, 'src', 'cart', 'tiers.ts')] }));
    await expect(field(win)).toHaveValue('Look @src/cart/tiers.ts at @src/cart/total.ts ');
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue('Look at @src/cart/total.ts ');

    // A row of Files, as well.
    await command(l, 'view-files');
    await win.locator('.tree-row', { hasText: 'src' }).first().click();
    await win.locator('.tree-row', { hasText: 'checkout' }).first().click();
    const row = win.locator('.tree-row', { hasText: 'sum.ts' }), dt = await win.evaluateHandle(() => new DataTransfer());
    await drag(row, 'dragstart', dt);
    await drag(page, 'dragover', dt);
    await expect(over).toHaveCount(1);
    await drag(page, 'drop', dt);
    await drag(row, 'dragend', dt);
    await expect(field(win)).toHaveValue('Look @src/checkout/sum.ts at @src/cart/total.ts ');
    // A folder is named as one, as by the menu.
    await win.keyboard.press('Meta+z');
    const folder = win.locator('.tree-row', { hasText: 'checkout' }).first(), its2 = await win.evaluateHandle(() => new DataTransfer());
    for (const [on, type] of [[folder, 'dragstart'], [page, 'dragover'], [page, 'drop'], [folder, 'dragend']] as const) await drag(on, type, its2);
    await expect(field(win)).toHaveValue('Look @src/checkout/ at @src/cart/total.ts ');
    // Something else that is dragged over is nothing to it: words are the field's own to take.
    const words = await hand(win, { text: 'words' });
    expect([await taken(field(win), 'dragover', words), await taken(field(win), 'drop', words)]).toEqual([false, false]);
    await expect(over).toHaveCount(0);
  } finally { await stop(l); }
});

test('side by side a drop is for the chat it falls on, whose pane is the one in use from then on; what is in a message goes along to a window of its own', async () => {
  const l = await launch({ size: [1400, 900] });
  try {
    const { win } = l, pics = drawings(l), ids: Record<string, string> = {};
    const of = (name: string, w = win) => w.locator(`.chat-host[data-chat="${ids[name]}"]`), chips = (name: string, w = win) => of(name, w).locator('.chat-chip');
    for (const name of ['Alfa', 'Beta']) {
      await claudeSession(win, name);
      await face(win, 'Chat').click();
      ids[name] = (await chat(win).getAttribute('data-chat'))!;
    }
    await win.locator('.session-row', { hasText: 'Alfa' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Open to the Side' }).click();
    await expect(of('Alfa').getByRole('textbox')).toBeFocused();
    const its = await hand(win, { files: [join(pics, 'cart.png')] });
    await held(of('Beta').getByRole('log'), its, async () => {
      await expect(of('Beta').locator('.chat-drop')).toHaveCount(1);
      await expect(of('Alfa').locator('.chat-drop')).toHaveCount(0);
    });
    await drag(of('Beta').getByRole('log'), 'drop', its);
    await expect(chips('Beta')).toHaveText(['cart.png']);
    await drawn(chips('Beta'));
    await expect(chips('Alfa')).toHaveCount(0);
    await expect(of('Beta').getByRole('textbox')).toBeFocused();
    await expect(win.locator('.session-row.is-selected')).toContainText('Beta');
    await menu(l.app, 'Unsplit');
    await win.locator('.tab', { hasText: 'Beta' }).click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(chips('Beta', pop)).toHaveText(['cart.png'], { timeout: 20_000 });
    await drawn(chips('Beta', pop));
    await drag(of('Beta', pop).getByRole('log'), 'drop', await hand(pop, { files: [join(pics, 'icon.png')] }));
    await expect(chips('Beta', pop)).toHaveText(['cart.png', 'icon.png']);
  } finally { await stop(l); }
});

test('the button in the field gives them too, and says no more of them than a message can have', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { pics } = await shopped(l);
    const add = button(win, 'Add pictures and files');
    // Somebody always listens: in the moment before it is listened for again a dialog would be the system's own.
    win.on('filechooser', () => {});
    const choose = async (files: string[], press = () => add.click()) => { const dialog = win.waitForEvent('filechooser'); await press(); const d = await dialog; expect(d.isMultiple()).toBe(true); await d.setFiles(files); };
    await choose([join(pics, 'icon.png'), join(l.project, 'src', 'cart', 'total.ts')]);
    await expect(field(win)).toHaveValue('@src/cart/total.ts ');
    expect(await names(win)).toEqual(['icon.png']);
    await expect(field(win)).toBeFocused();
    // The same one can be chosen again, and is there once. Chosen with the keyboard, that is back in the field.
    expect(await dock(win).locator('input[type="file"]').inputValue()).toBe('');
    await add.focus();
    await choose([join(pics, 'icon.png')], () => win.keyboard.press('Enter'));
    await expect(field(win)).toBeFocused();
    await expect(pictures(win)).toHaveCount(1);
    const many = Array.from({ length: 21 }, (_, i) => { const f = join(pics, `step ${i + 1}.png`); writeFileSync(f, Buffer.from(picture(300, 200), 'base64')); return f; });
    await choose(many);
    await expect(pictures(win)).toHaveCount(20);
    await expect(win.locator('.toast')).toContainText('A message has 20 pictures at most');
    // Said over the field, not on it.
    expect(await win.locator('.toast').evaluate((e) => document.querySelector('.chat-dock')!.getBoundingClientRect().top - e.getBoundingClientRect().bottom)).toBeGreaterThan(0);
    await expect(win.locator('.chat-chip.is-picture img')).toHaveCount(20);
    // Some rows of them, and the top of the next: there is more.
    expect(await dock(win).locator('.chat-chips').evaluate((e) => [e.scrollHeight > e.clientHeight, (e.clientHeight - parseFloat(getComputedStyle(e).paddingTop)) % 30])).toEqual([true, 9]);
    await look(win, `${SHOTS}/pictures-many.png`, { settle: 300 });
  } finally { await stop(l); }
});

test('a command takes them behind its words; one that takes none says so, and goes without them', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { t, pics } = await shopped(l);
    await paste(win, { files: [join(pics, 'cart.png')] });
    await win.keyboard.type('/comp');
    // Its name is offered as without them.
    await expect(dock(win).getByRole('listbox').getByRole('option')).toHaveCount(1);
    await win.keyboard.press('Tab');
    await win.keyboard.type('the cart');
    await win.keyboard.press('Enter');
    await expect(notice(win)).toContainText('/compact takes no pictures');
    expect([t.box.went, await names(win)]).toEqual([[], ['cart.png']]);
    await expect(field(win)).toHaveValue('/compact the cart');
    await look(win, `${SHOTS}/pictures-none.png`, { settle: 300 });
    await button(win, 'Send without them').click();
    await expect.poll(() => t.box.went).toEqual(['/compact the cart']);
    await expect(field(win)).toHaveValue('');
    await expect(field(win)).toBeFocused();
    expect(await names(win)).toEqual(['cart.png']);
    await expect(notice(win)).toBeEmpty();
    await win.keyboard.type('/tidy the cart');
    await win.keyboard.press('Enter');
    await expect.poll(() => t.box.went.at(-1)).toBe('/tidy the cart [Image #1]');
    await expect(pictures(win)).toHaveCount(0);
  } finally { await stop(l); }
});

test('in a line for the shell a picture is a path; beside a picture a ! is a sign like any other', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { pics } = await shopped(l);
    await win.keyboard.type('!ls ');
    await paste(win, { files: [join(pics, 'cart.png')] });
    await expect(field(win)).toHaveValue(`ls ${pics.replaceAll(' ', '\\ ')}/cart.png `);
    await expect(pictures(win)).toHaveCount(0);
    await win.keyboard.press('Meta+a');
    await win.keyboard.press('Backspace');
    await win.keyboard.press('Escape');
    await paste(win, { files: [join(pics, 'cart.png')] });
    await win.keyboard.type('!');
    await expect(field(win)).toHaveValue('!');
    await expect(dock(win).locator('.is-shell')).toHaveCount(0);
  } finally { await stop(l); }
});

test('what waits in line shows its pictures, and has them when it is taken back', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { t, pics } = await shopped(l), rows = dock(win).locator('.chat-wait');
    await t.asks('Round the totals');
    const files = ['cart.png', 'icon.png', 'Screenshot 2026-12-30 at 7.09.01\u202fAM.png'].map((n) => join(pics, n));
    await paste(win, { files: files.slice(0, 1) });
    await drawn(pictures(win));
    await win.keyboard.type('It must look like this');
    await win.keyboard.press('Enter');
    await t.waits('[Image #1] It must look like this');
    await paste(win, { files, shots: [picture()] });
    for (let i = 0; i < 4; i++) await drawn(pictures(win).nth(i));
    await win.keyboard.press('Enter');
    await paste(win, { files, shots: [picture()] });
    for (let i = 0; i < 4; i++) await drawn(pictures(win).nth(i));
    await win.keyboard.type('or like these');
    await win.keyboard.press('Enter');
    await expect(rows).toHaveCount(3);
    await expect(rows.locator('.chat-wait-w')).toHaveText(['It must look like this', '4 pictures', '+1or like these']);
    const told = rows.getByRole('img', { name: /picture/ });
    await expect(told.first()).toHaveAccessibleName('1 picture');
    await expect(told.first().locator('img')).toHaveCount(1);
    // Three of them are enough to know them by; how many there are is said once.
    await expect(rows.nth(1).locator('.chat-wait-pics img')).toHaveCount(3);
    await expect(told).toHaveCount(2);
    await expect(told.last()).toHaveAccessibleName('4 pictures');
    await look(win, `${SHOTS}/pictures-line.png`, { settle: 300 });
    await win.keyboard.press('ArrowUp');
    await expect(pictures(win)).toHaveCount(4);
    for (let i = 0; i < 4; i++) await drawn(pictures(win).nth(i));
    await expect(field(win)).toHaveValue('or like these');
    await expect(rows).toHaveCount(2);
  } finally { await stop(l); }
});

test('it fits, at any width and in any theme', async () => {
  const l = await launch({ size: [1166, 900], box: true, prefs: { interfaceSize: 'default' } });
  try {
    const { win } = l, { t, pics } = await shopped(l);
    await t.asks('Round the totals');
    const long = join(pics, 'a very long name for a picture that nobody would ever want to read whole.png');
    writeFileSync(long, Buffer.from(picture(300, 200), 'base64'));
    const files = ['cart.png', 'icon.png'].map((n) => join(pics, n));
    await paste(win, { files: [...files, long], shots: [picture()] });
    for (let i = 0; i < 4; i++) await drawn(pictures(win).nth(i));
    await win.keyboard.type('It must look like this, with the discount under the total and the taxes under the discount');
    await win.keyboard.press('Enter');
    await expect(dock(win).locator('.chat-wait')).toHaveCount(1);
    await paste(win, { files: [long, ...files] });
    for (let i = 0; i < 3; i++) await drawn(pictures(win).nth(i));
    await win.keyboard.type('And this?');
    const parts = ['.chat-wait', '.chat-wait-pics', '.chat-wait-w', '.chat-chip', '.chat-chip > button', '.chat-tools > *', '.chat-write'];
    for (const [width, height] of [[1166, 900], [830, 700], [690, 560]] as const) {
      // What is scrolled out of the row of pictures lies under the rest, for all this can tell.
      if (width === 690) await pictures(win).last().getByRole('button', { name: 'Take it out' }).click();
      await l.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w!, h!); }, [width, height]);
      await expect.poll(() => win.evaluate(() => window.outerWidth)).toBe(width);
      await rested(win);
      expect([width, await layoutProblems(dock(win), parts)]).toEqual([width, NO_PROBLEMS]);
      await look(win, `${SHOTS}/pictures-${width}.png`, { settle: 200 });
    }
    // In the narrowest, what waits has its words, and what it waits for is short.
    expect(await dock(win).locator('.chat-wait').evaluate((e) => { const [words, em] = ['.chat-wait-w', 'em'].map((s) => e.querySelector(s)!.getBoundingClientRect()); return [words!.width > 150, em!.height < 40]; })).toEqual([true, true]);
    // A name gives way, and its picture and what takes it out don't.
    const chip = pictures(win).first();
    expect(await chip.evaluate((e) => { const name = e.querySelector('button > span')!, [img, x] = ['img', '.chat-chip-x'].map((s) => e.querySelector(s)!.getBoundingClientRect().width); return [name.scrollWidth > name.clientWidth, img, x]; })).toEqual([true, 26, 18]);
    await l.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setContentSize(1166, 900); });
    await set(win, { theme: 'daylight' });
    await look(win, `${SHOTS}/pictures-light.png`, { settle: 400 });
  } finally { await stop(l); }
});
