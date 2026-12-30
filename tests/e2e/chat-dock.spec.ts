import { expect, test, type Locator, type Page } from '@playwright/test';
import { shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, face, field, launch, menu, stop, type Launched } from './chat-app';
import { talking } from './chat-talk';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// What stands under the conversation, where there is little room for it: each button says what it does, what is told
// there is whole, and whoever goes by the keyboard sees where they are. And what Atelier says stands over it.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script');

const dock = (win: Page) => chat(win).locator('.chat-dock');
const button = (win: Page, name: string) => dock(win).getByRole('button', { name, exact: true });
const rows = (win: Page) => dock(win).locator('.chat-wait');
const lines = (n: number) => Array.from({ length: n }, (_, i) => `at checkout ${i + 1}`).join('\n');
/** A paste there, with nothing of the clipboard's: words, or a picture that is none. */
const paste = (at: Locator, text: string | null) => at.evaluate((e, text) => {
  const data = new DataTransfer();
  if (text === null) data.items.add(new File(['none'], 'image.png', { type: 'image/png' })); else data.setData('text/plain', text);
  e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, text);

async function size(l: Launched, w: number, h = 900): Promise<void> {
  await l.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w!, h!); }, [w, h]);
  await expect.poll(() => l.win.evaluate(() => [window.outerWidth, window.outerHeight])).toEqual([w, h]);
  await rested(l.win);
}

/** The buttons there that don't tell what they do: with no words to read, nor a mark that has a name and a tip; or with some of it cut. */
const untold = (at: Locator) => at.locator('button').evaluateAll((all) => all.filter((b) => b.checkVisibility()).filter((b) => {
  const words = (b as HTMLElement).innerText.trim();
  return b.scrollWidth > b.clientWidth || (words === '' && !(b.querySelector('svg') && b.dataset['tip'] && b.getAttribute('aria-label')));
}).map((b) => b.outerHTML.slice(0, 200)));

test('in a narrow pane each button is told by its mark and its tip, and all of it fits', async () => {
  test.setTimeout(120_000);
  const l = await launch({ size: [1166, 900], box: true, prefs: { dictationEnabled: true } });
  try {
    const { win } = l, parts = ['.chat-now', '.chat-now .chat-btn', '.chat-wait', '.chat-wait-w', '.chat-wait > em', '.chat-wait-end', '.chat-wait .chat-btn', '.chat-ib', '.chat-notice', '.chat-notice > *', '.chat-field', '.chat-chip', '.chat-chip button', '.chat-tools > :not([hidden])', '.chat-send', '.chat-write textarea'];
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    /** At 432, 282 and 240 pixels of pane. */
    const fits = async (name: string) => {
      for (const w of [1050, 900, 690]) {
        await size(l, w);
        const p = await layoutProblems(dock(win), parts);
        // Meant to be read on as many lines as it takes.
        expect({ ...p, wrapped: p.wrapped.filter((x) => !/^\.chat-(write|wait > em|notice)/.test(x)) }, `${name}, ${w}`).toEqual(NO_PROBLEMS);
        expect(await untold(dock(win)), `${name}, ${w}`).toEqual([]);
        // What stands beside the buttons is whole, or not there.
        expect(await dock(win).locator('.chat-shell, .chat-effort').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent)), `${name}, ${w}`).toEqual([]);
        await look(chat(win), `${SHOTS}/dock-${name}-${w}.png`, { settle: 200 });
      }
    };
    const mark = (name: string) => button(win, name).locator('svg').innerHTML();
    const empty = async () => { await field(win).focus(); await win.keyboard.press('Meta+a'); await win.keyboard.press('Backspace'); };

    // What the empty field says is one line, as tall as the first that is written.
    await fits('empty');
    // (It isn't cut in the middle of a letter: its end fades.)
    expect(await field(win).evaluate((e) => getComputedStyle(e, '::placeholder').maskImage)).toContain('linear-gradient');
    const tall = () => field(win).evaluate((e) => e.clientHeight), was = await tall();
    await field(win).focus();
    await win.keyboard.type('a');
    expect(await tall()).toBe(was);
    await win.keyboard.press('Backspace');

    await face(win, 'Terminal').click();
    t.box.text = 'And in the receipts?';
    await face(win, 'Chat').click();
    await expect(rows(win)).toHaveCount(1);
    await fits('offer');
    await button(win, 'Take it here').click();
    await expect(field(win)).toHaveValue('And in the receipts?');

    await empty();
    // A name with no place to break it at.
    const name = '/unheardOfByAnybodyWhoEverWroteOneForClaude';
    await win.keyboard.type(name);
    await win.keyboard.press('Enter');
    await expect(dock(win).getByRole('status')).toContainText(`There is no command ${name}`);
    await fits('notice');
    // Its words have the width of the pane, and what can be done is under them.
    expect(await dock(win).locator('.chat-notice > span').evaluate((e) => e.clientWidth)).toBeGreaterThan(150);

    await empty();
    for (const n of [12_400, 42]) await paste(field(win), lines(n));
    await expect(dock(win).locator('.chat-chip')).toHaveCount(2);
    await fits('pastes');

    await empty();
    await win.keyboard.type('!npm test');
    await expect(field(win)).toHaveAccessibleName('A command for the shell');
    await fits('shell');
    await empty();
    await win.keyboard.press('Escape');

    // Under a menu that only the terminal can close.
    t.box.opens('dialog open');
    await expect(button(win, 'Show Terminal')).toHaveCount(1);
    await fits('menu');
    t.box.key('\x1b');
    await expect(button(win, 'Show Terminal')).toHaveCount(0);

    // Two that go with a button of the same kind, one of them for the second time: they don't look the same.
    const odd = () => { t.box.text = 'Someone else’s'; return { text: 'Someone else’s' }; };
    t.box.instead('fill', odd);
    t.meanwhile('hold', () => win.keyboard.type('Another thing'));
    await win.keyboard.type('In the receipts too');
    await win.keyboard.press('Enter');
    await expect(button(win, 'Send again')).toHaveCount(1);
    await fits('not-sent');
    const again = await mark('Send again');
    await button(win, 'Take back').click();
    await expect(rows(win)).toHaveCount(0);
    await empty();
    t.box.text = '';
    await t.asks('Where else is a total worked out?');
    t.text('Let me look.');
    for (const text of ['Only the cart', 'Then stop there']) { await win.keyboard.type(text); await win.keyboard.press('Enter'); }
    await t.waits('Only the cart', 'Then stop there');
    await expect(button(win, 'Stop and send')).toHaveCount(1);
    await fits('line');
    await win.keyboard.press('Escape');
    await t.stopped();
    await expect(button(win, 'Send')).toHaveCount(2);
    await fits('stopped');
    expect(await rows(win).getByRole('button', { name: 'Send', exact: true }).locator('svg').innerHTML()).not.toBe(again);
  } finally { await stop(l); }
});

/** Of the buttons there, those where whoever goes by the keyboard doesn't see the whole ring, or that take another shape with it. */
async function unringed(win: Page): Promise<string[]> {
  // Whoever pressed a key last goes by the keyboard.
  await win.keyboard.press('Shift');
  return dock(win).locator('button').evaluateAll((all) => all.filter((b) => b.checkVisibility()).flatMap((b) => {
    const round = getComputedStyle(b).borderTopLeftRadius;
    (b as HTMLElement).focus();
    for (const a of b.getAnimations()) a.finish();
    const { boxShadow, borderTopLeftRadius } = getComputedStyle(b), r = b.getBoundingClientRect(), wrong: string[] = [];
    if (!/0px 0px 0px 3\.5px/.test(boxShadow)) wrong.push('no ring');
    const [was, is] = [round, borderTopLeftRadius].map((x) => Math.min(parseFloat(x), r.height / 2));
    if (Math.abs(was! - is!) > 2) wrong.push(`${round} is ${borderTopLeftRadius}`);
    for (let p = b.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).overflow === 'visible') continue;
      const o = p.getBoundingClientRect();
      if (r.left - 3.5 < o.left || r.right + 3.5 > o.right || r.top - 3.5 < o.top || r.bottom + 3.5 > o.bottom) wrong.push(`cut by .${p.className.split(' ')[0]}`);
    }
    return wrong.map((w) => `${b.getAttribute('aria-label') ?? (b as HTMLElement).innerText}: ${w}`);
  }));
}

test('whoever goes by the keyboard sees which button they are on, whatever it is at', async () => {
  const l = await launch({ size: [1166, 900], box: true, prefs: { dictationEnabled: true } });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    // With nothing to send; and with the mode that asks nothing, which has an edge of its own.
    t.box.starts('bypassPermissions');
    await expect(dock(win).locator('.chat-mode')).toHaveAttribute('data-mode', 'bypassPermissions');
    expect(await unringed(win)).toEqual([]);
    await field(win).focus();
    for (const n of [42, 43, 44, 45, 46]) await paste(field(win), lines(n));
    await expect(dock(win).locator('.chat-chip')).toHaveCount(5);
    expect(await unringed(win)).toEqual([]);
    await dock(win).locator('.chat-chip button').first().focus();
    await look(win, `${SHOTS}/dock-ring.png`, { settle: 200 });
    // With no room for all of them, one that comes in view does so with its ring.
    await size(l, 1166, 560);
    expect(await dock(win).locator('.chat-chips').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(0);
    expect(await unringed(win)).toEqual([]);
    await size(l, 1166, 900);
    await field(win).focus();
    await win.keyboard.press('Meta+a');
    await win.keyboard.press('Backspace');
    await t.asks('Where else is a total worked out?');
    await win.keyboard.type('Only the cart');
    await win.keyboard.press('Enter');
    await t.waits('Only the cart');
    await expect(button(win, 'Stop and send')).toHaveCount(1);
    // Under the pointer too, which gives each its own edge.
    for (const name of ['Stop', 'Stop and send']) { await button(win, name).hover(); expect(await unringed(win), name).toEqual([]); }
  } finally { await stop(l); }
});

test('what Atelier says stands over the fields at the window’s bottom, and over no other', async () => {
  const l = await launch({ size: [1500, 900] });
  try {
    const { win } = l, ids: Record<string, string> = {};
    const box = (name: string, w = win) => w.locator(`.chat-host[data-chat="${ids[name]}"]`).getByRole('textbox');
    for (const name of ['Alfa', 'Beta']) {
      await claudeSession(win, name);
      await face(win, 'Chat').click();
      ids[name] = (await chat(win).getAttribute('data-chat'))!;
    }
    /** Something is said, by the field of `name`: how far over the window's bottom, and over each chat's own, in the order of the panes. */
    const says = async (name: string, w = win) => {
      await paste(box(name, w), null);
      const toast = w.locator('.toast');
      await expect(toast).toContainText('That picture can’t go with a message');
      await toast.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
      const at = await toast.evaluate((e) => { const { bottom } = e.getBoundingClientRect(); return { window: Math.round(innerHeight - bottom), chats: [...document.querySelectorAll('.chat-dock')].map((d) => Math.round(d.getBoundingClientRect().top - bottom)) }; });
      await look(w, `${SHOTS}/dock-toast-${at.chats.length}-${at.window}.png`, { settle: 200 });
      await toast.click();
      await expect(toast).toHaveCount(0);
      return at;
    };
    expect((await says('Beta')).chats).toEqual([6]);

    // Side by side: over the taller of the two, whichever that is.
    await win.locator('.session-row', { hasText: 'Alfa' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Open to the Side' }).click();
    await expect(box('Alfa')).toBeFocused();
    expect((await says('Alfa')).chats).toEqual([6, 6]);
    await box('Beta').fill('One\nTwo\nThree');
    const left = (await says('Beta')).chats;
    expect([left[0], left[1]! > 6]).toEqual([6, true]);
    await box('Beta').fill('');
    await box('Alfa').fill('One\nTwo\nThree');
    const right = (await says('Alfa')).chats;
    expect([right[0]! > 6, right[1]]).toEqual([true, 6]);
    await box('Alfa').fill('');

    // Over another pane a chat is no reason to stand higher; in the lower one it is.
    await menu(l.app, 'Unsplit');
    await win.locator('.tab', { hasText: 'Beta' }).click();
    await menu(l.app, 'Split Down');
    await expect(win.locator('.pane-frame')).toHaveCount(2);
    await rested(win);
    expect((await says('Beta')).window).toBe(38);
    await win.locator('.session-row', { hasText: 'Alfa' }).click();
    await expect(box('Alfa')).toBeVisible();
    await rested(win);
    const lower = await says('Alfa');
    expect([lower.chats[1], lower.window > 38]).toEqual([6, true]);

    await menu(l.app, 'Unsplit');
    await win.locator('.tab', { hasText: 'Beta' }).click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(box('Beta', pop)).toBeVisible({ timeout: 20_000 });
    expect((await says('Beta', pop)).chats).toEqual([6]);
  } finally { await stop(l); }
});
