import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { e2eEnv, writePrefs } from './env';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// The chat: a Claude session's conversation in the place of its terminal, which goes on running under it. The fake Claude
// writes a transcript as Claude Code does (ATELIER_FAKE_CONVERSATION): the chat reads that one.

test.skip(process.platform !== 'darwin', 'the chat is offered on the Mac only');

const SHOTS = 'test-results/chat';

interface Launched { app: ElectronApplication; win: Page; home: string; env: Record<string, string>; project: string }

async function launch(o: { on?: boolean; prefs?: Record<string, unknown>; extra?: Record<string, string>; size?: [number, number] } = {}): Promise<Launched> {
  const project = join(mkdtempSync(join(tmpdir(), 'atl-chat-')), 'acme-billing');
  mkdirSync(project, { recursive: true });
  const { env, home } = e2eEnv({
    ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'),
    ATELIER_FAKE_CONVERSATION: '1',
    ATELIER_FAKE_UUID_SESSIONS: '1',
    ATELIER_FAKE_LINGER: '300',
    ...o.extra
  });
  writePrefs(home, { chatView: o.on ?? true, ...o.prefs });
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  const win = await app.firstWindow();
  const [w, h] = o.size ?? [1280, 800];
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0]!.setContentSize(cw!, ch!), [w, h]);
  return { app, win, home, env, project };
}

async function stop(l: Launched) {
  await l.app.close();
  try { process.kill((JSON.parse(readFileSync(join(l.home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

/** A Claude session named `name`, in front, at its prompt box. */
async function claudeSession(win: Page, name: string) {
  await win.locator('.btn-new').click();
  await win.getByRole('menuitem', { name: 'Claude Session' }).click();
  await win.getByPlaceholder('Session name (optional)').fill(name);
  await win.keyboard.press('Enter');
  await expect(win.locator('.session-row', { hasText: name })).toHaveClass(/is-selected/, { timeout: 20000 });
  await expect(win.locator('.xterm-rows:visible')).toContainText('Try "fix the tests"', { timeout: 20000 });
}

/** The app menu's item as it is now, and a click on it (a synthetic key press doesn't go through the native menu). */
const menuItem = (app: ElectronApplication, label: string) => app.evaluate(({ Menu }, l) => {
  const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
    for (const it of items) { if (it.label === l) return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
    return undefined;
  };
  const it = walk(Menu.getApplicationMenu()!.items);
  return it ? { visible: it.visible, accelerator: it.accelerator } : null;
}, label);
async function menu(app: ElectronApplication, label: string, which: 'main' | 'popout' = 'main') {
  await app.evaluate(({ Menu, BrowserWindow }, { l, w }) => {
    const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const it of items) { if (it.label === l) return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
      return undefined;
    };
    const target = BrowserWindow.getAllWindows().find((b) => b.isFocusable() && (b.getMinimumSize()[0] === 480) === (w === 'popout'))!;
    walk(Menu.getApplicationMenu()!.items)!.click(undefined, target);
  }, { l: label, w: which });
}

/** The palette, open on what matches `query`. */
async function palette(l: Launched, query: string) {
  await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send('ev:command', 'open-palette'));
  await l.win.locator('.palette-input').fill(query);
}
const entry = (win: Page, name: string) => win.locator('.palette .palette-item', { hasText: name });

const chat = (win: Page) => win.locator('.chat-host');
const face = (win: Page, name: 'Chat' | 'Terminal') => win.getByRole('radiogroup', { name: 'Show this session as' }).getByRole('radio', { name });
const terminal = (win: Page) => win.locator('.terminal-slot:visible');
/** A prompt sent in the terminal in front, seen or under its chat. */
const say = (win: Page, text: string) => win.evaluate((t) => {
  const id = document.querySelector<HTMLElement>('.chat-host')?.dataset['chat'] ?? document.querySelector<HTMLElement>('.terminal-slot:not([style*="display: none"])')!.dataset['termSlot']!;
  (window as unknown as { atelier: AtelierApi }).atelier.terminals.input(id, `${t}\r`);
}, text);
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
    // A hidden item keeps its key.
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
    // The keyboard is the chat's: what is typed never reaches the terminal under it.
    await expect(chat(l.win).getByRole('log', { name: 'Conversation' })).toBeFocused();
    await l.win.keyboard.type('nobody reads this');
    await l.win.keyboard.press('Enter');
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
    expect((await log.innerText()).match(/You said/g)).toHaveLength(2);
    // Another file, the same conversation to look at.
    await say(l.win, '/clear');
    await say(l.win, 'From scratch');
    await expect(log).toContainText('You said: From scratch');
    expect((await log.innerText()).match(/You said: .*/g)).toEqual(['You said: Add a test', 'You said: And another', 'You said: From scratch']);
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
    await expect(chat(l.win).getByRole('log')).toBeFocused();
    // From a file's tab the key brings the session in front, on its chat.
    await menu(l.app, 'Toggle Chat');
    await expect(terminal(l.win)).toBeVisible();
    await menu(l.app, 'New File');
    await expect(l.win.locator('.cm-content')).toBeFocused();
    await expect(terminal(l.win)).toHaveCount(0);
    await menu(l.app, 'Toggle Chat');
    await expect(chat(l.win).getByRole('log')).toBeFocused();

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
