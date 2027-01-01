// The chat's specs: the app with the chat offered, a session of the fake Claude's, and the way to a conversation of the
// test's own in it.
import { _electron as electron, expect, type ElectronApplication, type JSHandle, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { fakeEvent } from '../support/fake-event';
import { e2eEnv, writePrefs } from './env';

/** Where the chat's screenshots go. */
export const SHOTS = 'test-results/chat';

export interface Launched { app: ElectronApplication; win: Page; home: string; env: Record<string, string>; project: string }

/** `box`: Claude Code's prompt box is the test's (chat-talk.ts), whose bridge takes orders. `zshrc`: what the user's own zsh runs as it starts. */
export async function launch(o: { on?: boolean; prefs?: Record<string, unknown>; extra?: Record<string, string>; size?: [number, number]; box?: boolean; zshrc?: string } = {}): Promise<Launched> {
  // By its real path, which is the one Claude Code goes by: a temp folder may be reached through a link (/var, /tmp).
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'atl-chat-'))), project = join(folder, 'acme-billing');
  mkdirSync(project, { recursive: true });
  return open({
    project, size: o.size, zshrc: o.zshrc, prefs: { chatView: o.on ?? true, ...o.prefs },
    extra: {
      ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'),
      ATELIER_FAKE_CONVERSATION: '1',
      ATELIER_FAKE_UUID_SESSIONS: '1',
      ATELIER_FAKE_LINGER: '300',
      // Whichever is installed on the computer the tests run on.
      ATELIER_TEST_CLAUDE_VERSION: '2.1.358',
      ...(o.box ? { ATELIER_FAKE_KEYS_FILE: join(folder, 'keys'), ATELIER_FAKE_DRAW_FILE: join(folder, 'drawn') } : {}),
      ...o.extra
    }
  });
}

/** The app on `project`, with the chat offered and nothing of the fake Claude's. `exe`: a packaged one, instead of this checkout's. */
export async function open(o: { project: string; prefs?: Record<string, unknown>; extra: Record<string, string>; size?: [number, number]; exe?: string; zshrc?: string }): Promise<Launched> {
  const { env, home } = e2eEnv(o.extra);
  if (o.zshrc !== undefined) writeFileSync(join(env['ZDOTDIR']!, '.zshrc'), o.zshrc);
  writePrefs(home, { chatView: true, autoFetch: 'off', ...o.prefs });
  return { home, env, project: o.project, ...await started(env, o.project, o.size, o.exe) };
}

async function started(env: Record<string, string>, project: string, [w, h]: [number, number] = [1280, 800], exe?: string): Promise<Pick<Launched, 'app' | 'win'>> {
  const open = `--project=${project}`, app = await electron.launch(exe ? { executablePath: exe, args: [open], env } : { args: ['out/main/index.js', open], env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0]!.setContentSize(cw!, ch!), [w, h]);
  return { app, win };
}

/** Atelier closed, its sessions going on, and opened again: `l` is that one from here on. `meanwhile`: with none there. */
export async function reopen(l: Launched, size?: [number, number], meanwhile?: () => void) {
  await l.app.close();
  meanwhile?.();
  Object.assign(l, await started(l.env, l.project, size));
}

export async function stop(l: Launched) {
  const app = l.app.process(), over = new Promise<void>((done) => { if (app.exitCode !== null) done(); else app.once('exit', () => done()); }), closed = l.app.close();
  // On Windows atelierd holds on to the app's output, and Playwright waits for the end of that too.
  await (process.platform === 'win32' ? over : closed);
  try {
    const { pid } = JSON.parse(readFileSync(join(l.home, 'atelierd.json'), 'utf8')) as { pid: number };
    // Windows ends one process at a time: its terminals go with it only when the whole tree does.
    if (process.platform === 'win32') execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' }); else process.kill(pid, 'SIGTERM');
  } catch { /* already stopped */ }
  await closed;
}

/** A Claude session named `name`, in front, at its prompt box. */
export async function claudeSession(win: Page, name: string) {
  await win.locator('.btn-new').click();
  await win.getByRole('menuitem', { name: 'Claude Session' }).click();
  await win.getByPlaceholder('Session name (optional)').fill(name);
  await win.keyboard.press('Enter');
  await expect(win.locator('.session-row', { hasText: name })).toHaveClass(/is-selected/, { timeout: 20000 });
  await expect(win.locator('.xterm-rows:visible')).toContainText('Try "fix the tests"', { timeout: 20000 });
}

/** The app menu's item as it is now, and a click on it (a synthetic key press doesn't go through the native menu). */
export const menuItem = (app: ElectronApplication, label: string) => app.evaluate(({ Menu }, l) => {
  const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
    for (const it of items) { if (it.label === l) return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
    return undefined;
  };
  const it = walk(Menu.getApplicationMenu()!.items);
  return it ? { visible: it.visible, accelerator: it.accelerator } : null;
}, label);
export async function menu(app: ElectronApplication, label: string, which: 'main' | 'popout' = 'main') {
  await app.evaluate(({ Menu, BrowserWindow }, { l, w }) => {
    const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const it of items) { if (it.label === l) return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
      return undefined;
    };
    const target = BrowserWindow.getAllWindows().find((b) => b.isFocusable() && (b.getMinimumSize()[0] === 480) === (w === 'popout'))!;
    walk(Menu.getApplicationMenu()!.items)!.click(undefined, target);
  }, { l: label, w: which });
}

/** A key held down: pressed once, and told `times` more. */
export async function hold(win: Page, key: string, times = 2) {
  for (let i = 0; i <= times; i++) await win.keyboard.down(key);
  await win.keyboard.up(key);
}

/** A command of the window's, as its menu sends it. */
export const command = (l: Launched, name: string) => l.app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0]!.webContents.send('ev:command', c), name);
/** The palette, open on what matches `query`. */
export async function palette(l: Launched, query: string) {
  await command(l, 'open-palette');
  await l.win.locator('.palette-input').fill(query);
}
export const entry = (win: Page, name: string) => win.locator('.palette .palette-item', { hasText: name });
/**
 * A bridge that is cut is told of only when it isn't there again for long: the page's time goes past that. Its clock is the
 * test's from the beginning (`win.clock.install()`).
 */
export const missed = (win: Page) => expect.poll(async () => { await win.clock.fastForward(21_000); return win.locator('.chat-without').count(); }).toBe(1);

export const chat = (win: Page) => win.locator('.chat-host');
/** How far from its end a page is, by what it says: one with half pixels, at its end, may say one more or one less. */
export const farBy = (px: number): number => (Math.abs(px) <= 1 ? 0 : Math.round(px));
/** How much of the conversation is under the page. */
export const fromEnd = (win: Page) => chat(win).getByRole('log').evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight).then(farBy);
/** Where a message is written: it has the keyboard while the chat is in front. */
export const field = (win: Page) => chat(win).locator('.chat-field').getByRole('textbox');
/** What a paste or a drop hands to the page: files on disk, which know their paths; pictures (base64 of a PNG) that are no file; words. */
export async function hand(win: Page, o: { files?: string[]; shots?: string[]; text?: string }): Promise<JSHandle<DataTransfer>> {
  await win.evaluate(() => { const i = document.createElement('input'); Object.assign(i, { type: 'file', multiple: true, hidden: true, id: 'files-of-the-test' }); document.body.append(i); });
  await win.locator('#files-of-the-test').setInputFiles(o.files ?? []);
  return win.evaluateHandle(({ shots, text }) => {
    const i = document.getElementById('files-of-the-test') as HTMLInputElement, data = new DataTransfer();
    for (const f of i.files!) data.items.add(f);
    for (const s of shots) data.items.add(new File([Uint8Array.from(atob(s), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' }));
    if (text) data.setData('text/plain', text);
    i.remove();
    return data;
  }, { shots: o.shots ?? [], text: o.text ?? '' });
}
/** A paste in the field, with nothing of the clipboard's. */
export const paste = async (win: Page, o: Parameters<typeof hand>[1]) => field(win).evaluate((e, clipboardData) => { e.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })); }, await hand(win, o));
export const face = (win: Page, name: 'Chat' | 'Terminal') => win.getByRole('radiogroup', { name: 'Show this session as' }).getByRole('radio', { name });
export const terminal = (win: Page) => win.locator('.terminal-slot:visible');
/** The keyboard has changed hands, by itself, for long enough: what is pressed is for who has it now. */
export const settled = (win: Page) => win.waitForTimeout(550);
/** A prompt sent in the terminal in front, seen or under its chat; "ev:<what>", an event of the fake Claude's there: nobody types that. */
export const say = (win: Page, text: string) => win.evaluate((data) => {
  const id = document.querySelector<HTMLElement>('.chat-host')?.dataset['chat'] ?? document.querySelector<HTMLElement>('.terminal-slot:not([style*="display: none"])')!.dataset['termSlot']!;
  (window as unknown as { atelier: AtelierApi }).atelier.terminals.input(id, data);
}, text.startsWith('ev:') ? fakeEvent(text.slice(3)) : `${text}\r`);

/**
 * Copies what is selected, as Edit › Copy does. The browser's own copy never runs, or it would be on this machine's
 * clipboard: the page's `data-own` only says that it would have.
 */
export async function copySelected({ win, app }: Launched): Promise<void> {
  await win.evaluate(() => {
    const { dataset } = document.body;
    if (dataset['guarded']) return;
    dataset['guarded'] = 'true';
    window.addEventListener('copy', (e) => { if (!e.defaultPrevented) { e.preventDefault(); dataset['own'] = window.getSelection()!.toString() || 'a field'; } });
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.copy());
}

/** Where its sessions are, as Claude Code says it. */
export const cwdOf = (l: Launched): string => realpathSync(l.project);
/** The transcript of the project's only session, or of the one named. */
export function transcript(l: Launched, of?: string): { file: string; session: string; cwd: string } {
  const root = l.env.ATELIER_TEST_CLAUDE_PROJECTS!, cwd = cwdOf(l), folder = join(root, cwd.replace(/[^A-Za-z0-9]/g, '-'));
  const names = readdirSync(folder).filter((n) => (of ? n === `${of}.jsonl` : n.endsWith('.jsonl')));
  expect(names).toHaveLength(1);
  return { file: join(folder, names[0]!), session: names[0]!.slice(0, -'.jsonl'.length), cwd };
}

/** A session in front, whose conversation is the one `write` gives, on its chat. */
export async function reading(l: Launched, name: string, write: (o: { cwd: string; session: string }) => string): Promise<void> {
  await claudeSession(l.win, name);
  const t = transcript(l);
  writeFileSync(t.file, write(t));
  await face(l.win, 'Chat').click();
  await expect(chat(l.win).locator('.chat-turn').last()).toBeVisible({ timeout: 20000 });
}
