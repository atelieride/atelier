import { expect, test, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, command, face, field, hold, launch, stop, type Launched } from './chat-app';
import { talking, type Talk } from './chat-talk';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// What the chat's field offers as it is written in: the session's commands after a slash, the project's files after an @;
// and what becomes of a command.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts writes in the chat');

const page = (win: Page) => chat(win).getByRole('log');
const dock = (win: Page) => chat(win).locator('.chat-dock');
const last = (win: Page) => chat(win).locator('.chat-turn').last();
const button = (win: Page, name: string) => dock(win).getByRole('button', { name, exact: true });
const notice = (win: Page) => dock(win).getByRole('status');
const menu = (win: Page) => dock(win).getByRole('listbox');
const rows = (win: Page) => menu(win).getByRole('option').evaluateAll((all) => all.map((e) => e.firstElementChild!.textContent));
const lit = (win: Page) => menu(win).getByRole('option', { selected: true }).evaluateAll((all) => all.map((e) => e.firstElementChild!.textContent));
const caret = (win: Page) => field(win).evaluate((e: HTMLTextAreaElement) => e.selectionStart);
/** What a paste gives the field, with nothing of the clipboard's. */
const paste = (win: Page, text: string) => field(win).evaluate((e, text) => {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, text);
const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);
const drawn = (win: Page) => win.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** The shop's session, on its chat, with commands of a person's own beside Claude Code's. */
async function shopped(l: Launched): Promise<Talk> {
  writeShop(l.project);
  mkdirSync(join(l.project, 'My notes'));
  writeFileSync(join(l.project, 'My notes', 'a list.md'), '# To do\n');
  writeFileSync(join(l.project, 'src', 'cart', 'v1.'), 'old\n');
  const t = await talking(l, 'Checkout totals', shop);
  t.box.commands = [...t.box.commands, { name: 'front:totals', about: 'Check the totals of the checkout', from: 'user' }, { name: 'agents', about: '(removed) Manage agents', from: 'builtin' }];
  return t;
}

test('a slash offers what the session can be told to do: Enter sends the row that is lit, Tab takes it and waits for its words', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, t = await shopped(l);
    await win.keyboard.type('/');
    await expect(menu(win)).toBeVisible();
    expect(await rows(win)).toEqual(['/context', '/compact', '/clear', '/model', '/effort', '/front:totals', '/tidy', '/config', '/exit', '/help', '/status', '/usage']);
    await expect(menu(win).getByRole('option').first()).toHaveText('/contextSee what fills the context');
    expect(await lit(win)).toEqual(['/context']);
    // The keyboard stays in the field, which says what is lit.
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveAttribute('aria-activedescendant', (await menu(win).getByRole('option').first().getAttribute('id'))!);
    await look(win, `${SHOTS}/menu-commands.png`, { settle: 300 });
    await win.keyboard.press('ArrowDown');
    expect(await lit(win)).toEqual(['/compact']);
    await win.keyboard.press('ArrowUp');
    await win.keyboard.press('ArrowUp');
    expect(await lit(win)).toEqual(['/usage']);
    await win.keyboard.press('ArrowDown');
    expect(await lit(win)).toEqual(['/context']);
    // What is under the mouse is lit once it moves there; the rows stay where they are, whatever is cut.
    const cut = await menu(win).evaluate((e) => { const b = e.getBoundingClientRect(), row = [...e.children].find((r) => r.getBoundingClientRect().bottom > b.bottom)!; return { x: b.x + 40, y: row.getBoundingClientRect().top + 3, name: row.firstElementChild!.textContent }; });
    await win.mouse.move(cut.x, cut.y);
    await expect.poll(() => lit(win)).toEqual([cut.name]);
    expect(await menu(win).evaluate((e) => e.scrollTop)).toBe(0);
    await menu(win).getByRole('option', { name: '/model' }).hover();
    expect(await lit(win)).toEqual(['/model']);
    // The keys go on from there, and the rows that pass under the mouse then aren't lit.
    for (let i = 0; i < 8; i++) await win.keyboard.press('ArrowDown');
    await win.waitForTimeout(200);
    expect(await lit(win)).toEqual(['/usage']);
    const inView = (l: Locator) => l.evaluate((e) => { const [r, b] = [e.getBoundingClientRect(), e.parentElement!.getBoundingClientRect()]; return r.top >= b.top && r.bottom <= b.bottom; });
    expect(await inView(menu(win).getByRole('option', { name: '/usage' }))).toBe(true);

    // The rows follow what is written; the first of them is lit.
    await win.keyboard.type('co');
    await expect.poll(() => rows(win)).toEqual(['/context', '/compact', '/config', '/usage (cost)']);
    expect(await lit(win)).toEqual(['/context']);
    await win.keyboard.type('m');
    await expect.poll(() => rows(win)).toEqual(['/compact']);
    await win.keyboard.press('Enter');
    await expect(menu(win)).toHaveCount(0);
    await expect(field(win)).toHaveValue('');
    await expect.poll(() => t.box.went).toEqual(['/compact']);

    // Tab waits for its words. With those there already the name alone is changed.
    await win.keyboard.type('/eff');
    await win.keyboard.press('Tab');
    await expect(menu(win)).toHaveCount(0);
    await expect(field(win)).toHaveValue('/effort ');
    await win.keyboard.type('high');
    await win.keyboard.press('Enter');
    await expect.poll(() => t.box.went.at(-1)).toBe('/effort high');
    await win.keyboard.type('/mod opus');
    for (let i = 0; i < 'od opus'.length; i++) await win.keyboard.press('ArrowLeft');
    await expect(menu(win)).toHaveCount(0);
    await win.keyboard.type('o');
    await win.keyboard.press('Backspace');
    await win.keyboard.press('Tab');
    await expect(field(win)).toHaveValue('/model opus');
    expect(await caret(win)).toBe('/model '.length);
    await win.keyboard.press('Enter');
    await expect.poll(() => t.box.went.at(-1)).toBe('/model opus');

    // Another name of one's, and any case, are as good.
    await win.keyboard.type('/COST');
    await expect.poll(() => lit(win)).toEqual(['/usage (cost)']);
    await win.keyboard.press('Enter');
    await expect.poll(() => t.box.went.at(-1)).toBe('/usage');
    // A click takes one too.
    await win.keyboard.type('/tot');
    await menu(win).getByRole('option', { name: '/front:totals' }).click();
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('');
    await expect.poll(() => t.box.went.at(-1)).toBe('/front:totals');
  } finally { await stop(l); }
});

test('a name that is none stays in the field, and can go as a message; the menu closed for one stays closed', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, t = await shopped(l);
    // One found by what is said of it isn't taken by itself.
    await win.keyboard.type('/imports');
    await expect.poll(() => rows(win)).toEqual(['/tidy']);
    expect(await lit(win)).toEqual([]);
    await win.keyboard.press('Enter');
    await expect(notice(win)).toHaveText('There is no command /importsSend as a message');
    await expect(field(win)).toHaveValue('/imports');
    // What it says isn't under the menu, which is there again as soon as one writes.
    await expect(menu(win)).toHaveCount(0);
    await look(win, `${SHOTS}/menu-unknown.png`, { settle: 300 });
    await win.keyboard.press('Backspace');
    await expect(notice(win)).toHaveText('');
    await expect.poll(() => rows(win)).toEqual(['/tidy']);
    // Tab does take it: nothing goes yet.
    await win.keyboard.press('Tab');
    await expect(field(win)).toHaveValue('/tidy ');
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue('/import');
    // What is put back isn't being written: no menu by itself. What is written next goes on from there.
    await drawn(win);
    await expect(menu(win)).toHaveCount(0);
    await win.keyboard.type('s');
    await expect(field(win)).toHaveValue('/imports');
    await expect.poll(() => rows(win)).toEqual(['/tidy']);
    await win.keyboard.press('ArrowDown');
    expect(await lit(win)).toEqual(['/tidy']);
    // With more after it it is another matter, and no command either.
    await win.keyboard.type(' are out of order');
    await win.keyboard.press('Enter');
    // What is said of it is before the field, for the keyboard.
    await win.keyboard.press('Shift+Tab');
    await expect(button(win, 'Send as a message')).toBeFocused();
    await win.keyboard.press('Enter');
    await t.takes('/imports are out of order');
    await expect(field(win)).toBeFocused();
    await expect(last(win).locator('.chat-bub')).toHaveText('/imports are out of order');

    // Escape closes the menu, for that name, and nothing else however long it is held: Claude is at work still, and what
    // is said to it now waits in line.
    await win.keyboard.type('/ti');
    await expect(menu(win)).toBeVisible();
    await hold(win, 'Escape');
    await expect(menu(win)).toHaveCount(0);
    await win.keyboard.type('d');
    await drawn(win);
    await expect(menu(win)).toHaveCount(0);
    await win.keyboard.press('Meta+a');
    await win.keyboard.type('And the totals');
    await win.keyboard.press('Enter');
    await t.waits('And the totals');
    await win.keyboard.press('ArrowUp');
    await expect(field(win)).toHaveValue('And the totals');
    await t.waits();
    // The next one stops Claude.
    await win.keyboard.press('Meta+a');
    await win.keyboard.type('/ti');
    await expect(menu(win)).toBeVisible();
    await win.keyboard.press('Escape');
    await win.keyboard.type('d');
    await win.keyboard.press('Escape');
    await t.stopped();
    // Its half-written name isn't sent, whatever the menu offered.
    await win.keyboard.press('Enter');
    await expect(notice(win)).toContainText('There is no command /tid');
    await field(win).fill('');
    // Nor does it open for what is put there whole: what is written next may still be anything.
    await paste(win, '/ti');
    await expect(field(win)).toHaveValue('/ti');
    await drawn(win);
    await expect(menu(win)).toHaveCount(0);
    await win.keyboard.type('d');
    await expect(menu(win)).toBeVisible();
    // It is there for whoever writes: not once the keyboard is elsewhere.
    await page(win).focus();
    await expect(menu(win)).toHaveCount(0);
    // For the shell a slash begins a path.
    await field(win).fill('');
    await win.keyboard.type('!/ti');
    await expect(dock(win).locator('.chat-field')).toHaveClass(/is-shell/);
    await drawn(win);
    await expect(menu(win)).toHaveCount(0);
  } finally { await stop(l); }
});

test('an @ offers the project’s files and folders, and puts them in as Claude reads them', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, t = await shopped(l);
    await win.keyboard.type('Why is @');
    await expect.poll(() => rows(win)).toEqual(['My notes/', 'src/', 'package.json']);
    await win.keyboard.type('tot');
    await expect.poll(() => lit(win)).toEqual(['src/cart/total.ts']);
    await look(win, `${SHOTS}/menu-files.png`, { settle: 300 });
    // However long the Enter that takes it is held, the message isn't sent by it.
    await hold(win, 'Enter');
    await expect(menu(win)).toHaveCount(0);
    await drawn(win);
    await expect(field(win)).toHaveValue('Why is @src/cart/total.ts ');
    // As if it were typed: it can be undone.
    await win.keyboard.press('Meta+z');
    await expect(field(win)).toHaveValue('Why is @tot');
    await win.keyboard.press('Meta+Shift+z');
    await win.keyboard.type('unlike @My');
    await expect.poll(() => lit(win)).toEqual(['My notes/']);
    // Tab goes into a folder, and the menu with it; held down, no further.
    await win.keyboard.down('Tab');
    await expect.poll(() => lit(win)).toEqual(['My notes/a list.md']);
    await win.keyboard.down('Tab');
    await win.keyboard.up('Tab');
    await expect(field(win)).toHaveValue('Why is @src/cart/total.ts unlike @"My notes/');
    await expect.poll(() => lit(win)).toEqual(['My notes/a list.md']);
    await win.keyboard.press('Tab');
    await expect(field(win)).toHaveValue('Why is @src/cart/total.ts unlike @"My notes/a list.md" ');
    await win.keyboard.type('?');
    // In the middle of a text the blank that is there is enough.
    await win.keyboard.press('Meta+ArrowLeft');
    await win.keyboard.type('In @src/ch ');
    await win.keyboard.press('ArrowLeft');
    await win.keyboard.type('e');
    await expect.poll(() => lit(win)).toEqual(['src/checkout/']);
    await win.keyboard.press('Enter');
    const text = 'In @src/checkout/ Why is @src/cart/total.ts unlike @"My notes/a list.md" ?';
    await expect(field(win)).toHaveValue(text);
    expect(await caret(win)).toBe('In @src/checkout/ '.length);
    // Written whole, it goes with the first Enter.
    await field(win).fill('');
    await win.keyboard.type('Look at @src/cart/total.ts');
    await expect.poll(() => lit(win)).toEqual(['src/cart/total.ts']);
    await win.keyboard.press('Enter');
    await t.takes('Look at @src/cart/total.ts');
    // The sign at the end of a name is the sentence's, but in quotes: written whole it still takes the first Enter.
    await win.keyboard.type('And @src/cart/v1.');
    await expect.poll(() => lit(win)).toEqual(['src/cart/v1.']);
    await win.keyboard.press('Enter');
    await expect(field(win)).toHaveValue('And @"src/cart/v1." ');
    await field(win).fill('');
    await win.keyboard.type('And @"src/cart/total.ts');
    await expect.poll(() => lit(win)).toEqual(['src/cart/total.ts']);
    await win.keyboard.press('Enter');
    await expect(field(win)).toHaveValue('And @src/cart/total.ts ');
    await field(win).fill('');
    // A key that comes before the rows have followed what is written: it takes what they are going to be.
    await win.keyboard.type('Of @s');
    await expect.poll(() => lit(win)).toEqual(['src/']);
    await field(win).evaluate((e) => {
      document.execCommand('insertText', false, 'rc/cart/tot');
      e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await expect(field(win)).toHaveValue('Of @src/cart/total.ts ');
    await field(win).fill('');
    // An address is no file's name, though the same words would find one: it goes as it is.
    await win.keyboard.type('@tot');
    await expect.poll(() => lit(win)).toEqual(['src/cart/total.ts']);
    await field(win).fill('');
    await win.keyboard.type('me@tot');
    await win.keyboard.press('Enter');
    await t.waits('me@tot');
  } finally { await stop(l); }
});

/** A session of the fake's in that folder, in front and on its chat. */
async function sessionIn(l: Launched, cwd: string): Promise<void> {
  const id = await l.win.evaluate(async (cwd) => (await (window as unknown as { atelier: AtelierApi }).atelier.terminals.createSession({ cols: 80, rows: 24, cwd })).id, cwd);
  await l.win.locator(`[data-term-row="${id}"]`).click({ timeout: 20000 });
  await expect(l.win.locator('.xterm-rows:visible')).toContainText('Try "fix the tests"', { timeout: 20000 });
  await face(l.win, 'Chat').click();
  await expect(l.win.locator(`.chat-host[data-chat="${id}"]`)).toBeVisible();
}

test('a session finds the files from where it is: in a folder, in a worktree of its own, in another folder of the window', async () => {
  const picked = join(mkdtempSync(join(tmpdir(), 'atl-pick-')), 'folder.txt'), l = await launch({ size: [1166, 900], extra: { ATELIER_TEST_ADD_FOLDER: picked } });
  try {
    const { win } = l, other = join(l.project, '..', 'flows'), env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: l.project, env });
    writeShop(l.project);
    writeFileSync(join(l.project, '.gitignore'), '.claude/\n');
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-q', '-m', 'first');
    git('worktree', 'add', '-q', '-b', 'fix', join(l.project, '.claude', 'worktrees', 'fix'));
    mkdirSync(other);
    writeFileSync(join(other, 'invoice.json'), '{}\n');
    writeFileSync(picked, `${other}\n`);
    expect(await win.evaluate(() => (window as unknown as { atelier: AtelierApi }).atelier.folders.add())).toMatchObject({ ok: true });
    /** What is found for what is written, and what Enter puts in for it. */
    const finds = async (words: string, name: string, mention = `@${name} `) => {
      await field(win).fill('');
      await win.keyboard.type(words);
      await expect.poll(() => lit(win), { timeout: 15000 }).toEqual([name]);
      await win.keyboard.press('Enter');
      await expect(field(win)).toHaveValue(mention);
    };
    await sessionIn(l, join(l.project, 'src', 'cart'));
    await finds('@total', 'total.ts');
    await finds('@Checkout.', '../checkout/Checkout.tsx');
    await finds('@invoice', 'flows/invoice.json', `@${realpathSync(other)}/invoice.json `);
    // Its own copy of them: nothing leads out of it.
    await sessionIn(l, join(l.project, '.claude', 'worktrees', 'fix', 'src', 'checkout'));
    await finds('@total', '../cart/total.ts');
    await sessionIn(l, other);
    await finds('@invoice', 'invoice.json');
    await finds('@total', 'src/cart/total.ts', `@${realpathSync(l.project)}/src/cart/total.ts `);
  } finally { await stop(l); }
});

test('with no bridge it offers Claude Code’s own commands and those in the project’s files; one it doesn’t know is the terminal’s to run', async () => {
  const l = await launch({ size: [1166, 900], extra: { ATELIER_FAKE_WORKING_HINT: '1' } });
  try {
    const { win } = l;
    mkdirSync(join(l.project, '.claude', 'commands', 'front'), { recursive: true });
    writeFileSync(join(l.project, '.claude', 'commands', 'front', 'totals.md'), '---\ndescription: Check the totals of the checkout\n---\nCheck them.\n');
    await claudeSession(win, 'Checkout totals');
    await face(win, 'Chat').click();
    await expect(field(win)).toBeFocused();
    await win.keyboard.type('/tot');
    await expect(menu(win).getByRole('option')).toHaveText('/front:totalsCheck the totals of the checkout');
    await win.keyboard.press('Meta+a');
    await win.keyboard.type('/comp');
    await expect.poll(() => lit(win)).toEqual(['/compact']);
    await win.keyboard.press('Meta+a');
    await win.keyboard.type('Round it at the end');
    await win.keyboard.press('Enter');
    await expect(last(win)).toContainText('You said: Round it at the end', { timeout: 15000 });
    // A server's, or one that is newer than this app: it isn't known here, and it may be one.
    await win.keyboard.type('/mcp__docs__find totals');
    await win.keyboard.press('Enter');
    await expect(notice(win)).toHaveText('Not sent: Atelier doesn’t know this commandOpen Terminal');
    await expect(field(win)).toHaveValue('/mcp__docs__find totals');
    await button(win, 'Open Terminal').click();
    await expect(win.locator('.terminal-slot:visible')).toBeVisible();
  } finally { await stop(l); }
});

test('the menu fits: from a whole window to a narrow and a short one, in every size of its words', async () => {
  test.setTimeout(120_000);
  const l = await launch({ size: [1400, 900], box: true });
  try {
    const { win } = l, host = chat(win), t = await shopped(l);
    const deep = 'src/administration/reports/monthly/by-customer/exports-of-the-whole-year';
    mkdirSync(join(l.project, deep), { recursive: true });
    writeFileSync(join(l.project, deep, 'a-summary-of-everything-that-was-sold.test.tsx'), '\n');
    t.box.commands.push({ name: 'workflow-toolkit:a-very-long-name-that-a-plugin-gave-to-one', about: 'From a plugin whose author explains at length what it does, and when, and why', from: 'plugin' });
    const fits = async (name: string, least: number) => {
      await rested(win);
      expect(await layoutProblems(host, ['.chat-option', '.chat-option > b', '.chat-option > span', '.is-file > span', '.is-file > svg', '.chat-field', '.chat-rows']), name).toEqual(NO_PROBLEMS);
      const [m, f, h] = await Promise.all([win.locator('.chat-rows').boundingBox(), win.locator('.chat-field').boundingBox(), host.boundingBox()]);
      // As wide as the field, right over it, and all of it in the chat.
      expect([Math.round(f!.y - m!.y - m!.height), Math.round(m!.x - f!.x), Math.round(m!.width - f!.width), m!.y >= h!.y + 7.5], name).toEqual([6, 0, 0, true]);
      expect(m!.height, name).toBeGreaterThan(least);
      expect(await win.locator('.chat-rows').evaluate((e) => e.scrollWidth - e.clientWidth), `${name}: sideways`).toBe(0);
      // Of a file its folder gives way first: the name is cut only where there is no more of that to cut.
      expect(await win.locator('.is-file').evaluateAll((all) => all.filter((e) => { const [i, s] = [e.querySelector('i')!, e.querySelector('span')!]; return s.scrollWidth > s.clientWidth && i.clientWidth > 1; }).length), `${name}: names`).toBe(0);
      await look(win, `${SHOTS}/menu-fits-${name}.png`, { settle: 200 });
    };
    const size = (w: number, h: number) => l.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w!, h!); }, [w, h]);
    await command(l, 'toggle-changes');
    for (const [what, words, least] of [['commands', '/', 100], ['long', '/tool', 40], ['files', '@', 90], ['deep', 'What is in @summary', 40]] as const) {
      await field(win).fill('');
      await win.keyboard.type(words);
      await expect(menu(win)).toBeVisible();
      for (const [name, w, h] of [['wide', 1400, 900], ['window', 1166, 900], ['small', 830, 900], ['narrow', 690, 900], ['short', 1166, 330]] as const) { await size(w, h); await fits(`${what}-${name}`, least); }
      await size(1166, 900);
      for (const [name, settings] of Object.entries({ larger: { interfaceSize: 'larger' }, light: { interfaceSize: 'default', theme: 'daylight' } })) { await set(win, settings); await fits(`${what}-${name}`, least); }
      await set(win, { theme: 'aurora' });
    }
  } finally { await stop(l); }
});

test('what a command prints is a row of the conversation; after /clear the chat goes on, with what came before above', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, t = await shopped(l);
    await win.keyboard.type('/context');
    await win.keyboard.press('Enter');
    // On its way it is there already, by its name.
    await expect(chat(win).locator('.is-going .chat-bub')).toHaveText('/context');
    await expect.poll(() => t.box.went).toEqual(['/context']);
    t.story.live().command('context', '', 'Context usage: 18k of 200k tokens (9%)');
    t.write();
    await expect(chat(win).locator('.is-going')).toHaveCount(0);
    await expect(last(win)).toContainText('/context');
    await expect(last(win)).toContainText('18k of 200k tokens');
    await look(win, `${SHOTS}/command-row.png`, { settle: 300 });

    // Every frame from here on: whether the chat is in front.
    await win.evaluate(() => {
      const seen: boolean[] = [], next = () => { seen.push(!!document.querySelector('.chat-host .chat-field')); requestAnimationFrame(next); };
      (window as unknown as { seen: boolean[] }).seen = seen;
      next();
    });
    await win.keyboard.type('/clear');
    await win.keyboard.press('Enter');
    await win.keyboard.type('Hello again');
    await t.clears();
    await expect(page(win).getByText('New conversation')).toBeVisible();
    await expect(page(win)).toContainText('18k of 200k tokens');
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('Hello again');
    expect(await win.evaluate(() => { const { seen } = window as unknown as { seen: boolean[] }; return [seen.length > 20, seen.every(Boolean)]; })).toEqual([true, true]);
    await win.keyboard.press('Enter');
    await t.takes('Hello again');
    await expect(last(win).locator('.chat-bub')).toHaveText('Hello again');
    await expect(page(win).getByText('New conversation')).toBeVisible();
    await expect(page(win)).not.toContainText('taken back');
    await win.mouse.move(600, 500);
    await look(win, `${SHOTS}/command-clear.png`, { settle: 300 });
  } finally { await stop(l); }
});
