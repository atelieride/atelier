import { expect, test, type Locator, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { block } from '../support/chat-box';
import { shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, command, face, farBy, field, fromEnd, hold, launch, menu, palette, reopen, say, stop, terminal, type Launched } from './chat-app';
import { talking } from './chat-talk';
import { NO_PROBLEMS, eachFrame, layoutProblems, rested, type Frames } from './layout';
import { look } from './shots';

// The chat's field: what is written in it goes to Claude as it is written, at once or when its moment comes; what didn't
// go in is in the field again, and nothing written is ever lost.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts writes in the chat');

const page = (win: Page) => chat(win).getByRole('log');
const dock = (win: Page) => chat(win).locator('.chat-dock');
const last = (win: Page) => chat(win).locator('.chat-turn').last();
/** What waits over the field, a line each: its words, and what it waits for. */
const waits = (win: Page) => dock(win).locator('.chat-wait').evaluateAll((all) => all.map((e) => [...e.querySelectorAll('.chat-wait-w, em')].map((x) => x.textContent).join(' | ')));
const button = (win: Page, name: string) => dock(win).getByRole('button', { name, exact: true });
/** What was said to who listens to the page, one after the other. */
const spoken = (win: Page) => chat(win).locator('[aria-live="polite"].sr-only > p').allTextContents();
const caret = (win: Page) => field(win).evaluate((e: HTMLTextAreaElement) => [e.selectionStart, e.selectionEnd]);
const drawn = (win: Page) => win.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
/** What reached the terminal, in hexadecimal. */
const typed = (l: Launched) => (existsSync(l.env.ATELIER_FAKE_KEYS_FILE!) ? readFileSync(l.env.ATELIER_FAKE_KEYS_FILE!, 'utf8') : '');

/** What a paste gives the field, with nothing of the clipboard's. */
const pasteIn = (at: Locator, text: string) => at.evaluate((e, text) => {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, text);
const paste = (win: Page, text: string) => pasteIn(field(win), text);
/** What the clipboard would have of a copy there, or a cut; null: what the browser itself puts there. */
const copied = (at: Locator, type: 'copy' | 'cut' = 'copy') => at.evaluate((e, type) => {
  const data = new DataTransfer();
  return e.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true })) ? null : data.getData('text/plain');
}, type);
const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);

interface Shown { at: number[]; going: boolean; line: number }
/** From here on, as each frame is shown: where in the page the bubbles with those words are, whether they were on their way, and how many wait in line. */
async function watch(win: Page, words: string): Promise<void> {
  await eachFrame(win);
  await page(win).evaluate((e, words) => {
    const seen: Shown[] = [], w = window as unknown as Frames & { seen: Shown[] };
    w.seen = seen;
    w.eachFrame(() => {
      const all = [...e.querySelectorAll('.chat-bub')].filter((b) => b.textContent === words), over = e.getBoundingClientRect().top - e.scrollTop;
      if (all.length > 0) seen.push({ at: all.map((b) => Math.round(b.getBoundingClientRect().top - over)), going: !!all.at(-1)!.closest('.is-going'), line: document.querySelectorAll('.chat-wait').length });
    });
  }, words);
}
const seen = (win: Page) => win.evaluate(() => (window as unknown as { seen: Shown[] }).seen);

test('what is written goes to Claude: it is in the conversation at once, and stays where it is when Claude has it', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    // The keyboard is there as soon as the chat is.
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveAttribute('placeholder', 'Ask for a change, / for commands, @ for files');
    await expect(button(win, 'Send')).toHaveAttribute('aria-disabled', 'true');
    await look(win, `${SHOTS}/write-empty.png`, { settle: 300 });
    await win.keyboard.press('Enter');
    await win.keyboard.type('Round it at the end,');
    await win.keyboard.press('Shift+Enter');
    await win.keyboard.type('and tell me where else');
    await win.keyboard.press('Alt+Enter');
    await win.keyboard.type('a total is worked out.');
    const text = 'Round it at the end,\nand tell me where else\na total is worked out.';
    await expect(field(win)).toHaveValue(text);
    await look(win, `${SHOTS}/write-lines.png`, { settle: 300 });
    await watch(win, text);
    await win.keyboard.press('Enter');
    await expect(field(win)).toHaveValue('');
    await expect(last(win).locator('.chat-bub')).toHaveText(text);
    await expect.poll(async () => (await seen(win)).length).toBeGreaterThan(0);
    await t.takes(text);
    await expect(chat(win).locator('.is-going')).toHaveCount(0);
    await expect(last(win).locator('.chat-live')).toBeVisible();
    expect(t.box.went).toEqual([text]);
    await look(win, `${SHOTS}/write-sent.png`, { settle: 300 });
    // One bubble, from the Enter on, and always in the same place.
    const all = await seen(win);
    expect([all[0]!.going, all.at(-1)!.going]).toEqual([true, false]);
    expect(new Set(all.map((x) => x.at.join()))).toEqual(new Set([String(all[0]!.at[0])]));
    expect(all.filter((x) => x.line > 0)).toEqual([]);

    // Words being put together by an input method aren't sent by the Enter that ends them.
    const keys = await win.context().newCDPSession(win);
    await keys.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 });
    await keys.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await drawn(win);
    expect(await waits(win)).toEqual([]);
    await keys.send('Input.insertText', { text: '日本' });
    await expect(field(win)).toHaveValue('日本');
    await win.keyboard.press('Meta+Enter');
    await t.waits('日本');
    // The Send button does the same, and the keyboard stays in the field.
    await win.keyboard.type('And the receipts');
    await button(win, 'Send').click();
    await t.waits('日本', 'And the receipts');
    await expect(field(win)).toBeFocused();
    // Claude Code has them; with nobody there to ask it for them, they can't be taken back.
    await expect(button(win, 'Take back')).toHaveCount(2);
    t.cut();
    await expect(button(win, 'Take back')).toHaveCount(0);
    expect(await waits(win)).toHaveLength(2);
  } finally { await stop(l); }
});

test('while Claude works a message waits in line over the field: it is taken back, goes in at the next step, or stops Claude', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Where else is a total worked out?');
    t.text('Let me look.');
    await expect(field(win)).toHaveAttribute('placeholder', 'Write now, it goes in at the next step');
    const send = async (text: string) => { await win.keyboard.type(text); await win.keyboard.press('Enter'); };
    const place = () => field(win).evaluate((e) => e.getBoundingClientRect().bottom);
    const was = await place();
    await send('Look in src/admin too');
    await send('And tell me which ones round');
    await expect.poll(() => waits(win)).toEqual(['Look in src/admin too | goes in at the next step', 'And tell me which ones round | goes in at the next step']);
    await t.waits('Look in src/admin too', 'And tell me which ones round');
    expect((await spoken(win)).slice(-2)).toEqual(Array(2).fill('goes in at the next step'));
    // They came over the field, which didn't move; and the conversation is still at its end.
    expect(await place()).toBe(was);
    expect(await fromEnd(win)).toBe(0);
    await look(win, `${SHOTS}/write-line.png`, { settle: 300 });
    // One way to have them all in at once; and back from the field, button by button, to the conversation.
    await expect(button(win, 'Stop and send')).toHaveCount(1);
    const first = dock(win).locator('.chat-wait').first(), second = dock(win).locator('.chat-wait').last();
    for (const at of [button(win, 'Stop and send'), second.getByRole('button', { name: 'Take back' }), first.getByRole('button', { name: 'Take back' }), button(win, 'Stop'), page(win)]) {
      await win.keyboard.press('Shift+Tab');
      await expect(at).toBeFocused();
    }
    await win.keyboard.press('Escape');
    // With something written, Up moves in it; the tip says that key only where it does the same.
    const taken = second.getByRole('button', { name: 'Take back' }), up = (...held: boolean[]) => field(win).evaluate((e, held) => { for (const repeat of held) e.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', repeat, bubbles: true, cancelable: true })); }, held);
    await expect(taken).toHaveAttribute('data-kbd', '↑');
    await win.keyboard.type('Or');
    await expect(taken).not.toHaveAttribute('data-kbd');
    await win.keyboard.press('ArrowUp');
    expect(await caret(win)).toEqual([0, 0]);
    await win.keyboard.press('Meta+a');
    await win.keyboard.press('Backspace');
    await expect(taken).toHaveAttribute('data-kbd', '↑');
    // Held down since then it is no other press.
    await up(true, true);
    await win.waitForTimeout(100);
    await t.waits('Look in src/admin too', 'And tell me which ones round');

    // Up, in the empty field, takes the last one back, once however fast it is pressed; the button any of them.
    await up(false, false);
    await expect(field(win)).toHaveValue('And tell me which ones round');
    expect(await waits(win)).toEqual(['Look in src/admin too | goes in at the next step']);
    await drawn(win);
    await expect(dock(win).getByRole('status')).toBeEmpty();
    await t.waits('Look in src/admin too');
    await win.keyboard.type(', by file');
    await win.keyboard.press('Enter');
    await expect.poll(() => waits(win)).toHaveLength(2);
    // While one is on its way back, Up takes no other.
    await first.getByRole('button', { name: 'Take back' }).evaluate((e: HTMLElement) => { e.click(); e.closest('.chat-dock')!.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })); });
    await expect(field(win)).toHaveValue('Look in src/admin too');
    await expect(field(win)).toBeFocused();
    await t.waits('And tell me which ones round, by file');
    await win.keyboard.press('Enter');
    await t.waits('And tell me which ones round, by file', 'Look in src/admin too');

    // The step is over: Claude reads them, and they are in the conversation.
    t.said('Let me look.').reads();
    await expect.poll(() => waits(win)).toEqual([]);
    await expect(chat(win).locator('.chat-bub')).toContainText(['And tell me which ones round, by file', 'Look in src/admin too']);

    // Stopped: what is in line waits for the person, each with its way out, and one Send for all of them.
    await send('Only the cart');
    await send('Then stop there');
    await t.waits('Only the cart', 'Then stop there');
    await expect(button(win, 'Stop')).toBeVisible();
    await win.keyboard.press('Escape');
    await t.stopped();
    await expect.poll(() => waits(win)).toEqual(['Only the cart | you stopped Claude', 'Then stop there | you stopped Claude']);
    // It is true of both: said once.
    expect((await spoken(win)).filter((w) => w === 'you stopped Claude')).toHaveLength(1);
    await expect(button(win, 'Stop')).toHaveCount(0);
    await expect(button(win, 'Stop and send')).toHaveCount(0);
    await look(win, `${SHOTS}/write-stopped.png`, { settle: 300 });
    await dock(win).locator('.chat-wait').getByRole('button', { name: 'Send', exact: true }).click();
    await t.takes('Only the cart');
    await t.waits('Then stop there');

    // Stop and send: Claude leaves what it is at, and reads them now.
    await button(win, 'Stop and send').click();
    await expect.poll(() => t.box.went.at(-1)).toBe('Then stop there');
    await expect(field(win)).toBeFocused();
  } finally { await stop(l); }
});

test('nothing goes in under a request or a menu, and what didn’t go in says why: in the field again, or in its line', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    const notice = dock(win).getByRole('status');
    // Claude Code has something open: the message waits for that to be closed.
    t.box.opens('dialog open');
    await win.keyboard.type('Round it at the end');
    await win.keyboard.press('Enter');
    await expect.poll(() => waits(win)).toEqual(['Round it at the end | goes once Claude Code’s menu is closed']);
    await look(win, `${SHOTS}/write-menu.png`, { settle: 300 });
    expect(t.box.answered).toEqual([]);
    t.box.key('\x1b');
    await t.takes('Round it at the end');
    await expect.poll(() => waits(win)).toEqual([]);
    await t.over(2);

    // Its field didn't take the text as it is: it is here again, where it can be changed, until it is.
    const odd = () => { t.box.text = 'Someone else’s'; return { text: 'Someone else’s' }; };
    t.box.instead('fill', odd);
    await win.keyboard.type('In the receipts too');
    await win.keyboard.press('Enter');
    await expect(notice).toContainText('Not sent');
    await expect(field(win)).toHaveValue('In the receipts too');
    await look(win, `${SHOTS}/write-not-sent.png`, { settle: 300 });
    await win.keyboard.type('.');
    await expect(notice).toHaveText('');
    // With the same words in the field again, nothing is said of them.
    await win.keyboard.press('Backspace');
    await expect(field(win)).toHaveValue('In the receipts too');
    await drawn(win);
    await expect(notice).toHaveText('');
    await win.keyboard.type('.');
    t.box.text = '';

    // With something else written meanwhile, it waits over the field and says why; and goes again when told.
    t.box.instead('fill', odd);
    t.meanwhile('hold', () => win.keyboard.type('Another thing'));
    await win.keyboard.press('Enter');
    await expect.poll(() => waits(win)).toEqual([expect.stringMatching(/^In the receipts too\. \| not sent: /)]);
    await expect(field(win)).toHaveValue('Another thing');
    await expect(chat(win).locator('[aria-live="polite"]')).toContainText('not sent: ');
    await look(win, `${SHOTS}/write-not-sent-line.png`, { settle: 300 });
    t.box.text = '';
    await button(win, 'Send again').click();
    await t.takes('In the receipts too.');
    await expect(field(win)).toHaveValue('Another thing');
    await expect.poll(() => waits(win)).toEqual([]);
    expect(t.box.went).toEqual(['Round it at the end', 'In the receipts too.']);

    // A stop that comes to nothing says that Claude goes on, for as long as it does.
    t.box.escapes = 99;
    await win.keyboard.press('Escape');
    await expect(notice).toContainText('Claude goes on: Claude Code didn’t answer');
    await t.over(2);
    await expect(notice).toHaveText('');
    // That was of the turn it was said of: of the next one, nothing.
    await t.asks('And the receipts');
    await expect(button(win, 'Stop')).toBeVisible();
    await drawn(win);
    await expect(notice).toHaveText('');
  } finally { await stop(l); }
});

test('what is being written stays: through the terminal, another session, a reload and Atelier closed', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    writeShop(l.project);
    await talking(l, 'Checkout totals', shop);
    await l.win.keyboard.type('Half a thought');
    for (let i = 0; i < 7; i++) await l.win.keyboard.press('ArrowLeft');
    await face(l.win, 'Terminal').click();
    await expect(terminal(l.win)).toBeVisible();
    await expect(chat(l.win)).toHaveCount(0);
    // The caret is where it was, too.
    await face(l.win, 'Chat').click();
    await expect(field(l.win)).toBeFocused();
    await l.win.keyboard.type('new ');
    await expect(field(l.win)).toHaveValue('Half a new thought');
    await l.win.keyboard.press('End');
    await l.win.locator('.btn-new').click();
    await l.win.getByRole('menuitem', { name: 'Claude Session' }).click();
    await l.win.keyboard.press('Enter');
    await expect(l.win.locator('.session-row')).toHaveCount(2);
    await expect(chat(l.win)).toHaveCount(0);
    await l.win.locator('.session-row', { hasText: 'Checkout totals' }).click();
    await expect(field(l.win)).toHaveValue('Half a new thought');
    await l.win.keyboard.type(', and more');
    await l.win.reload();
    await expect(field(l.win)).toHaveValue('Half a new thought, and more', { timeout: 20000 });
    // Also what was written right before.
    await field(l.win).focus();
    await l.win.keyboard.type('; then go');
    await reopen(l, [1166, 900]);
    await expect(field(l.win)).toHaveValue('Half a new thought, and more; then go', { timeout: 20000 });
    // Nothing of it reached a terminal, whose first key is the one typed there.
    await face(l.win, 'Terminal').click();
    await expect(terminal(l.win).getByRole('textbox')).toBeFocused();
    await l.win.keyboard.type('y');
    await expect.poll(() => typed(l)).toBe('79\n');
  } finally { await stop(l); }
});

test('what was written in the terminal is offered, and taken; what isn’t taken stays there around a message', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await face(win, 'Terminal').click();
    t.box.text = 'And in the receipts?';
    await face(win, 'Chat').click();
    await expect.poll(() => waits(win)).toEqual(['And in the receipts? | Typed in the terminal']);
    expect((await spoken(win)).at(-1)).toBe('Typed in the terminal: And in the receipts?');
    await look(win, `${SHOTS}/write-offer.png`, { settle: 300 });
    await win.keyboard.type('First of all, round it');
    await win.keyboard.press('Enter');
    await t.takes('First of all, round it');
    await expect.poll(() => t.box.text).toBe('And in the receipts?');
    await expect.poll(() => waits(win)).toEqual([]);
    await t.over(2);
    await face(win, 'Terminal').click();
    await face(win, 'Chat').click();
    await button(win, 'Take it here').click();
    await expect(field(win)).toHaveValue('And in the receipts?');
    await expect(field(win)).toBeFocused();
    expect(await waits(win)).toEqual([]);
    expect(t.box.text).toBe('');
  } finally { await stop(l); }
});

test('a long paste is one word in the field, and goes whole; what Atelier adds goes there too, and is undone', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    const log = Array.from({ length: 42 }, (_, i) => `at checkout ${i + 1}: total is ${(i * 1.1).toFixed(2)}`).join('\n'), mark = '[Pasted text #1 +42 lines]';
    await win.keyboard.type('Why does this fail? ');
    await paste(win, log);
    await expect(field(win)).toHaveValue(`Why does this fail? ${mark}`);
    await expect(dock(win).locator('.chat-chip')).toHaveText(/Pasted text #1.*42 lines/);
    await look(win, `${SHOTS}/write-paste.png`, { settle: 300 });
    await dock(win).locator('.chat-chip').getByRole('button', { name: 'Pasted text #1' }).click();
    await expect(win.getByRole('dialog', { name: 'Pasted text #1' })).toContainText('at checkout 42: total is 45.10');
    await look(win, `${SHOTS}/write-paste-open.png`, { settle: 300 });
    await win.keyboard.press('Escape');
    // One thing under the hands: the arrows go over it, a deletion takes it whole, and it can be undone.
    await field(win).focus();
    await win.keyboard.press('End');
    await win.keyboard.press('ArrowLeft');
    expect(await caret(win)).toEqual([20, 20]);
    await win.keyboard.press('Delete');
    await expect(field(win)).toHaveValue('Why does this fail? ');
    await expect(dock(win).locator('.chat-chip')).toHaveCount(0);
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue(`Why does this fail? ${mark}`);
    await win.keyboard.press('End');
    await win.keyboard.press('Backspace');
    await expect(field(win)).toHaveValue('Why does this fail? ');
    await win.keyboard.press('Meta+z');
    await dock(win).locator('.chat-chip').getByRole('button', { name: 'Take it out' }).click();
    await expect(field(win)).toHaveValue('Why does this fail? ');
    await win.keyboard.press('Meta+z');
    // Half of it taken away by some other way takes all of it; what an undo brings back is left as it comes.
    const keys = await win.context().newCDPSession(win), all = `Why does this fail? ${mark}`;
    await win.keyboard.press('End');
    await keys.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87, modifiers: 2, commands: ['deleteWordBackward'] });
    await expect(field(win)).toHaveValue('Why does this fail? ');
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue(/ \[Pasted text .*[^\]]$/);
    const half = await field(win).inputValue();
    await win.keyboard.press('End');
    await win.keyboard.type(all.slice(half.length));
    await expect(dock(win).locator('.chat-chip')).toHaveCount(1);
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue(half);
    await win.keyboard.type(all.slice(half.length));
    // Two lines are words like any others.
    await win.keyboard.press('End');
    await paste(win, '\nThe first line,\r\nand the second');
    await expect(field(win)).toHaveValue(`Why does this fail? ${mark}\nThe first line,\nand the second`);

    // A file mentioned from Files is in the field, at the caret, while the keyboard is elsewhere; and is undone all the same.
    await command(l, 'view-files');
    const mention = async () => { await win.locator('.tree-row', { hasText: 'package.json' }).click({ button: 'right' }); await win.getByRole('menuitem', { name: 'Mention in Session' }).click(); };
    const back = async () => { await field(win).focus(); await win.keyboard.press('Meta+z'); await expect(field(win)).toHaveValue(`Why does this fail? ${mark}\nThe first line,\nand the second`); };
    await mention();
    await expect(field(win)).toHaveValue(/and the second @package\.json $/);
    await back();
    // A word of its own among the others too, with one blank at each side.
    await field(win).evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(3, 3));
    await mention();
    await expect(field(win)).toHaveValue(/^Why @package\.json does this fail\? /);
    expect(await caret(win)).toEqual(Array(2).fill('Why @package.json '.length));
    await back();
    await command(l, 'view-sessions');
    await field(win).press('Enter');
    // Claude is told what was pasted, as by the terminal; the message has it as the field had, on its way and once it is there.
    const said = last(win).locator('.chat-bub'), chip = said.getByRole('button', { name: /^Pasted text #1/ });
    await expect(said).toHaveText('Why does this fail? Pasted text #142 lines The first line, and the second');
    // Where it is in the conversation, and how large: what Claude does comes under it.
    const place = () => said.evaluate((e) => { const { left, top, width, height } = e.getBoundingClientRect(); return [left, top + e.closest('[role="log"]')!.scrollTop, width, height].map(Math.round); });
    const was = await place();
    await t.takes(`Why does this fail? ${block(log)}\nThe first line,\nand the second`);
    await expect(chat(win).locator('.is-going')).toHaveCount(0);
    await expect(said).toHaveText('Why does this fail? Pasted text #142 lines The first line, and the second');
    expect(await place()).toEqual(was);
    await chip.click();
    await expect(win.getByRole('dialog', { name: 'Pasted text #1' })).toContainText('at checkout 42: total is 45.10');
    await win.keyboard.press('Escape');
    expect(typed(l)).not.toContain(Buffer.from('package.json').toString('hex'));

    // In line it is a word too, and it comes back as one.
    await field(win).focus();
    await win.keyboard.type('And here? ');
    await paste(win, log.replaceAll('total', 'tax'));
    await win.keyboard.press('Enter');
    await t.waits(`And here? ${block(log.replaceAll('total', 'tax'))}`);
    expect(await waits(win)).toEqual(['And here? Pasted text #142 lines | goes in at the next step']);
    await look(win, `${SHOTS}/write-paste-sent.png`, { settle: 300 });
    await button(win, 'Take back').click();
    await expect(field(win)).toHaveValue(`And here? ${mark}`);
    await expect(dock(win).locator('.chat-chips .chat-chip')).toHaveText(/Pasted text #1.*42 lines/);
  } finally { await stop(l); }
});

test('with the keyboard alone: what is typed over the conversation is for the field; Esc and ⌘. stop Claude; nothing reaches the terminal', async () => {
  const l = await launch({ size: [1166, 600], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    // From the field back to the conversation, whose keys scroll; a letter brings the keyboard, and itself, to the field.
    await win.keyboard.press('Shift+Tab');
    await expect(page(win)).toBeFocused();
    const top = () => page(win).evaluate((e) => Math.round(e.scrollTop));
    const end = await top();
    expect(end).toBeGreaterThan(100);
    await win.keyboard.press('Home');
    await expect.poll(top).toBe(0);
    await win.keyboard.type('Why');
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('Why');
    expect(await top()).toBe(0);
    // The keys that paste, too: what they paste comes after them, where the keyboard is by then.
    await page(win).focus();
    await page(win).dispatchEvent('keydown', { key: 'v', metaKey: true, bubbles: true, cancelable: true });
    await pasteIn(win.locator(':focus'), ' not?');
    await expect(field(win)).toHaveValue('Why not?');
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue('Why');
    // With one line in it the page keys are still the conversation's.
    await win.keyboard.press('PageDown');
    await expect.poll(top).toBe(end);
    await win.keyboard.press('Shift+Tab');
    await win.keyboard.press('Escape');
    await expect(field(win)).toBeFocused();
    await win.keyboard.type(' not?');
    await expect(field(win)).toHaveValue('Why not?');
    // Nothing to stop: Esc does nothing, however often.
    for (let i = 0; i < 3; i++) await win.keyboard.press('Escape');
    await win.keyboard.press('Meta+.');
    await drawn(win);
    expect(t.box.got.filter((k) => k === '\x1b')).toEqual([]);

    await t.asks('Where else is a total worked out?');
    await expect(button(win, 'Stop')).toBeVisible();
    await win.keyboard.press('Shift+Tab');
    await win.keyboard.press('Meta+.');
    await t.stopped();
    await expect(field(win)).toHaveValue('Why not?');
    await t.asks('And in the receipts?');
    await button(win, 'Stop').click();
    await t.stopped();
    await expect(field(win)).toBeFocused();
    // One Esc for each, and nothing else.
    const escapes = () => t.box.got.filter((k) => k === '\x1b').length;
    expect(escapes()).toBe(2);
    expect(typed(l).split('\n').filter((k) => k !== '' && k !== '1b')).toEqual([]);

    // A line for the shell: drawn as one, until it is run or left. The Esc that leaves it stops nothing; the next one does.
    await win.keyboard.press('Meta+a');
    await win.keyboard.press('Backspace');
    await t.asks('And the taxes?');
    await expect(button(win, 'Stop')).toBeVisible();
    await win.keyboard.type('!npm test');
    await expect(dock(win).getByRole('textbox', { name: 'A command for the shell' })).toHaveValue('npm test');
    await expect(dock(win)).toContainText('Runs in this project; Claude reads the output');
    await look(win, `${SHOTS}/write-shell.png`, { settle: 300 });
    await win.keyboard.press('Escape');
    await expect(dock(win).getByRole('textbox', { name: 'Message to Claude' })).toHaveValue('npm test');
    expect(escapes()).toBe(2);
    await win.keyboard.press('Escape');
    await t.stopped();
    expect(escapes()).toBe(3);
    await win.keyboard.press('Meta+a');
    await win.keyboard.press('Backspace');
    await win.keyboard.type('!');
    await expect(dock(win).getByRole('textbox', { name: 'A command for the shell' })).toHaveValue('');
    await win.keyboard.press('Backspace');
    await expect(dock(win).getByRole('textbox', { name: 'Message to Claude' })).toHaveValue('');

    // What is sent is seen where it goes: the conversation is at its end then. While Claude works it waits over the field, and what is read stays.
    const up = async () => { await win.keyboard.press('Shift+Tab'); await expect(page(win)).toBeFocused(); await win.keyboard.press('Home'); await expect.poll(top).toBe(0); };
    await up();
    await win.keyboard.type('Go on');
    await win.keyboard.press('Enter');
    await expect.poll(() => fromEnd(win)).toBe(0);
    expect(await top()).toBeGreaterThan(100);
    await t.takes('Go on');
    await up();
    await win.keyboard.type('And the taxes');
    await win.keyboard.press('Enter');
    await t.waits('And the taxes');
    await drawn(win);
    expect(await top()).toBe(0);

    // However long a key that stops Claude is held, it is asked once: by ⌘., wherever the keyboard is, and by Esc.
    await l.app.evaluate(({ ipcMain }) => {
      const its = globalThis as unknown as { stops: number };
      its.stops = 0;
      ipcMain.removeHandler('chat:stop');
      ipcMain.handle('chat:stop', () => { its.stops++; return { ok: false, why: 'idle' }; });
    });
    const stops = async () => { await win.waitForTimeout(100); return l.app.evaluate(() => (globalThis as unknown as { stops: number }).stops); };
    await page(win).focus();
    await win.keyboard.down('Meta');
    await hold(win, '.');
    await win.keyboard.up('Meta');
    expect(await stops()).toBe(1);
    await field(win).focus();
    await hold(win, 'Escape');
    expect(await stops()).toBe(2);
  } finally { await stop(l); }
});

test('while words pour in the page goes where the keys say, from the field too, and stays there', async () => {
  const l = await launch({ size: [1166, 600], box: true });
  let over = false, pours: Promise<void> | null = null;
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Go on');
    t.text('It goes on.\n\n');
    // A paragraph for every frame: the page gets longer in each.
    pours = (async () => { for (let i = 1; !over; i++) { t.more(`Line ${i} of the answer.\n\n`); await new Promise((r) => { setTimeout(r, 12); }); } })();
    await eachFrame(win);
    // As it is painted.
    const at = () => page(win).evaluate((e) => new Promise<{ top: number; under: number; page: number }>((done) => {
      const stop = (window as unknown as Frames).eachFrame(() => { stop(); done({ top: Math.round(e.scrollTop), under: e.scrollHeight - e.scrollTop - e.clientHeight, page: e.clientHeight }); });
    })).then((x) => ({ ...x, under: farBy(x.under) }));
    const still = async () => { let was = -1; await expect.poll(async () => { const { top } = await at(), same = top === was; was = top; return same; }, { intervals: [100] }).toBe(true); return was; };
    await expect.poll(async () => (await at()).top).toBeGreaterThan(1200);
    for (let i = 0; i < 4; i++) {
      const before = await at();
      expect(before.under).toBe(0);
      await field(win).focus();
      await win.keyboard.press('PageUp');
      await still();
      const after = await at();
      expect([after.top > before.top - before.page, after.top < before.top + 60 - before.page / 2], JSON.stringify({ before, after })).toEqual([true, true]);
      await win.keyboard.press('Shift+Tab');
      await win.keyboard.press('End');
      expect((await at()).under).toBe(0);
      await win.keyboard.press('Home');
      expect(await still()).toBe(0);
      await win.keyboard.press('End');
    }
    // A press that moves nothing: what comes in that moment, the last of it, is followed all the same.
    over = true;
    await pours;
    await expect.poll(async () => (await at()).under).toBe(0);
    await page(win).evaluate((e) => {
      const was = e.scrollHeight, press = () => { if (e.scrollHeight > was) return; e.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); requestAnimationFrame(press); };
      press();
    });
    t.more('The last line.\n\n'.repeat(3));
    await expect(last(win)).toContainText('The last line.');
    await expect.poll(async () => (await at()).under).toBe(0);
  } finally { over = true; await pours; await stop(l); }
});

test('the chat goes while something is being written in it: what is typed next is nobody’s, not the terminal’s', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    await talking(l, 'Checkout totals', shop);
    const turns = (on: boolean) => set(win, { chatView: on });
    await win.keyboard.type('rm the old sum');
    await turns(false);
    await expect(terminal(win)).toBeVisible();
    await win.keyboard.type(' and commit');
    await win.keyboard.press('Enter');
    // Back, it has what was written, and the keyboard.
    await turns(true);
    await expect(field(win)).toHaveValue('rm the old sum');
    await expect(field(win)).toBeFocused();
    // The person turned to the terminal: it is the terminal's, which had no key before this one.
    await face(win, 'Terminal').click();
    await expect(terminal(win).getByRole('textbox')).toBeFocused();
    await win.keyboard.type('y');
    await expect.poll(() => typed(l)).toBe('79\n');
  } finally { await stop(l); }
});

test('with no bridge it writes as a phone does: typed in the terminal, once Claude is at rest', async () => {
  const l = await launch({ size: [1166, 900], extra: { ATELIER_FAKE_WORKING_HINT: '1' } });
  try {
    const { win } = l;
    await claudeSession(win, 'Checkout totals');
    await face(win, 'Chat').click();
    await expect(field(win)).toBeFocused();
    await win.keyboard.type('Round it at the end');
    await win.keyboard.press('Enter');
    await expect(chat(win).locator('.chat-say').last()).toContainText('You said: Round it at the end', { timeout: 15000 });
    await expect(chat(win).locator('.chat-bub', { hasText: 'Round it at the end' })).toHaveCount(1);
    await expect(field(win)).toHaveValue('');
    await say(win, 'ev:work');
    await expect(field(win)).toHaveAttribute('placeholder', 'Write now, it goes when Claude is done');
    await win.keyboard.type('And in the receipts');
    await win.keyboard.press('Enter');
    await expect.poll(() => waits(win)).toEqual(['And in the receipts | goes in when Claude is done']);
    await say(win, 'ev:stop');
    await expect(chat(win).locator('.chat-say').last()).toContainText('You said: And in the receipts', { timeout: 15000 });
    await expect.poll(() => waits(win)).toEqual([]);
  } finally { await stop(l); }
});

test('dictated, the words are in the field; what floats over a session stands over it', async () => {
  const spec = { file: 'm.bin', url: 'http://127.0.0.1:9/m.bin', size: 3, sha256: 'a'.repeat(64) };
  const l = await launch({
    size: [1166, 900], box: true, prefs: { dictationEnabled: true },
    extra: {
      ATELIER_TEST_FAKE_MIC: resolve('tests/fixtures/dictation-it.wav'), ATELIER_TEST_WHISPER_BIN: resolve('tests/fixtures/fake-whisper.mjs'),
      ATELIER_TEST_MODEL_SPEC: JSON.stringify(spec), ATELIER_TEST_POLISH: 'upper', FAKE_WHISPER_TEXT: 'arrotonda alla fine'
    }
  });
  try {
    const { win } = l;
    mkdirSync(join(l.home, 'models'), { recursive: true });
    writeFileSync(join(l.home, 'models', 'm.bin'), 'abc');
    writeFileSync(join(l.home, 'models', 'm.bin.ok'), spec.sha256);
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await win.keyboard.type('Then: ');
    // Its button is in the field, and nowhere else.
    await expect(win.locator('.sb-mic')).toBeHidden();
    await button(win, 'Dictate').click();
    const pill = win.locator('.dictation-pill');
    await expect(pill).toContainText('Listening');
    await expect.poll(async () => {
      const [p, d] = await Promise.all([pill.boundingBox(), dock(win).boundingBox()]);
      return Math.round(d!.y - p!.y - p!.height);
    }).toBe(22);
    await look(win, `${SHOTS}/write-dictate.png`, { settle: 300 });
    await win.waitForTimeout(350);
    await button(win, 'Dictate').click();
    await expect(field(win)).toHaveValue(/^Then: ARROTONDA ALLA FINE ?$/, { timeout: 10000 });
    await expect(field(win)).toBeFocused();
    expect(typed(l)).toBe('');
    // As if they had been typed.
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue('Then: ');
    await win.keyboard.press('Meta+Shift+z');
    await expect(field(win)).toHaveValue(/^Then: ARROTONDA ALLA FINE ?$/);
    // Sent by itself, where that is chosen: from the field too.
    await set(win, { dictationAutoSend: true });
    await win.keyboard.press('Meta+a');
    await win.keyboard.press('Backspace');
    await button(win, 'Dictate').click();
    await expect(pill).toContainText('Listening');
    await win.waitForTimeout(350);
    await button(win, 'Dictate').click();
    await t.takes('ARROTONDA ALLA FINE');
    await expect(field(win)).toHaveValue('');
  } finally { await stop(l); }
});

test('Claude stopped before it said anything: the message is back in the field, and out of the conversation', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    const before = t.story.last;
    await win.keyboard.type('Round it at teh end');
    await win.keyboard.press('Enter');
    await t.takes('Round it at teh end');
    t.box.has('Round it at teh end', 0);
    const bubble = chat(win).locator('.chat-bub', { hasText: 'Round it at teh end' });
    await expect(bubble).toHaveCount(1);
    await win.keyboard.press('Escape');
    await expect(field(win)).toHaveValue('Round it at teh end');
    await say(win, 'ev:interrupt');
    await expect(bubble).toHaveCount(0);
    expect(await waits(win)).toEqual([]);
    // As it was before; and the terminal's box has nothing of it.
    await expect(chat(win).locator('.chat-now-w')).toHaveText('1 file changed in 38 s');
    expect(t.box.text).toBe('');
    // Claude Code goes on from before it.
    t.story.backTo(before);
    await win.keyboard.press('Meta+a');
    await win.keyboard.type('Round it at the end');
    await win.keyboard.press('Enter');
    await t.takes('Round it at the end');
    await expect(chat(win).locator('.chat-bub', { hasText: 'Round it at' })).toHaveText(['Round it at the end']);
  } finally { await stop(l); }
});

test('a turn that failed is tried again from the line over the field: once, and what is being written stays there', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, again = button(win, 'Try Again');
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Go on.');
    await expect(again).toHaveCount(0);
    await win.keyboard.type('And the cart');
    t.text('There are two more places.').said('There are two more places.').story.gaveUp('API Error: 529 Overloaded. This is a server-side issue, usually temporary: try again in a moment.');
    t.write().tell({ t: 'end', how: 'error', ms: 9000 }, { t: 'state', status: 'idle' });
    t.box.rests();
    await say(win, 'ev:fail:overloaded');
    await expect(again).toBeVisible();
    await look(win, `${SHOTS}/write-again.png`, { settle: 300 });
    await again.dblclick();
    // It is a message as any other: in the conversation at once, and the page is there.
    await expect(last(win).locator('.chat-bub')).toHaveText('Try again');
    await expect(again).toHaveCount(0);
    await expect.poll(() => fromEnd(win)).toBeLessThanOrEqual(1);
    await expect(field(win)).toBeFocused();
    await win.keyboard.type(' too');
    await t.takes('Try again');
    t.text('Both work it out.').said('Both work it out.');
    await t.over(4);
    await expect(dock(win).locator('.chat-now-w')).toHaveText('Done in 4 s');
    await expect(again).toHaveCount(0);
    expect(t.box.went.filter((x) => x === 'Try again')).toEqual(['Try again']);
    await expect(field(win)).toHaveValue('And the cart too');
  } finally { await stop(l); }
});

test('each session has its own field: side by side, and in a window of its own', async () => {
  const l = await launch({ size: [1400, 900] });
  try {
    const { win } = l, ids: Record<string, string> = {};
    const of = (name: string, w = win) => w.locator(`.chat-host[data-chat="${ids[name]}"]`).getByRole('textbox');
    for (const name of ['Alfa', 'Beta']) {
      await claudeSession(win, name);
      await face(win, 'Chat').click();
      await win.keyboard.type(`For ${name}`);
      ids[name] = (await chat(win).getAttribute('data-chat'))!;
    }
    await win.locator('.session-row', { hasText: 'Alfa' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Open to the Side' }).click();
    await expect(of('Alfa')).toHaveValue('For Alfa');
    await expect(of('Beta')).toHaveValue('For Beta');
    // The keyboard is the focused pane's; a click on the other's field takes it there.
    await expect(of('Alfa')).toBeFocused();
    await win.keyboard.type('!');
    await of('Beta').click();
    await win.keyboard.type('?');
    await expect(of('Alfa')).toHaveValue('For Alfa!');
    await expect(of('Beta')).toHaveValue('For Beta?');
    await rested(win);
    await look(win, `${SHOTS}/write-split.png`, { settle: 300 });
    // What the field offers stands over that one, not over the other's.
    for (const name of ['Alfa', 'Beta']) {
      await of(name).fill('');
      await of(name).press('/');
      const host = win.locator(`.chat-host[data-chat="${ids[name]}"]`), [offers, box] = await Promise.all(['.chat-rows', '.chat-field'].map((s) => host.locator(s).boundingBox()));
      expect([offers!.x, offers!.width, Math.round(box!.y - offers!.y - offers!.height)], name).toEqual([box!.x, box!.width, 6]);
      await of(name).fill(name === 'Alfa' ? 'For Alfa!' : '');
    }
    await menu(l.app, 'Unsplit');

    // Taken to a window of its own, what is being written goes along; and comes back.
    await win.locator('.tab', { hasText: 'Alfa' }).click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(of('Alfa', pop)).toHaveValue('For Alfa!', { timeout: 20000 });
    await of('Alfa', pop).click();
    await pop.keyboard.type(' Go');
    // Each window writes what is its own among what the other one wrote.
    await win.locator('.tab', { hasText: 'Beta' }).click();
    await of('Beta').fill('For Beta, later');
    await pop.reload();
    await expect(of('Alfa', pop)).toHaveValue('For Alfa! Go', { timeout: 20000 });
    await win.reload();
    await expect(of('Beta')).toHaveValue('For Beta, later', { timeout: 20000 });
    await of('Alfa', pop).click();
    await pop.keyboard.type('!');
    await pop.getByRole('button', { name: /^Move Back/ }).click();
    await win.locator('.tab', { hasText: 'Alfa' }).click();
    await expect(of('Alfa')).toHaveValue('For Alfa! Go!');
  } finally { await stop(l); }
});

test('what is copied out of a field is all of it, long pastes too; in any other field it is there as it was', async () => {
  const l = await launch({ size: [1400, 900] });
  try {
    const { win } = l, ids: Record<string, string> = {}, log = (what: string, n: number) => Array.from({ length: n }, (_, i) => `at ${what} ${i + 1}: total is ${i}.10`).join('\n');
    const of = (name: string, w = win) => w.locator(`.chat-host[data-chat="${ids[name]}"]`), box = (name: string, w = win) => of(name, w).getByRole('textbox'), chips = (name: string, w = win) => of(name, w).locator('.chat-chip');
    for (const name of ['Alfa', 'Beta']) {
      await claudeSession(win, name);
      await face(win, 'Chat').click();
      ids[name] = (await chat(win).getAttribute('data-chat'))!;
    }
    await win.locator('.session-row', { hasText: 'Alfa' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Open to the Side' }).click();
    await expect(box('Alfa')).toBeFocused();
    await win.keyboard.type('Why? ');
    await pasteIn(box('Alfa'), log('checkout', 42));
    await win.keyboard.type(' Only here.');
    // Nothing is selected: that is the browser's to say.
    expect([await copied(box('Alfa')), await copied(box('Alfa'), 'cut')]).toEqual([null, null]);
    await win.keyboard.press('Meta+a');
    const all = await copied(box('Alfa'));
    expect(all).toBe(`Why? ${log('checkout', 42)} Only here.`);
    await expect(box('Alfa')).toHaveValue('Why? [Pasted text #1 +42 lines] Only here.');
    // In a field with a paste of its own it has another number, and is still what was pasted; one ⌘Z takes it away.
    await box('Beta').click();
    await pasteIn(box('Beta'), log('receipt', 40));
    await win.keyboard.type(' ');
    await pasteIn(box('Beta'), all!);
    await expect(box('Beta')).toHaveValue('[Pasted text #1 +40 lines] Why? [Pasted text #2 +42 lines] Only here.');
    await expect(chips('Beta')).toHaveText([/#1.*40 lines/, /#2.*42 lines/]);
    await win.keyboard.press('Meta+z');
    await expect(box('Beta')).toHaveValue('[Pasted text #1 +40 lines] ');
    await win.keyboard.press('Meta+Shift+z');
    await expect(chips('Beta')).toHaveCount(2);
    // Cut, it is whole on the clipboard, and gone from here until it is undone.
    await box('Beta').evaluate((e: HTMLTextAreaElement) => { const at = e.value.indexOf('[Pasted text #2'); e.setSelectionRange(at, e.value.indexOf(']', at) + 1); });
    expect(await copied(box('Beta'), 'cut')).toBe(log('checkout', 42));
    await expect(box('Beta')).toHaveValue('[Pasted text #1 +40 lines] Why?  Only here.');
    await expect(chips('Beta')).toHaveCount(1);
    await win.keyboard.press('Meta+z');
    await expect(chips('Beta')).toHaveText([/#1.*40 lines/, /#2.*42 lines/]);
    // The mouse would carry its mark alone away: it carries nothing. Words it does.
    const drags = (what: string) => box('Beta').evaluate((e: HTMLTextAreaElement, what) => {
      const at = e.value.indexOf(what);
      e.setSelectionRange(at, at + what.length);
      return e.dispatchEvent(new DragEvent('dragstart', { dataTransfer: new DataTransfer(), bubbles: true, cancelable: true }));
    }, what);
    expect([await drags('Why? [Pasted text #2 +42 lines] Only'), await drags('Only here.')]).toEqual([false, true]);

    // In a window of its own, as well.
    await menu(l.app, 'Unsplit');
    await win.locator('.tab', { hasText: 'Beta' }).click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(chips('Beta', pop)).toHaveCount(2, { timeout: 20_000 });
    await win.locator('.tab', { hasText: 'Alfa' }).click();
    await box('Alfa').press('Meta+a');
    expect(await copied(box('Alfa'), 'cut')).toBe(all);
    await expect(box('Alfa')).toHaveValue('');
    await box('Beta', pop).fill('Look: ');
    await pasteIn(box('Beta', pop), all!);
    // It had that paste already, by this number.
    await expect(box('Beta', pop)).toHaveValue('Look: Why? [Pasted text #2 +42 lines] Only here.');
    await expect(chips('Beta', pop)).toHaveText([/#2.*42 lines/]);
  } finally { await stop(l); }
});

test('what is selected in a terminal and sent goes from the chat’s field at once, also from one that was for the shell; not sent, it is undone there, as a review is', async () => {
  const l = await launch({ size: [1400, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await win.locator('.btn-new').click();
    await win.getByRole('menuitem', { name: /^Terminal\s*⌘T$/ }).click();
    await expect(win.locator('.term-row')).toHaveCount(1, { timeout: 10_000 });
    await win.locator('.session-row', { hasText: 'Checkout totals' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Open to the Side' }).click();
    await expect(field(win)).toBeFocused();
    await win.keyboard.type('!');
    await expect(dock(win).locator('.is-shell')).toHaveCount(1);
    const shown = win.locator('.xterm-rows:visible > div', { hasText: /^Round-the-totals/ }).first();
    await win.locator('.term-row').first().click();
    await win.keyboard.type('echo Round-the-totals\n');
    await expect(shown).toBeVisible({ timeout: 10_000 });
    await rested(win);
    const { x, y, height } = (await shown.boundingBox())!, sends = async (...modifiers: 'Meta'[]) => {
      await win.mouse.click(x + 40, y + height / 2, { clickCount: 3 });
      await win.mouse.click(x + 40, y + height / 2, { button: 'right' });
      await win.getByRole('menuitem', { name: 'Send to…' }).click();
      await win.locator('.palette-item', { hasText: 'Checkout totals' }).click({ modifiers });
    };
    await sends('Meta');
    await expect.poll(() => t.box.went.at(-1)?.trim()).toBe('Round-the-totals');
    await expect(field(win)).toHaveValue('');
    await expect(dock(win).locator('.is-shell')).toHaveCount(0);

    // Not sent, it is there as if it had been typed.
    await field(win).click();
    await win.keyboard.type('Why ');
    await sends();
    await expect(field(win)).toHaveValue(/^Why Round-the-totals\s*$/);
    await expect(field(win)).toBeFocused();
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue('Why ');
    // Also what came while the chat wasn't there: a review of a file, in its place.
    await menu(l.app, 'Unsplit');
    const reviews = async (line: string, says: string) => {
      await palette(l, 'total.ts');
      await win.locator('.palette-item', { hasText: 'src/cart' }).first().click();
      const file = win.locator('.file-view:visible');
      await file.locator('.cm-line', { hasText: line }).first().click();
      await win.keyboard.press('Shift+Home');
      await menu(l.app, 'Comment on Selection');
      await expect(file.locator('.lc-box textarea')).toBeFocused();
      await win.keyboard.type(says);
      await win.keyboard.press('Meta+Enter');
      await palette(l, '>Send review to Checkout totals');
      await win.locator('.palette-item', { hasText: 'Send review to Checkout totals' }).click();
      await expect(field(win)).toBeFocused();
    };
    await reviews('export function total', 'Say what it rounds.');
    await expect(field(win)).toHaveValue(/^Why Review comments:\n@src\/cart\/total\.ts#L\d+ Say what it rounds\.$/);
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue('Why ');
    await win.keyboard.press('Meta+Shift+z');
    await expect(field(win)).toHaveValue(/Say what it rounds\.$/);
  } finally { await stop(l); }
});

test('it fits: a long text, what waits, a paste, a line for the shell, one not sent, from a whole window to a narrow and a short one', async () => {
  test.setTimeout(180_000);
  const l = await launch({ size: [1400, 900], box: true, prefs: { dictationEnabled: true } });
  try {
    const { win } = l, host = chat(win);
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await menu(l.app, 'Changes');
    const parts = ['.chat-wait', '.chat-wait-w', '.chat-wait > em', '.chat-wait-end', '.chat-wait .chat-btn', '.chat-ib', '.chat-field', '.chat-chip', '.chat-chip button', '.chat-send', '.chat-write textarea', '.chat-shell', '.chat-notice', '.chat-now', '.chat-now .chat-btn'];
    const fits = async (name: string) => {
      await rested(win);
      const p = await layoutProblems(host, parts);
      // Meant to be read on as many lines as it takes.
      expect({ ...p, wrapped: p.wrapped.filter((w) => !/^\.chat-(write|wait > em|notice|shell)/.test(w)) }, name).toEqual(NO_PROBLEMS);
      expect(await page(win).evaluate((e) => e.scrollWidth - e.clientWidth), `${name}: sideways`).toBe(0);
      expect(await field(win).evaluate((e) => e.scrollWidth - e.clientWidth), `${name}: the field, sideways`).toBe(0);
      // As tall as two fifths of the chat at most, and it scrolls.
      const [tall, all] = await Promise.all([field(win).evaluate((e) => e.clientHeight), host.evaluate((e) => e.clientHeight)]);
      expect(tall / all, name).toBeLessThanOrEqual(0.41);
      await look(win, `${SHOTS}/write-fits-${name}.png`, { settle: 200 });
    };
    const size = (w: number, h: number) => l.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w!, h!); }, [w, h]);
    const everywhere = async (what: string) => {
      for (const [name, w, h] of [['wide', 1400, 900], ['window', 1166, 900], ['small', 830, 900], ['narrow', 690, 900], ['short', 1166, 420]] as const) { await size(w, h); await fits(`${what}-${name}`); }
      await size(1166, 900);
      await set(win, { interfaceSize: 'larger' });
      await fits(`${what}-larger`);
      await set(win, { interfaceSize: 'default' });
    };
    const empty = async () => { await field(win).focus(); await win.keyboard.press('Meta+a'); await win.keyboard.press('Backspace'); };

    // Not sent, in the field again; then, with something else in it, in a line of its own; a paste, and a line for the shell.
    const odd = () => { t.box.text = 'Someone else’s'; return { text: 'Someone else’s' }; }, long = 'Look in src/admin too, and in everything that reads a total from the cart without asking it to work one out';
    t.box.instead('fill', odd);
    await win.keyboard.type(long);
    await win.keyboard.press('Enter');
    await expect(dock(win).getByRole('status')).toContainText('Not sent');
    await everywhere('notice');
    await win.keyboard.type('.');
    t.box.text = '';
    t.box.instead('fill', odd);
    t.meanwhile('hold', () => win.keyboard.type('!npm test'));
    await win.keyboard.press('Enter');
    await expect.poll(() => waits(win)).toHaveLength(1);
    await expect(field(win)).toHaveAccessibleName('A command for the shell');
    for (const what of ['one', 'another']) await paste(win, Array.from({ length: 40 }, (_, i) => `echo ${what} ${i}`).join('\n'));
    await expect(dock(win).locator('.chat-chip')).toHaveCount(2);
    await everywhere('shell');

    // What waits while Claude works, over a text that is longer than the field.
    await empty();
    await win.keyboard.press('Escape');
    await button(win, 'Take back').click();
    await empty();
    t.box.text = '';
    await t.asks('Where else is a total worked out?');
    t.text('Let me look.');
    for (const text of [long, 'And tell me which ones round']) { await win.keyboard.type(text); await win.keyboard.press('Enter'); }
    await expect.poll(() => waits(win)).toHaveLength(2);
    await win.keyboard.type(Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of what is asked, with averyveryverylongwordthatnobodywouldwriteinonepieceandgoesonandon`).join(' '));
    await everywhere('line');
    await set(win, { theme: 'daylight' });
    await fits('light');
  } finally { await stop(l); }
});

test('a scheduled prompt about to go says so over the field, however tall that is', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    await talking(l, 'Checkout totals', shop);
    // One that nobody can see goes at once: these windows are never shown.
    await l.app.evaluate(({ BrowserWindow }) => { BrowserWindow.prototype.isFocused = () => true; });
    await win.evaluate(async (id) => {
      const { atelier } = window as unknown as { atelier: AtelierApi };
      const term = (await atelier.terminals.list()).find((x) => x.id === id)!;
      const made = await atelier.schedules.restore({ id: crypto.randomUUID(), terminalId: id, sessionId: term.session!.sessionId, projectRoot: term.projectRoot, title: term.title, text: 'Run the tests', at: Date.now(), ifBusy: 'wait', createdAt: Date.now(), status: 'pending' });
      if (!made.ok) throw new Error(JSON.stringify(made));
    }, (await chat(win).getAttribute('data-chat'))!);
    const card = win.locator('.sp-countdown'), over = async () => { const [c, d] = await Promise.all([card.boundingBox(), dock(win).boundingBox()]); return Math.round(d!.y - c!.y - c!.height); };
    await expect(card).toContainText('Sending your');
    await expect.poll(over).toBe(56);
    for (const line of ['One', 'Two', 'Three']) { await win.keyboard.type(line); await win.keyboard.press('Shift+Enter'); }
    await expect.poll(over).toBe(56);
    await look(win, `${SHOTS}/write-scheduled.png`, { settle: 300 });
    await card.getByRole('button', { name: 'Not Now' }).click();
    await expect(card).toHaveCount(0);
  } finally { await stop(l); }
});
