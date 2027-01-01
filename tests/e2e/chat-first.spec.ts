import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { Story } from '../support/chat-story';
import { SHOTS, chat, command, entry, face, field, launch, open, palette, say, settled, stop, terminal, transcript, type Launched } from './chat-app';
import { Talk } from './chat-talk';
import { startFake } from './fake-clickup-cli';
import { layoutProblems, NO_PROBLEMS, rested } from './layout';
import { look } from './shots';

// New sessions that open with their chat in front, where that is chosen: from the first moment, before their Claude is
// there, with what Claude Code asks first and what a start that comes to nothing leaves.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);
const row = (win: Page, name: string) => win.locator('.session-row', { hasText: name });
const now = (win: Page) => chat(win).locator('.chat-now-w');
const over = (win: Page) => chat(win).getByRole('group', { name: 'Terminal' });
const waits = (win: Page) => chat(win).locator('.chat-wait');

/** A new session, as ⌘N makes one. */
async function begins(win: Page, name: string): Promise<void> {
  await win.locator('.btn-new').click();
  await win.getByRole('menuitem', { name: 'Claude Session' }).click();
  await win.getByPlaceholder('Session name (optional)').fill(name);
  await win.keyboard.press('Enter');
}
/** What stood in the pane of the session in front, frame by frame since the last time asked, and whose it was. */
const stood = (win: Page) => win.evaluate(() => {
  const w = window as unknown as { stood?: string[] };
  const look = () => {
    const front = document.querySelector<HTMLElement>('.session-row.is-selected'), name = front?.querySelector('.session-title')?.textContent ?? 'no session';
    const all = [...document.querySelectorAll<HTMLElement>('.chat-host, .terminal-slot')].filter((e) => e.getClientRects().length > 0)
      .map((e) => `${(e.dataset.chat ?? e.dataset.termSlot) === front?.dataset.termRow ? '' : 'another’s '}${e.matches('.chat-host') ? 'chat' : 'terminal'}`);
    const is = `${name}: ${all.join(' and ') || 'nothing'}`;
    if (w.stood!.at(-1) !== is) w.stood!.push(is);
    requestAnimationFrame(look);
  };
  const said = w.stood;
  w.stood = said?.slice(-1) ?? [];
  if (!said) look();
  return said ?? [];
});
/** Claude, played by the test, in the session in front. */
async function claude(l: Launched): Promise<Talk> {
  const id = await chat(l.win).getAttribute('data-chat'), all = await l.win.evaluate(() => (window as unknown as { atelier: AtelierApi }).atelier.terminals.list());
  const t = transcript(l, all.find((x) => x.id === id)!.session!.sessionId);
  rmSync(t.file);
  return new Talk(l, new Story(t), t.file, t.session).call();
}

/** The window made so wide that its chat has `px`: 240 is as narrow as a pane gets. */
async function sized(l: Launched, px: number): Promise<void> {
  await l.app.evaluate(({ BrowserWindow }, w) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w, 900); }, 618 + px);
  await expect.poll(async () => Math.round((await chat(l.win).boundingBox())!.width)).toBe(px);
  await rested(l.win);
}

/** A file that lets a Claude begin once it is there (`goes`). */
function gated() {
  const gate = join(mkdtempSync(join(tmpdir(), 'atl-gate-')), 'go');
  return { gate, goes: () => writeFileSync(gate, '') };
}

test('from the first moment: what is written before Claude is there goes in once it is, and nothing to its shell', async () => {
  const { gate, goes } = gated(), l = await launch({ size: [1166, 900], box: true, extra: { ATELIER_FAKE_START_GATE: gate } });
  try {
    const { win } = l;
    // Not chosen, a new session is at its terminal, and stays there from here on.
    await begins(win, 'Before');
    await expect(row(win, 'Before')).toHaveClass(/is-selected/);
    await expect(terminal(win)).toContainText('FAKE-CLAUDE starting');
    goes();
    await expect(face(win, 'Terminal')).toBeChecked();
    await expect(chat(win)).toHaveCount(0);

    await win.getByRole('button', { name: 'Settings' }).click();
    const settings = win.getByRole('dialog', { name: 'Settings' }), first = settings.getByRole('radiogroup', { name: 'New sessions open in' });
    await settings.getByRole('navigation').getByRole('button', { name: 'Chat', exact: true }).click();
    await expect(first.getByRole('radio', { name: 'Terminal' })).toBeChecked();
    await first.getByRole('radio', { name: 'Chat' }).click();
    await win.keyboard.press('Escape');
    await expect(terminal(win)).toBeVisible();

    await stood(win);
    await begins(win, 'Checkout totals');
    // Typed at once, wherever the start is.
    await expect(row(win, 'Checkout totals')).toHaveClass(/is-selected/);
    await win.keyboard.type('Fix the total');
    await expect(field(win)).toHaveValue('Fix the total');
    await expect(now(win)).toHaveText('Starting…');
    await expect(field(win)).toHaveAttribute('placeholder', 'Write now, it goes as soon as Claude is there');
    await expect(win.locator('.session-bar .sb-activity')).toHaveText('Starting…');
    await look(win, `${SHOTS}/first-starting.png`, { settle: 300 });
    await win.keyboard.press('Enter');
    await expect(waits(win)).toContainText('Fix the total');
    await look(win, `${SHOTS}/first-waits.png`, { settle: 300 });
    expect(await stood(win)).toEqual(['Before: terminal', 'Checkout totals: chat']);

    goes();
    await expect(now(win)).not.toHaveText('Starting…', { timeout: 20_000 });
    const t = await claude(l);
    await expect.poll(() => t.box.went).toEqual(['Fix the total']);
    await expect(waits(win)).toHaveCount(0);
    expect(await stood(win)).toEqual(['Checkout totals: chat']);
    await expect(field(win)).toBeFocused();

    // On its terminal, it stays there, also for a window that comes later; and each session has its own.
    await face(win, 'Terminal').click();
    await expect(chat(win)).toHaveCount(0);
    await win.reload();
    await row(win, 'Checkout totals').click();
    await expect(face(win, 'Terminal')).toBeChecked();
    await row(win, 'Before').click();
    await expect(face(win, 'Terminal')).toBeChecked();
  } finally { await stop(l); }
});

test('what Claude Code asks before it begins comes over the new chat, and once answered there the chat goes on', async () => {
  const l = await launch({ size: [1166, 900], box: true, prefs: { newSessionsIn: 'chat' }, extra: { ATELIER_FAKE_TRUST: '1' } });
  try {
    const { win } = l;
    await begins(win, 'Checkout totals');
    await expect(over(win)).toBeVisible();
    await expect(now(win)).toHaveText('Claude Code asks something first');
    await look(win, `${SHOTS}/first-asks.png`, { settle: 600 });
    // Its keys are the terminal's now.
    await settled(win);
    await win.keyboard.press('ArrowDown');
    await win.keyboard.press('Enter');
    await expect(over(win)).toHaveCount(0, { timeout: 20_000 });
    await expect(field(win)).toBeFocused();
    await expect(chat(win)).toBeVisible();
    await expect(now(win)).toHaveText('Ready');

    // From there to its terminal, which has the keyboard then.
    for (const [name, goes] of [['Login form', () => over(win).getByRole('button', { name: 'Open Terminal' }).click()], ['Search page', () => command(l, 'toggle-chat')]] as const) {
      await begins(win, name);
      await expect(over(win)).toBeVisible();
      await settled(win);
      await goes();
      await expect(chat(win)).toHaveCount(0);
      await expect(terminal(win).getByRole('textbox')).toBeFocused();
      await win.keyboard.press('ArrowDown');
      await win.keyboard.press('Enter');
      await expect(win.getByText('Starting…')).toHaveCount(0, { timeout: 20_000 });
      await expect(face(win, 'Terminal')).toBeChecked();
    }
  } finally { await stop(l); }
});

test('who goes on writing answers nothing with that: the next message has its time, and what is typed as the terminal comes up goes nowhere', async () => {
  const { gate, goes } = gated(), l = await launch({ size: [1166, 900], box: true, prefs: { newSessionsIn: 'chat' }, extra: { ATELIER_FAKE_START_GATE: gate, ATELIER_FAKE_TRUST: '1' } });
  try {
    const { win } = l, writes = async (text: string) => { await win.keyboard.type(text, { delay: 90 }); };
    await begins(win, 'Checkout totals');
    await expect(now(win)).toHaveText('Starting…');
    await win.keyboard.type('Fix the total');
    goes();
    await expect(now(win)).toHaveText('Claude Code asks something first');
    await win.keyboard.press('Enter');
    await writes('and the tax of 3 countries');
    await expect(field(win)).toHaveValue('and the tax of 3 countries');
    await expect(over(win)).toHaveCount(0);
    await win.keyboard.press('Enter');
    await expect(over(win)).toBeVisible();
    await writes('then its 12 tests');
    // It would be a No, which ends that Claude.
    await win.keyboard.press('Enter');
    await settled(win);
    await expect(now(win)).toHaveText('Claude Code asks something first');
    await win.keyboard.press('ArrowDown');
    await win.keyboard.press('Enter');
    await expect(over(win)).toHaveCount(0, { timeout: 20_000 });
    const t = await claude(l);
    await expect.poll(() => [...t.box.went, ...t.box.line]).toEqual(['Fix the total', 'and the tax of 3 countries']);
    await expect(field(win)).toHaveValue('');
  } finally { await stop(l); }
});

test('nor over what is being written: it is said, with the way there, and comes once that is sent', async () => {
  const { gate, goes } = gated(), l = await launch({ size: [1166, 900], box: true, prefs: { newSessionsIn: 'chat' }, extra: { ATELIER_FAKE_START_GATE: gate, ATELIER_FAKE_TRUST: '1' } });
  try {
    const { win } = l;
    await begins(win, 'Checkout totals');
    await expect(now(win)).toHaveText('Starting…');
    await win.keyboard.type('Fix the total');
    // It takes long: its terminal may say why.
    await expect(chat(win).getByRole('button', { name: 'Show Terminal' })).toBeVisible({ timeout: 8000 });
    await expect(now(win)).toHaveText('Starting…');
    goes();
    await expect(now(win)).toHaveText('Claude Code asks something first');
    await expect(chat(win).getByRole('button', { name: 'Show Terminal' })).toBeVisible();
    for (const px of [240, 400, 548]) {
      await sized(l, px);
      expect(await layoutProblems(chat(win), ['.chat-dock', '.chat-now > *']), `${px} px`).toEqual(NO_PROBLEMS);
      await look(win, `${SHOTS}/first-asks-while-writing-${px}.png`, { settle: 300 });
    }
    await expect(over(win)).toHaveCount(0);
    await expect(field(win)).toHaveValue('Fix the total');
    await win.keyboard.press('Enter');
    await expect(over(win)).toBeVisible();
    for (const px of [240, 400, 548]) {
      await sized(l, px);
      expect(await layoutProblems(over(win), ['header > svg', 'header > span', 'header > button']), `${px} px`).toEqual(NO_PROBLEMS);
      await look(win, `${SHOTS}/first-asks-${px}.png`, { settle: 300 });
    }
    await settled(win);
    await win.keyboard.press('ArrowDown');
    await win.keyboard.press('Enter');
    await expect(over(win)).toHaveCount(0, { timeout: 20_000 });
    const t = await claude(l);
    await expect.poll(() => t.box.went).toEqual(['Fix the total']);
  } finally { await stop(l); }
});

test('a start that comes to nothing leaves its terminal, that says why; what was written for it can be copied', async () => {
  const { gate, goes } = gated(), log = join(mkdtempSync(join(tmpdir(), 'atl-copied-')), 'log');
  const l = await launch({ size: [1166, 900], prefs: { newSessionsIn: 'chat' }, extra: { ATELIER_FAKE_START_GATE: gate, ATELIER_FAKE_TRUST: '1', ATELIER_TEST_CLIPBOARD_LOG: log } });
  try {
    const { win } = l;
    await begins(win, 'Checkout totals');
    await expect(now(win)).toHaveText('Starting…');
    await win.keyboard.type('Fix the total');
    await win.keyboard.press('Enter');
    await expect(waits(win)).toContainText('Fix the total');
    await win.keyboard.type('and the tax');
    goes();
    await expect(now(win)).toHaveText('Claude Code asks something first');
    await chat(win).getByRole('button', { name: 'Show Terminal' }).click();
    await settled(win);
    // No, as Claude Code has it chosen.
    await win.keyboard.press('Enter');
    await expect(chat(win)).toHaveCount(0, { timeout: 15_000 });
    await expect(terminal(win)).toBeVisible();
    await expect(win.locator('.toast')).toContainText('Claude didn’t start');
    await expect(win.getByText('Starting…')).toHaveCount(0);
    // What the person types on isn't for a shell.
    await expect(terminal(win).getByRole('textbox')).not.toBeFocused();
    await look(win, `${SHOTS}/first-nothing.png`, { settle: 300 });
    await win.locator('.toast').getByRole('button', { name: 'Copy' }).click();
    await expect.poll(() => readFileSync(log, 'utf8')).toContain(JSON.stringify('Fix the total\n\nand the tax'));

    // With nothing written there is nothing to say.
    await begins(win, 'Another one');
    await expect(now(win)).toHaveText('Starting…');
    goes();
    await expect(over(win)).toBeVisible();
    await settled(win);
    await win.keyboard.press('Enter');
    await expect(chat(win)).toHaveCount(0, { timeout: 15_000 });
    await expect(win.locator('.toast')).toHaveCount(0);

    // With the person at another one meanwhile it is said there, and again as they come to it.
    await begins(win, 'Login form');
    await expect(now(win)).toHaveText('Starting…');
    await win.keyboard.type('Fix the login');
    await win.keyboard.press('Enter');
    await expect(waits(win)).toContainText('Fix the login');
    const id = (await chat(win).getAttribute('data-chat'))!;
    await command(l, 'new-terminal');
    await expect(chat(win)).toHaveCount(0);
    goes();
    await expect.poll(() => win.evaluate(async (t) => { const { terminals } = (window as unknown as { atelier: AtelierApi }).atelier; terminals.input(t, '\r'); return (await terminals.list()).find((x) => x.id === t)?.over ?? null; }, id), { timeout: 20_000 }).toBeNull();
    await expect(win.locator('.toast')).toContainText('“Login form” didn’t start: what you wrote didn’t go in');
    await look(win, `${SHOTS}/first-nothing-elsewhere.png`, { settle: 300 });
    await win.evaluate(() => document.querySelector('.toast')!.setAttribute('data-was', ''));
    await win.locator(`[data-term-row="${id}"]`).click();
    await expect(win.locator('.toast:not([data-was])')).toContainText('Claude didn’t start: what you wrote didn’t go in');
    await win.locator('.toast').getByRole('button', { name: 'Copy' }).click();
    await expect.poll(() => readFileSync(log, 'utf8')).toContain(JSON.stringify('Fix the login'));
  } finally { await stop(l); }
});

test('one asked for with a task has its prompt in the chat’s field, or sent', async () => {
  const fake = await startFake(), { gate, goes } = gated();
  const l = await launch({ size: [1166, 900], box: true, prefs: { newSessionsIn: 'chat' }, extra: { ATELIER_FAKE_START_GATE: gate, ATELIER_TEST_CLICKUP_URL: fake.url, ATELIER_TEST_FOLLOW_AUTH: '1' } });
  try {
    const { win } = l;
    const status = () => win.evaluate(() => (window as unknown as { atelier: AtelierApi }).atelier.connectors.list().then((r) => r.connectors[0]?.status));
    await expect(win.locator('.footer')).toBeVisible();
    await expect.poll(status).toBe('disconnected');
    await win.evaluate(() => (window as unknown as { atelier: AtelierApi }).atelier.connectors.connect('clickup').then(() => {}));
    await expect.poll(status, { timeout: 15_000 }).toBe('connected');
    for (const [name, keys] of [['Fix the login redirect loop', 'Enter'], ['Document the CSV import format', 'Meta+Enter']] as const) {
      await palette(l, `task: ${name}`);
      await expect(entry(win, name)).toHaveClass(/is-active/);
      await win.keyboard.press('Enter');
      await expect(entry(win, 'Start in New Session')).toHaveClass(/is-active/);
      await win.keyboard.press(keys);
      await expect(row(win, name)).toHaveClass(/is-selected/, { timeout: 15_000 });
      await expect(now(win)).toHaveText('Starting…');
      // Nothing of it goes to the shell its Claude starts from.
      await win.waitForTimeout(1000);
      await expect(field(win)).toHaveValue('');
      goes();
      await expect(now(win)).not.toHaveText('Starting…', { timeout: 20_000 });
      if (keys === 'Enter') {
        await expect(field(win)).toHaveValue(new RegExp(name), { timeout: 15_000 });
        await expect(win.locator('.toast')).toBeVisible();
      } else {
        const t = await claude(l);
        await expect.poll(() => t.box.went.join(), { timeout: 15_000 }).toContain(name);
        await expect(field(win)).toHaveValue('');
      }
    }
  } finally { await stop(l); await fake.close(); }
});

test('a worktree is set up in its terminal first, and the chat comes with its Claude', async () => {
  const project = join(realpathSync(mkdtempSync(join(tmpdir(), 'atl-tree-'))), 'shop'), { gate, goes } = gated();
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: project, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  mkdirSync(project);
  git('init', '-q', '-b', 'main');
  writeFileSync(join(project, '.gitignore'), '.claude/\n');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  const l = await open({
    project, size: [1166, 900], prefs: { newSessionsIn: 'chat', sessionWorktree: 'on', projects: { [project]: { setUp: `echo Installing; while [ ! -e '${gate}' ]; do sleep 0.05; done` } } },
    extra: { ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'), ATELIER_FAKE_CONVERSATION: '1', ATELIER_FAKE_UUID_SESSIONS: '1', ATELIER_FAKE_LINGER: '300', ATELIER_TEST_CLAUDE_VERSION: '2.1.358' }
  });
  try {
    const { win } = l;
    await expect.poll(() => win.evaluate(() => (window as unknown as { atelier: AtelierApi }).atelier.git.status().then((s) => s.length))).toBe(1);
    await begins(win, 'Login form');
    await expect(row(win, 'Login form')).toContainText('Setting up the worktree…', { timeout: 15_000 });
    await expect(terminal(win)).toContainText('Installing');
    await expect(chat(win)).toHaveCount(0);
    goes();
    await expect(chat(win)).toBeVisible({ timeout: 20_000 });
    await expect(field(win)).toBeFocused();
    await expect(chat(win).locator('.chat-turn').first()).toBeVisible({ timeout: 20_000 });
  } finally { await stop(l); }
});

test('typed by hand it stays in its terminal; a conversation taken up again opens with its chat, and so does one that is loaded anew or in a window of its own', async () => {
  const { gate, goes } = gated(), l = await launch({ size: [1166, 900], prefs: { newSessionsIn: 'chat' }, extra: { ATELIER_FAKE_START_GATE: gate, ATELIER_FAKE_QUIET_RESUME: '1' } });
  try {
    const { win } = l, selected = win.locator('.session-row.is-selected');
    await expect(win.locator('.footer')).toBeVisible();
    await command(l, 'new-terminal');
    await expect(terminal(win)).toContainText('›', { timeout: 20_000 });
    goes();
    await say(win, 'claude\n');
    await expect(selected).toHaveCount(1, { timeout: 20_000 });
    await expect(face(win, 'Terminal')).toBeChecked();
    await expect(chat(win)).toHaveCount(0);

    await begins(win, 'Checkout totals');
    await expect(now(win)).toHaveText('Starting…');
    await win.keyboard.type('Fix the total');
    // Loaded anew while it starts.
    await win.reload();
    await row(win, 'Checkout totals').click();
    await expect(now(win)).toHaveText('Starting…');
    await expect(field(win)).toHaveValue('Fix the total');
    // In a window of its own, and back.
    await win.locator('.tab.is-active').click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(now(pop)).toHaveText('Starting…');
    await expect(field(pop)).toHaveValue('Fix the total');
    goes();
    await expect(chat(pop).locator('.chat-turn').first()).toBeVisible({ timeout: 20_000 });
    await expect(field(pop)).toHaveValue('Fix the total');
    await pop.locator('.popout-back').click();
    await expect(chat(win).locator('.chat-turn').first()).toBeVisible();

    // Its session closed, its conversation is resumed from the palette, in a terminal made for it.
    const { session } = await (async () => { const id = await chat(win).getAttribute('data-chat'), all = await win.evaluate(() => (window as unknown as { atelier: AtelierApi }).atelier.terminals.list()); return { session: all.find((x) => x.id === id)!.session!.sessionId }; })();
    await win.evaluate(async (id) => { const { terminals } = (window as unknown as { atelier: AtelierApi }).atelier, all = await terminals.list(); await terminals.kill(all.find((x) => x.session?.sessionId === id)!.id); }, session);
    await expect(row(win, 'Checkout totals')).toHaveCount(0);
    await palette(l, 'resume:run the tests');
    await expect(win.locator('.palette-item.is-active')).toBeVisible();
    await win.keyboard.press('Enter');
    await expect(now(win)).toHaveText('Starting…');
    await expect(chat(win).locator('.chat-turn').first()).toBeVisible();
    goes();
    await expect(now(win)).not.toHaveText('Starting…', { timeout: 20_000 });
    await expect(chat(win).locator('.chat-turn').first()).toBeVisible();
  } finally { await stop(l); }
});
