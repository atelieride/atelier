// The chat's specs: the app with the chat offered, a session of the fake Claude's, and the way to a conversation of the
// test's own in it.
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { e2eEnv, writePrefs } from './env';

/** Where the chat's screenshots go. */
export const SHOTS = 'test-results/chat';

export interface Launched { app: ElectronApplication; win: Page; home: string; env: Record<string, string>; project: string }

export async function launch(o: { on?: boolean; prefs?: Record<string, unknown>; extra?: Record<string, string>; size?: [number, number] } = {}): Promise<Launched> {
  const project = join(mkdtempSync(join(tmpdir(), 'atl-chat-')), 'acme-billing');
  mkdirSync(project, { recursive: true });
  const { env, home } = e2eEnv({
    ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'),
    ATELIER_FAKE_CONVERSATION: '1',
    ATELIER_FAKE_UUID_SESSIONS: '1',
    ATELIER_FAKE_LINGER: '300',
    // Whichever is installed on the computer the tests run on.
    ATELIER_TEST_CLAUDE_VERSION: '2.1.358',
    ...o.extra
  });
  writePrefs(home, { chatView: o.on ?? true, ...o.prefs });
  return { home, env, project, ...await started(env, project, o.size) };
}

async function started(env: Record<string, string>, project: string, [w, h]: [number, number] = [1280, 800]): Promise<Pick<Launched, 'app' | 'win'>> {
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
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
  await l.app.close();
  try { process.kill((JSON.parse(readFileSync(join(l.home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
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

/** The palette, open on what matches `query`. */
export async function palette(l: Launched, query: string) {
  await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send('ev:command', 'open-palette'));
  await l.win.locator('.palette-input').fill(query);
}
export const entry = (win: Page, name: string) => win.locator('.palette .palette-item', { hasText: name });

export const chat = (win: Page) => win.locator('.chat-host');
export const face = (win: Page, name: 'Chat' | 'Terminal') => win.getByRole('radiogroup', { name: 'Show this session as' }).getByRole('radio', { name });
export const terminal = (win: Page) => win.locator('.terminal-slot:visible');
/** A prompt sent in the terminal in front, seen or under its chat. */
export const say = (win: Page, text: string) => win.evaluate((t) => {
  const id = document.querySelector<HTMLElement>('.chat-host')?.dataset['chat'] ?? document.querySelector<HTMLElement>('.terminal-slot:not([style*="display: none"])')!.dataset['termSlot']!;
  (window as unknown as { atelier: AtelierApi }).atelier.terminals.input(id, `${t}\r`);
}, text);

/** The transcript of the project's only session. */
export function transcript(l: Launched): { file: string; session: string; cwd: string } {
  const root = l.env.ATELIER_TEST_CLAUDE_PROJECTS!, cwd = realpathSync(l.project), folder = join(root, cwd.replace(/[^A-Za-z0-9]/g, '-'));
  const names = readdirSync(folder).filter((n) => n.endsWith('.jsonl'));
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
