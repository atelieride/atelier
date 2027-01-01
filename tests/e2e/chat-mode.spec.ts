import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import type { AtelierApi } from '../../src/shared/api';
import { Story, shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, entry, face, field, launch, menu, palette, reading, say, stop, type Launched } from './chat-app';
import { talking } from './chat-talk';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// How much Claude does without asking, in the chat's field: what it says is what Claude Code is in, and what is chosen is
// what it comes to be in, or nothing is.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts changes the mode');

const dock = (win: Page) => chat(win).locator('.chat-dock');
const pill = (win: Page) => dock(win).locator('.chat-mode');
const notice = (win: Page) => dock(win).getByRole('status');
const modes = (win: Page) => win.getByRole('menu', { name: 'Mode' });
const row = (win: Page, name: string) => modes(win).getByRole('menuitemradio', { name: new RegExp(`^${name}`) });
const choose = async (win: Page, name: string) => { await pill(win).click(); await row(win, name).click(); };
const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);
/** ⇧Tab, as often as it reached the terminal. */
const turned = (l: Launched) => { const f = l.env.ATELIER_FAKE_KEYS_FILE!; return existsSync(f) ? readFileSync(f, 'utf8').split('1b5b5a').length - 1 : 0; };

/** Everything it has said from now on, in order. */
const record = (win: Page) => win.evaluate(() => {
  const w = window as unknown as { told: string[] }, now = () => document.querySelector('.chat-mode')?.textContent ?? '';
  w.told = [now()];
  new MutationObserver(() => { const is = now(); if (w.told.at(-1) !== is) w.told.push(is); }).observe(document.querySelector('.chat-dock')!, { childList: true, subtree: true, characterData: true });
});
/** But that a change is on its way, which it says of one that takes long. */
const told = async (win: Page) => {
  const all = await win.evaluate(() => { const w = window as unknown as { told: string[] }, all = w.told; w.told = all.slice(-1); return all; });
  return all.filter((is) => is !== 'Changing…').filter((is, i, those) => is !== those[i - 1]);
};

test('a mode is chosen by its name: the pill says the one Claude Code is in, and nothing is allowed on the way there', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await expect(pill(win)).toHaveText('Ask first');
    await expect(pill(win)).toHaveAccessibleName('Mode: Ask first');
    await expect(pill(win)).toHaveAttribute('data-tip', 'Ask first\nClaude asks before it changes a file or runs a command\n“Default” in Claude Code');
    await record(win);
    await pill(win).click();
    // Its tip would be over what it opens.
    await expect(pill(win)).not.toHaveAttribute('data-tip');
    await expect(modes(win).locator('b')).toHaveText(['Ask first', 'Accept edits', 'Plan', 'Auto']);
    await expect(modes(win).getByRole('menuitemradio', { checked: true })).toHaveText(/^Ask first/);
    await expect(row(win, 'Ask first')).toBeFocused();
    // Over the pill, whole, and it comes from there.
    const [box, its] = [(await modes(win).boundingBox())!, (await pill(win).boundingBox())!];
    expect([box.y + box.height <= its.y, box.y > 0, Math.abs(box.x - its.x) < 2]).toEqual([true, true, true]);
    expect(await modes(win).evaluate((e) => getComputedStyle(e).transformOrigin.split(' ').map(parseFloat).map((v, i) => Math.abs(v - (i === 0 ? 0 : (e as HTMLElement).offsetHeight)) < 1))).toEqual([true, true]);
    await look(win, `${SHOTS}/mode.png`, { settle: 300 });
    await row(win, 'Plan').click();
    await expect(pill(win)).toHaveText('Plan');
    // Two steps, with every check held: Accept edits was there for a moment, and allowed nothing. Nor was it shown.
    expect([t.box.mode, t.box.free, t.box.held, turned(l)]).toEqual(['plan', [], false, 2]);
    expect(await told(win)).toEqual(['Ask first', 'Plan']);
    await expect(field(win)).toBeFocused();
    await expect(chat(win).locator('[aria-live="polite"] > :last-child')).toHaveText('Mode: Plan');
    // It is told in one place.
    await say(win, 'ev:mode:plan');
    await expect(win.locator('.session-row .plan-badge')).toBeVisible();
    await expect(win.locator('.session-bar .plan-badge')).toBeHidden();

    // With the keyboard, which is back on the pill.
    await field(win).focus();
    await win.keyboard.press('Tab');
    await win.keyboard.press('Tab');
    await expect(pill(win)).toBeFocused();
    await win.keyboard.press('Enter');
    await expect(row(win, 'Plan')).toBeFocused();
    await win.keyboard.press('Home');
    await win.keyboard.press('Enter');
    await expect(pill(win)).toHaveText('Ask first');
    await expect(pill(win)).toBeFocused();
    expect([t.box.mode, t.box.free, turned(l)]).toEqual(['default', [], 3]);
    // The one it is in is no change: Claude Code isn't even asked.
    const asked = t.box.got.length;
    await choose(win, 'Ask first');
    await expect(modes(win)).toHaveCount(0);
    await win.waitForTimeout(100);
    expect(t.box.got.length).toBe(asked);
    // From the palette, by its name.
    await palette(l, 'Mode: Acc');
    await entry(win, 'Mode: Accept edits').click();
    await expect(pill(win)).toHaveText('Accept edits');
    expect(turned(l)).toBe(4);
    // Changed in the terminal, it says so as well; also one that is never offered here, and one it doesn't know.
    t.box.starts('bypassPermissions');
    await expect(pill(win)).toHaveText('Bypass');
    await look(win, `${SHOTS}/mode-bypass.png`, { settle: 300 });
    await pill(win).click();
    await expect(modes(win).locator('b')).toHaveText(['Ask first', 'Accept edits', 'Plan', 'Auto']);
    await expect(modes(win).getByRole('menuitemradio', { checked: true })).toHaveCount(0);
    await expect(row(win, 'Ask first')).toBeFocused();
    t.box.modes = ['default', 'acceptEdits', 'plan', 'bypassPermissions'];
    await win.keyboard.press('Enter');
    await expect(pill(win)).toHaveText('Ask first');
    t.box.starts('somethingNew');
    await expect(pill(win)).toHaveText('somethingNew');
  } finally { await stop(l); }
});

test('a message that is changed while it waits for its mode isn’t sent, half mended or as it was: that is said until it goes', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await expect(pill(win)).toHaveText('Ask first');
    t.box.instead('mode', () => {});
    await choose(win, 'Accept edits');
    await expect(pill(win)).toHaveText('Changing…');
    const sends = dock(win).locator('.chat-send');
    await field(win).fill('Delete the tmp folder');
    await win.keyboard.press('Enter');
    await expect(sends).toHaveAccessibleName('It goes once the mode has changed');
    await win.keyboard.press('Home');
    await win.keyboard.type('Do not d');
    await expect(notice(win)).toHaveText('Not sent: it changed before it could go');
    await expect(sends).toHaveAccessibleName('Send');
    await expect(sends).toHaveAttribute('aria-busy', 'false');
    t.box.starts('acceptEdits');
    await expect(pill(win)).toHaveText('Accept edits');
    await win.keyboard.press('Delete');
    await expect(field(win)).toHaveValue('Do not delete the tmp folder');
    await expect(notice(win)).toHaveText('Not sent: it changed before it could go');
    await look(win, `${SHOTS}/mode-mended.png`, { settle: 300 });
    expect([t.box.went, t.box.line]).toEqual([[], []]);
    await win.keyboard.press('Enter');
    await expect.poll(() => t.box.went).toEqual(['Do not delete the tmp folder']);
    await expect(field(win)).toBeEmpty();
    await expect(notice(win)).toBeEmpty();
  } finally { await stop(l); }
});

test('one that can’t be had is said, and nothing has changed; what is written meanwhile waits for it, or stays', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await expect(pill(win)).toHaveText('Ask first');
    await record(win);
    // All the way round, and back where it was.
    await choose(win, 'Auto');
    await expect(notice(win)).toHaveText('This session has no Auto mode');
    await look(win, `${SHOTS}/mode-none.png`, { settle: 300 });
    expect([await told(win), t.box.mode, t.box.free, turned(l)]).toEqual([['Ask first'], 'default', [], 3]);
    // It takes long: it is said, and it isn't changed twice at once. What is sent now goes in once it is the one chosen.
    t.box.instead('mode', () => {});
    await choose(win, 'Accept edits');
    await expect(notice(win)).toBeEmpty();
    await expect(pill(win)).toHaveText('Changing…');
    await pill(win).click({ force: true });
    await expect(modes(win)).toHaveCount(0);
    const sends = dock(win).locator('.chat-send'), was = await sends.boundingBox();
    await field(win).fill('Round the totals');
    await expect(sends).toHaveAccessibleName('Send');
    await win.keyboard.press('Enter');
    await win.keyboard.type('And the taxes');
    // That Enter was taken: its button says what it waits for, in the same place.
    await expect(sends).toHaveAccessibleName('It goes once the mode has changed');
    await expect(sends).toHaveAttribute('aria-busy', 'true');
    await expect(chat(win).locator('[aria-live="polite"].sr-only > :last-child')).toHaveText('It goes once the mode has changed');
    expect(await sends.boundingBox()).toEqual(was);
    await look(win, `${SHOTS}/mode-waits.png`, { settle: 300 });
    expect([t.box.went, t.box.mode]).toEqual([[], 'default']);
    t.box.starts('acceptEdits');
    await expect.poll(() => t.box.went).toEqual(['Round the totals']);
    await expect(sends).toHaveAccessibleName('Send');
    await expect(sends).toHaveAttribute('aria-busy', 'false');
    expect([await told(win), t.box.mode]).toEqual([['Ask first', 'Accept edits'], 'acceptEdits']);
    await expect(field(win)).toHaveValue('And the taxes');
    await t.takes('Round the totals');

    // Under a request it can't be: the message chosen for it isn't sent in another mode.
    t.box.opens('permission prompt');
    await say(win, 'ev:permission');
    await pill(win).click();
    // The Enter comes before the answer, however soon that is.
    await row(win, 'Plan').evaluate((e: HTMLElement) => { const its = document.querySelector('.chat-dock textarea')!; e.click(); its.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    await expect(notice(win)).toContainText('Answer Claude’s request first');
    // Nor is it by one that comes just after: nobody has read that yet. Whatever is written, it is still said.
    await field(win).press('Enter');
    await win.keyboard.type(', too');
    await expect(field(win)).toHaveValue('And the taxes, too');
    await expect(notice(win)).toContainText('Answer Claude’s request first');
    await expect(dock(win).locator('.chat-wait')).toHaveCount(0);
    expect([t.box.answered, t.box.mode, await pill(win).textContent()]).toEqual([[], 'acceptEdits', 'Accept edits']);
    // One that comes on the way there leaves it half way: it says where, until it is in the one that was chosen.
    const answered = async () => {
      // It is drawn a moment after it is told.
      await expect.poll(() => t.box.over).toBe(true);
      t.box.over = false;
      t.box.is('busy');
      await say(win, 'ev:answered');
    };
    await answered();
    await expect(notice(win)).toHaveText('Mode not changed: Claude asked something first');
    t.box.before('mode', () => { t.box.opens('permission prompt'); });
    await choose(win, 'Ask first');
    await expect(notice(win)).toContainText('The mode is Plan, not Ask first: Claude asked something first');
    await expect(pill(win)).toHaveText('Plan');
    await look(win, `${SHOTS}/mode-between.png`, { settle: 300 });
    await answered();
    t.box.starts('default');
    await expect(notice(win)).toBeEmpty();
    expect(t.box.answered).toEqual([]);
    // Once it can have been read it goes, in the mode that is.
    await choose(win, 'Auto');
    await expect(notice(win)).toHaveText('This session has no Auto mode');
    await field(win).focus();
    await expect(async () => { await win.keyboard.press('Enter'); await expect(field(win)).toBeEmpty({ timeout: 100 }); }).toPass();
    await expect(notice(win)).toBeEmpty();
    await expect.poll(() => [...t.box.went, ...t.box.line]).toEqual(['Round the totals', 'And the taxes, too']);
    expect(t.box.mode).toBe('default');
  } finally { await stop(l); }
});

test('with no bridge it says the mode of Claude’s last step, and where it is changed', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l;
    await reading(l, 'Alfa', (o) => new Story(o).prompt('Fix the totals').says('Done.').over(1).toString());
    await expect(chat(win).locator('.chat-turn')).toHaveCount(1);
    await say(win, 'ev:mode:plan');
    await expect(pill(win)).toHaveText('Plan');
    await expect(pill(win)).toHaveAttribute('data-tip', /\nChange it in the terminal, with ⇧Tab$/);
    await expect(pill(win)).toHaveAccessibleName('Mode: Plan. Change it in the terminal, with ⇧Tab');
    await expect(dock(win).getByRole('button', { name: /^Mode/ })).toHaveCount(0);
    await face(win, 'Terminal').click();
    await menu(l.app, 'Toggle Chat');
    await expect(pill(win)).toHaveText('Plan');
    // One that sleeps may wake in another: the field says none, and the bar the one it went to sleep in.
    const badge = win.locator('.session-bar .plan-badge');
    await expect(badge).toBeHidden();
    await win.locator('.session-row').click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Sleep Session' }).click();
    await expect(field(win)).toHaveAttribute('placeholder', 'Write to wake it up');
    await expect(pill(win)).toHaveCount(0);
    await expect(badge).toBeVisible();
  } finally { await stop(l); }
});

test('it fits, at any width and in any theme, with how hard Claude thinks beside it', async () => {
  const l = await launch({ size: [1166, 900], box: true, prefs: { interfaceSize: 'default', dictationEnabled: true } });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop), effort = dock(win).locator('.chat-effort');
    await say(win, 'ev:effort:high');
    await expect(effort).toHaveText('High effort');
    await expect(effort).toHaveAttribute('data-tip', /high effort\n\/effort and \/model change them$/);
    t.box.starts('acceptEdits');
    await expect(pill(win)).toHaveText('Accept edits');
    const parts = ['.chat-tools > :not([hidden])', '.chat-mode > *', '.chat-write'];
    await expect(dock(win).getByRole('button', { name: /^Dictate/ })).toBeVisible();
    for (const [width, height] of [[1166, 900], [900, 700], [690, 560], [600, 560], [1166, 330]] as const) {
      await l.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w!, h!); }, [width, height]);
      await expect.poll(() => win.evaluate(() => [window.outerWidth, window.outerHeight])).toEqual([width, height]);
      await rested(win);
      expect([width, await layoutProblems(dock(win), parts)]).toEqual([width, NO_PROBLEMS]);
      // Its words are whole, or not there at all: which one it is matters.
      expect([width, height, await pill(win).evaluate((e) => { const w = e.querySelector('span')!; return [w.scrollWidth - w.clientWidth, w.checkVisibility()]; })]).toEqual([width, height, [0, width > 700 && height > 400]]);
      await look(win, `${SHOTS}/mode-${width}x${height}.png`, { settle: 200 });
    }
    // A line for the shell runs whatever the mode, which is there all the same: what is written after it goes in that one.
    await l.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setContentSize(1166, 900); });
    await expect.poll(() => win.evaluate(() => [window.outerWidth, window.outerHeight])).toEqual([1166, 900]);
    await rested(win);
    const place = () => pill(win).boundingBox(), was = await place(), runs = dock(win).locator('.chat-shell');
    await field(win).focus();
    await win.keyboard.type('!');
    await expect(runs).toHaveText('Runs in this project; Claude reads the output');
    expect(await runs.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    expect(await place()).toEqual(was);
    await expect(effort).toHaveCount(0);
    expect(await layoutProblems(dock(win), parts)).toEqual(NO_PROBLEMS);
    await look(win, `${SHOTS}/mode-shell.png`, { settle: 200 });
    await win.keyboard.press('Escape');
    await set(win, { theme: 'daylight' });
    await pill(win).click();
    await look(win, `${SHOTS}/mode-light.png`, { settle: 400 });
  } finally { await stop(l); }
});
