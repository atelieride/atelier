import { expect, test, type Page } from '@playwright/test';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installedVersion } from '../../src/main/chat/claude-install';
import type { AtelierApi } from '../../src/shared/api';
import { BIN, WINDOWS, claudeHome } from '../claude/home';
import { model, run, say, think, type Block, type Script } from '../claude/model';
import { chat, face, open, stop, type Launched } from './chat-app';
import { look } from './shots';

// The chat with the real Claude Code, on the Mac and on Windows, by hand: from the shell that starts it to the words on the
// page. Its home is made up and its model is on this computer, so nothing is spent and nothing of the user's is read.
//
//   ATELIER_E2E_SHOTS=1 npx playwright test --config playwright.manual.config.ts tests/e2e/chat-real.manual.ts
//
// CLAUDE_BIN names another Claude Code, ATELIER_EXE a packaged Atelier to start instead of this checkout's.

const SHOTS = join('test-results', 'chat-real', process.platform);
const TOTAL = ['export function total(lines: { price: number; count: number }[]): number {', '  return lines.reduce((sum, l) => sum + l.price * l.count, 0);', '}', ''].join('\n');
const ROUND = ['/** To the cent, halves to the even one. */', 'export function toCents(amount: number): number {', '  return Math.round(amount * 100) / 100;', '}', ''].join('\n');
const ANSWER = [
  'Totals are **rounded once**, at the end, in `src/rounding.ts`.\n\n### What changed\n\n1. `toCents` is new.\n2. `src/total.ts` uses it for the *whole* sum.\n\n',
  '```ts\nexport const total = (lines: Line[]) => toCents(sum(lines));\n```\n\n| Lines | Before | After |\n| --- | ---: | ---: |\n| 3 × 0.1 | 0.30000000000000004 | 0.3 |\n| 1 × 19.99 | 19.99 | 19.99 |\n\n',
  '> Nothing else reads a total.'
].join('');

const tool = (name: string, input: Record<string, unknown>): Block => ({ type: 'tool_use', name, input });
const script = (project: string): Script => ({
  'Round the totals': [
    { blocks: [think('The totals are worked out in one place. I should read it first.'), tool('Read', { file_path: join(project, 'src', 'total.ts') })], pace: 25 },
    { blocks: [say('I’ll round once, at the end.'), tool('Write', { file_path: join(project, 'src', 'rounding.ts'), content: ROUND })], pace: 120 },
    { blocks: [tool('Edit', { file_path: join(project, 'src', 'total.ts'), old_string: 'return lines.reduce((sum, l) => sum + l.price * l.count, 0);', new_string: 'return toCents(lines.reduce((sum, l) => sum + l.price * l.count, 0));' })], pace: 120 },
    { blocks: [run('node -e "console.log(0.1 * 3)"', 'Show the old total')], pace: 25 },
    { blocks: [say(ANSWER)], pace: 12 }
  ],
  // Twice: at the third in a row Claude Code gives up on some of its models.
  'Is it right': [{ blocks: [say('It is.')], fails: ['busy', 'busy'] }],
  'Say it all': [{ blocks: [say('One line after the other. '.repeat(300))], pace: 10 }],
  'And now': [[say('A new conversation.')]],
  'Once more': [[say('Still here.')]]
});

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const input = (win: Page, data: string) => win.evaluate((d) => {
  const id = document.querySelector<HTMLElement>('.chat-host')?.dataset['chat'] ?? document.querySelector<HTMLElement>('.terminal-slot:not([style*="display: none"])')!.dataset['termSlot']!;
  (window as unknown as { atelier: AtelierApi }).atelier.terminals.input(id, d);
}, data);
/** A prompt as Atelier sends one: pasted, then its Enter. */
async function asks(win: Page, text: string) {
  await input(win, `\x1b[200~${text}\x1b[201~`);
  await sleep(400);
  await input(win, '\r');
}
const now = (win: Page) => chat(win).locator('.chat-now');
/** From here on: what that line says, one thing after the other. */
const listen = (win: Page) => now(win).evaluate((e) => {
  const all: string[] = [], look = () => { const words = e.querySelector('.chat-now-w')?.textContent; if (words && words !== all.at(-1)) all.push(words); };
  new MutationObserver(look).observe(e, { subtree: true, childList: true, characterData: true });
  (window as unknown as { told: string[] }).told = all;
  look();
});
const told = (win: Page) => win.evaluate(() => (window as unknown as { told: string[] }).told);
const last = (win: Page) => chat(win).locator('.chat-turn').last();
const rows = (win: Page) => win.locator('.terminal-slot:visible .xterm-rows');

/** The app in a home of its own, with the real Claude Code in it. `bin`: what a terminal starts instead. */
async function real(o: { bin?: (claude: string, home: string) => string } = {}): Promise<{ l: Launched; home: string; end(): Promise<void> }> {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'c-'))), project = join(home, 'acme-billing'), version = await installedVersion(BIN);
  mkdirSync(join(project, 'src'), { recursive: true });
  writeFileSync(join(project, 'src', 'total.ts'), TOTAL);
  const api = await model(script(project)), own = claudeHome({ home, project, api: api.url, version, settings: { permissions: { defaultMode: 'acceptEdits' } } });
  // Where its installer puts it.
  const claude = join(home, '.local', 'bin', WINDOWS ? 'claude.exe' : 'claude');
  mkdirSync(join(home, '.local', 'bin'), { recursive: true });
  if (WINDOWS) linkSync(BIN!, claude); else symlinkSync(realpathSync(BIN!), claude);
  // On the Mac atelierd gives a terminal the shell's own environment: Claude Code's is said again as it starts.
  const starts = join(home, 'claude-of-its-own');
  if (!WINDOWS) {
    writeFileSync(starts, `#!/bin/sh\n${Object.entries(own).map(([k, v]) => `export ${k}='${v}'`).join('\n')}\nexec '${claude}' "$@"\n`);
    chmodSync(starts, 0o755);
  }
  const l = await open({
    project, prefs: { terminalProfile: 'atelier' }, size: [1166, 900], exe: process.env.ATELIER_EXE,
    extra: { ...own, ATELIER_CLAUDE_BIN: o.bin?.(claude, home) ?? (WINDOWS ? claude : starts), ATELIER_TEST_CLAUDE_HOME: home, ATELIER_TEST_CLAUDE_PROJECTS: join(home, '.claude', 'projects') }
  });
  return { l, home, end: async () => { await stop(l); api.close(); } };
}
async function session(win: Page, name: string) {
  await win.locator('.btn-new').click();
  await win.getByRole('menuitem', { name: 'Claude Session' }).click();
  await win.getByPlaceholder('Session name (optional)').fill(name);
  await win.keyboard.press('Enter');
  await expect(win.locator('.session-row', { hasText: name })).toHaveClass(/is-selected/, { timeout: 60_000 });
  await expect(rows(win)).toContainText('❯', { timeout: 60_000 });
  // What it asks first, if anything, comes a moment later.
  await sleep(2000);
}
/** Whether it has a question of its own first, which no hook tells of. */
const asksFirst = async (win: Page) => /esc to decline/.test(await rows(win).innerText());

test('from the shell to the page: words, files, a request, an API that is busy, a stop, /clear and a restart', async () => {
  test.setTimeout(300_000);
  const { l, home, end } = await real(), { win } = l;
  try {
    await session(win, 'Checkout totals');
    await look(win, join(SHOTS, '01-terminal.png'), { settle: 300 });
    const menuFirst = await asksFirst(win);
    await face(win, 'Chat').click();
    await expect(chat(win)).toContainText('No messages yet');
    await look(win, join(SHOTS, '02-empty.png'), { settle: 600 });
    if (menuFirst) {
      await expect(now(win)).toContainText('Claude Code opened a menu');
      await input(win, '\x1b');
    }
    await expect(now(win)).toHaveText('Ready');

    await listen(win);
    await asks(win, 'Round the totals to the cent, please');
    await expect(now(win)).toContainText('Writing rounding.ts', { timeout: 20_000 });
    await look(win, join(SHOTS, '03-writing.png'));
    await expect(now(win)).toContainText('Waiting for your answer', { timeout: 30_000 });
    expect((await told(win)).filter((w, i, all) => all.indexOf(w) === i)).toEqual(expect.arrayContaining(['Thinking', 'Reading total.ts', 'Writing the answer', 'Writing rounding.ts', 'Editing total.ts', 'Waiting for your answer']));
    await look(win, join(SHOTS, '04-asks.png'));
    // In the terminal: Claude Code takes no key in a request's first moments.
    await sleep(1000);
    await input(win, '1');
    await expect(now(win)).toContainText('Writing the answer', { timeout: 20_000 });
    await look(win, join(SHOTS, '05-answer.png'));
    await expect(now(win)).toContainText('2 files changed', { timeout: 30_000 });
    await expect(last(win).locator('[data-row="strip"]')).toContainText('2 files changed+5 −1');
    await look(win, join(SHOTS, '06-done.png'), { settle: 600 });
    expect(await last(win).locator('[data-row] .chat-l .chat-t').allTextContents()).toEqual([
      expect.stringMatching(/^Thought.*, read total\.ts$/), 'Created rounding.ts +4', 'Edited total.ts +1 −1', 'You allowed node -e "console.log(0.1 * 3)" once', 'Show the old total'
    ]);
    await expect(last(win).locator('.chat-words table')).toHaveCount(1);
    // A file of the project opens from its name.
    await last(win).locator('.chat-words .chat-file', { hasText: 'rounding.ts' }).first().click();
    await expect(win.locator('.tab.is-active .tab-name')).toHaveText('rounding.ts');
    await win.locator('.tab', { hasText: 'Checkout totals' }).click();

    await listen(win);
    await asks(win, 'Is it right?');
    await expect(now(win)).toContainText(/trying again in \d+ s \(\d of 10\)/, { timeout: 30_000 });
    await look(win, join(SHOTS, '07-busy.png'));
    await expect(last(win)).toContainText('It is.', { timeout: 60_000 });
    expect(await told(win)).toEqual(expect.arrayContaining([1, 2].map((n) => expect.stringMatching(new RegExp(`^The API didn’t answer, trying again in \\d+ s \\(${n} of 10\\)$`)))));

    await asks(win, 'Say it all');
    await expect(last(win)).toContainText('One line after the other. One line', { timeout: 20_000 });
    await sleep(1000);
    await input(win, '\x1b');
    await expect(now(win)).toHaveText('Stopped', { timeout: 20_000 });
    await expect(last(win)).toContainText('You stopped Claude');
    await look(win, join(SHOTS, '08-stopped.png'), { settle: 600 });

    // Stopped, Claude Code puts the prompt back in its field: another one starts clean.
    await input(win, '\x15');
    await sleep(500);
    await asks(win, '/clear');
    await sleep(2500);
    await asks(win, 'And now?');
    await expect(last(win)).toContainText('A new conversation.', { timeout: 30_000 });
    await expect(chat(win)).toContainText('New conversation');
    await look(win, join(SHOTS, '09-cleared.png'), { settle: 600 });

    // Its shortcut, where the page hears it: on the Mac it is the app menu's.
    if (WINDOWS) {
      await win.keyboard.press('Shift+Alt+KeyC');
      await expect(chat(win)).toHaveCount(0);
      await win.keyboard.press('Shift+Alt+KeyC');
      await expect(chat(win)).toHaveCount(1);
    }

    await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send('ev:command', 'restart-session'));
    await expect(chat(win)).toHaveCount(0, { timeout: 20_000 });
    await expect(chat(win)).toBeVisible({ timeout: 60_000 });
    await sleep(1500);
    await asks(win, 'Once more');
    await expect(last(win)).toContainText('Still here.', { timeout: 30_000 });
    await look(win, join(SHOTS, '10-restarted.png'), { settle: 600 });
    // Its line was there all along: no mark says that words come in blocks.
    await expect(chat(win).locator('.chat-without')).toHaveCount(0);
    expect(readdirSync(join(home, '.claude', 'projects'))).toHaveLength(1);
  } finally {
    await look(win, join(SHOTS, 'last.png')).catch(() => {});
    await end();
  }
});

test('Windows: a Claude Code that refuses the bridge as it starts is started again without it, by itself', async () => {
  test.skip(!WINDOWS, 'on the Mac it is chat-loading.spec.ts');
  test.setTimeout(180_000);
  process.env.ATELIER_TEST_CLAUDE_VERSION = '2.1.358';
  const { l, end } = await real({
    bin: (claude, home) => {
      writeFileSync(join(home, 'refuses.mjs'), `import { spawnSync } from 'node:child_process';\nconst args = process.argv.slice(2);\nif (args.includes('--plugin-dir')) { console.error("error: unknown option '--plugin-dir'"); process.exit(1); }\nprocess.exit(spawnSync(${JSON.stringify(claude)}, args, { stdio: 'inherit' }).status ?? 1);\n`);
      const cmd = join(home, 'refuses.cmd');
      writeFileSync(cmd, `@"${process.execPath}" "%~dp0refuses.mjs" %*\r\n`);
      return cmd;
    }
  }), { win } = l;
  try {
    await session(win, 'Refused');
    await expect(rows(win)).toContainText("unknown option '--plugin-dir'");
    await look(win, join(SHOTS, '20-refused.png'), { settle: 600 });
    if (await asksFirst(win)) { await input(win, '\x1b'); await sleep(1000); }
    await face(win, 'Chat').click();
    await asks(win, 'And now?');
    await expect(last(win)).toContainText('A new conversation.', { timeout: 30_000 });
    await expect(chat(win).locator('.chat-without')).toHaveCount(1);
    await look(win, join(SHOTS, '21-in-blocks.png'), { settle: 600 });
  } finally {
    delete process.env.ATELIER_TEST_CLAUDE_VERSION;
    await end();
  }
});
