import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { look } from './shots';

// What newer versions of Claude Code tell: an interruption, a call auto mode refused, how hard it thinks; and a request
// that waits for a message left in its prompt, which only its screen tells.

type Api = { terminals: { list(): Promise<{ id: string; title: string }[]>; input(id: string, data: string): void } };
const row = (win: Page, name: string) => win.locator('.session-row').filter({ has: win.locator('.session-title', { hasText: new RegExp(`^${name}$`) }) });
const subtitle = (win: Page, name: string) => row(win, name).locator('.session-activity');
const still = (win: Page) => win.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });

async function newSession(win: Page, name: string) {
  await win.locator('.btn-new').click();
  await win.getByRole('menuitem', { name: 'Claude Session' }).click();
  await win.getByPlaceholder('Session name (optional)').fill(name);
  await win.keyboard.press('Enter');
  await expect(row(win, name)).toHaveClass(/state-waiting/, { timeout: 20000 });
}

/** Types into a session's prompt without selecting it. */
async function typeInto(win: Page, title: string, text: string) {
  await win.evaluate(async ({ title, text }) => {
    const api = (window as unknown as { atelier: Api }).atelier;
    api.terminals.input((await api.terminals.list()).find((x) => x.title === title)!.id, text);
  }, { title, text });
}

async function launch(): Promise<{ app: ElectronApplication; home: string; win: Page }> {
  const project = mkdtempSync(join(tmpdir(), 'atl-prj-'));
  const { env, home } = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl') });
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  return { app, home, win: await app.firstWindow() };
}

async function stop(app: ElectronApplication, home: string) {
  await app.close();
  try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

test('an interruption, a refusal of auto mode, a request a message holds up, the effort beside the model', async () => {
  const { app, home, win } = await launch();
  try {
    for (const name of ['Stopped', 'Blocked', 'Held']) {
      await newSession(win, name);
      await typeInto(win, name, '\r');
      await expect(row(win, name)).toHaveClass(/state-done/, { timeout: 10000 });
    }

    // Esc in a session no window shows: ready at once, not when its idle notice comes a minute later.
    await typeInto(win, 'Stopped', 'ev:work\r');
    await expect(row(win, 'Stopped')).toHaveClass(/state-running/);
    await typeInto(win, 'Stopped', 'ev:interrupt\r');
    await expect(row(win, 'Stopped')).toHaveClass(/state-idle/, { timeout: 5000 });

    await typeInto(win, 'Blocked', 'ev:work\rev:blocked:npm publish\r');
    await expect(subtitle(win, 'Blocked')).toHaveText('Auto mode blocked: Bash npm publish');
    await expect(row(win, 'Blocked')).toHaveClass(/state-running/);

    // Asked over a message: the row and the bar say what to do, and stop once the message is gone.
    await row(win, 'Held').locator('.row-main').click();
    await typeInto(win, 'Held', 'ev:effort:high\rev:held\r');
    await expect(subtitle(win, 'Held')).toHaveText('Needs permission: Bash npm test');
    await typeInto(win, 'Held', 'x');
    const bar = win.locator('.session-bar');
    await expect(subtitle(win, 'Held')).toHaveText('Clear your message to answer');
    await expect(row(win, 'Held')).toHaveClass(/state-waiting/);
    await expect(bar.locator('.sb-activity')).toHaveText('Clear your message to answer');
    await expect(bar.locator('.sb-activity')).toHaveAttribute('data-tip', /the keys go to the message in its prompt/);
    await expect(bar.locator('.sb-model')).toHaveAttribute('data-tip', 'Context used: 42% · high effort · Model, mode and quick actions');
    await still(win);
    await look(win, 'test-results/signals-held.png');
    await bar.locator('.sb-model').click();
    await expect(win.locator('.spanel-value')).toHaveText('Opus 5.6 · high effort');
    await look(win, 'test-results/signals-effort.png');
    await win.keyboard.press('Escape');
    await typeInto(win, 'Held', '\x15ev:free\r');
    await expect(subtitle(win, 'Held')).toHaveText('Needs permission: Bash npm test');
  } finally { await stop(app, home); }
});
