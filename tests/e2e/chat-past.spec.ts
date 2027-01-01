import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { Story, cart, chatter, shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, command, copySelected, cwdOf, entry, face, field, launch, palette, reading, reopen, say, stop, terminal, transcript, type Launched } from './chat-app';
import { talking } from './chat-talk';
import { NO_PROBLEMS, layoutProblems, rested, type LayoutProblems } from './layout';
import { look } from './shots';

// A conversation whose Claude isn't there: asleep, over, or of another day. All of it is read all the same, with nothing
// started for it; there is one way on, and what was being written is neither lost nor typed in a shell.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const page = (win: Page) => chat(win).getByRole('log');
const dock = (win: Page) => chat(win).locator('.chat-dock');
/** What the session is at, as the line over the field says it. */
const now = (win: Page) => dock(win).locator('.chat-now-w');
const button = (win: Page, name: string) => dock(win).getByRole('button', { name, exact: true });
/** What waits over the field, a line each: its words, and what it waits for. */
const waits = (win: Page) => dock(win).locator('.chat-wait').evaluateAll((all) => all.map((e) => [...e.querySelectorAll('.chat-wait-w, em')].map((x) => x.textContent).join(' | ')));
const row = (win: Page, name: string) => win.locator('.session-row', { hasText: name });
const asleep = (win: Page, id: string) => win.evaluate((id) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.list().then((all) => all.find((t) => t.id === id)?.asleep ?? null), id);
/** The process of the project's only Claude: its session is named after it. */
const running = (l: Launched) => ({ pid: Number(transcript(l).session.slice(-12)) });
const idOf = async (win: Page) => (await chat(win).getAttribute('data-chat'))!;
const send = async (win: Page, text: string) => { await win.keyboard.type(text); await win.keyboard.press('Enter'); };

const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);
const PARTS = ['.chat-now > *', '.chat-wait > *', '.chat-tools > :not([hidden])', '.chat-write', '.chat-btn'];
/** The bar of a session that is over. */
const bar = (win: Page) => chat(win).getByRole('group', { name: 'A session that is over' });
/** Nothing overlaps, wraps or is cut, from a whole window to a narrow one (which has room for no sidebar), nor in the light. */
async function fits(l: Launched, name: string, surfaces: () => Promise<LayoutProblems[]> = async () => [await layoutProblems(dock(l.win), PARTS), ...(await bar(l.win).count() ? [await layoutProblems(bar(l.win), [':scope > *'])] : [])]): Promise<void> {
  const { app, win } = l;
  const problems = async () => (await surfaces()).find((p) => JSON.stringify(p) !== JSON.stringify(NO_PROBLEMS)) ?? NO_PROBLEMS;
  const size = async (width: number) => {
    await app.evaluate(({ BrowserWindow }, w) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w, 900); }, width);
    await expect.poll(() => win.evaluate(() => window.outerWidth)).toBe(width);
    await rested(win);
  };
  const sides = async () => { await command(l, 'toggle-sidebar'); await command(l, 'second-sidebar'); };
  for (const width of [1166, 720, 400]) {
    if (width === 400) await sides();
    await size(width);
    await look(win, `${SHOTS}/past-${name}-${width}.png`, { settle: 300 });
    expect([width, await problems()]).toEqual([width, NO_PROBLEMS]);
  }
  await sides();
  await size(1166);
  await set(win, { theme: 'daylight' });
  await expect.poll(() => win.evaluate(() => document.documentElement.dataset['theme'])).toBe('daylight');
  expect(await problems()).toEqual(NO_PROBLEMS);
  await look(win, `${SHOTS}/past-${name}-light.png`, { settle: 400 });
  await set(win, { theme: 'aurora' });
}

/** A file that isn't there yet: whoever waits for it goes on once it is written. */
const cue = () => join(mkdtempSync(join(tmpdir(), 'atl-cue-')), 'go');

/** A long talk, that began with a row of every kind and an output nobody would read whole. */
const long = (o: { cwd: string; session: string }): Story => chatter(cart(o).prompt('Run everything').runs('npm test', 'Run all the tests', Array.from({ length: 900 }, (_, i) => `test ${i + 1} passed`).join('\n'), 12).says('All of them pass.').over(20), 40);

const turn = (of: Locator, prompt: string) => of.locator('.chat-turn', { has: of.page().locator('.chat-bub', { hasText: prompt }) });
/** The `long` one is all there: the first turns come as the page goes up, an output opens whole, and a picture as large as it is. */
async function readWhole(where: Locator): Promise<void> {
  const win = where.page(), first = turn(where, 'Where is the cart'), all = turn(where, 'Run everything');
  await expect.poll(async () => { await where.getByRole('log').evaluate((e) => { e.scrollTop = 0; }); return first.count(); }).toBe(1);
  await first.locator('.chat-l', { hasText: 'Thought for 6 s' }).click();
  await expect(first.locator('.chat-l', { hasText: 'Read sum.ts' })).toBeVisible();
  await all.locator('.chat-l', { hasText: 'Run all the tests' }).click();
  await all.getByRole('button', { name: /^Show all 900 lines|more lines?$/ }).first().click();
  await expect(all.locator('pre').last()).toContainText('test 500 passed');
  const pic = where.getByRole('button', { name: 'Picture 1' }), large = win.getByRole('dialog', { name: 'Picture 1' });
  await pic.scrollIntoViewIfNeeded();
  await pic.click();
  await expect(large.locator('img')).toBeVisible();
  await win.keyboard.press('Escape');
  await expect(large).toHaveCount(0);
}

test('asleep, all of it is there to read, and no Claude starts for that; what is written wakes it, and goes once Claude is there', async () => {
  const gate = cue();
  writeFileSync(gate, '');
  const l = await launch({ size: [1166, 900], box: true, extra: { ATELIER_FAKE_QUIET_RESUME: '1', ATELIER_FAKE_START_GATE: gate } });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', long), id = await idOf(win);
    await t.sleeps();
    await expect(now(win)).toHaveText('Asleep · just now');
    await expect(field(win)).toHaveAttribute('placeholder', 'Write to wake it up');
    await expect(field(win)).toBeFocused();
    await look(win, `${SHOTS}/past-asleep.png`, { settle: 300 });

    // Chosen again, from another session's: it is read as it is.
    writeFileSync(gate, '');
    await claudeSession(win, 'Receipts');
    await row(win, 'Checkout totals').click();
    await expect(chat(win)).toHaveAttribute('data-chat', id);
    await expect(field(win)).toBeFocused();
    await readWhole(chat(win));
    expect(Object.keys((await asleep(win, id))!)).toEqual(['since']);
    await expect(now(win)).toHaveText(/^Asleep/);

    // What is written wakes it. It waits, the next one behind it, and both go as they were written.
    await field(win).focus();
    await send(win, 'Round it at the end');
    await expect(now(win)).toHaveText('Waking…');
    await expect(field(win)).toHaveAttribute('placeholder', 'Write now, it goes as soon as Claude is there');
    await send(win, 'And tell me where else');
    await expect.poll(() => waits(win)).toEqual(['Round it at the end | goes as soon as Claude is there', 'And tell me where else | goes as soon as Claude is there']);
    await look(win, `${SHOTS}/past-waking.png`, { settle: 300 });
    writeFileSync(gate, '');
    await expect(now(win)).not.toHaveText('Waking…', { timeout: 15000 });
    await t.back();
    await t.takes('Round it at the end');
    await t.waits('And tell me where else');
    expect(t.box.went).toEqual(['Round it at the end']);
    await expect(chat(win).locator('.chat-turn').last().locator('.chat-bub')).toHaveText('Round it at the end');
    await expect(field(win)).toBeFocused();
  } finally { await stop(l); }
});

test('woken from its row’s menu and from the palette, it takes nothing of what is being written', async () => {
  const gate = cue();
  writeFileSync(gate, '');
  const l = await launch({ size: [1166, 900], box: true, extra: { ATELIER_FAKE_QUIET_RESUME: '1', ATELIER_FAKE_START_GATE: gate } });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    for (const wake of [
      async () => { await palette(l, 'wake'); await entry(win, 'Wake Session').first().click(); },
      // The row has the keyboard then, as after any click on it.
      async () => { await row(win, 'Checkout totals').click({ button: 'right' }); await win.getByRole('menuitem', { name: 'Wake Session' }).click(); await field(win).click(); }
    ]) {
      await t.sleeps();
      await field(win).fill('');
      await win.keyboard.type('Half of a');
      // The palette, only looked at, gives the keyboard back.
      await palette(l, 'wake');
      await win.keyboard.press('Escape');
      await expect(field(win)).toBeFocused();
      await wake();
      await expect(now(win)).toHaveText('Waking…');
      await expect(field(win)).toBeFocused();
      await win.keyboard.type(' thought');
      writeFileSync(gate, '');
      await expect(now(win)).not.toHaveText('Waking…', { timeout: 15000 });
      await t.back();
      await expect(field(win)).toHaveValue('Half of a thought');
      await expect(field(win)).toBeFocused();
      expect([await waits(win), t.box.text, t.box.went]).toEqual([[], '', []]);
    }
  } finally { await stop(l); }
});

test('a shell that asks something before its Claude is there: that is said, with the way to its terminal; answered there, what was written goes', async () => {
  const asks = cue();
  const l = await launch({
    size: [1166, 900], box: true, prefs: { terminalProfile: 'user' }, extra: { ATELIER_FAKE_QUIET_RESUME: '1' },
    zshrc: `[[ -e '${asks}' ]] && { printf '[my-shell] Would you like to update? [Y/n] '; read -r -k 1 a; echo; }\n`
  });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop), id = await idOf(win);
    await t.sleeps();
    writeFileSync(asks, '');
    await send(win, 'Round it at the end');
    await expect(now(win)).toHaveText('Waking…');
    await expect(now(win)).toHaveText('Asks something first', { timeout: 15000 });
    await expect.poll(() => waits(win)).toEqual(['Round it at the end | goes as soon as Claude is there']);
    await fits(l, 'shell-asks');
    await button(win, 'Open Terminal').click();
    await expect(terminal(win).locator('.xterm-rows')).toContainText('Would you like to update? [Y/n]');
    await expect(terminal(win).getByRole('textbox')).toBeFocused();
    await win.keyboard.press('n');
    await expect.poll(() => asleep(win, id)).toBeNull();
    await t.back();
    await t.takes('Round it at the end');
    expect(t.box.went).toEqual(['Round it at the end']);
    await face(win, 'Chat').click();
    await expect(chat(win).locator('.chat-turn').last().locator('.chat-bub')).toHaveText('Round it at the end');
    await expect.poll(() => waits(win)).toEqual([]);
  } finally { await stop(l); }
});

test('a Claude that doesn’t come back: the message is the person’s again, its terminal says why, and it goes the next time', async () => {
  const broken = cue();
  const l = await launch({ size: [1166, 900], extra: { ATELIER_FAKE_QUIET_RESUME: '1', ATELIER_FAKE_NO_RESUME: broken } });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop, false);
    await t.sleeps();
    writeFileSync(broken, '');
    await send(win, 'Round it at the end');
    await expect(now(win)).toHaveText('Didn\'t wake', { timeout: 30000 });
    await expect.poll(() => waits(win)).toEqual(['Round it at the end | waits for you']);
    await expect(win.locator('.toast')).toHaveCount(0);
    await fits(l, 'not-woken');
    // Its terminal has the reason, and the chat is as it was.
    await button(win, 'Open Terminal').click();
    await expect(terminal(win).locator('.xterm-rows')).toContainText('No conversation found');
    await face(win, 'Chat').click();
    await expect.poll(() => waits(win)).toEqual(['Round it at the end | waits for you']);
    rmSync(broken);
    await button(win, 'Send').first().click();
    await expect(now(win)).toHaveText('Waking…');
    // After one that failed the next starts without the bridge, in case that was why: it is typed there. The fake one
    // answers whatever is sent in its box.
    await expect(chat(win).locator('.chat-turn').last()).toContainText('You said: Round it at the end', { timeout: 30000 });
    await expect.poll(() => waits(win)).toEqual([]);
    await expect(chat(win).locator('.chat-bub', { hasText: 'Round it at the end' })).toHaveCount(1);
  } finally { await stop(l); }
});

test('with no bridge what was written is typed there once its prompt is back; and asleep, it is there when Atelier is opened again', async () => {
  const l = await launch({ size: [1166, 900], extra: { ATELIER_FAKE_QUIET_RESUME: '1' } });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop, false);
    await t.sleeps();
    await win.keyboard.type('Round it at the end');
    await win.waitForTimeout(400);
    await reopen(l, [1166, 900]);
    await expect(field(l.win)).toHaveValue('Round it at the end', { timeout: 20000 });
    await expect(now(l.win)).toHaveText(/^Asleep/);
    await expect(chat(l.win).locator('.chat-turn')).toHaveCount(2);
    await field(l.win).focus();
    await l.win.keyboard.press('Enter');
    await expect(chat(l.win).locator('.chat-turn').last()).toContainText('You said: Round it at the end', { timeout: 30000 });
    await expect.poll(() => waits(l.win)).toEqual([]);
    await expect(chat(l.win).locator('.chat-bub', { hasText: 'Round it at the end' })).toHaveCount(1);
  } finally { await stop(l); }
});

/** The page and the field in front are those that were there when this was asked: they never went, not for a moment. */
async function stays(win: Page): Promise<() => Promise<void>> {
  const both = chat(win).locator('.chat-view, .chat-write textarea');
  const its = () => both.evaluateAll((all) => all.map((e) => (e as unknown as { its?: true }).its));
  await both.evaluateAll((all) => { for (const e of all) Object.assign(e, { its: true }); });
  return async () => { expect(await its()).toEqual([true, true]); };
}
/** All that the line over the field says from here on, and whether there is a bar of a session that is over. */
const hears = (win: Page) => win.evaluate(() => {
  const all: string[] = [], look = () => {
    const said = `${document.querySelector('.chat-now-w')?.textContent ?? 'nothing'}${document.querySelector('.chat-over') ? ' (over)' : ''}`;
    if (all.at(-1) !== said) all.push(said);
  };
  look();
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
  Object.assign(window, { all });
});
const heard = (win: Page) => win.evaluate(() => (window as unknown as { all: string[] }).all);

test('over, its conversation stays where it was, with what was being written; it goes on in the shell it left', async () => {
  const gate = cue();
  writeFileSync(gate, '');
  const l = await launch({ size: [1166, 900], box: true, extra: { ATELIER_FAKE_QUIET_RESUME: '1', ATELIER_FAKE_START_GATE: gate } });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop), same = await stays(win), last = page(win).locator('.chat-turn').last(), id = await idOf(win);
    await win.keyboard.type('Half of a');
    const top = async () => (await last.boundingBox())!.y, at = await top();
    await hears(win);
    t.cut();
    await say(win, 'ev:exit');
    await expect(bar(win)).toHaveText(/^Claude has ended/);
    // The bar says that; the line, when something was last said.
    await expect(now(win)).toHaveText('Last message 1h ago');
    await expect(chat(win).locator('[aria-live="polite"] > :last-child')).toHaveText('Claude has ended');
    expect(await heard(win)).toEqual(['1 file changed in 38 s', 'Last message 1h ago (over)']);
    // Nothing moved, nor fades in where something was, and nothing that is typed goes anywhere else.
    expect(await top()).toBeCloseTo(at, 0);
    await expect(bar(win)).toHaveCSS('animation-name', 'none');
    await win.keyboard.type(' thought');
    await expect(field(win)).toHaveValue('Half of a thought');
    await same();
    await fits(l, 'over');

    // Its terminal is a terminal like any other; and the conversation is there again when it is asked for.
    await face(win, 'Terminal').click();
    await expect(chat(win)).toHaveCount(0);
    await expect(terminal(win).locator('.xterm-rows')).toContainText('FAKE-CLAUDE bye');
    await expect(win.locator('.session-bar')).toHaveCount(0);
    await command(l, 'toggle-chat');
    await expect(bar(win)).toBeVisible();
    await expect(field(win)).toHaveValue('Half of a thought');
    await expect(field(win)).toBeFocused();

    // It goes on there, with everything as it was.
    const still = await stays(win);
    await hears(win);
    await bar(win).getByRole('button', { name: 'Resume' }).click();
    await expect(now(win)).toHaveText('Starting…');
    await expect(win.locator('.session-bar .sb-activity')).toHaveText('Starting…');
    await expect(win.locator('.session-bar')).toHaveCSS('animation-name', 'none');
    await expect(field(win)).toHaveAttribute('placeholder', 'Write now, it goes as soon as Claude is there');
    await expect(field(win)).toBeFocused();
    await look(win, `${SHOTS}/past-over-starting.png`, { settle: 300 });
    writeFileSync(gate, '');
    await expect(now(win)).not.toHaveText('Starting…', { timeout: 20000 });
    await t.back();
    await still();
    expect([await idOf(win), await heard(win)]).toEqual([id, ['Last message 1h ago (over)', 'Starting…', '1 file changed in 38 s']]);
    await win.keyboard.press('Enter');
    await t.takes('Half of a thought');
    await expect(chat(win).locator('.chat-turn').last().locator('.chat-bub')).toHaveText('Half of a thought');
    // What was typed there was the command, and nothing else.
    await face(win, 'Terminal').click();
    await expect(terminal(win).locator('.xterm-rows')).toContainText('claude --resume');
  } finally { await stop(l); }
});

test('killed at work, all it had said is there; what is written next starts it again, and what was in line waits for its person', async () => {
  const l = await launch({ size: [1166, 900], box: true, extra: { ATELIER_FAKE_QUIET_RESUME: '1' } });
  try {
    const { win } = l;
    writeShop(l.project);
    // Nobody named it: Claude did, and its terminal says nothing of that once it is over.
    const t = await talking(l, '', shop), id = await idOf(win), { pid } = running(l);
    await say(win, 'ev:ai:The checkout and its totals, a cent apart');
    await t.asks('Round it at the end');
    t.text('I look at the tax ', 'first');
    await send(win, 'Then the tests');
    await t.waits('Then the tests');
    process.kill(pid, 'SIGKILL');
    t.cut();
    await expect(bar(win)).toHaveText(/^The checkout and its totals, a cent apartClaude has endedResume/, { timeout: 15000 });
    // The words it was writing are nowhere else: they stay, as its last ones.
    await expect(chat(win).locator('.chat-turn').last()).toContainText('I look at the tax firstClaude Code closed before this was over');
    await expect.poll(() => waits(win)).toEqual(['Then the tests | waits for you']);
    await expect(field(win)).toHaveAttribute('placeholder', 'Write to resume it');
    await fits(l, 'killed');

    const same = await stays(win);
    await field(win).focus();
    await send(win, 'Are you there?');
    await expect(now(win)).toHaveText('Starting…');
    await expect.poll(() => waits(win)).toEqual(['Then the tests | waits for you', 'Are you there? | goes as soon as Claude is there']);
    await expect(bar(win)).toHaveCount(0);
    await expect(now(win)).not.toHaveText('Starting…', { timeout: 20000 });
    await t.back();
    await t.takes('Are you there?');
    await same();
    expect([await idOf(win), t.box.went]).toEqual([id, ['Are you there?']]);
    // What waited goes when its person says so.
    await expect.poll(() => waits(win)).toEqual(['Then the tests | waits for you']);
    await button(win, 'Send').first().click();
    await t.waits('Then the tests');
  } finally { await stop(l); }
});

test('where its shell is somebody else’s by now it goes on in a terminal of its own, with what was being written; the old one is a terminal like any other', async () => {
  const l = await launch({ size: [1166, 900], box: true, extra: { ATELIER_FAKE_QUIET_RESUME: '1' } });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop), rows = () => win.locator('[data-term-row]').evaluateAll((all) => all.map((e) => [(e as HTMLElement).dataset['termRow']!, e.className.includes('session-row') ? 'session' : 'terminal']));
    /** Everything there is, and which of them is in front. */
    const resumes = async (from: string): Promise<string> => {
      await win.keyboard.type('Half of a thought');
      await bar(win).getByRole('button', { name: 'Resume' }).click();
      await expect.poll(() => idOf(win), { timeout: 20000 }).not.toBe(from);
      const id = await idOf(win);
      await expect(field(win)).toHaveValue('Half of a thought');
      await expect(field(win)).toBeFocused();
      await expect.poll(async () => Object.fromEntries(await rows()), { timeout: 20000 }).toMatchObject({ [from]: 'terminal', [id]: 'session' });
      await expect(win.locator(`[data-term-row="${id}"]`)).toContainText('Checkout totals');
      await expect(now(win)).not.toHaveText('Starting…', { timeout: 20000 });
      await t.back();
      await expect(page(win).locator('.chat-bub').last()).toHaveText('Ok, keep only that one.');
      return id;
    };
    const ends = async (how: string, does: () => Promise<unknown>) => {
      t.cut();
      await say(win, how);
      await expect(bar(win)).toBeVisible({ timeout: 10000 });
      await field(win).fill('');
      await does();
    };
    const inShell = async (keys: string, enter = false) => {
      await face(win, 'Terminal').click();
      await terminal(win).locator('.xterm-helper-textarea').focus();
      await win.keyboard.type(keys);
      if (enter) await win.keyboard.press('Enter');
      await win.waitForTimeout(300);
      await command(l, 'toggle-chat');
      await expect(bar(win)).toBeVisible();
      await expect(field(win)).toBeFocused();
    };
    const one = await idOf(win);
    // The shell went to another folder.
    await ends('ev:exit', () => inShell('cd /', true));
    const two = await resumes(one);
    // A command is being written there: it stays as it is.
    await ends('ev:exit', () => inShell('npm te'));
    const three = await resumes(two);
    // So does one that isn't closed yet: the shell waits for the rest of it.
    await ends('ev:exit', () => inShell('echo "Checkout totals', true));
    const four = await resumes(three);
    // It hangs at its end: the shell isn't back.
    await ends('ev:session-end', async () => {});
    const five = await resumes(four);
    expect(new Set([one, two, three, four, five]).size).toBe(5);

    await win.keyboard.press('Enter');
    await t.takes('Half of a thought');
    // The conversation is the last one's now: the others show what they are, and offer nothing else.
    await win.locator(`[data-term-row="${two}"]`).click();
    await expect(terminal(win).locator('.xterm-rows')).toContainText(/npm te\s*$/);
    await expect(chat(win)).toHaveCount(0);
    await win.locator(`[data-term-row="${three}"]`).click();
    await expect(terminal(win).locator('.xterm-rows')).toContainText(/dquote>\s*$/);
    await win.locator(`[data-term-row="${two}"]`).click();
    await command(l, 'toggle-chat');
    await win.waitForTimeout(300);
    await expect(chat(win)).toHaveCount(0);
    await expect(win.locator('.session-bar')).toHaveCount(0);
  } finally { await stop(l); }
});

test('Atelier opened again, it is still there to read; it goes on in a new terminal, as nobody saw what was done in the old one', async () => {
  const l = await launch({ size: [1166, 900], extra: { ATELIER_FAKE_QUIET_RESUME: '1' } });
  try {
    writeShop(l.project);
    await talking(l, 'Checkout totals', shop, false);
    const id = await idOf(l.win);
    await l.win.keyboard.type('Half of a thought');
    await say(l.win, 'ev:exit');
    await expect(bar(l.win)).toBeVisible();
    await l.win.waitForTimeout(400);
    await reopen(l, [1166, 900]);
    await expect(bar(l.win)).toBeVisible({ timeout: 20000 });
    await expect(field(l.win)).toHaveValue('Half of a thought');
    await expect(chat(l.win).locator('.chat-turn')).toHaveCount(2);
    await bar(l.win).getByRole('button', { name: 'Resume' }).click();
    await expect.poll(() => idOf(l.win), { timeout: 20000 }).not.toBe(id);
    await expect(now(l.win)).toHaveText('1 file changed in 38 s', { timeout: 20000 });
    await expect(field(l.win)).toBeFocused();
    await l.win.keyboard.press('Enter');
    await expect(chat(l.win).locator('.chat-turn').last()).toContainText('You said: Half of a thought', { timeout: 30000 });
  } finally { await stop(l); }
});

test('restarted, or cleared, its chat stays in front all the while, and never says that it is over', async () => {
  const gate = cue();
  writeFileSync(gate, '');
  const l = await launch({ size: [1166, 900], extra: { ATELIER_FAKE_QUIET_RESUME: '1', ATELIER_FAKE_START_GATE: gate } });
  try {
    const { win } = l;
    writeShop(l.project);
    await talking(l, 'Checkout totals', shop, false);
    const same = await stays(win), id = await idOf(win);
    await win.keyboard.type('Half of a');
    await hears(win);
    await command(l, 'restart-session');
    await expect(now(win)).toHaveText('Restarting…');
    await expect(win.locator('.session-bar .sb-activity')).toHaveText('Restarting…');
    await win.keyboard.type(' thought');
    await expect(terminal(win)).toHaveCount(0);
    // Its Claude has left, and the next one is on its way.
    await expect(win.locator('.session-bar.is-starting')).toBeVisible();
    await expect(win.locator('.session-bar .sb-activity')).toHaveText('Restarting…');
    await expect(field(win)).toBeFocused();
    await look(win, `${SHOTS}/past-restarting.png`, { settle: 300 });
    writeFileSync(gate, '');
    await expect(now(win)).not.toHaveText('Restarting…', { timeout: 20000 });
    await same();
    await expect(field(win)).toHaveValue('Half of a thought');
    await expect(field(win)).toBeFocused();
    expect([await idOf(win), await heard(win)]).toEqual([id, ['1 file changed in 38 s', 'Restarting…', '1 file changed in 38 s']]);

    // What is sent meanwhile is for the next Claude: the one that leaves gets nothing of it.
    rmSync(gate, { force: true });
    await command(l, 'restart-session');
    await expect(now(win)).toHaveText('Restarting…');
    await win.keyboard.press('Enter');
    await expect.poll(() => waits(win)).toEqual(['Half of a thought | goes as soon as Claude is there']);
    await expect(win.locator('.session-bar.is-starting')).toBeVisible();
    writeFileSync(gate, '');
    await expect(chat(win).locator('.chat-turn').last()).toContainText('You said: Half of a thought', { timeout: 30000 });
    await expect.poll(() => waits(win)).toEqual([]);
    await same();
    await win.keyboard.type('Another one');

    await say(win, '/clear');
    await expect(chat(win).locator('.chat-sep, .chat-note')).toContainText('New conversation', { timeout: 10000 });
    await win.waitForTimeout(2500);
    await same();
    expect((await heard(win)).filter((x) => /over|nothing|ended|Starting/.test(x))).toEqual([]);
    await expect(field(win)).toHaveValue('Another one');
  } finally { await stop(l); }
});

test('in a window of its own, and with the keyboard alone', async () => {
  const l = await launch({ size: [1166, 900], extra: { ATELIER_FAKE_QUIET_RESUME: '1' } });
  try {
    writeShop(l.project);
    await talking(l, 'Checkout totals', shop, false);
    const id = await idOf(l.win);
    await l.win.locator('.tab', { hasText: 'Checkout totals' }).click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), l.win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(chat(pop)).toBeVisible({ timeout: 20000 });
    await field(pop).focus();
    await say(pop, 'ev:exit');
    await expect(bar(pop)).toBeVisible();
    await expect(field(pop)).toBeFocused();
    await rested(pop);
    await look(pop, `${SHOTS}/past-over-popout.png`, { settle: 300 });
    for (const [where, parts] of [[bar(pop), [':scope > *']], [pop.locator('.popout-bar'), [':scope > *']], [dock(pop), PARTS]] as const) expect(await layoutProblems(where, [...parts])).toEqual(NO_PROBLEMS);
    // The switch is there once, in the bar of what it switches.
    await expect(pop.locator('.chat-switch')).toHaveCount(1);

    // Backwards from the field, past the page, to the bar; and the field has the keyboard as soon as it goes on.
    const resume = bar(pop).getByRole('button', { name: 'Resume' });
    for (let i = 0; i < 40 && !(await resume.evaluate((e) => e === document.activeElement)); i++) await pop.keyboard.press('Shift+Tab');
    await expect(resume).toBeFocused();
    await pop.keyboard.press('Enter');
    await expect(field(pop)).toBeFocused();
    await expect(now(pop)).toHaveText('1 file changed in 38 s', { timeout: 20000 });
    await expect(bar(pop)).toHaveCount(0);
    await pop.keyboard.type('Round it');
    await pop.locator('.popout-back').click();
    await expect(chat(l.win)).toBeVisible({ timeout: 20000 });
    await expect(field(l.win)).toHaveValue('Round it');

    // From the palette, where nothing else is in front.
    await say(l.win, 'ev:exit');
    await expect(bar(l.win)).toBeVisible();
    await palette(l, 'resume this');
    await entry(l.win, 'Resume this conversation').click();
    await expect(now(l.win)).toHaveText('1 file changed in 38 s', { timeout: 20000 });
    await expect(field(l.win)).toBeFocused();
    expect(await idOf(l.win)).toBe(id);
    await l.win.keyboard.press('Enter');
    await expect(chat(l.win).locator('.chat-turn').last()).toContainText('You said: Round it', { timeout: 30000 });
    // Nothing to resume while its Claude is there.
    await palette(l, 'resume this');
    await expect(entry(l.win, 'Resume this conversation')).toHaveCount(0);
    await l.win.keyboard.press('Escape');
  } finally { await stop(l); }
});

/** The sheet a past conversation is read in, over the window; and where the keyboard is. */
const sheet = (win: Page, title: string) => win.getByRole('dialog', { name: title, exact: true });
const past = (win: Page) => win.locator('.chat-past');
const history = (l: Launched) => l.env.ATELIER_TEST_CLAUDE_PROJECTS!;
/** A conversation of the project's, of some hours ago, that no terminal of Atelier's ever had. `sub`: the folder it ran in. */
function written(l: Launched, title: string, story: (o: { cwd: string; session: string; from: number }) => Story, o: { hours: number; sub?: string; branch?: string }): { file: string; session: string } {
  const cwd = join(cwdOf(l), o.sub ?? ''), session = randomUUID(), folder = join(history(l), cwd.replace(/[^A-Za-z0-9]/g, '-')), file = join(folder, `${session}.jsonl`);
  const at = Date.now() - o.hours * 3_600_000, { lines } = story({ cwd, session, from: at });
  for (const d of [folder, cwd]) mkdirSync(d, { recursive: true });
  writeFileSync(file, `${[...lines.map((x) => ({ ...x, ...(o.branch ? { gitBranch: o.branch } : {}) })), { type: 'ai-title', aiTitle: title, sessionId: session }].map((x) => JSON.stringify(x)).join('\n')}\n`);
  utimesSync(file, at / 1000, at / 1000);
  return { file, session };
}
const terminals = (win: Page) => win.evaluate(() => (window as unknown as { atelier: AtelierApi }).atelier.terminals.list().then((all) => all.length));
const copied = (l: Launched): string => { try { return JSON.parse(readFileSync(l.env.ATELIER_TEST_CLIPBOARD_LOG!, 'utf8').trim().split('\n').at(-1)!) as string; } catch { return ''; } };
/** ⌥Enter on its row in the palette. */
async function toRead(l: Launched, query: string, title: string): Promise<Locator> {
  await palette(l, `resume:${query}`);
  await expect(entry(l.win, title)).toHaveClass(/is-active/);
  await l.win.keyboard.press('Alt+Enter');
  await expect(past(l.win).locator('.chat-turn').last()).toBeVisible({ timeout: 20000 });
  return sheet(l.win, title);
}

test('a past conversation is read over the window, whole, with nothing started for it; it is there where it was left, and goes on with its chat in front', async () => {
  const l = await launch({ size: [1166, 900], extra: { ATELIER_FAKE_QUIET_RESUME: '1' } });
  try {
    const { win } = l;
    writeShop(join(l.project, 'shop'));
    await reading(l, 'Receipts', (o) => new Story(o).prompt('Which receipts go by mail?').says('All of them.').over(4).toString());
    const { session } = written(l, 'Checkout totals', long, { hours: 9, sub: 'shop', branch: 'feat/tiers' });
    await expect(field(win)).toBeFocused();
    await win.keyboard.type('And those of');

    // Enter resumes it as ever; ⌥Enter, which the palette says, reads it.
    await palette(l, 'resume:checkout');
    await expect(entry(win, 'Checkout totals')).toHaveClass(/is-active/);
    await expect(win.locator('.palette-side:not(.is-off)')).toHaveText('⌥↵ to read');
    await look(win, `${SHOTS}/past-row.png`, { settle: 300 });
    await win.keyboard.press('Escape');
    const s = await toRead(l, 'checkout', 'Checkout totals'), log = s.getByRole('log');
    await expect(win.locator('.palette-input')).toHaveCount(0);
    await expect(turn(s, 'Prompt 40.')).toBeVisible();
    await expect(log).toBeFocused();
    await expect(s.locator('.chat-past-facts > *')).toHaveText([/^\dh ago$/, 'shop/', 'feat/tiers']);
    // All of it, and nothing of what needs a session.
    await readWhole(s);
    await expect(s.getByRole('button', { name: /^Show (Changes|Terminal)$/ })).toHaveCount(0);
    await expect(s.getByRole('textbox')).toHaveCount(0);
    const first = turn(s, 'Where is the cart');
    await first.scrollIntoViewIfNeeded();
    await first.hover();
    await first.getByRole('button', { name: 'Copy Answer' }).click();
    await expect.poll(() => copied(l)).toMatch(/^It is worked out in \*\*two places\*\*/);
    // So is a piece of it that is selected, with nothing of how it looks here.
    await first.getByText('two places').evaluate((e) => window.getSelection()!.selectAllChildren(e));
    await copySelected(l);
    await expect.poll(() => copied(l) as unknown).toEqual({ text: 'two places', html: expect.not.stringMatching(/style|class/) as unknown });
    expect(await terminals(win)).toBe(1);

    // How much of it is shown, by the mouse and by the keys: the page has the keyboard again, or the eye that had it.
    const eye = s.getByRole('button', { name: /^What to show/ }), choice = (name: string) => win.getByRole('menuitemradio', { name });
    await expect(eye).toHaveCount(1);
    await eye.click();
    await choice('Everything').click();
    await expect(s.locator('.chat-col')).toHaveClass(/is-all/);
    await expect(log).toBeFocused();
    await win.keyboard.press('Shift+Tab');
    await expect(s.getByRole('slider', { name: 'Your messages' })).toBeFocused();
    await win.keyboard.press('Shift+Tab');
    await expect(s.getByRole('button', { name: 'Close' })).toBeFocused();
    await win.keyboard.press('Shift+Tab');
    await expect(s.getByRole('button', { name: 'Resume' })).toBeFocused();
    await win.keyboard.press('Shift+Tab');
    await expect(s.getByRole('button', { name: 'Find in this conversation' })).toBeFocused();
    await win.keyboard.press('Shift+Tab');
    await expect(eye).toBeFocused();
    await win.keyboard.press('Enter');
    await win.keyboard.press('ArrowUp');
    await win.keyboard.press('Enter');
    await expect(s.locator('.chat-col')).toHaveClass(/is-normal/);
    await expect(eye).toBeFocused();
    // Escape closes what is open over the sheet, and that alone: the choices, a menu.
    await win.keyboard.press('Enter');
    await expect(choice('Normal')).toBeFocused();
    await win.keyboard.press('Escape');
    await expect(choice('Normal')).toHaveCount(0);
    await expect(eye).toBeFocused();
    await log.focus();
    await first.locator('.chat-words').first().click({ button: 'right', position: { x: 60, y: 10 } });
    await expect(win.getByRole('menuitem').first()).toBeVisible();
    await win.keyboard.press('Escape');
    await expect(win.getByRole('menuitem')).toHaveCount(0);
    await expect(log).toBeFocused();

    // Closed, the field has the keyboard and its words; read again, the page is where it was.
    const at = turn(s, 'Run everything');
    await log.focus();
    const off = () => at.evaluate((e) => e.getBoundingClientRect().top - e.closest('.chat-scroll')!.getBoundingClientRect().top - 40);
    // What is over it takes its real height as it comes in sight.
    await expect.poll(async () => { const by = await off(); await log.evaluate((e, by) => { e.scrollTop += by; }, by); return Math.abs(by); }).toBeLessThan(1);
    await win.keyboard.press('Escape');
    await expect(s).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('And those of');
    await toRead(l, 'checkout', 'Checkout totals');
    await expect.poll(async () => Math.abs(await off())).toBeLessThanOrEqual(1);
    // A click outside closes it too.
    await win.mouse.click(8, 450);
    await expect(s).toHaveCount(0);

    // A file it names opens in the window, by the folder it ran in.
    await toRead(l, 'checkout', 'Checkout totals');
    const tiers = turn(s, 'Add a tiered discount').getByRole('link', { name: 'src/cart/tiers.ts', exact: true }).or(turn(s, 'Add a tiered discount').getByRole('button', { name: 'src/cart/tiers.ts', exact: true })).first();
    await tiers.scrollIntoViewIfNeeded();
    await tiers.click();
    await expect(s).toHaveCount(0);
    await expect(win.locator('.cm-content')).toContainText('export const TIERS');
    expect(await terminals(win)).toBe(1);

    // It goes on in a session of its own, with what was read in front of it.
    await toRead(l, 'checkout', 'Checkout totals');
    await s.getByRole('button', { name: 'Resume' }).click();
    await expect(s).toHaveCount(0);
    await expect(row(win, 'Checkout totals')).toHaveClass(/is-selected/, { timeout: 20000 });
    await expect(chat(win).locator('.chat-turn', { hasText: 'Prompt 40.' })).toBeVisible({ timeout: 20000 });
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('');
    expect(await terminals(win)).toBe(2);
    await face(win, 'Terminal').click();
    await expect(terminal(win)).toContainText(`FAKE-CLAUDE args=--resume ${session}`);
    await expect(terminal(win)).toContainText('/acme-billing/shop');
  } finally { await stop(l); }
});

test('words are looked for in a past conversation as in any other, and the keys go from message to message', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l, { keyboard } = win;
    await reading(l, 'Receipts', (o) => new Story(o).prompt('Which receipts go by mail, in two places?').says('All of them.').over(4).toString());
    written(l, 'Checkout totals', long, { hours: 9 });
    const s = await toRead(l, 'checkout', 'Checkout totals'), log = s.getByRole('log'), find = s.getByRole('search'), words = find.getByRole('textbox', { name: 'Find in this conversation' }), count = find.getByRole('status');
    const marked = () => win.evaluate(() => { const [r] = CSS.highlights.get('chat-hit-now') ?? [], at = r?.startContainer.parentElement; return at?.closest('[role=dialog]') ? `${at.closest('.chat-turn')!.querySelector('.chat-bub')!.textContent}: ${at.closest('p, li')!.textContent}` : null; });
    await expect(log).toBeFocused();
    await keyboard.press('Meta+f');
    await expect(words).toBeFocused();
    // Far above what is on the page, behind nothing that was opened.
    await keyboard.type('it is worked out in two');
    await expect(count).toHaveText('1 of 1');
    await expect.poll(marked).toMatch(/Where is the cart.*: It is worked out in two places/);
    await look(win, `${SHOTS}/past-find.png`, { settle: 300 });
    // Escape closes what is open over the page, and that alone, from its field and from the page; the next closes the sheet.
    await keyboard.press('Escape');
    await expect(find).toHaveCount(0);
    await expect(log).toBeFocused();
    await keyboard.press('Meta+f');
    await expect(words).toHaveValue('it is worked out in two');
    await log.focus();
    await keyboard.press('Escape');
    await expect(find).toHaveCount(0);
    await expect(log).toBeFocused();
    // The lens beside the eye opens it too, and with the keyboard on that, or on nothing of the page, the keys are the sheet's still.
    const lens = s.getByRole('button', { name: 'Find in this conversation' });
    await lens.click();
    await expect(words).toBeFocused();
    await lens.click();
    await expect(find).toHaveCount(0);
    await s.getByRole('button', { name: 'Resume' }).focus();
    await keyboard.press('Meta+f');
    await expect(words).toBeFocused();
    await keyboard.press('Escape');

    // By its messages, as in the chat.
    await log.evaluate((e) => { e.dispatchEvent(new WheelEvent('wheel')); e.scrollTop = e.scrollHeight; });
    const top = () => log.evaluate((e) => { const from = e.getBoundingClientRect().top; return [...e.querySelectorAll('.chat-turn')].find((t) => Math.abs(t.getBoundingClientRect().top - from) < 60)?.querySelector('.chat-bub')?.textContent ?? null; });
    await log.focus();
    await keyboard.press('Alt+ArrowUp');
    await expect.poll(top).toMatch(/^Prompt \d+\./);
    const first = Number(/\d+/.exec((await top())!)![0]);
    await keyboard.press('Alt+ArrowUp');
    await expect.poll(top).toBe(`Prompt ${first - 1}.`);

    // An Escape that ends what an input method is putting together is the box's alone.
    await keyboard.press('Meta+f');
    await expect(words).toBeFocused();
    const ime = await win.context().newCDPSession(win);
    await ime.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
    await ime.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await ime.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    await win.waitForTimeout(200);
    await expect(words).toBeFocused();
    await keyboard.press('Escape');
    await expect(find).toHaveCount(0);
    await expect(log).toBeFocused();
    await keyboard.press('Escape');
    await expect(s).toHaveCount(0);
    // The session under it has a box of its own, which nobody opened.
    await expect(chat(win).getByRole('search')).toHaveCount(0);
    await expect(field(win)).toBeFocused();
  } finally { await stop(l); }
});

test('one found by what was said in it opens there, with those words in its find box', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l, { keyboard } = win;
    await reading(l, 'Receipts', (o) => new Story(o).prompt('Which receipts go by mail?').says('All of them.').over(4).toString());
    written(l, 'Checkout totals', long, { hours: 9 });
    await palette(l, 'resume:IN two  places');
    await expect(entry(win, 'Checkout totals')).toHaveClass(/is-active/);
    await keyboard.press('Alt+Enter');
    const s = sheet(win, 'Checkout totals'), find = s.getByRole('search'), words = find.getByRole('textbox', { name: 'Find in this conversation' }), count = find.getByRole('status');
    // As they are written there, among Claude's: it said them.
    await expect(words).toHaveValue('in two places');
    await expect(find.getByRole('radio', { name: 'Claude' })).toBeChecked();
    await expect(count).toHaveText('1 of 1');
    await expect(words).toBeFocused();
    await expect.poll(() => win.evaluate(() => { const [r] = CSS.highlights.get('chat-hit-now') ?? []; return r?.startContainer.parentElement?.closest('.chat-turn')?.querySelector('.chat-bub')?.textContent ?? null; })).toMatch(/^Where is the cart/);
    await look(win, `${SHOTS}/past-found.png`, { settle: 300 });
    await keyboard.press('Escape');
    await expect(find).toHaveCount(0);
    await expect(s.getByRole('log')).toBeFocused();
    await keyboard.press('Escape');
    await expect(s).toHaveCount(0);
    // By its title it opens at its end, with nothing looked for.
    await toRead(l, 'checkout', 'Checkout totals');
    await expect(find).toHaveCount(0);
    // And nothing of it is new to whoever has read it before.
    expect(await win.evaluate(() => localStorage.getItem('atelier.chat.looked') ?? '')).not.toContain('past:');
  } finally { await stop(l); }
});

test('a session waiting under Resume is read from its row’s menu, as it grows elsewhere; one in which nothing was said has nothing to read', async () => {
  const l = await launch({ size: [1166, 900], prefs: { keepClosedSessions: true }, extra: { ATELIER_FAKE_QUIET_RESUME: '1' } });
  try {
    const { win } = l;
    writeShop(l.project);
    await reading(l, 'Checkout totals', (o) => shop(o).toString());
    const t = transcript(l), first = await idOf(win), waiting = (name: string) => win.locator('.resume-row', { hasText: name });
    const closes = (id: string) => win.evaluate((id) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.close(id), id);
    await claudeSession(win, 'Receipts');
    const second = await win.evaluate((not) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.list().then((all) => ({ id: all.find((x) => x.id !== not)!.id, session: all.find((x) => x.id !== not)!.session!.sessionId })), first);
    await closes(first);
    await closes(second.id);
    await expect(waiting('Checkout totals')).toBeVisible({ timeout: 20000 });
    await expect(waiting('Receipts')).toBeVisible();
    rmSync(t.file.replace(t.session, second.session));
    await expect(row(win, 'Receipts')).toHaveCount(0);

    // Its menu, by the mouse: beside Resume, which stays as it was.
    await waiting('Checkout totals').click({ button: 'right' });
    await expect(win.getByRole('menuitem').nth(0)).toHaveText(/^Resume/);
    await look(win, `${SHOTS}/past-row-menu.png`, { settle: 200 });
    await win.getByRole('menuitem', { name: 'Read Conversation' }).click();
    const s = sheet(win, 'Checkout totals'), log = s.getByRole('log');
    await expect(turn(s, 'Ok, keep only that one.')).toBeVisible({ timeout: 20000 });
    await expect(log).toBeFocused();
    await expect(s.locator('.chat-past-facts > *')).toHaveCount(1);
    // Somebody goes on with it outside Atelier: what is written comes.
    const more = shop({ cwd: t.cwd, session: t.session }), had = more.lines.length;
    more.prompt('And the receipts?').says('They use the same total.').over(3);
    appendFileSync(t.file, more.lines.slice(had).map((x) => `${JSON.stringify(x)}\n`).join(''));
    await expect(turn(s, 'And the receipts?')).toContainText('They use the same total.', { timeout: 15000 });
    expect(await terminals(win)).toBe(0);
    // It comes back as its row would bring it.
    await s.getByRole('button', { name: 'Resume' }).click();
    await expect(row(win, 'Checkout totals')).toHaveClass(/is-selected/, { timeout: 20000 });
    await expect(waiting('Checkout totals')).toHaveCount(0);
    await expect(turn(chat(win), 'And the receipts?')).toBeVisible({ timeout: 20000 });
    await expect(field(win)).toBeFocused();

    await waiting('Receipts').click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Read Conversation' }).click();
    const none = sheet(win, 'Receipts');
    await expect(none.locator('.chat-empty')).toHaveText('Nothing to read hereNo transcript of it was found in this project');
    await expect(none.getByRole('button', { name: 'Resume' })).toBeVisible();
    await look(win, `${SHOTS}/past-none.png`, { settle: 300 });
    await win.keyboard.press('Escape');
    await expect(none).toHaveCount(0);

    // Off is off: no way in, and what was open goes.
    await waiting('Receipts').click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Read Conversation' }).click();
    await expect(none).toBeVisible();
    await set(win, { chatView: false });
    await expect(none).toHaveCount(0);
    // And it isn't there again once the chat is.
    await set(win, { chatView: true });
    await expect(chat(win)).toBeVisible();
    await expect(none).toHaveCount(0);
    await set(win, { chatView: false });
    await expect(chat(win)).toHaveCount(0);
    await waiting('Receipts').click({ button: 'right' });
    await expect(win.getByRole('menuitem', { name: 'Resume', exact: true })).toBeVisible();
    await expect(win.getByRole('menuitem', { name: 'Read Conversation' })).toHaveCount(0);
    await win.keyboard.press('Escape');
    await palette(l, 'resume:receipts');
    await expect(entry(win, 'Receipts')).toHaveClass(/is-active/);
    await expect(win.locator('.palette-side')).toHaveClass(/is-off/);
  } finally { await stop(l); }
});

test('what is asked for next takes its place: another tab, the palette; and it fits, from a whole window to a narrow one', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l;
    writeShop(l.project);
    await reading(l, 'Receipts', (o) => new Story(o).prompt('Which receipts go by mail?').says('All of them.').over(4).toString());
    await claudeSession(win, 'Mail');
    await face(win, 'Terminal').click();
    await row(win, 'Receipts').click();
    await expect(field(win)).toBeFocused();
    written(l, 'The cart’s total, worked out once, with a discount at each threshold and its tests', cart, { hours: 30, sub: 'apps/storefront/checkout', branch: 'feat/a-discount-at-each-threshold' });
    const title = 'The cart’s total, worked out once, with a discount at each threshold and its tests';
    const s = await toRead(l, 'threshold', title);
    await fits(l, 'sheet', async () => [await layoutProblems(s.locator('.git-sheet-head'), ['.git-sheet-icon', '.git-sheet-title', '.chat-past-facts > *', '.chat-eye', '.chat-btn', '.sb-btn'])]);

    // All of its title is there: its tip has nothing to add. It has where it is cut.
    const name = s.getByRole('heading', { name: title }), tip = win.getByRole('tooltip'), { app } = l;
    const wide = (width: number) => app.evaluate(({ BrowserWindow }, w) => { BrowserWindow.getAllWindows()[0]!.setContentSize(w, 900); }, width);
    const over = async () => { await win.mouse.move(4, 4); await name.hover({ position: { x: 20, y: 8 } }); };
    await over();
    await win.waitForTimeout(700);
    await expect(tip).toHaveCount(0);
    await wide(600);
    await expect.poll(() => name.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
    await over();
    await expect(tip).toHaveText(title);
    await wide(1166);

    await palette(l, 'resume:');
    await expect(s).toHaveCount(0);
    await win.keyboard.press('Escape');
    await expect(field(win)).toBeFocused();
    await toRead(l, 'threshold', title);
    await command(l, 'next-tab');
    await expect(s).toHaveCount(0);
    await expect(row(win, 'Mail')).toHaveClass(/is-selected/);
    await expect(terminal(win).locator('textarea')).toBeFocused();

    // Of an answer longer than the page only the end of its turn is in sight: the keyboard goes there, the sheet's last stop.
    written(l, 'The whole story', (o) => new Story(o).prompt('Tell me everything.').says(Array.from({ length: 60 }, (_, i) => `Part ${i + 1} of it.`).join('\n\n')).over(9), { hours: 40 });
    const story = await toRead(l, 'whole', 'The whole story');
    await expect(story.getByText('Part 60 of it.')).toBeVisible();
    await expect(story.getByRole('log')).toBeFocused();
    await win.keyboard.press('Tab');
    await expect(story.getByRole('button', { name: 'Copy Answer' })).toBeFocused();
    await win.keyboard.press('Tab');
    await expect(story.getByRole('button', { name: /^What to show/ })).toBeFocused();
  } finally { await stop(l); }
});
