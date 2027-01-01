import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv, writePrefs } from './env';
import type { AtelierApi } from '../../src/shared/api';
import { command } from './iphone-fixture';
import { layoutProblems, rested } from './layout';
import { look } from './shots';

// A Claude session at rest sleeps: its processes end, its row, tab and last screen stay; choosing it, typing or Enter
// wake it in the same terminal. By itself after the time of Settings › Claude, never while on screen. After an atelierd
// restart every session is there asleep.

const api = () => (window as unknown as { atelier: AtelierApi }).atelier;
const terminals = (win: Page) => win.evaluate(`(${api.toString()})().terminals.list()`) as Promise<Awaited<ReturnType<AtelierApi['terminals']['list']>>>;
const find = async (win: Page, title: string) => (await terminals(win)).find((x) => x.title === title)!;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const daemonPid = (home: string) => (JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid;
const row = (win: Page, name: string) => win.locator('.session-row', { hasText: name });
const tab = (win: Page, name: string) => win.locator('.tab', { hasText: name });
const slot = (win: Page) => win.locator('.terminal-slot:visible');

/** `zshrc`: what the user's own zsh runs as it starts. */
async function launch(extra: Record<string, string> = {}, prefs?: Record<string, unknown>, zshrc?: string) {
  const project = mkdtempSync(join(tmpdir(), 'atl-prj-'));
  const { env, home } = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'), ATELIER_FAKE_UUID_SESSIONS: '1', ...extra });
  if (prefs) writePrefs(home, prefs);
  if (zshrc) writeFileSync(join(env.ZDOTDIR!, '.zshrc'), zshrc);
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  const win = await app.firstWindow();
  await expect(win.locator('.header')).toBeVisible();
  return { app, win, home };
}

const shut = async (app: ElectronApplication, home: string) => {
  await app.close().catch(() => {});
  try { process.kill(daemonPid(home), 'SIGTERM'); } catch { /* already stopped */ }
};

const type = (win: Page, id: string, text: string) => win.evaluate(({ id, text }) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.input(id, text), { id, text });

/** A session whose turn is over (the fake starts waiting on a permission: Enter ends its turn). */
async function doneSession(win: Page, name: string) {
  await win.evaluate((n) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.createSession({ cols: 100, rows: 30, name: n }), name);
  await expect.poll(async () => (await find(win, name))?.session?.state, { timeout: 15000 }).toBe('waiting');
  const { id } = await find(win, name);
  await type(win, id, '\r');
  await expect.poll(async () => (await find(win, name)).session?.state, { timeout: 10000 }).toBe('done');
  return id;
}

test('put to sleep from its row: the processes end, the last screen stays; ⌃Tab leaves it asleep, a click or typing wakes it with the conversation', async () => {
  const { app, win, home } = await launch();
  try {
    await doneSession(win, 'Alfa');
    const beta = await doneSession(win, 'Beta');
    await row(win, 'Alfa').click();
    await row(win, 'Beta').click();
    await expect(slot(win).locator('.xterm-rows')).toContainText('FAKE-CLAUDE done');
    const before = await find(win, 'Beta');
    expect(alive(before.pid!)).toBe(true);

    await row(win, 'Beta').click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Sleep Session' }).click();
    await expect(row(win, 'Beta').locator('.session-activity')).toHaveText('Asleep · just now', { timeout: 10000 });
    await expect(row(win, 'Beta').locator('.av-moon')).toBeVisible();
    await expect(tab(win, 'Beta').locator('.av-moon')).toBeVisible();
    await expect.poll(() => alive(before.pid!)).toBe(false);
    const asleep = await find(win, 'Beta');
    expect(asleep).toMatchObject({ id: beta, title: 'Beta', session: { sessionId: before.session!.sessionId } });
    // Its last screen, still to be read, with the way back over it.
    await expect(slot(win).locator('.xterm-rows')).toContainText('FAKE-CLAUDE done');
    const note = slot(win).locator('.asleep-note');
    await expect(note).toContainText(/^Asleep since \d\d:\d\d/);
    await expect(win.locator('.session-bar')).toContainText('Asleep');
    await win.mouse.move(0, 0);
    await look(win, 'test-results/sleep-window.png', { settle: 500 });
    await look(win.locator('.sidebar'), 'test-results/sleep-sidebar.png');

    // Passing by with ⌃Tab wakes nothing; a click on its tab does.
    await command(app, 'next-tab');
    await expect(row(win, 'Alfa')).toHaveClass(/is-selected/);
    await command(app, 'next-tab');
    await expect(row(win, 'Beta')).toHaveClass(/is-selected/);
    await expect(note).toBeVisible();
    expect((await find(win, 'Beta')).asleep).toBeTruthy();
    await row(win, 'Alfa').click();
    await rested(win);
    await tab(win, 'Beta').click();
    await expect(slot(win).locator('.xterm-rows')).toContainText(`--resume ${before.session!.sessionId}`, { timeout: 15000 });
    await expect(note).toHaveCount(0);
    expect((await find(win, 'Beta'))).toMatchObject({ id: beta, session: { sessionId: before.session!.sessionId } });
    expect((await find(win, 'Beta')).asleep).toBeUndefined();
    // As a resumed session starts: the fake waits on its permission again.
    await expect(row(win, 'Beta').locator('.av-moon')).toHaveCount(0);

  } finally {
    await shut(app, home);
  }
});

/** A fake Claude that keeps a prompt box, and a session of it whose turn is over, in front. */
async function atItsPrompt(extra: Record<string, string> = {}, prefs?: Record<string, unknown>, zshrc?: string) {
  const l = await launch({ ATELIER_FAKE_CONVERSATION: '1', ...extra }, prefs, zshrc);
  await l.win.evaluate(() => (window as unknown as { atelier: AtelierApi }).atelier.terminals.createSession({ cols: 100, rows: 30, name: 'Alfa' }));
  await expect(l.win.locator('.xterm-rows:visible')).toContainText('? for shortcuts', { timeout: 15000 });
  // Its first turn is over by itself: what is waited for after the prompt is that prompt's own end.
  const ended = async () => { const s = (await find(l.win, 'Alfa')).session; return s?.state === 'done' ? s.lastMessageAt ?? 0 : 0; };
  await expect.poll(ended, { timeout: 10000 }).toBeGreaterThan(0);
  const first = await ended();
  await l.win.locator('.terminal-slot:visible textarea').focus();
  await l.win.keyboard.type('hello');
  await l.win.keyboard.press('Enter');
  await expect.poll(ended, { timeout: 10000 }).toBeGreaterThan(first);
  const { id, pid } = await find(l.win, 'Alfa');
  await l.win.evaluate((id) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.sleep(id), id);
  await expect(slot(l.win).locator('.asleep-note')).toBeVisible();
  return { ...l, id, pid: pid! };
}

test('typing wakes it: what is typed while it comes back, its Enter too, goes into its prompt, in order', async () => {
  const gate = join(mkdtempSync(join(tmpdir(), 'atl-gate-')), 'go');
  // Open for the first start, taken away by it; the wake waits for the next one.
  writeFileSync(gate, '');
  const { app, win, home } = await atItsPrompt({ ATELIER_FAKE_START_GATE: gate });
  try {
    await win.locator('.terminal-slot:visible textarea').focus();
    await win.keyboard.type('go on');
    await expect(slot(win).locator('.asleep-note')).toHaveText('Waking…');
    await win.keyboard.press('Enter');
    await win.keyboard.type('and then');
    writeFileSync(gate, '');
    await expect(slot(win).locator('.asleep-note')).toHaveCount(0, { timeout: 15000 });
    await expect(slot(win).locator('.xterm-rows')).toContainText('got=go on', { timeout: 15000 });
    await expect(slot(win).locator('.xterm-rows')).toContainText('❯ and then');
    await expect(win.locator('.toast')).toHaveCount(0);
  } finally {
    await shut(app, home);
  }
});

test('a Claude that ends as it starts: asleep again with its reason on screen, what was typed kept to copy and for the next try', async () => {
  const broken = join(mkdtempSync(join(tmpdir(), 'atl-broken-')), 'broken');
  const { app, win, home, id } = await atItsPrompt({ ATELIER_FAKE_NO_RESUME: broken });
  try {
    writeFileSync(broken, '');
    await win.locator('.terminal-slot:visible textarea').focus();
    await win.keyboard.type('go on');
    const note = slot(win).locator('.asleep-note');
    await expect(note).toContainText("Didn't wake", { timeout: 15000 });
    await expect(note.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(slot(win).locator('.xterm-rows')).toContainText('No conversation found with session ID');
    await expect(row(win, 'Alfa').locator('.session-activity')).toHaveText("Didn't wake");
    // What was typed is there to copy, on the pill: no toast over it.
    await expect(note.getByRole('button', { name: /^Copy what you typed/ })).toBeVisible();
    await expect(win.locator('.toast')).toHaveCount(0);
    expect(await find(win, 'Alfa')).toMatchObject({ id, asleep: { failed: true } });
    for (const width of [1200, 900, 640]) {
      await win.setViewportSize({ width, height: 600 });
      await win.mouse.move(0, 0);
      await rested(win);
      expect(await layoutProblems(slot(win), ['.asleep-note', '.asleep-when', '.asleep-copy', '.asleep-wake']), `pill at ${width}`).toEqual({ overlaps: [], outside: [], wrapped: [], clipped: [] });
      await look(win, `test-results/sleep-failed-${width}.png`, { settle: 200 });
    }
    rmSync(broken);
    await note.getByRole('button', { name: 'Try again' }).click();
    await expect(slot(win).locator('.xterm-rows')).toContainText('❯ go on', { timeout: 15000 });
    await expect(note).toHaveCount(0);
  } finally {
    await shut(app, home);
  }
});

test('a shell that asks something as it starts: the question comes up in the terminal, its answer goes there, and the session is back', async () => {
  const asks = join(mkdtempSync(join(tmpdir(), 'atl-asks-')), 'asks');
  const { app, win, home, id } = await atItsPrompt({}, { terminalProfile: 'user' }, `[[ -e '${asks}' ]] && { printf '[my-shell] Would you like to update? [Y/n] '; read -r -k 1 a; echo; echo "answered=$a"; }\n`);
  try {
    writeFileSync(asks, '');
    await win.locator('.terminal-slot:visible textarea').focus();
    await win.keyboard.type('go on');
    const note = slot(win).locator('.asleep-note');
    await expect(note).toHaveText('Waking…');
    await expect(row(win, 'Alfa').locator('.session-activity')).toHaveText('Asks something first', { timeout: 15000 });
    await expect(note).toHaveCount(0);
    await expect(slot(win).locator('.xterm-rows')).toContainText('Would you like to update? [Y/n]');
    await look(win, 'test-results/sleep-shell-asks.png', { settle: 300 });
    await win.keyboard.press('n');
    await expect(slot(win).locator('.xterm-rows')).toContainText('❯ go on', { timeout: 15000 });
    await expect.poll(async () => (await find(win, 'Alfa')).asleep).toBeUndefined();
    expect((await find(win, 'Alfa')).id).toBe(id);
  } finally {
    await shut(app, home);
  }
});

test('by itself: the sessions on no screen sleep after the setting\'s time, the one in front does not; a working one says why it cannot', async () => {
  const { app, win, home } = await launch({ ATELIER_TEST_SLEEP_AFTER_MS: '1500', ATELIER_TEST_SLEEP_TICK_MS: '300' }, { sleepIdleSessions: '4' });
  try {
    await doneSession(win, 'Alfa');
    await doneSession(win, 'Beta');
    await row(win, 'Alfa').click();
    await row(win, 'Beta').click();
    await expect(row(win, 'Alfa').locator('.session-activity')).toContainText('Asleep', { timeout: 15000 });
    expect((await find(win, 'Beta')).asleep).toBeUndefined();

    // A working one asked to: a toast says why, nothing ends.
    const { id } = await find(win, 'Beta');
    await type(win, id, 'ev:work\r');
    await expect.poll(async () => (await find(win, 'Beta')).session?.state).toBe('running');
    await row(win, 'Beta').click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Sleep Session' }).click();
    await expect(win.locator('.toast')).toContainText('Claude is working');
    expect((await find(win, 'Beta')).asleep).toBeUndefined();

    // The setting, where people find it.
    await win.getByRole('button', { name: 'Settings' }).click();
    const dialog = win.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('button', { name: 'Claude' }).click();
    const group = dialog.getByRole('radiogroup', { name: 'Sleep idle sessions' });
    await expect(group.getByRole('radio', { name: '4 hours' })).toHaveAttribute('aria-checked', 'true');
    await group.scrollIntoViewIfNeeded();
    await look(dialog, 'test-results/sleep-setting.png', { settle: 300 });
  } finally {
    await shut(app, home);
  }
});

test('an atelierd restart: every session stays in its place, asleep; one cut in the middle of a turn says so', async () => {
  const { app, win, home } = await launch();
  try {
    const ids = [await doneSession(win, 'Alfa'), await doneSession(win, 'Beta')];
    await row(win, 'Alfa').click();
    await row(win, 'Beta').click();
    await type(win, ids[1]!, 'ev:work\r');
    await expect.poll(async () => (await find(win, 'Beta')).session?.state).toBe('running');
    const first = daemonPid(home);
    process.kill(first, 'SIGTERM');
    await expect(row(win, 'Alfa').locator('.session-activity')).toContainText('Asleep', { timeout: 30000 });
    await expect(row(win, 'Beta').locator('.session-activity')).toContainText('Interrupted');
    expect((await terminals(win)).map((x) => x.id).sort()).toEqual([...ids].sort());
    await expect(win.locator('.resume-row')).toHaveCount(0);
    await expect(win.locator('.tab')).toHaveCount(2);
    await win.mouse.move(0, 0);
    await look(win, 'test-results/sleep-after-restart.png', { settle: 500 });
    await expect(slot(win).locator('.asleep-note')).toContainText('Interrupted');
    // The window that was open keeps the screen it had.
    await expect(slot(win).locator('.xterm-rows')).toContainText('FAKE-CLAUDE done');
    // Over its terminal, the pill's own button.
    await slot(win).getByRole('button', { name: 'Wake' }).click();
    await expect(slot(win).locator('.xterm-rows')).toContainText('--resume', { timeout: 15000 });
    expect((await find(win, 'Alfa')).asleep).toBeTruthy();
  } finally {
    await shut(app, home);
  }
});

test('narrow: the row, the bar and the pill neither overlap nor wrap', async () => {
  const { app, win, home } = await launch();
  try {
    const id = await doneSession(win, 'A session with quite a long name to read');
    await row(win, 'A session').click();
    await win.evaluate((id) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.sleep(id), id);
    await expect(slot(win).locator('.asleep-note')).toBeVisible();
    for (const width of [1200, 900, 640]) {
      await win.setViewportSize({ width, height: 600 });
      await win.mouse.move(0, 0);
      await rested(win);
      expect(await layoutProblems(row(win, 'A session'), ['.session-avatar', '.session-title', '.session-activity']), `row at ${width}`).toEqual({ overlaps: [], outside: [], wrapped: [], clipped: [] });
      expect(await layoutProblems(slot(win), ['.asleep-note', '.asleep-when', '.asleep-wake']), `pill at ${width}`).toEqual({ overlaps: [], outside: [], wrapped: [], clipped: [] });
      await look(win, `test-results/sleep-narrow-${width}.png`, { settle: 200 });
    }
  } finally {
    await shut(app, home);
  }
});
