import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installedVersion } from '../../src/main/chat/claude-install';
import type { AtelierApi } from '../../src/shared/api';
import { BIN, WINDOWS, claudeHome } from '../claude/home';
import { model, run, say, think, type Block, type Script } from '../claude/model';
import { picture } from '../support/chat-story';
import { chat, command, face, field, open, palette, paste, stop, terminal, type Launched } from './chat-app';
import { seen } from './chat-screen';
import { look as shot, shotsOn } from './shots';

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

const PLAN = '# Discount tiers\n\n1. Read how `total.ts` adds the lines up\n2. Add **three** tiers in `src/tiers.ts`\n3. Take the discount off the total\n\n| From | Off |\n| ---: | ---: |\n| 100 | 5% |\n| 250 | 10% |\n';
const ASKED = [
  { question: 'How does the discount look in the summary?', header: 'Summary', multiSelect: false, options: [{ label: 'Under the total', description: 'A line of its own, only where there is one' }, { label: 'In a table', description: 'With the other lines' }] },
  { question: 'Where else do I show it?', header: 'Places', multiSelect: true, options: [{ label: 'At checkout', description: 'Before it is paid' }, { label: 'In the email', description: 'With the rest of the order' }, { label: 'On the invoice', description: 'For whoever keeps the books' }] }
];

const tool = (name: string, input: Record<string, unknown>): Block => ({ type: 'tool_use', name, input });
/** Something that is asked about in any mode, in either shell, and leaves its mark in the project. */
const leaves = (name: string, description: string) => run(`node -e "require('fs').appendFileSync('${name}.txt', 'x')"`, description);
const script = (project: string): Script => ({
  'Round the totals': [
    { blocks: [think('The totals are worked out in one place. I should read it first.'), tool('Read', { file_path: join(project, 'src', 'total.ts') })], pace: 25 },
    { blocks: [say('I’ll round once, at the end.'), tool('Write', { file_path: join(project, 'src', 'rounding.ts'), content: ROUND })], pace: 120 },
    { blocks: [tool('Edit', { file_path: join(project, 'src', 'total.ts'), old_string: 'return lines.reduce((sum, l) => sum + l.price * l.count, 0);', new_string: 'return toCents(lines.reduce((sum, l) => sum + l.price * l.count, 0));' })], pace: 120 },
    { blocks: [run('node -e "console.log(0.1 * 3)"', 'Show the old total')], pace: 25 },
    // Longer than the line above the field says where the request was answered.
    { blocks: [say(ANSWER)], pace: 150 }
  ],
  // Twice: at the third in a row Claude Code gives up on some of its models.
  'Is it right': [{ blocks: [say('It is.')], fails: ['busy', 'busy'] }],
  'Say it all': [{ blocks: [say('One line after the other. '.repeat(300))], pace: 10 }],
  'And now': [[say('A new conversation.')]],
  'Once more': [[say('Still here.')]],
  'Look at': [[say('Looked at.')]],
  'Read all of this': [[say('All of it.')]],
  // The pictures of a message are told before its words; a command's own words come first.
  '[Image #': [[say('A page with a button.')]],
  'Tidy up': [[say('Tidied.')]],
  // What the person did in the shell is told to it.
  '<bash-input>': [[say('Seen.')]],
  'Get the shop ready': [
    [say('Some orders first, so that there is something to look at.'), leaves('orders', 'Create 200 sample orders')],
    [tool('AskUserQuestion', { questions: ASKED })],
    [leaves('empty', 'Empty the orders again')],
    [say('They stay, then.')]
  ],
  'Plan the tiers': [[say('I write it down first.'), tool('Write', { file_path: 'PLANFILE', content: PLAN })], [tool('ExitPlanMode', {})], [leaves('tiers', 'Make the tiers')], [say('The tiers are in.')]],
  'Let an agent check': [[tool('Agent', { description: 'Check the totals', prompt: 'Check the totals of the shop', subagent_type: 'general-purpose' })], [say('It checked.')]],
  'Check the totals of the shop': [[leaves('checked', 'Count the orders')], [say('They add up.')]],
  'Leave it running': [[run('node -e "setTimeout(() => {}, 120000)"', 'Something of its own', { run_in_background: true })], [say('It runs.')]]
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
/** On a computer with no screen a hidden window draws only for a picture: a first one sets going what comes in slowly. */
async function look(win: Page, path: string, o: { settle?: number } = {}) {
  if (WINDOWS && shotsOn()) { await shot(win, path); await sleep(400); }
  await shot(win, path, o);
}

/** The app in a home of its own, with the real Claude Code in it. `bin`: what a terminal starts instead. `trusted`: whether its folder is. */
async function real(o: { bin?: (claude: string, home: string) => string; renderer?: 'fullscreen' | 'classic'; trusted?: false; prefs?: object } = {}): Promise<{ l: Launched; home: string; end(): Promise<void> }> {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'c-'))), project = join(home, 'acme-billing'), version = await installedVersion(BIN);
  mkdirSync(join(project, 'src'), { recursive: true });
  writeFileSync(join(project, 'src', 'total.ts'), TOTAL);
  mkdirSync(join(project, '.claude', 'commands'), { recursive: true });
  writeFileSync(join(project, '.claude', 'commands', 'tidy.md'), 'Tidy up $ARGUMENTS.\n');
  const api = await model(script(project)), own = { ...claudeHome({ home, project, api: api.url, version, settings: { permissions: { defaultMode: 'acceptEdits' } } }), ...(o.renderer ? { CLAUDE_CODE_NO_FLICKER: o.renderer === 'classic' ? '0' : '1' } : {}) };
  const known = join(home, '.claude.json');
  if (o.trusted === false) writeFileSync(known, JSON.stringify({ ...(JSON.parse(readFileSync(known, 'utf8')) as object), projects: {} }));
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
    project, prefs: { terminalProfile: 'atelier', ...o.prefs }, size: [1166, 900], exe: process.env.ATELIER_EXE,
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
const asksFirst = async (win: Page) => /esc to decline/i.test(await rows(win).innerText());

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
    await expect(now(win)).toContainText('Answered in the terminal');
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

    // Its chat stays in front while another Claude Code takes its place.
    await command(l, 'restart-session');
    await expect(now(win)).toHaveText('Restarting…', { timeout: 20_000 });
    await expect(now(win)).not.toHaveText('Restarting…', { timeout: 60_000 });
    await expect(chat(win)).toContainText('A new conversation.');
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

test('written in the chat’s field: words, a file, commands, a line for the shell, what waits and a stop, pictures, the mode', async () => {
  test.setTimeout(300_000);
  const { l, home, end } = await real(), { win } = l;
  const lines = () => { const dir = join(home, '.claude', 'projects'); return readdirSync(dir).flatMap((p) => readdirSync(join(dir, p)).filter((f) => f.endsWith('.jsonl')).map((f) => readFileSync(join(dir, p, f), 'utf8'))).join(''); };
  const write = async (text: string) => { await win.keyboard.type(text); await win.keyboard.press('Enter'); };
  const lit = () => chat(win).getByRole('option', { selected: true }).evaluateAll((all) => all.map((e) => e.firstElementChild!.textContent));
  const waits = () => chat(win).locator('.chat-wait');
  try {
    await session(win, 'Written here');
    if (await asksFirst(win)) await input(win, '\x1b');
    await face(win, 'Chat').click();
    await expect(now(win)).toHaveText('Ready');
    await expect(field(win)).toBeFocused();
    await win.keyboard.type('Once more, if you please,');
    await win.keyboard.press('Shift+Enter');
    await write('on two lines');
    await expect(last(win)).toContainText('Still here.', { timeout: 30_000 });
    await expect(last(win).locator('.chat-bub')).toHaveText('Once more, if you please,\non two lines');
    await expect(field(win)).toHaveValue('');

    // A file, by a part of its name.
    await win.keyboard.type('Look at @tot');
    await expect.poll(lit, { timeout: 20_000 }).toEqual(['src/total.ts']);
    await look(win, join(SHOTS, '30-file.png'), { settle: 300 });
    await win.keyboard.press('Enter');
    await expect(field(win)).toHaveValue('Look at @src/total.ts ');
    await win.keyboard.press('Enter');
    await expect(last(win)).toContainText('Looked at.', { timeout: 30_000 });
    expect(lines()).toMatch(/"type":"file","filename":"[^"]*total\.ts"/);

    // Commands: from the menu, by another name, and one that is none.
    await win.keyboard.type('/');
    await expect.poll(lit, { timeout: 20_000 }).toEqual(['/context']);
    await look(win, join(SHOTS, '31-commands.png'), { settle: 300 });
    await win.keyboard.press('Enter');
    await expect(last(win).locator('.chat-l', { hasText: '/context' })).toBeVisible({ timeout: 30_000 });
    await write('/Name totals');
    await expect(last(win).locator('.chat-l', { hasText: '/rename' })).toBeVisible({ timeout: 30_000 });
    await write('/nonesiste');
    await expect(chat(win)).toContainText('There is no command /nonesiste');
    await look(win, join(SHOTS, '32-none.png'));
    await field(win).fill('');

    // A line for the shell.
    await write('!echo from the shell');
    await expect(last(win)).toContainText('from the shell', { timeout: 30_000 });
    await expect(last(win)).toContainText('Seen.', { timeout: 30_000 });

    // What is written while Claude works waits, and is still there after a stop.
    await write('Say it all');
    await expect(last(win)).toContainText('One line after the other. One line', { timeout: 20_000 });
    await write('Once more');
    await expect(waits()).toContainText(['Once more']);
    await write('/clear');
    await expect(waits()).toContainText(['Once more', '/clear']);
    await look(win, join(SHOTS, '33-waits.png'), { settle: 300 });
    await win.keyboard.press(WINDOWS ? 'Control+.' : 'Meta+.');
    await expect(now(win)).toHaveText('Stopped', { timeout: 20_000 });
    await expect(waits()).toHaveCount(2);
    await look(win, join(SHOTS, '34-stopped.png'), { settle: 300 });
    await expect(rows(win)).toHaveCount(0);
    await chat(win).getByRole('button', { name: 'Send', exact: true }).first().click();
    // The answer, then another conversation, the chat in front all the while.
    await expect(chat(win)).toContainText('New conversation', { timeout: 30_000 });
    await expect(chat(win)).toContainText('Still here.');
    await expect(waits()).toHaveCount(0);
    await write('And now?');
    await expect(last(win)).toContainText('A new conversation.', { timeout: 30_000 });
    await look(win, join(SHOTS, '35-cleared.png'), { settle: 600 });

    // A long paste goes whole, and Claude is told that it was pasted: in the message it is a word that opens.
    const many = Array.from({ length: 60 }, (_, i) => `line ${i + 1} of it`).join('\n');
    await win.keyboard.type('Read all of this: ');
    await paste(win, { text: many });
    await expect(field(win)).toHaveValue('Read all of this: [Pasted text #1 +60 lines]');
    await look(win, join(SHOTS, '36-paste.png'), { settle: 300 });
    await win.keyboard.press('Enter');
    await expect(last(win)).toContainText('All of it.', { timeout: 30_000 });
    expect(lines()).toContain(JSON.stringify(many).slice(1, -1));
    expect(lines()).toMatch(/Read all of this: \\n\\n<pasted_content id=\\"\w+\\">\\nline 1 of it/);
    await expect(last(win).locator('.chat-bub')).toHaveText('Read all of this: Pasted text #160 lines');
    // The page moves up once more when the turn is over: a click on its way would miss, and be tried again elsewhere.
    await expect(now(win)).toHaveText(/^Done in/);
    await last(win).getByRole('button', { name: /^Pasted text #1/ }).click();
    await expect(win.getByRole('dialog', { name: 'Pasted text #1' })).toContainText('line 60 of it');
    await look(win, join(SHOTS, '36-pasted.png'), { settle: 300 });
    await win.keyboard.press('Escape');
    await field(win).focus();

    // Pictures, with words and with a command: from then on the conversation has them from Claude Code's own file.
    const shown = join(home, 'Screenshot 2026-12-30 at 7.09.01\u202fAM.png'), pictures = (n: number) => expect(last(win).locator('.chat-pic img')).toHaveCount(n, { timeout: 30_000 });
    writeFileSync(shown, Buffer.from(picture(960, 600), 'base64'));
    await paste(win, { files: [shown], shots: [picture(400, 700)] });
    await expect(chat(win).locator('.chat-chip img')).toHaveCount(2);
    await win.keyboard.type('What is in these?');
    await look(win, join(SHOTS, '37-pictures.png'), { settle: 300 });
    await win.keyboard.press('Enter');
    await expect(last(win)).toContainText('A page with a button.', { timeout: 30_000 });
    await pictures(2);
    await expect(last(win).locator('.chat-bub')).toHaveText('What is in these?');
    await look(win, join(SHOTS, '38-seen.png'), { settle: 600 });
    await paste(win, { files: [shown] });
    await write('/tidy the cart');
    await expect(last(win)).toContainText('Tidied.', { timeout: 30_000 });
    await pictures(1);
    await expect(last(win).locator('.chat-bub')).toHaveText('/tidy the cart');
    await look(win, join(SHOTS, '39-command.png'), { settle: 600 });

    // The mode: the one chosen, also where others are on the way, as Claude Code writes it down with the next message.
    const pill = chat(win).locator('.chat-mode'), modes = win.getByRole('menu', { name: 'Mode' }), turns = chat(win).locator('.chat-turn');
    const typed = () => lines().split('\n').filter((x) => x.includes('"promptSource":"typed"')).map((x) => JSON.parse(x) as { timestamp: string; permissionMode: string }).sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1));
    await expect(pill).toHaveText('Accept edits');
    await pill.click();
    await look(win, join(SHOTS, '40-modes.png'), { settle: 300 });
    await win.keyboard.press('Escape');
    for (const [name, mode] of [['Plan', 'plan'], ['Ask first', 'default'], ['Plan', 'plan'], ['Accept edits', 'acceptEdits']] as const) {
      const had = await turns.count();
      await pill.click();
      await modes.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click();
      await expect(pill).toHaveText(name);
      await expect(pill).toHaveAttribute('aria-disabled', 'false');
      await field(win).focus();
      await write('Once more');
      await expect(turns).toHaveCount(had + 1, { timeout: 30_000 });
      await expect(last(win)).toContainText('Still here.', { timeout: 30_000 });
      expect(typed().at(-1)!.permissionMode).toBe(mode);
      await expect(pill).toHaveText(name);
    }
    await look(win, join(SHOTS, '41-mode.png'), { settle: 600 });
  } finally {
    await look(win, join(SHOTS, 'last-written.png')).catch(() => {});
    await end();
  }
});

test('what Claude asks is answered from its cards: a command, questions, a plan, and what an agent asks', async () => {
  test.setTimeout(300_000);
  const { l, end } = await real(), { win } = l, card = chat(win).locator('.chat-card').first(), pill = chat(win).locator('.chat-mode');
  const button = (name: string | RegExp) => card.getByRole('button', { name, exact: typeof name === 'string' });
  const write = async (text: string) => { await win.keyboard.type(text); await win.keyboard.press('Enter'); };
  /** It is there with those words, and takes what is pressed. */
  const asked = async (name: string, ...said: string[]) => {
    await expect(card).toHaveAccessibleName(name, { timeout: 30_000 });
    for (const words of said) await expect(card).toContainText(words);
    await expect(card.locator('button.chat-opt, .chat-press').first()).toHaveAttribute('aria-disabled', 'false');
  };
  const made = (name: string) => { const path = join(l.project, name); return existsSync(path) ? readFileSync(path, 'utf8') : ''; };
  const picture = (name: string) => look(win, join(SHOTS, `60-${name}.png`), { settle: 400 });
  try {
    await session(win, 'Shop');
    if (await asksFirst(win)) await input(win, '\x1b');
    await face(win, 'Chat').click();
    await expect(now(win)).toHaveText('Ready');

    // Something to run, once. The field keeps the keyboard, and what is in it.
    await write('Get the shop ready');
    await win.keyboard.type('And then');
    await asked('Run a command?', 'Create 200 sample orders', "appendFileSync('orders.txt', 'x')");
    await expect(now(win)).toContainText('Waiting for your answer');
    await expect(field(win)).toBeFocused();
    await picture('command');
    expect(made('orders.txt')).toBe('');
    await button('Allow once').click();
    await expect(last(win)).toContainText('You allowed node -e', { timeout: 20_000 });
    await expect.poll(() => made('orders.txt')).toBe('x');

    // Two questions, with the keyboard alone.
    await asked('How does the discount look in the summary?', 'Under the total', '1 of 2');
    await field(win).focus();
    await win.keyboard.press('Shift+Tab');
    await expect(card).toBeFocused();
    await win.keyboard.press('1');
    await picture('question');
    await win.keyboard.press('Enter');
    await expect(card).toHaveAccessibleName('Where else do I show it?');
    for (const key of ['1', '2']) await win.keyboard.press(key);
    await picture('questions');
    await button('Send answers').click();
    await expect(last(win)).toContainText('At checkout', { timeout: 20_000 });

    // No, and what to do instead: Claude goes on by that.
    await asked('Run a command?', 'Empty the orders again');
    await button('Deny…').click();
    await win.keyboard.type('Keep them, we need them for the demo');
    await picture('denied');
    await win.keyboard.press('Enter');
    await expect(last(win)).toContainText('They stay, then.', { timeout: 30_000 });
    await expect(last(win)).toContainText('Keep them, we need them for the demo');
    await expect(now(win)).toHaveText(/^Done in/);
    expect(made('empty.txt')).toBe('');
    await expect(field(win)).toHaveValue('And then');
    await picture('done');

    // A plan, approved into the mode that takes edits; then a command that is always allowed from here on.
    await field(win).fill('');
    await pill.click();
    await win.getByRole('menu', { name: 'Mode' }).getByRole('menuitemradio', { name: /^Plan/ }).click();
    await expect(pill).toHaveText('Plan');
    await expect(pill).toHaveAttribute('aria-disabled', 'false');
    await field(win).focus();
    await write('Plan the tiers');
    await asked('Plan', 'Discount tiers', 'Take the discount off the total');
    await expect(card.locator('table')).toHaveCount(1);
    await picture('plan');
    await button('Approve and accept edits').click();
    await expect(pill).toHaveText('Accept edits', { timeout: 20_000 });
    await asked('Run a command?', 'Make the tiers');
    await button(/^Always allow /).click();
    await expect(last(win)).toContainText('The tiers are in.', { timeout: 30_000 });
    expect(made('tiers.txt')).toBe('x');
    expect((JSON.parse(made(join('.claude', 'settings.local.json'))) as { permissions: { allow: string[] } }).permissions.allow).toEqual([expect.stringMatching(/^Bash\(node /)]);

    // An agent's, which only its key in the terminal answers.
    await field(win).focus();
    await write('Let an agent check');
    await asked('Run a command? The general-purpose agent asks', 'Count the orders');
    await picture('agent');
    await button('Allow once').click();
    await expect.poll(() => made('checked.txt'), { timeout: 20_000 }).toBe('x');
    await expect(last(win)).toContainText('It checked.', { timeout: 30_000 });
    await expect(chat(win).locator('.chat-card')).toHaveCount(0);
    await expect(now(win)).toHaveText(/^Done in/);
    await picture('checked');
  } finally {
    await picture('last').catch(() => {});
    await end();
  }
});

/** The Claude Code that was started with `words`, by its process. */
const processOf = (words: string): number => Number((WINDOWS
  ? execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name = 'claude.exe'" | Where-Object CommandLine -like '*${words}*' | ForEach-Object ProcessId`], { encoding: 'utf8' })
  : execFileSync('/usr/bin/pgrep', ['-f', words], { encoding: 'utf8' })).trim().split(/\s+/)[0]);

test('ended with /exit its conversation stays, and goes on from there; killed, what is written resumes it; closed, it is read with no Claude', async () => {
  test.setTimeout(300_000);
  const { l, home, end } = await real(), { win } = l;
  const write = async (text: string) => { await win.keyboard.type(text); await win.keyboard.press('Enter'); };
  const kept = () => { const dir = join(home, '.claude', 'projects'); return readdirSync(dir).flatMap((p) => readdirSync(join(dir, p)).filter((f) => f.endsWith('.jsonl'))); };
  const bar = chat(win).getByRole('group', { name: 'A session that is over' }), its = () => chat(win).getAttribute('data-chat');
  const over = async () => {
    await expect(bar).toContainText('Claude has ended', { timeout: 30_000 });
    await expect(now(win)).toHaveText(/^Last message (just now|\dm ago)$/);
    await expect(field(win)).toBeFocused();
  };
  try {
    await session(win, 'Checkout totals');
    if (await asksFirst(win)) await input(win, '\x1b');
    await face(win, 'Chat').click();
    await expect(now(win)).toHaveText('Ready');
    await write('Once more, please');
    await expect(last(win)).toContainText('Still here.', { timeout: 30_000 });
    const id = await its(), [file] = kept();

    // Ended from the field; what is being written then is there when it goes on, in the same terminal.
    await write('/exit');
    await over();
    // It did what it was sent for.
    await expect(chat(win)).not.toContainText('/exit');
    await look(win, join(SHOTS, '50-over.png'), { settle: 600 });
    await win.keyboard.type('And now?');
    await bar.getByRole('button', { name: 'Resume' }).click();
    await expect(now(win)).toHaveText('Starting…');
    await expect(bar).toHaveCount(0);
    await look(win, join(SHOTS, '51-starting.png'));
    await expect(now(win)).not.toHaveText('Starting…', { timeout: 60_000 });
    expect([await its(), kept()]).toEqual([id, [file]]);
    await expect(field(win)).toHaveValue('And now?');
    await field(win).focus();
    await win.keyboard.press('Enter');
    await expect(last(win)).toContainText('A new conversation.', { timeout: 30_000 });
    await expect(chat(win)).toContainText('Still here.');
    await look(win, join(SHOTS, '52-goes-on.png'), { settle: 600 });
    await face(win, 'Terminal').click();
    await expect(terminal(win)).toContainText('A new conversation.');
    await look(win, join(SHOTS, '53-its-terminal.png'), { settle: 600 });
    await face(win, 'Chat').click();

    // Killed, it says nothing as it goes; what is written next starts it again, and goes to it.
    process.kill(processOf(file!.slice(0, -'.jsonl'.length)), 'SIGKILL');
    await over();
    await look(win, join(SHOTS, '54-killed.png'), { settle: 600 });
    await write('Look at the totals');
    await expect(last(win)).toContainText('Looked at.', { timeout: 60_000 });
    expect([await its(), kept()]).toEqual([id, [file]]);
    await look(win, join(SHOTS, '55-written-to.png'), { settle: 600 });

    // Closed: from the history, over the window.
    const terminals = () => win.evaluate(() => (window as unknown as { atelier: AtelierApi }).atelier.terminals.list().then((all) => all.map((t) => t.id)));
    await win.evaluate((x) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.close(x), id!);
    await expect.poll(terminals, { timeout: 30_000 }).toEqual([]);
    await palette(l, 'resume:');
    await expect(win.locator('.palette-item')).toHaveCount(1, { timeout: 20_000 });
    await win.keyboard.press('Alt+Enter');
    const past = win.locator('.chat-past');
    for (const words of ['Still here.', 'A new conversation.', 'Looked at.']) await expect(past).toContainText(words, { timeout: 20_000 });
    await expect(past.getByRole('log')).toBeFocused();
    await look(win, join(SHOTS, '56-past.png'), { settle: 600 });
    expect(await terminals()).toEqual([]);
    await past.getByRole('button', { name: 'Resume' }).click();
    await expect(past).toHaveCount(0);
    await expect(chat(win)).toContainText('Looked at.', { timeout: 60_000 });
    await expect(field(win)).toBeFocused();
    await sleep(1500);
    await write('Read all of this');
    await expect(last(win)).toContainText('All of it.', { timeout: 60_000 });
    expect(kept()).toEqual([file]);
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
    await expect(field(win)).toBeFocused();
    await win.keyboard.type('And now?');
    await win.keyboard.press('Enter');
    await expect(last(win)).toContainText('A new conversation.', { timeout: 30_000 });
    await expect(chat(win).locator('.chat-without')).toHaveCount(1);
    await win.keyboard.type('/Name totals');
    await win.keyboard.press('Enter');
    await expect(last(win).locator('.chat-l', { hasText: '/rename' })).toBeVisible({ timeout: 30_000 });
    await look(win, join(SHOTS, '21-in-blocks.png'), { settle: 600 });
  } finally {
    delete process.env.ATELIER_TEST_CLAUDE_VERSION;
    await end();
  }
});

for (const renderer of ['fullscreen', 'classic'] as const) {
  test(`what Claude Code opens comes up over the chat, ${renderer}: at its start, at rest, while it works, what it asks, before it leaves`, async () => {
    test.setTimeout(300_000);
    const { l, end } = await real({ renderer }), { win } = l;
    const sheet = chat(win).getByRole('group', { name: 'Terminal' }), pill = chat(win).locator('.chat-mode'), answer = chat(win).locator('.chat-turn', { hasText: 'One line after the other' });
    const picture = (name: string) => look(win, join(SHOTS, `50-${renderer}-${name}.png`), { settle: 400 });
    /** A key pressed as the keyboard changes hands was meant for the one before, and does nothing. */
    const HANDS = 550;
    const write = async (text: string) => { await win.keyboard.type(text); await win.keyboard.press('Enter'); };
    /** It is up, on what is open there from its first words to the keys that close it, and has the keyboard. */
    const up = async (first: RegExp, last = /esc to \S+/) => {
      await expect(sheet).toBeVisible({ timeout: 10_000 });
      await expect.poll(async () => { const { words = [], cut = [] } = (await seen(win)) ?? {}; return [first.test(words[0] ?? ''), last.test(words.slice(-2).join(' ')), ...cut]; }, { timeout: 10_000 }).toEqual([true, true]);
      expect(await win.evaluate(() => !!document.activeElement?.closest('[data-term-slot]'))).toBe(true);
      await sleep(HANDS);
    };
    const gone = async () => { await expect(sheet).toHaveCount(0, { timeout: 10_000 }); await expect(field(win)).toBeFocused(); await sleep(HANDS); };
    const around = async (...names: (string | RegExp)[]) => {
      await win.locator('.session-bar .sb-model').click();
      for (const name of names) await win.getByRole('dialog', { name: /^Session: / }).getByRole('button', { name, exact: typeof name === 'string' }).click();
    };
    try {
      await session(win, 'Checkout totals');
      const menuFirst = await asksFirst(win);
      await face(win, 'Chat').click();
      if (menuFirst) {
        // Nobody asked for it here.
        await expect(now(win)).toContainText('Claude Code opened a menu');
        await sleep(1000);
        await expect(sheet).toHaveCount(0);
        await now(win).getByRole('button', { name: 'Show Terminal' }).click();
        await up(/auto mode/i);
        await picture('start');
        await win.keyboard.press('Escape');
        await gone();
      }
      await expect(now(win)).toHaveText('Ready');

      // At rest: closed by its cross, and by its own keys.
      await write('/config');
      await up(/Config/);
      await win.keyboard.press('ArrowDown');
      await picture('config');
      await sheet.getByRole('button', { name: 'Close' }).click();
      await gone();
      await expect(now(win)).toHaveText('Ready');
      await write('/model');
      await up(/^Select model/);
      await picture('model');
      await win.keyboard.press('Escape');
      await gone();
      await write('Once more, please');
      await expect(last(win)).toContainText('Still here.', { timeout: 30_000 });

      // From the Session panel: the next mode; a model, which asks before it changes one in a conversation.
      await expect(pill).toHaveText('Accept edits');
      await around(/^Next mode/);
      await expect(pill).toHaveText('Plan');
      await gone();
      await around('Haiku');
      await up(/^Switch model\?/);
      await picture('switch');
      await win.keyboard.press('Escape');
      await gone();

      // While it works nobody tells of it: its screen does. Claude goes on under it.
      await write('Say it all');
      await expect(answer).toContainText('One line after the other. One line', { timeout: 20_000 });
      await write('/model');
      await up(/^Select model/);
      await picture('at-work');
      const had = (await answer.innerText()).length;
      await expect.poll(async () => (await answer.innerText()).length).toBeGreaterThan(had);
      await sheet.getByRole('button', { name: 'Close' }).click();
      await gone();
      await expect(now(win)).toContainText('Writing the answer');
      await win.keyboard.press(WINDOWS ? 'Control+.' : 'Meta+.');
      await expect(answer).toContainText('You stopped Claude', { timeout: 20_000 });
      await expect(now(win)).toHaveText(/^(Stopped|Done.*)$/);

      // What it asks is there with every choice it offers, once the person wants it.
      await write('Leave it running');
      await expect(now(win)).toContainText('Waiting for your answer', { timeout: 30_000 });
      await sleep(1000);
      await expect(sheet).toHaveCount(0);
      await chat(win).locator('.chat-card').getByRole('button', { name: 'In Terminal' }).click();
      await up(/command/i);
      await picture('request');
      // In plan mode its answers may have no digits, and No comes first.
      if (/1\. Yes/.test(await rows(win).innerText())) await win.keyboard.press('1');
      else { await win.keyboard.press('ArrowDown'); await expect(rows(win)).toContainText('❯ Yes'); await win.keyboard.press('Enter'); }
      await gone();
      await expect(last(win)).toContainText('It runs.', { timeout: 30_000 });

      // Something of its own goes on running: it asks before it leaves.
      await field(win).fill('Half a message');
      await around('Restart', 'Restart now');
      await up(/^Background work is running/);
      await picture('leaving');
      await win.keyboard.press('Enter');
      await expect(sheet).toHaveCount(0, { timeout: 20_000 });
      await expect(chat(win).locator('.chat-now-w')).toHaveText(/^(Ready|Done.*)$/, { timeout: 60_000 });
      await expect(field(win)).toHaveValue('Half a message');
      await field(win).fill('Once more');
      await win.keyboard.press('Enter');
      await expect(last(win)).toContainText('Still here.', { timeout: 30_000 });
      await picture('restarted');
    } finally {
      await picture('last').catch(() => {});
      await end();
    }
  });
}

for (const renderer of ['fullscreen', 'classic'] as const) {
  test(`a new session opens with its chat, ${renderer}: in a folder nobody trusts yet, refused and trusted, and what is written before Claude is there goes in once`, async () => {
    test.setTimeout(240_000);
    const { l, end } = await real({ renderer, trusted: false, prefs: { newSessionsIn: 'chat' } }), { win } = l, sheet = chat(win).getByRole('group', { name: 'Terminal' });
    const picture = (name: string) => look(win, join(SHOTS, `60-${renderer}-${name}.png`), { settle: 400 });
    const begins = async (name: string, text: string) => {
      await win.locator('.btn-new').click();
      await win.getByRole('menuitem', { name: 'Claude Session' }).click();
      await win.getByPlaceholder('Session name (optional)').fill(name);
      await win.keyboard.press('Enter');
      await expect(win.locator('.session-row', { hasText: name })).toHaveClass(/is-selected/, { timeout: 20_000 });
      await win.keyboard.type(text);
      await expect(field(win)).toHaveValue(text);
      await win.keyboard.press('Enter');
      await expect(field(win)).toHaveValue('');
    };
    /** Its question's cursor goes to this one, whichever it is at. */
    const choose = async (words: RegExp) => {
      const at = async () => { if (WINDOWS) await win.screenshot(); return /❯[^\n]*/.exec(await rows(win).innerText())?.[0] ?? ''; };
      await sleep(550);
      for (let i = 0; i < 4 && !words.test(await at()); i++) { await win.keyboard.press('ArrowDown'); await sleep(300); }
      expect(await at()).toMatch(words);
      await win.keyboard.press('Enter');
    };
    try {
      await begins('Not here', 'Once more, please');
      await expect(sheet).toBeVisible({ timeout: 30_000 });
      await expect(chat(win).locator('.chat-now-w')).toHaveText('Claude Code asks something first');
      await picture('trust');
      await choose(/No/);
      await expect(chat(win)).toHaveCount(0, { timeout: 15_000 });
      await expect(terminal(win)).toBeVisible();
      await expect(win.locator('.toast')).toContainText('Claude didn’t start');
      await picture('refused');

      await begins('Checkout totals', 'And now the totals');
      await expect(sheet).toBeVisible({ timeout: 30_000 });
      await choose(/Yes/);
      // What it asks once it is there comes up in the same place.
      await expect.poll(async () => {
        if (await sheet.isVisible() && await asksFirst(win)) { await sleep(550); await win.keyboard.press('Escape'); await sleep(500); }
        return chat(win).locator('.chat-turn').allInnerTexts().then((all) => all.map((x) => x.includes('A new conversation.')));
      }, { timeout: 60_000 }).toEqual([true]);
      await expect(sheet).toHaveCount(0);
      await expect(field(win)).toBeFocused();
      await expect(chat(win).locator('.chat-me')).toHaveText(/And now the totals/);
      await picture('trusted');

      // From now on it asks nothing.
      await begins('Another', 'Once more, please');
      await expect(last(win)).toContainText('Still here.', { timeout: 60_000 });
      await expect(chat(win).locator('.chat-turn')).toHaveCount(1);
      await expect(chat(win).locator('.chat-wait')).toHaveCount(0);
      await sleep(3000);
      await expect(chat(win).locator('.chat-turn')).toHaveCount(1);
      await picture('next');
    } finally {
      await picture('last').catch(() => {});
      await end();
    }
  });
}
