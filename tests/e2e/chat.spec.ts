import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHOTS, chat, claudeSession, command, entry, face, field, launch, menu, menuItem, palette, say, stop, terminal } from './chat-app';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// The chat: a Claude session's conversation in the place of its terminal, which goes on running under it. The fake Claude
// writes a transcript as Claude Code does (ATELIER_FAKE_CONVERSATION): the chat reads that one.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

/** The terminal's size as atelierd has it. */
const sizeOf = (win: Page) => win.evaluate(() => {
  const el = document.querySelector('.terminal-slot:not([style*="display: none"]) .xterm-rows');
  return el ? el.childElementCount : 0;
});
const chatChunks = (win: Page) => win.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /\/Chat(Host|Switch)|\/chat[-.]/.test(n)));

test('off, there is no chat: no switch, no menu item, its key does nothing, its code never loads', async () => {
  const l = await launch({ on: false });
  try {
    await claudeSession(l.win, 'Alfa');
    await expect(l.win.locator('.session-bar .sb-model')).toBeVisible();
    await expect(l.win.locator('.chat-switch')).toHaveCount(0);
    expect(await menuItem(l.app, 'Toggle Chat')).toMatchObject({ visible: false });
    // Its command, should it come all the same.
    await menu(l.app, 'Toggle Chat');
    await palette(l, 'redraw terminal');
    await expect(entry(l.win, 'Redraw terminal')).toBeVisible();
    for (const name of ['Show chat', 'Show terminal']) {
      await l.win.locator('.palette-input').fill(name);
      await expect(entry(l.win, name)).toHaveCount(0);
    }
    await l.win.keyboard.press('Escape');
    await expect(terminal(l.win)).toBeVisible();
    await expect(chat(l.win)).toHaveCount(0);
    expect(await chatChunks(l.win)).toEqual([]);
  } finally { await stop(l); }
});

test('the switch: the chat takes the terminal\'s place and the keyboard, the terminal comes back as it was; a reload keeps each session\'s side', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    expect(await menuItem(l.app, 'Toggle Chat')).toMatchObject({ visible: true, accelerator: 'CmdOrCtrl+Alt+J' });
    await expect(face(l.win, 'Terminal')).toBeChecked();
    // Each side says what it is, and the key that switches.
    for (const [name, tip] of [['Chat', 'The conversation, formatted'], ['Terminal', 'Claude Code itself']] as const) {
      await expect(face(l.win, name)).toHaveAttribute('data-tip', tip);
      await expect(face(l.win, name)).toHaveAttribute('data-kbd', '⌘⌥J');
    }
    const rows = await sizeOf(l.win);
    expect(rows).toBeGreaterThan(10);

    await face(l.win, 'Chat').click();
    await expect(chat(l.win)).toBeVisible();
    await expect(face(l.win, 'Chat')).toBeChecked();
    await expect(terminal(l.win)).toHaveCount(0);
    // It covers the terminal's area, from the session bar down.
    const bar = (await l.win.locator('.session-bar').boundingBox())!;
    const host = (await chat(l.win).boundingBox())!;
    expect(Math.abs(host.y - (bar.y + bar.height))).toBeLessThanOrEqual(1);
    expect(Math.abs(host.x - bar.x) + Math.abs(host.width - bar.width)).toBeLessThanOrEqual(2);
    // The keyboard is the chat's: what is typed is in its field, and never reaches the terminal under it.
    await expect(field(l.win)).toBeFocused();
    await l.win.keyboard.type('nobody reads this');
    await expect(field(l.win)).toHaveValue('nobody reads this');
    await rested(l.win);
    await look(l.win, `${SHOTS}/switch-chat.png`, { settle: 200 });

    await menu(l.app, 'Toggle Chat');
    await expect(terminal(l.win)).toBeVisible();
    await expect(chat(l.win)).toHaveCount(0);
    await expect(l.win.locator('.xterm-helper-textarea:visible')).toBeFocused();
    await expect(terminal(l.win).locator('.xterm-rows')).toContainText('Try "fix the tests"');
    await expect(terminal(l.win).locator('.xterm-rows')).not.toContainText('nobody reads this');
    expect(await sizeOf(l.win)).toBe(rows);
    await look(l.win, `${SHOTS}/switch-terminal.png`, { settle: 200 });

    // The arrows switch too, and stay on the switch.
    await face(l.win, 'Terminal').focus();
    await l.win.keyboard.press('ArrowLeft');
    await expect(chat(l.win)).toBeVisible();
    await expect(face(l.win, 'Chat')).toBeFocused();
    await l.win.keyboard.press('ArrowRight');
    await expect(terminal(l.win)).toBeVisible();
    await expect(face(l.win, 'Terminal')).toBeFocused();

    // A second session keeps its terminal while the first one shows its chat, across a reload too.
    await claudeSession(l.win, 'Beta');
    await expect(face(l.win, 'Terminal')).toBeChecked();
    await l.win.locator('.session-row', { hasText: 'Alfa' }).click();
    await face(l.win, 'Chat').click();
    await expect(chat(l.win)).toBeVisible();
    await l.win.reload();
    await expect(l.win.locator('.session-row', { hasText: 'Alfa' })).toHaveClass(/is-selected/, { timeout: 20000 });
    await expect(chat(l.win)).toBeVisible({ timeout: 20000 });
    await l.win.locator('.session-row', { hasText: 'Beta' }).click();
    await expect(chat(l.win)).toHaveCount(0);
    await expect(terminal(l.win).locator('.xterm-rows')).toContainText('Try "fix the tests"');
    await expect(face(l.win, 'Terminal')).toBeChecked();
  } finally { await stop(l); }
});

test('what was said is in the chat, and what is said next comes by itself; after /clear it goes on below', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await face(l.win, 'Chat').click();
    const log = chat(l.win).getByRole('log');
    await expect(log).toContainText('Run the tests');
    await expect(log).toContainText('Running the test suite.');
    // Claude goes on under the chat, and the chat with it.
    await say(l.win, 'Add a test');
    await expect(log).toContainText('You said: Add a test');
    // Out of sight and back, a line written meanwhile is there too.
    await menu(l.app, 'Toggle Chat');
    await expect(terminal(l.win)).toBeVisible();
    await say(l.win, 'And another');
    await expect(terminal(l.win).locator('.xterm-rows')).toContainText('You said: And another');
    await menu(l.app, 'Toggle Chat');
    await expect(log).toContainText('You said: And another');
    // A turn that is the last one no more is out of the page's text until the page is drawn again.
    const said = async () => (await log.innerText()).match(/You said: .*/g);
    await expect.poll(said).toEqual(['You said: Add a test', 'You said: And another']);
    // Another file, the same conversation to look at.
    await say(l.win, '/clear');
    await say(l.win, 'From scratch');
    await expect(log).toContainText('You said: From scratch');
    await expect.poll(said).toEqual(['You said: Add a test', 'You said: And another', 'You said: From scratch']);
  } finally { await stop(l); }
});

test('from the palette, from another tab, in a split pane and in a window of its own', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await palette(l, 'show chat');
    await expect(entry(l.win, 'Show chat').locator('.palette-hint')).toContainText('Alfa');
    await entry(l.win, 'Show chat').click();
    await expect(chat(l.win)).toBeVisible();
    await expect(field(l.win)).toBeFocused();
    // From a file's tab the key brings the session in front, on its chat.
    await menu(l.app, 'Toggle Chat');
    await expect(terminal(l.win)).toBeVisible();
    await menu(l.app, 'New File');
    await expect(l.win.locator('.cm-content')).toBeFocused();
    await expect(terminal(l.win)).toHaveCount(0);
    await menu(l.app, 'Toggle Chat');
    await expect(field(l.win)).toBeFocused();

    // The terminal's own find isn't offered over a hidden terminal.
    await palette(l, 'find in');
    await expect(entry(l.win, 'Find in Files')).toBeVisible();
    await expect(entry(l.win, 'Find in Terminal')).toHaveCount(0);
    await l.win.keyboard.press('Escape');

    // A split: the chat is in its session's pane only.
    const full = (await chat(l.win).boundingBox())!;
    await menu(l.app, 'Split Right');
    await expect.poll(async () => (await chat(l.win).boundingBox())!.width).toBeLessThan(full.width * 0.7);
    await expect(chat(l.win)).toHaveCount(1);
    await rested(l.win);
    await look(l.win, `${SHOTS}/split.png`, { settle: 200 });
    await menu(l.app, 'Unsplit');

    // A window of its own takes the chat with it; ⌘⌥J there is about its session.
    await l.win.locator('.tab', { hasText: 'Alfa' }).click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), l.win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(chat(pop)).toBeVisible({ timeout: 20000 });
    await expect(chat(l.win)).toHaveCount(0);
    await rested(pop);
    await look(pop, `${SHOTS}/popout.png`, { settle: 300 });
    expect(await layoutProblems(pop.locator('.popout-bar'), ['.sb-title', '.popout-project', '.chat-switch', '.sb-model', '.sb-btn', '.sb-ask', '.popout-back'])).toEqual(NO_PROBLEMS);
    expect(await pop.locator('.sb-title').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await menu(l.app, 'Toggle Chat', 'popout');
    await expect(terminal(pop).locator('.xterm-rows')).toContainText('Try "fix the tests"', { timeout: 20000 });
    await expect(chat(pop)).toHaveCount(0);
  } finally { await stop(l); }
});

test('a side that comes in front by itself takes the keyboard from nobody', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await face(l.win, 'Chat').click();
    const here = field(l.win), keys = l.win.locator('.terminal-slot:visible .xterm-helper-textarea');
    await expect(here).toBeFocused();
    /** The chat is turned off, wherever that is done: the terminal is back. It is turned on: the chat is. */
    const turns = (chatView: boolean) => l.win.evaluate((v) => (window as unknown as { atelier: { settings: { set(p: object): Promise<unknown> } } }).atelier.settings.set({ chatView: v }), chatView);
    const ends = async () => { await turns(false); await expect(terminal(l.win)).toBeVisible(); };
    const begins = async () => { await turns(true); await expect(chat(l.win)).toBeVisible(); };
    // What was being written in the chat isn't for the terminal under it: the keyboard is nobody's until something is chosen.
    await ends(); await expect(keys).toHaveCount(1); await expect(keys).not.toBeFocused();
    await begins(); await expect(here).toBeFocused();
    // From the terminal that goes it is the chat's.
    await ends(); await keys.focus();
    await begins(); await expect(here).toBeFocused();

    // Whoever is typing goes on where they are: in Ask, in the palette.
    await command(l, 'ask-session');
    const ask = l.win.locator('.ask-comp textarea');
    await expect(ask).toBeFocused();
    await l.win.keyboard.type('Why ');
    await ends(); await l.win.keyboard.type('is the ');
    await begins(); await l.win.keyboard.type('sum wrong?');
    await expect(ask).toHaveValue('Why is the sum wrong?');
    await command(l, 'ask-session');
    await palette(l, 'sho');
    await ends(); await l.win.keyboard.type('w c');
    await begins(); await l.win.keyboard.type('hat');
    await expect(l.win.locator('.palette-input')).toHaveValue('show chat');
    await l.win.keyboard.press('Escape');
    expect(await keys.count()).toBe(0);
  } finally { await stop(l); }
});

test('what gives the keyboard back to a session gives it to the side in front; what asks for an answer leads to where it is given', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await face(l.win, 'Chat').click();
    const here = field(l.win), ask = l.win.locator('.ask-comp textarea');
    // Ask, closed.
    await command(l, 'ask-session');
    await expect(ask).toBeFocused();
    await command(l, 'ask-session');
    await expect(here).toBeFocused();
    // Settings, opened with a click on the activity bar.
    await l.win.locator('.activity-bar').getByRole('button', { name: 'Settings' }).click();
    await expect(l.win.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await l.win.keyboard.press('Escape');
    await expect(here).toBeFocused();
    // The sidebar, hidden with the keyboard in it.
    await l.win.locator('.session-row', { hasText: 'Alfa' }).focus();
    await command(l, 'toggle-sidebar');
    await expect(here).toBeFocused();
    await command(l, 'toggle-sidebar');
    // A question that the chat hasn't: its answer is given in the terminal, which comes over it.
    await command(l, 'ask-session');
    await say(l.win, 'ev:question');
    const answer = l.win.getByRole('button', { name: 'Answer in session' });
    await answer.click();
    await expect(chat(l.win).getByRole('group', { name: 'Terminal' })).toBeVisible();
    await expect(terminal(l.win).locator('.xterm-helper-textarea')).toBeFocused();
    // With the terminal in front there is only that.
    await face(l.win, 'Terminal').click();
    await expect(chat(l.win)).toHaveCount(0);
    await ask.focus();
    await expect(answer).toHaveAttribute('data-tip', "To Alfa's terminal");
    await answer.click();
    await expect(terminal(l.win).locator('.xterm-helper-textarea')).toBeFocused();
  } finally { await stop(l); }
});

test('the chat breaking brings the terminal back, and says so; choosing it again tries again', async () => {
  const l = await launch({ extra: { ATELIER_TEST_RENDER_ERROR: 'chat' } });
  try {
    await claudeSession(l.win, 'Alfa');
    for (let i = 0; i < 2; i++) {
      await face(l.win, 'Chat').click();
      await expect(l.win.locator('.toast')).toContainText('The chat stopped working. The terminal has the whole session.');
      await expect(terminal(l.win).locator('.xterm-rows')).toContainText('Try "fix the tests"');
      await expect(face(l.win, 'Terminal')).toBeChecked();
      await expect(chat(l.win)).toHaveCount(0);
    }
    expect(readFileSync(join(l.home, 'logs', 'app.log'), 'utf8')).toContain('Test render error in chat');
  } finally { await stop(l); }
});

test('the switch fits every session bar: words while there is room, icons when there isn\'t, always there', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    await claudeSession(l.win, 'Un nome di sessione piuttosto lungo');
    const parts = ['.sb-activity', '.chat-switch', '.sb-model', '.sb-btn', '.sb-ask'];
    for (const width of [1166, 960, 720]) {
      await l.app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 800), width);
      await rested(l.win);
      await expect(l.win.locator('.chat-switch')).toBeVisible();
      expect(await layoutProblems(l.win.locator('.session-bar'), parts), `${width}`).toEqual(NO_PROBLEMS);
      await look(l.win.locator('.session-bar'), `${SHOTS}/bar-${width}.png`, { settle: 200 });
    }
    // Three panes side by side: the narrowest bars there are.
    await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(960, 800));
    for (let i = 0; i < 2; i++) await menu(l.app, 'Split Right');
    await rested(l.win);
    const bar = l.win.locator('.session-bar').first();
    await expect(bar.locator('.chat-switch')).toBeVisible();
    expect(await layoutProblems(bar, parts)).toEqual(NO_PROBLEMS);
    await look(l.win, `${SHOTS}/bar-three-panes.png`, { settle: 200 });
  } finally { await stop(l); }
});
