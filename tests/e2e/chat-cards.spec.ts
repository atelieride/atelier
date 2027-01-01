import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { AtelierApi } from '../../src/shared/api';
import type { AnsweredIn, Ask, Offer, Replied, Unwaited } from '../../src/shared/chat/asks';
import { askedOf, toolWhat, WHOLE } from '../../src/shared/chat/tool';
import { ESC } from '../support/chat-box';
import { picture, shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, command, face, field, launch, say, stop, terminal, type Launched } from './chat-app';
import { talking, type Talk } from './chat-talk';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// What Claude asks before it goes on, in a card over the field: all of what is allowed is there to be read, only what was
// meant for the card answers it, and an answer reaches its own request or nothing.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts answers what is asked');

type Permission = Extract<Ask, { k: 'permission' }>;
const dock = (win: Page) => chat(win).locator('.chat-dock');
const cards = (win: Page) => dock(win).locator('.chat-card');
const card = (win: Page) => cards(win).first();
const button = (win: Page, name: string | RegExp) => card(win).getByRole('button', { name, exact: typeof name === 'string' });
const box = (win: Page) => card(win).getByRole('group', { name: 'What is allowed' });
const words = (win: Page) => card(win).getByRole('textbox', { name: /^What (Claude|the agent) should do instead$/ });
const line = (win: Page) => dock(win).locator('.chat-now');
/** The terminal, over the chat. */
const sheet = (win: Page) => chat(win).getByRole('group', { name: 'Terminal' });
/** The page's clock is one the test has a hand in. It begins anew: what the page did before is of another time. */
const clocked = (win: Page) => win.clock.install();
/** What has changed is laid out, and who watches its sizes knows: that takes frames of the screen, whatever the page's clock says. */
const laidOut = (win: Page) => win.evaluate(async () => { for (let i = 0; i < 2; i++) await new Promise<void>((done) => new ResizeObserver((_, o) => { o.disconnect(); done(); }).observe(document.body)); });
/** So much time goes by on the page, at once. What waits for the next frame comes first. */
async function passes(win: Page, ms: number): Promise<void> {
  await laidOut(win);
  for (const part of [20, ms - 20]) { await win.clock.runFor(part); await laidOut(win); }
}
/** None does while this is done, but what passes in it: a card that comes meanwhile was there for no longer than that. */
async function still(win: Page, does: () => Promise<void>): Promise<void> {
  await win.clock.pauseAt(await win.evaluate(() => Date.now()) + 1000);
  try { await does(); } finally { await win.clock.resume(); }
}
/** The keyboard has changed hands for long enough: what is pressed is for who has it now. */
const settled = (win: Page) => passes(win, 550);
/** What was last read out. */
const told = (win: Page) => chat(win).locator('[aria-live="polite"] > :last-child');
const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);
/** A card takes nothing for a moment after it is there: this is after that. */
const heard = async (win: Page) => { await expect(card(win).locator('button.chat-opt, .chat-press').first()).toHaveAttribute('aria-disabled', 'false'); };
const focused = (win: Page) => win.evaluate(() => { const e = document.activeElement!; return e.closest('.chat-card') ? 'card' : e.closest('.chat-field') ? 'field' : e.closest('.chat-scroll, .chat-turn') ? 'page' : e.className || e.tagName; });

/** A request to do something, the `n`th. */
const asks = (n: number, tool: string, input: Record<string, unknown>, o: Partial<Permission> = {}): Permission => ({ k: 'permission', n, at: 0, who: null, by: 'line', tool, what: toolWhat(tool, input, WHOLE), why: null, offers: [], ...o });
const SEED = { command: 'npm run seed -- --orders 200' }, SEEDS: Offer = { words: 'npm run seed', kept: 'local' };
const seed = (n = 1, o: Partial<Permission> = {}) => asks(n, 'Bash', SEED, { why: 'Create 200 sample orders', offers: [SEEDS], ...o });
const question = (n: number, questions: object[], o: Partial<Ask> = {}): Ask => ({ n, at: 0, who: null, by: 'line', k: 'question', questions: askedOf(questions), ...o }) as Ask;
const plan = (n: number, md: string, o: object = {}): Ask => ({ n, at: 0, who: null, by: 'line', k: 'plan', md, auto: false, ...o });
const LINE = {
  question: 'How does the discount look in the summary?', header: 'Summary', multiSelect: false,
  options: [
    { label: 'Under the total', description: 'A line of its own, only where there is one', preview: 'Subtotal     120.00\nDiscount 5%   -6.00\n-------------------\nTotal        114.00' },
    { label: 'In a table', description: 'With the other lines', preview: "```ts\nconst rows = [\n  ['Subtotal', sum],\n  ['Discount', off]\n];\n```" },
    { label: 'Not at all', description: 'Only the new total' }
  ]
};

/**
 * What Claude asks, told to the window as main tells it and in its place: what main itself makes of that wait isn't heard.
 * What the window answers is kept, and `replies` is what comes of it.
 */
class Main {
  private told = 0;
  private constructor(private readonly l: Launched, readonly id: string) {}
  static async of(l: Launched): Promise<Main> {
    await l.app.evaluate(({ BrowserWindow, ipcMain }) => {
      type Its = { asks: unknown[] };
      const g = globalThis as unknown as Its & { given: unknown[]; replies: unknown[]; wait: number; tells(e: Its): void };
      const page = BrowserWindow.getAllWindows()[0]!.webContents, send = page.send.bind(page);
      Object.assign(g, { asks: [], given: [], replies: [], wait: 0, tells: (e: Its) => { g.asks = e.asks; send('ev:chat', e); } });
      page.send = (channel: string, ...all: unknown[]) => {
        const e = all[0] as { e: string; view: object };
        if (channel !== 'ev:chat' || e.e !== 'asks') send(channel, ...(channel === 'ev:chat' && e.e === 'view' ? [{ ...e, view: { ...e.view, asks: g.asks } }] : all));
      };
      const opens = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => Promise<object | null>> })._invokeHandlers.get('chat:open')!;
      ipcMain.removeHandler('chat:open');
      ipcMain.handle('chat:open', async (...a: unknown[]) => { const view = await opens(...a); return view && { ...view, asks: g.asks }; });
      ipcMain.removeHandler('chat:answer');
      ipcMain.handle('chat:answer', async (_e, a) => {
        g.given.push(a);
        const reply = g.replies.length > 0 ? g.replies.shift() : { ok: true };
        await new Promise((r) => setTimeout(r, g.wait));
        return reply;
      });
    });
    return new Main(l, (await chat(l.win).getAttribute('data-chat'))!);
  }
  /** These are open now, and the one that has just gone was answered there. */
  async tells(all: Ask[], was?: { n: number; in: AnsweredIn }): Promise<void> {
    const { key, seq } = (await this.l.win.evaluate((id) => (window as unknown as { atelier: AtelierApi }).atelier.chat.open(id), this.id))!;
    await this.l.app.evaluate((_, e) => { (globalThis as unknown as { tells(e: object): void }).tells(e); }, { terminalId: this.id, e: 'asks', key, seq: seq + ++this.told / 1000, asks: all, ...(was ? { was } : {}) });
  }
  /** What the next answers come to; `wait`: after how long. */
  replies(replies: (Replied | null)[], wait = 0): Promise<void> { return this.l.app.evaluate((_, o) => { Object.assign(globalThis, o); }, { replies, wait }); }
  /** What comes of calling off the wait at a limit, the next times, in place of what the terminal would say. */
  unwaits(replies: Unwaited[]): Promise<void> {
    return this.l.app.evaluate(({ ipcMain }, all) => {
      const g = globalThis as unknown as { given: unknown[] };
      ipcMain.removeHandler('chat:unwait');
      ipcMain.handle('chat:unwait', (_e, a) => { g.given.push(a); return all.shift() ?? null; });
    }, replies);
  }
  /** What was answered since the last look, with all that the window did by now. */
  async given(): Promise<unknown[]> {
    await this.l.win.evaluate((id) => (window as unknown as { atelier: AtelierApi }).atelier.chat.open(id), this.id);
    return this.l.app.evaluate(() => { const g = globalThis as unknown as { given: unknown[] }, all = g.given; g.given = []; return all; });
  }
}

/** A conversation where Claude wants to do something, which waits for the person. */
async function waiting(l: Launched, tool = 'Bash', input: Record<string, unknown> = { ...SEED, description: 'Create 200 sample orders' }): Promise<{ t: Talk; main: Main }> {
  writeShop(l.project);
  const t = await talking(l, 'Tiered discount', shop), main = await Main.of(l);
  await t.asks('Try the tiers on orders of every size, in the local database.');
  t.text('To try the tiers I need orders of different sizes: ', 'I create 200 of them in the local database.').said('To try the tiers I need orders of different sizes: I create 200 of them in the local database.').calls(tool, input);
  t.box.opens('permission prompt');
  await say(l.win, 'ev:permission');
  await expect.poll(() => t.box.over).toBe(true);
  return { t, main };
}

test('a request to run something is a card over the field: what, why, all of it, and what may be answered', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l);
    await field(win).fill('Then check the totals');
    await main.tells([seed()]);
    await expect(card(win)).toBeVisible();
    await expect(card(win)).toHaveAccessibleName('Run a command?');
    await expect(card(win)).toHaveAccessibleDescription('1 2 3 when this card is focused');
    await expect(line(win)).toContainText('Waiting for your answer');
    await expect(line(win).getByRole('button')).toHaveText(['Stop']);
    await expect(card(win).locator('.chat-card-why')).toHaveText('Claude: Create 200 sample orders');
    await expect(box(win)).toHaveText('npm run seed -- --orders 200');
    await expect(card(win).locator('.chat-press')).toHaveText(['Allow once', 'Always allow npm run seed in this project', 'Deny…', 'In Terminal']);
    // It is in the card, and nowhere else; the field, its words and the keyboard are as they were.
    await expect(chat(win).locator('.chat-turn').last().locator('.chat-live')).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('Then check the totals');
    await expect(told(win)).toHaveText('Run a command?');
    await heard(win);
    await look(win, `${SHOTS}/card.png`, { settle: 300 });
    await button(win, 'Allow once').click();
    expect(await main.given()).toEqual([{ terminalId: main.id, n: 1, answer: { a: 'once' } }]);
    await main.tells([], { n: 1, in: 'chat' });
    await expect(cards(win)).toHaveCount(0);
    await expect(field(win)).toHaveValue('Then check the totals');
  } finally {
    await stop(l);
  }
});

test('an answer goes to its own request, on the line it came by, and nothing else is ever said there', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { keyboard } = win, rule = { type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: 'npm run seed' }] };
    writeShop(l.project);
    const t = await talking(l, 'Tiered discount', shop);
    await t.asks('Try the tiers on orders of every size, in the local database.');
    /** It is asked, and drawn: what is said for it. */
    const asked = (command: string, more = {}) => {
      t.calls('Bash', { command, ...more });
      return t.asksFor({ tool_name: 'Bash', tool_input: { command, ...more }, permission_suggestions: [rule] }).then((p) => (p === '' ? null : (JSON.parse(p) as { hookSpecificOutput: { decision: unknown } }).hookSpecificOutput.decision));
    };
    const goesOn = () => { t.box.over = false; t.box.is('busy'); };

    const one = asked(SEED.command, { description: 'Create 200 sample orders', dangerouslyDisableSandbox: true });
    t.box.opens('permission prompt');
    await expect(card(win).locator('.chat-card-why')).toHaveText('Claude: Create 200 sample orders');
    await expect(button(win, 'Always allow npm run seed in this project')).toBeVisible();
    // What else it is given is in sight too.
    await expect(card(win).getByRole('group', { name: 'Also given' })).toHaveText('dangerouslyDisableSandbox: true');
    await expect(field(win)).toHaveAttribute('placeholder', 'Write now, it goes after your answer');
    await heard(win);
    await look(win, `${SHOTS}/card-more.png`, { settle: 300 });
    await keyboard.press('Shift+Tab');
    await keyboard.press('2');
    expect(await one).toEqual({ behavior: 'allow', updatedPermissions: [rule] });
    await expect(cards(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    goesOn();
    t.got('200 orders', { stdout: '200 orders', stderr: '', interrupted: false });

    // Two at once: one card after the other, in the order of the calls.
    const [two, three] = [asked('npm test'), asked('npm run lint')];
    t.box.opens('permission prompt');
    await expect(card(win)).toHaveAccessibleName('Run a command? 1 of 2');
    await expect(box(win)).toHaveText('npm test');
    await heard(win);
    await button(win, 'Allow once').click();
    expect(await two).toEqual({ behavior: 'allow' });
    await expect(box(win)).toHaveText('npm run lint');
    await expect(card(win)).toHaveAccessibleName('Run a command?');
    await heard(win);
    await button(win, 'Deny…').click();
    await keyboard.type('Not now');
    await keyboard.press('Enter');
    expect(await three).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/the user said:\nNot now$/) });
    goesOn();
    t.got('Passed', { stdout: 'Passed', stderr: '', interrupted: false }).step();

    // Answered there: its card goes, and nothing was said for it.
    const four = asked('npm run build');
    t.box.opens('permission prompt');
    await expect(box(win)).toHaveText('npm run build');
    goesOn();
    expect(await four).toBe(null);
    await expect(cards(win)).toHaveCount(0);
    await expect(line(win)).toContainText('Answered in the terminal');
    // Claude is stopped: that is nobody's answer.
    const five = asked('npm run deploy');
    t.box.opens('permission prompt');
    await expect(box(win)).toHaveText('npm run deploy');
    await expect.poll(() => t.box.over).toBe(true);
    await line(win).getByRole('button', { name: 'Stop' }).click();
    expect(await five).toBe(null);
    await expect(cards(win)).toHaveCount(0);
    await expect(line(win)).not.toContainText('Answered');
  } finally {
    await stop(l);
  }
});

const ROUND = { question: 'How do I round the discount?', header: 'Rounding', multiSelect: false, options: [{ label: 'To the nearest cent', description: 'As the total does already' }, { label: 'Down', description: 'It is never more than its percentage' }, { label: 'Up', description: 'Always in favor of who buys' }] };
const PLACES = { question: 'Where do I show it?', header: 'Places', multiSelect: true, options: [{ label: 'In the cart', description: '' }, { label: 'At checkout', description: '' }, { label: 'In the order’s email', description: 'It has only the total today' }] };
const PLAN = `# Tiered discount

The discount goes in the total, before VAT. Cart and checkout use the same function already, so both follow.

1. New file \`src/cart/tiers.ts\` with the tiers and \`applyTiers\`.
2. \`src/cart/total.ts\` applies them to the sum of the lines.
3. A “5% off” line in the summary, only where there is one.
4. A test for each tier, and one for 99.99.

## Not in this work

Codes, and offers for a time.`;
const option = (win: Page, name: string | RegExp) => card(win).locator('button.chat-opt').filter({ hasText: name });
const picks = (win: Page) => card(win).locator('button.chat-opt[aria-checked="true"]').evaluateAll((all) => all.map((e) => e.querySelector('span')!.firstChild!.textContent));
const other = (win: Page) => card(win).getByRole('textbox', { name: 'Something else' });
/** Claude is at work on the discount, and its Claude Code there to be asked. */
async function working(l: Launched): Promise<Talk> {
  writeShop(l.project);
  const t = await talking(l, 'Tiered discount', shop);
  await t.asks('Add a tiered discount to the cart.');
  return t;
}
/** Claude asks by its hook, and it is drawn: what is said for it there; null: nobody here answered. */
const asked = (t: Talk, tool: string, input: Record<string, unknown>) => {
  t.calls(tool, input);
  const said = t.asksFor({ tool_name: tool, tool_input: input }).then((p) => (p === '' ? null : (JSON.parse(p) as { hookSpecificOutput: { decision: Record<string, unknown> } }).hookSpecificOutput.decision));
  t.box.opens('permission prompt');
  return said;
};

test('what agents ask is answered from its card too, with the key of its choice in the terminal', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, t = await working(l), who = card(win).locator('.chat-card-who');
    t.sends('a1', 'Run the tests');
    const one = t.agentAsks('a1', 'npm test', 'Run the tests'), two = t.agentAsks('a1', 'rm -rf dist', 'Remove the build');
    await field(win).fill('and the totals');
    await expect(who).toHaveText('The general-purpose agent asks1 of 2');
    await expect(box(win)).toHaveText('npm test');
    await heard(win);
    await button(win, 'Allow once').click();
    expect(await one).toEqual({ n: 1, words: null });
    await expect(box(win)).toHaveText('rm -rf dist');
    await expect(who).toHaveText('The general-purpose agent asks');
    await heard(win);
    await button(win, 'Deny…').click();
    await expect(card(win).getByRole('textbox', { name: 'What the agent should do instead' })).toHaveAttribute('placeholder', 'Tell the agent what to do instead');
    await win.keyboard.type('Keep it');
    await look(win, `${SHOTS}/card-agent.png`, { settle: 300 });
    await win.keyboard.press('Enter');
    expect(await two).toEqual({ n: 4, words: 'Keep it' });
    await expect(cards(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('and the totals');
  } finally {
    await stop(l);
  }
});

test('Claude’s questions have a page each, and what is marked is what is sent', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, t = await working(l), said = asked(t, 'AskUserQuestion', { questions: [ROUND, PLACES] });
    await expect(card(win)).toHaveAccessibleName('How do I round the discount?');
    await expect(card(win)).toHaveAccessibleDescription('1 of 2 The keys 1 to 4 answer when this card is focused');
    await expect(line(win)).toContainText('Claude has 2 questions');
    await expect(told(win)).toHaveText('Claude has 2 questions. How do I round the discount?');
    await expect(card(win).getByRole('radiogroup', { name: ROUND.question }).getByRole('radio')).toHaveText([/^To the nearest centAs the total does already/, /^Down/, /^Up/]);
    await expect(card(win).locator('.chat-press')).toHaveText(['Next', 'Let Claude decide', 'In Terminal']);
    await heard(win);
    // Nothing is picked: there is no going on.
    await expect(button(win, 'Next')).toHaveAttribute('aria-disabled', 'true');
    await button(win, 'Next').click({ force: true });
    await expect(card(win)).toHaveAccessibleName('How do I round the discount?');
    await option(win, 'To the nearest cent').click();
    await option(win, 'Down').click();
    expect(await picks(win)).toEqual(['Down']);
    await look(win, `${SHOTS}/ask.png`, { settle: 300 });
    // Words in its place are the answer instead, until an option is picked again: then they wait there.
    await other(win).click();
    expect(await picks(win)).toEqual(['Down']);
    await win.keyboard.type('Up from 5 euro');
    expect(await picks(win)).toEqual([]);
    await expect(card(win).locator('.chat-opt.is-else')).toHaveClass(/is-on/);
    await option(win, 'Up').click();
    expect(await picks(win)).toEqual(['Up']);
    await expect(card(win).locator('.chat-opt.is-else')).not.toHaveClass(/is-on/);
    await expect(other(win)).toHaveValue('Up from 5 euro');
    // Going back to them is enough.
    await other(win).click();
    await expect(card(win).locator('.chat-opt.is-else')).toHaveClass(/is-on/);
    expect(await picks(win)).toEqual([]);
    await option(win, 'Up').click();
    expect(await picks(win)).toEqual(['Up']);
    const next = (await button(win, 'Next').boundingBox())!;
    await button(win, 'Next').click();
    await expect(card(win)).toHaveAccessibleName('Where do I show it?');
    await expect(card(win).locator('header em')).toHaveText('2 of 2, pick any');
    await expect(told(win)).toHaveText('2 of 2. Where do I show it?');
    await expect(card(win).locator('.chat-press')).toHaveText(['Send answers', 'Back', 'Let Claude decide', 'In Terminal']);
    // The button that goes on is where it was, and does nothing before this one has its answer.
    const send = (await button(win, 'Send answers').boundingBox())!;
    expect([Math.abs(send.x - next.x) < 1, Math.abs(send.y - next.y) < 1]).toEqual([true, true]);
    await expect(button(win, 'Send answers')).toHaveAttribute('aria-disabled', 'true');
    for (const name of ['In the order’s email', 'In the cart', 'At checkout']) await option(win, name).click();
    await option(win, 'At checkout').click();
    expect(await picks(win)).toEqual(['In the cart', 'In the order’s email']);
    await other(win).fill('On the receipt');
    expect(await picks(win)).toEqual(['In the cart', 'In the order’s email']);
    await look(win, `${SHOTS}/ask-2.png`, { settle: 300 });
    // In the terminal and back: the page that was open, with what was picked on it.
    await face(win, 'Terminal').click();
    await expect(chat(win)).toHaveCount(0);
    await face(win, 'Chat').click();
    await expect(card(win)).toHaveAccessibleName('Where do I show it?');
    expect(await picks(win)).toEqual(['In the cart', 'In the order’s email']);
    await expect(other(win)).toHaveValue('On the receipt');
    await heard(win);
    // Back, everything is as it was left.
    await button(win, 'Back').click();
    await expect(card(win)).toHaveAccessibleName('How do I round the discount?');
    expect(await picks(win)).toEqual(['Up']);
    await expect(other(win)).toHaveValue('Up from 5 euro');
    await button(win, 'Next').click();
    expect(await picks(win)).toEqual(['In the cart', 'In the order’s email']);
    await button(win, 'Send answers').click();
    expect(await said).toEqual({ behavior: 'allow', updatedInput: { questions: [ROUND, PLACES], answers: { 'How do I round the discount?': 'Up', 'Where do I show it?': 'In the cart, In the order’s email, On the receipt' } } });
    await expect(cards(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();
  } finally {
    await stop(l);
  }
});

test('questions are answered with the keyboard alone: a figure picks, Enter goes on', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), { keyboard } = win, at = () => win.evaluate(() => { const e = document.activeElement as HTMLElement; return e.closest('.chat-field') ? 'field' : e.getAttribute('aria-label') ?? e.querySelector('span')?.firstChild?.textContent ?? e.innerText; });
    const both = question(1, [ROUND, PLACES]);
    await clocked(win);
    await still(win, async () => {
      await main.tells([both]);
      await expect(card(win)).toBeVisible();
      // On its way before it was there: nothing is picked by it.
      await passes(win, 400);
      await card(win).focus();
      await keyboard.press('1');
      expect(await picks(win)).toEqual([]);
      await passes(win, 200);
      await heard(win);
    });
    await keyboard.press('2');
    expect([await picks(win), await at()]).toEqual([['Down'], 'Next']);
    await keyboard.press('1');
    expect([await picks(win), await at()]).toEqual([['To the nearest cent'], 'Next']);
    await keyboard.press('Enter');
    await expect(card(win)).toHaveAccessibleName('Where do I show it?');
    for (const key of ['1', '3', '1', '2']) await keyboard.press(key);
    expect(await picks(win)).toEqual(['At checkout', 'In the order’s email']);
    // The one after the last is for words: figures are words there, Shift+Enter a new line, and Enter goes on.
    await keyboard.press('4');
    await expect(other(win)).toBeFocused();
    await keyboard.type('On page 2');
    expect(await picks(win)).toEqual(['At checkout', 'In the order’s email']);
    expect(await main.given()).toEqual([]);
    // One that is on its way is what it was: nothing is picked any more.
    await main.replies([{ ok: false, why: 'busy' }], 1500);
    await button(win, 'Send answers').focus();
    await keyboard.press('Enter');
    await keyboard.press('1');
    expect(await picks(win)).toEqual(['At checkout', 'In the order’s email']);
    expect(await main.given()).toHaveLength(1);
    await expect(card(win).getByRole('status')).toContainText('Not answered');
    await main.replies([]);
    await other(win).focus();
    await keyboard.press('Enter');
    await expect.poll(() => main.given()).toEqual([{ terminalId: main.id, n: 1, answer: { a: 'answers', answers: [['To the nearest cent'], ['At checkout', 'In the order’s email', 'On page 2']] } }]);
    await main.tells([], { n: 1, in: 'chat' });
    await expect(field(win)).toBeFocused();

    // Tab stops once at the options of which one is chosen, and the arrows choose; what is written is for the field.
    await main.tells([question(2, [ROUND, PLACES])]);
    await heard(win);
    // With nothing picked and nothing written there is no going on, from there either.
    await other(win).focus();
    await keyboard.press('Enter');
    expect(await card(win).locator('h3').textContent()).toBe('How do I round the discount?');
    await keyboard.press('Escape');
    await keyboard.press('Shift+Tab');
    await keyboard.press('Tab');
    expect(await at()).toBe('To the nearest cent');
    await keyboard.press('ArrowDown');
    expect([await picks(win), await at()]).toEqual([['Down'], 'Down']);
    for (let i = 0; i < 2; i++) await keyboard.press('ArrowDown');
    expect([await picks(win), await at()]).toEqual([['To the nearest cent'], 'To the nearest cent']);
    await keyboard.press('ArrowUp');
    expect(await picks(win)).toEqual(['Up']);
    await keyboard.press('Tab');
    await expect(other(win)).toBeFocused();
    // An Enter there with nothing written goes on with what is picked. On the next page it isn't in a field, so that a figure picks.
    await keyboard.press('Enter');
    await expect(card(win)).toHaveAccessibleName('Where do I show it?');
    expect(await focused(win)).toBe('card');
    await keyboard.press('1');
    expect(await picks(win)).toEqual(['In the cart']);
    // Where any can be picked the arrows move, Space picks, and Enter picks and goes to the button that goes on.
    await option(win, 'In the cart').focus();
    await keyboard.press('ArrowDown');
    expect([await picks(win), await at()]).toEqual([['In the cart'], 'At checkout']);
    await keyboard.press('Space');
    expect([await picks(win), await at()]).toEqual([['In the cart', 'At checkout'], 'At checkout']);
    await keyboard.press('ArrowDown');
    await keyboard.press('Enter');
    expect([(await picks(win)).length, await at()]).toEqual([3, 'Send answers']);
    await keyboard.press('Shift+Tab');
    await keyboard.press('Escape');
    await expect(field(win)).toBeFocused();
    await card(win).focus();
    await keyboard.type('and the totals');
    await expect(field(win)).toHaveValue('and the totals');
    await button(win, 'Let Claude decide').click();
    await expect.poll(() => main.given()).toEqual([{ terminalId: main.id, n: 2, answer: { a: 'decide' } }]);
    await main.tells([question(3, [ROUND])], { n: 2, in: 'chat' });

    // Over elsewhere while its words are being written: they stay, with the caret where it was.
    await heard(win);
    await expect(card(win)).toHaveAccessibleDescription('1 2 3 4 when this card is focused');
    await other(win).click();
    await keyboard.type('Up from 5 euro');
    for (let i = 0; i < 5; i++) await keyboard.press('ArrowLeft');
    await main.tells([], { n: 3, in: 'phone' });
    await expect(card(win)).toHaveAccessibleName('Answered on the phone How do I round the discount?');
    const left = card(win).getByRole('textbox', { name: 'What you wrote' });
    await expect(left).toBeFocused();
    await keyboard.type('0');
    await expect(left).toHaveValue('Up from 50 euro');
    await button(win, 'Put in the field').click();
    await expect(field(win)).toHaveValue('and the totals\nUp from 50 euro');
    await expect(cards(win)).toHaveCount(0);
  } finally {
    await stop(l);
  }
});

test('an option that shows what it would be like is looked at before it is picked', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), seen = card(win).locator('.chat-look-in'), name = card(win).locator('.chat-look > b');
    await main.tells([question(1, [LINE])]);
    await heard(win);
    await expect(name).toHaveText('Preview: Under the total');
    await expect(seen).toHaveText(/Discount +5%/);
    const tall = async () => (await card(win).boundingBox())!.height, height = await tall();
    await option(win, 'In a table').hover();
    await expect(name).toHaveText('Preview: In a table');
    await expect(seen).toContainText("['Discount', off]");
    await expect(seen.locator('.chat-box-l')).toHaveCount(4);
    await option(win, 'Not at all').hover();
    await expect(seen).toHaveText('This one has no preview');
    expect(await tall()).toBe(height);
    // With none under the pointer it is the one that is picked.
    await option(win, 'In a table').click();
    await option(win, 'Not at all').hover();
    await expect(name).toHaveText('Preview: Not at all');
    await field(win).hover();
    await expect(name).toHaveText('Preview: In a table');
    await look(win, `${SHOTS}/ask-look.png`, { settle: 300 });
    // The same request with other options: what was picked was one of those before, and for a moment nothing is.
    await main.tells([question(1, [{ ...LINE, options: LINE.options.map((o, n) => (n === 1 ? { ...o, label: 'In red' } : o)) }])]);
    await expect(option(win, 'In red')).toHaveAttribute('aria-disabled', 'true');
    await option(win, 'In red').click({ force: true });
    expect(await picks(win)).toEqual([]);
    // One that Claude Code only takes in its own dialog is read here, and answered there.
    await main.tells([question(2, [LINE, PLACES], { by: null })]);
    await expect(card(win)).toHaveAccessibleDescription('1 of 2');
    await expect(card(win)).toContainText('This one is answered in the terminal');
    await expect(card(win).locator('.chat-press')).toHaveText(['In Terminal']);
    await expect(card(win).locator('.chat-press')).toHaveAttribute('aria-disabled', 'false');
    await expect(card(win).getByRole('textbox')).toHaveCount(0);
    await option(win, 'Not at all').click({ force: true });
    await card(win).focus();
    for (const key of ['1', '4']) await win.keyboard.press(key);
    expect(await picks(win)).toEqual([]);
    expect(await main.given()).toEqual([]);
  } finally {
    await stop(l);
  }
});

test('a plan is read as a document, and approved with how Claude goes on', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, t = await working(l), { keyboard } = win, text = card(win).getByRole('group', { name: 'The plan' }), change = card(win).getByRole('textbox', { name: 'What to change in the plan' });
    const one = asked(t, 'ExitPlanMode', { plan: PLAN, allowedPrompts: [{ tool: 'Bash', prompt: 'run the cart’s tests' }] });
    await expect(card(win)).toHaveAccessibleName('Plan');
    await expect(line(win)).toContainText('The plan is ready for you');
    await expect(text.getByRole('heading')).toHaveText(['Tiered discount', 'Not in this work']);
    await expect(text.locator('.chat-file')).toHaveCount(2);
    await expect(card(win).getByRole('group', { name: 'Approving it also allows' })).toContainText('run the cart’s tests');
    await expect(card(win).locator('.chat-press')).toHaveText(['Approve and accept edits', 'Approve, ask for each edit', 'Say what to change…', 'In Terminal']);
    await heard(win);
    await look(win, `${SHOTS}/plan.png`, { settle: 300 });
    // To change it takes words: with none there is nothing to send.
    await keyboard.press('Shift+Tab');
    await keyboard.press('3');
    await expect(change).toBeFocused();
    await keyboard.press('Enter');
    await expect(button(win, 'Send')).toHaveAttribute('aria-disabled', 'true');
    await button(win, 'Send').click({ force: true });
    await change.focus();
    await keyboard.type('Tests first');
    await look(win, `${SHOTS}/plan-change.png`, { settle: 300 });
    await keyboard.press('Enter');
    expect(await one).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/Tests first$/) });
    await expect(cards(win)).toHaveCount(0);
    t.box.over = false;
    t.box.is('busy');
    const two = asked(t, 'ExitPlanMode', { plan: PLAN });
    await expect(card(win)).toHaveAccessibleName('Plan');
    await heard(win);
    await button(win, 'Approve, ask for each edit').click();
    expect(await two).toEqual({ behavior: 'allow', updatedInput: { plan: PLAN }, updatedPermissions: [{ type: 'setMode', mode: 'default', destination: 'session' }] });
    // With fewer ways to go on in its dialog, the card has those.
    await expect(cards(win)).toHaveCount(0);
    const main = await Main.of(l);
    await main.tells([plan(9, PLAN, { by: 'screen', auto: true, then: ['default'] })]);
    await expect(card(win).locator('.chat-press')).toHaveText(['Approve, go on in Auto', 'Approve, ask for each edit', 'Say what to change…', 'In Terminal']);
    await heard(win);
    await look(win, `${SHOTS}/plan-fewer.png`, { settle: 300 });
    await keyboard.press('Shift+Tab');
    await keyboard.press('1');
    await expect.poll(() => main.given()).toEqual([{ terminalId: main.id, n: 9, answer: { a: 'plan', then: 'auto' } }]);
  } finally {
    await stop(l);
  }
});

test('a plan that goes on in another mode than the one it was approved into says so; what formatting would hide is there to be read', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { t, main } = await waiting(l), notice = dock(win).locator('.chat-notice');
    // The pill holds the one before for a moment, by the page's clock.
    const goesOnIn = async (mode: string) => { t.tell({ t: 'mode', mode }); await expect.poll(async () => { await passes(win, 50); return dock(win).locator('.chat-mode').getAttribute('data-mode'); }, { intervals: [20] }).toBe(mode); };
    await clocked(win);
    await goesOnIn('plan');
    await main.tells([plan(1, PLAN, { auto: true })]);
    await expect(card(win).locator('.chat-press')).toHaveText(['Approve and accept edits', 'Approve, ask for each edit', 'Approve, go on in Auto', 'Say what to change…', 'In Terminal']);
    await heard(win);
    await button(win, 'Approve, go on in Auto').click();
    await expect.poll(() => main.given()).toEqual([{ terminalId: main.id, n: 1, answer: { a: 'plan', then: 'auto' } }]);
    await goesOnIn('default');
    await main.tells([], { n: 1, in: 'chat' });
    await expect(notice).toHaveText('The mode is Ask first, not Auto: Claude Code went on in that one');
    await look(win, `${SHOTS}/plan-mode.png`, { settle: 300 });
    // It is there after all.
    await goesOnIn('auto');
    await expect(notice).toHaveText('');
    // Into the one that was chosen: nothing to say, though it takes a while to go there; nor when it is changed later.
    await main.tells([plan(2, PLAN)]);
    await heard(win);
    await still(win, async () => {
      await button(win, 'Approve and accept edits').click();
      expect(await main.given()).toEqual([{ terminalId: main.id, n: 2, answer: { a: 'plan', then: 'acceptEdits' } }]);
      await main.tells([], { n: 2, in: 'chat' });
      await expect(cards(win)).toHaveCount(0);
      await passes(win, 800);
      expect(await notice.textContent()).toBe('');
      await goesOnIn('acceptEdits');
      await passes(win, 1500);
      expect(await notice.textContent()).toBe('');
      await goesOnIn('default');
      await passes(win, 300);
      expect(await notice.textContent()).toBe('');
    });

    // A cell that a table has no column for isn't drawn: all of the plan is there as it is written.
    await main.tells([plan(3, '# Tiers\n\n| From | Off |\n|---|---|\n| 100 | 5% | and drop the orders |')]);
    await expect(card(win).getByRole('group', { name: 'The plan' })).toContainText('and drop the orders');
    await expect(card(win)).toContainText('As Claude wrote it');
    // What a document folds is open in one that is approved, and all of a code is there, however long and wide; a picture has its words beside it.
    writeFileSync(join(l.project, 'cart.png'), Buffer.from(picture(64, 48), 'base64'));
    const wide = `const label = '${'one word after the other '.repeat(12)}';`, code = [...Array.from({ length: 40 }, (_, i) => `step(${i + 1});`), wide].join('\n');
    await main.tells([plan(5, `# Tiers\n\n<details><summary>In short</summary>\n\nThe old orders are dropped.\n\n<details><summary>Then</summary>\n\nAnd their totals.\n\n</details>\n</details>\n\n\`\`\`ts\n${code}\n\`\`\`\n\n![The cart, with every order in it](cart.png)`)]);
    const text = card(win).getByRole('group', { name: 'The plan' });
    await expect(text.getByText('The old orders are dropped.')).toBeVisible();
    await expect(text.getByText('And their totals.')).toBeVisible();
    await expect(text.locator('pre')).toContainText('step(40);');
    expect(await text.locator('pre').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThan(2);
    await expect(text.locator('img')).toHaveJSProperty('naturalWidth', 64);
    await expect(text.getByText('The cart, with every order in it')).toBeVisible();
    await expect(card(win)).not.toContainText('As Claude wrote it');
    await text.locator('img').scrollIntoViewIfNeeded();
    await look(win, `${SHOTS}/plan-whole.png`, { settle: 300 });
    await main.tells([plan(4, `${PLAN}\n\n${Array.from({ length: 30 }, (_, i) => `${i + 5}. Step ${i + 5}`).join('\n')}`)]);
    await expect(card(win).locator('.chat-box-more')).toHaveText(/^About \d+ more lines below$/);
    // It is read with the keyboard alone, though there are files to open in it.
    await card(win).focus();
    await win.keyboard.press('Tab');
    await expect(card(win).getByRole('group', { name: 'The plan' })).toBeFocused();
  } finally {
    await stop(l);
  }
});

/** The turn ends there: its account has reached a limit. (The fake's is at 100 % of its 5 hours, which are over in 2.) */
const LIMIT = { ATELIER_FAKE_5H: '100:7200' };
async function limited(l: Launched, t: Talk): Promise<void> {
  t.box.rests();
  t.story.gaveUp('You’ve hit your session limit · resets 3:45pm');
  t.write().tell({ t: 'end', how: 'error', ms: 4000 }, { t: 'state', status: 'idle' });
  await say(l.win, 'ev:limit');
}
/** Below its box Claude Code says that it waits for that to be over, until an Esc there. */
async function waitsThere(t: Talk): Promise<void> {
  const rule = '─'.repeat(40), key = t.box.key.bind(t.box);
  t.box.key = (data) => { key(data); if (data === ESC) void t.draw([rule, '❯ ', rule]); };
  await t.draw([rule, '❯ ', rule, '  ⚠ Usage limit reached · limit resets 3:45pm', '    Continuing automatically at 3:45pm · esc to cancel', '  ⏸ manual mode on']);
}

test('a usage limit stopped Claude: when it resets, and that Claude goes on by itself, until that is turned off', async () => {
  const l = await launch({ size: [1166, 900], box: true, extra: LIMIT });
  try {
    const { win } = l, t = await working(l), main = await Main.of(l), { keyboard } = win, resume = button(win, 'Resume at reset'), LIMITED = 'You’ve reached the 5-hour limit';
    t.text('First I look at how ', 'the total is made.').said('First I look at how the total is made.');
    await limited(l, t);
    await waitsThere(t);
    await expect(card(win)).toHaveAccessibleName(LIMITED);
    const resets = (await card(win).locator('header em').textContent())!, at = resets.replace('resets ', '');
    expect(resets).toMatch(/^resets (tomorrow )?at \d\d:\d\d$/);
    await expect(card(win)).toContainText(`Claude goes on by itself ${at}, from where it stopped.`);
    await expect(line(win)).toContainText('Paused by the 5-hour limit');
    await expect(line(win).locator('time')).toHaveText(`resumes ${at}`);
    await expect(told(win)).toHaveText(`Paused by the 5-hour limit, resumes ${at}`);
    await expect(resume).toHaveAttribute('aria-pressed', 'true');
    await expect(field(win)).toBeFocused();
    await look(win, `${SHOTS}/limit.png`, { settle: 300 });
    // It has no figures, and nothing is turned off from the card itself.
    await heard(win);
    await keyboard.press('Shift+Tab');
    await expect(card(win)).toBeFocused();
    for (const key of ['1', 'Enter', 'Space']) await keyboard.press(key);
    await expect(resume).toHaveAttribute('aria-pressed', 'true');
    expect(t.box.got).not.toContain(ESC);
    // Off, with one Esc in Claude Code's own box: the limit is there all the same. The hooks say nothing of it for a while.
    await keyboard.press('Tab');
    await expect(resume).toBeFocused();
    await keyboard.press('Enter');
    await expect(cards(win)).toHaveCount(0);
    expect(t.box.got.filter((g) => g === ESC)).toEqual([ESC]);
    await expect(field(win)).toBeFocused();
    await expect(line(win)).toContainText('Stopped by the 5-hour limit');
    await expect(line(win).locator('time')).toHaveText(`resets ${at}`);
    await expect(told(win)).toHaveText(`Stopped by the 5-hour limit, resets ${at}`);
    await look(win, `${SHOTS}/limit-off.png`, { settle: 300 });

    // Stopped by it again, that is another wait. Claude goes on, and a key on its way to the card is for nobody.
    await t.asks('Go on with the cart.');
    await expect(line(win)).not.toContainText('limit');
    await limited(l, t);
    await expect(card(win)).toHaveAccessibleName(LIMITED);
    await expect(resume).toHaveAttribute('aria-pressed', 'true');
    // What did nothing leaves it on, and says so.
    await main.unwaits([{ ok: false, why: 'draft' }, { ok: false, why: 'idle' }]);
    await heard(win);
    for (const why of ['Still on: the terminal holds a text that can’t be put aside', 'The terminal doesn’t show that Claude waits: have a look there']) {
      await resume.click();
      await expect(card(win).getByRole('status')).toHaveText(why);
      await expect(resume).toHaveAttribute('aria-pressed', 'true');
      await apart(win, why);
      expect(await main.given()).toEqual([{ terminalId: main.id }]);
    }
    await look(win, `${SHOTS}/limit-still-on.png`, { settle: 300 });
    await field(win).press('Shift+Tab');
    await keyboard.press('Tab');
    await expect(resume).toBeFocused();
    await say(win, 'ev:notify:quota_auto_resume_fired');
    await expect(cards(win)).toHaveCount(0);
    expect(await focused(win)).toBe('page');

    // The reset is there: it goes on in a moment, and there is nothing to turn off any more. The keyboard stays on the card.
    await win.clock.install();
    await t.asks('And the tests.');
    await limited(l, t);
    await expect(card(win)).toHaveAccessibleName(LIMITED);
    await field(win).press('Shift+Tab');
    await keyboard.press('Tab');
    await expect(resume).toBeFocused();
    await win.clock.pauseAt(Date.now() + 2 * 3_600_000 + 60_000);
    // Past midnight what was tomorrow is today.
    await expect(card(win).locator('header em')).toHaveText(resets.replace('resets', 'reset').replace('tomorrow ', ''));
    await expect(card(win)).toContainText('Claude goes on by itself in a moment, from where it stopped.');
    await expect(line(win).locator('time')).toHaveText('resumes in a moment');
    await expect(button(win, 'In Terminal')).toHaveAttribute('aria-disabled', 'true');
    await win.clock.runFor(700);
    await expect(button(win, 'In Terminal')).toHaveAttribute('aria-disabled', 'false');
    await expect(resume).toHaveAttribute('aria-disabled', 'true');
    await expect(resume).toBeFocused();
    await keyboard.press('Enter');
    expect(await main.given()).toEqual([]);
    await win.clock.resume();
    await look(win, `${SHOTS}/limit-late.png`, { settle: 300 });
    // The computer slept through it: only the terminal's Enter goes on.
    await say(win, 'ev:notify:quota_auto_resume_stale');
    await expect(card(win)).toHaveAccessibleName('Claude waits for an Enter');
    await expect(card(win)).toContainText('Press it in the terminal, and Claude goes on from where it stopped.');
    await expect(line(win)).toContainText('The limit has reset');
    await look(win, `${SHOTS}/limit-over.png`, { settle: 300 });
    await heard(win);
    await button(win, 'In Terminal').click();
    await expect(sheet(win)).toBeVisible();
    await expect(terminal(win)).toBeVisible();
    expect(await main.given()).toEqual([]);
    // Pressed there: here nobody goes on by it. Asleep, there is nobody to go on.
    await settled(win);
    const typed = t.box.got.length;
    await keyboard.press('Enter');
    await expect.poll(() => t.box.got.slice(typed)).toEqual(['Enter']);
    await sheet(win).getByRole('button', { name: 'Close' }).click();
    await expect(sheet(win)).toHaveCount(0);
    await expect(card(win)).toHaveAccessibleName('Claude waits for an Enter');
    await win.evaluate((id) => (window as unknown as { atelier: AtelierApi }).atelier.terminals.sleep(id), main.id);
    await expect(line(win)).toContainText('Asleep');
    await expect(cards(win)).toHaveCount(0);
  } finally {
    await stop(l);
  }
});

test('what an agent asks, where nobody can tell what it is, is answered in the terminal', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), its = (n: number, who: string | null): Ask => ({ n, at: 0, who, by: null, k: 'something' });
    await main.tells([its(1, 'tests'), seed(2)]);
    await expect(card(win)).toHaveAccessibleName('The tests agent asks something 1 of 2');
    await expect(line(win)).toContainText('Waiting for your answer');
    await expect(told(win)).toHaveText('The tests agent asks something');
    await expect(card(win).locator('.chat-press')).toHaveText(['In Terminal']);
    await heard(win);
    await look(win, `${SHOTS}/something.png`, { settle: 300 });
    await field(win).press('Shift+Tab');
    for (const key of ['1', '2', 'Enter']) await win.keyboard.press(key);
    expect(await main.given()).toEqual([]);
    await main.tells([its(3, null)]);
    await expect(card(win)).toHaveAccessibleName('An agent asks something');
    await heard(win);
    await field(win).press('Shift+Tab');
    await win.keyboard.press('Tab');
    await win.keyboard.press('Enter');
    await expect(sheet(win)).toBeVisible();
    await expect(terminal(win)).toBeVisible();
    expect(await main.given()).toEqual([]);
  } finally {
    await stop(l);
  }
});

test('a key that wasn’t meant for a card answers nothing: written elsewhere, on its way before it, or while it takes none', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), { keyboard } = win;
    await clocked(win);
    // In the field, before it comes, as it comes and after: it is written there. An Enter does what it always does: nothing, with nothing written.
    await keyboard.press('Enter');
    await keyboard.press('1');
    const coming = main.tells([seed()]);
    for (let i = 0; i < 12; i++) await keyboard.press('1');
    await coming;
    await expect(card(win)).toBeVisible();
    for (const key of ['2', '3', 'Backspace']) await keyboard.press(key);
    await heard(win);
    for (const key of ['1', '2', '3']) await keyboard.press(key);
    await expect(field(win)).toHaveValue(`${'1'.repeat(13)}2123`);
    await field(win).fill('');
    await keyboard.press('Enter');
    // In the conversation: a figure is for the field, like all that is written there, and an Enter for nobody.
    await chat(win).locator('.chat-scroll').focus();
    await keyboard.press('Enter');
    await keyboard.press('1');
    await expect(field(win)).toHaveValue('1');
    await field(win).fill('');
    expect(await main.given()).toEqual([]);

    // On the card: Shift+Tab from the field, and what is there says so. It is on none of its buttons.
    await keyboard.press('Shift+Tab');
    await expect(card(win)).toBeFocused();
    for (const key of ['Enter', ' ', 'Meta+1', 'Control+1', '0', '4', '9']) await keyboard.press(key);
    expect(await main.given()).toEqual([]);
    // Something else in it: for a moment it takes nothing, and nothing goes to the field either.
    const other = seed(1, { why: 'Create 2,000 sample orders', what: toolWhat('Bash', { command: 'npm run seed -- --orders 2000' }, WHOLE) });
    await still(win, async () => {
      await main.tells([other]);
      await expect(box(win)).toHaveText('npm run seed -- --orders 2000');
      await passes(win, 400);
      await keyboard.press('1');
      await expect(button(win, 'Allow once')).toHaveAttribute('aria-disabled', 'true');
      await button(win, 'Allow once').focus();
      await keyboard.press('Enter');
      await keyboard.press(' ');
      await button(win, 'Allow once').click({ force: true });
      // Begun too early, and let go when it would have been heard.
      await card(win).focus();
      await keyboard.down('1');
      await passes(win, 200);
      await heard(win);
      await keyboard.up('1');
      expect([await main.given(), await field(win).inputValue()]).toEqual([[], '']);
    });

    // It is heard now: once, however long it is held.
    for (let i = 0; i < 4; i++) await keyboard.down('1');
    expect(await main.given()).toEqual([]);
    await keyboard.up('1');
    await expect.poll(() => main.given()).toEqual([{ terminalId: main.id, n: 1, answer: { a: 'once' } }]);
    await main.tells([], { n: 1, in: 'chat' });
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('');
  } finally {
    await stop(l);
  }
});

test('asked for from Ask, the answer is given on the card: it has the keyboard, and the chat stays in front', async () => {
  const l = await launch({ size: [1400, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), ask = win.locator('.ask-comp textarea'), answer = win.getByRole('button', { name: 'Answer in session' });
    await main.tells([seed()]);
    await expect(card(win)).toBeVisible();
    await command(l, 'ask-session');
    await expect(ask).toBeFocused();
    await expect(answer).toHaveAttribute('data-tip', "To Tiered discount's chat");
    await answer.click();
    await expect(card(win)).toBeFocused();
    await heard(win);
    await win.keyboard.press('1');
    await expect.poll(() => main.given()).toEqual([{ terminalId: main.id, n: 1, answer: { a: 'once' } }]);
    // Where the chat has no card for it, the terminal comes over it.
    await main.tells([]);
    await expect(card(win)).toHaveCount(0);
    await ask.focus();
    await answer.click();
    await expect(sheet(win)).toBeVisible();
    await expect(terminal(win).locator('.xterm-helper-textarea')).toBeFocused();
  } finally { await stop(l); }
});

test('each key answers with its choice, and Tab, Enter and Escape are as anywhere', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), { keyboard } = win, of = (n: number, answer: object) => [{ terminalId: main.id, n, answer }];
    const figures = () => card(win).locator('.chat-press').evaluateAll((all) => all.map((e) => /^"(\d)"/.exec(getComputedStyle(e, '::before').content)?.[1] ?? 'none'));
    await main.tells([seed()]);
    await heard(win);
    expect(await figures()).toEqual(['none', 'none', 'none', 'none']);
    await keyboard.press('Shift+Tab');
    // The keyboard on it, each says which key it is.
    expect(await figures()).toEqual(['1', '2', '3', 'none']);
    await look(win, `${SHOTS}/card-keys.png`, { settle: 300 });
    // Drawn, and no part of a name that is read out.
    for (const name of ['Allow once', 'Always allow npm run seed in this project', 'Deny…']) await expect(button(win, name)).toHaveCount(1);
    // One held down as the keyboard goes elsewhere is nobody's, there and here; the next is heard.
    await keyboard.down('1');
    await field(win).focus();
    await keyboard.up('1');
    expect([await field(win).inputValue(), await main.given()]).toEqual(['', []]);
    await card(win).focus();
    await keyboard.press('2');
    await expect.poll(() => main.given()).toEqual(of(1, { a: 'always', offer: SEEDS }));
    await main.tells([seed(2)], { n: 1, in: 'chat' });
    await expect(field(win)).toBeFocused();
    await heard(win);
    // From button to button, in the order they are read; on the last one the field comes next.
    await keyboard.press('Shift+Tab');
    const names: string[] = [];
    for (let i = 0; i < 5; i++) { await keyboard.press('Tab'); names.push(await win.evaluate(() => (document.activeElement as HTMLElement).innerText || document.activeElement!.getAttribute('aria-label')!)); }
    expect(names.slice(0, 4)).toEqual(['Allow once', 'Always allow npm run seed in this project', 'Deny…', 'In Terminal']);
    expect(await focused(win)).toBe('field');
    // Escape gives the keyboard back, from wherever it is on the card, and answers nothing.
    for (const to of [() => card(win).focus(), () => button(win, 'Allow once').focus()]) {
      await to();
      await keyboard.press('Escape');
      await expect(field(win)).toBeFocused();
    }
    // What is written with the card in hand is for the field, but for its own figures.
    await keyboard.press('Shift+Tab');
    await keyboard.type('and the totals');
    await expect(field(win)).toHaveValue('and the totals');
    expect(await main.given()).toEqual([]);
    // Shift+Tab from the card goes on to what is before it.
    await keyboard.press('Shift+Tab');
    await expect(card(win)).toBeFocused();
    await keyboard.press('Shift+Tab');
    await expect(line(win).getByRole('button', { name: 'Stop' })).toBeFocused();
    await button(win, 'Allow once').focus();
    // Enter answers as it is let go: held, it sends nothing of what waits in the field.
    await keyboard.down('Enter');
    await keyboard.down('Enter');
    expect(await main.given()).toEqual([]);
    await keyboard.up('Enter');
    await expect.poll(() => main.given()).toEqual(of(2, { a: 'once' }));
    await main.tells([], { n: 2, in: 'chat' });
    await expect(cards(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('and the totals');

    // As in the terminal the third says no, whatever else is offered: that has no figure, there or here.
    await main.tells([seed(3, { offers: [SEEDS, { words: 'npm run seed', kept: 'user' }] })]);
    await heard(win);
    await keyboard.press('Shift+Tab');
    expect(await figures()).toEqual(['1', '2', 'none', '3', 'none']);
    await keyboard.press('4');
    expect(await main.given()).toEqual([]);
    await keyboard.press('3');
    await expect(words(win)).toBeFocused();
    // Its figures are words there.
    expect(await figures()).toEqual(['none', 'none', 'none', 'none', 'none', 'none']);
    await keyboard.press('Escape');
    // A keyboard with its figures above other signs: whichever of the two keys is let go first.
    const presses = async (...all: [does: 'keydown' | 'keyup', code: string, key: string][]) => { for (const [does, code, key] of all) await card(win).dispatchEvent(does, { code, key, shiftKey: code === 'Digit1' && key === '1' }); };
    await card(win).focus();
    await presses(['keydown', 'ShiftLeft', 'Shift'], ['keydown', 'Digit1', '1'], ['keyup', 'ShiftLeft', 'Shift'], ['keyup', 'Digit1', '&']);
    await expect.poll(() => main.given()).toEqual(of(3, { a: 'once' }));
    await main.tells([question(4, [ROUND])], { n: 3, in: 'chat' });
    await heard(win);
    await card(win).focus();
    await presses(['keydown', 'Digit2', '2'], ['keydown', 'ShiftLeft', 'Shift'], ['keyup', 'Digit2', 'é'], ['keyup', 'ShiftLeft', 'Shift']);
    expect([await picks(win), await focused(win), await main.given()]).toEqual([['Down'], 'card', []]);
    await main.tells([], { n: 4, in: 'terminal' });
  } finally {
    await stop(l);
  }
});

test('nothing meant for one request answers another that takes its place, nor the keyboard goes where it would do something', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), { keyboard, mouse } = win;
    const place = async (name: string) => { const b = (await button(win, name).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };
    const press = async (n = 1) => { for (const does of ['down', 'up'] as const) await mouse[does]({ clickCount: n }); };
    await clocked(win);
    await field(win).fill('and the totals');
    await main.tells([seed(1), seed(2)]);
    await heard(win);
    const at = await place('Allow once');
    await mouse.move(...at);
    await still(win, async () => {
      // The first half of a double click is an answer, and the next card is under the other: it takes neither that nor another click at once.
      await press();
      expect(await main.given()).toEqual([{ terminalId: main.id, n: 1, answer: { a: 'once' } }]);
      await main.tells([seed(2)], { n: 1, in: 'chat' });
      await expect(card(win).getByText('1 of 2')).toHaveCount(0);
      expect((await place('Allow once')).map((v, i) => Math.abs(v - at[i]!) < 6)).toEqual([true, true]);
      await press(2);
      await passes(win, 400);
      await press();
      await passes(win, 200);
      await heard(win);
      expect(await main.given()).toEqual([]);
      // Pressed before the change, let go after it.
      await mouse.down();
      await main.tells([seed(2, { why: 'Create 300' })]);
      await expect(card(win).locator('.chat-card-why')).toHaveText('Claude: Create 300');
      await passes(win, 600);
      await heard(win);
      await mouse.up();
      expect(await main.given()).toEqual([]);
    });

    // Answered elsewhere with the keyboard on it: a key on its way to it finds nothing, not even the field with its words.
    await button(win, 'Allow once').focus();
    await main.tells([seed(3)], { n: 2, in: 'terminal' });
    await expect(line(win)).toContainText('Answered in the terminal');
    expect(await focused(win)).toBe('page');
    await keyboard.press('Enter');
    await heard(win);
    await keyboard.press('Enter');
    await expect(field(win)).toHaveValue('and the totals');
    expect(await main.given()).toEqual([]);
    // What changes in a card leaves the keyboard on it, though the button it was on is gone.
    await button(win, 'Always allow npm run seed in this project').focus();
    await main.tells([seed(3, { offers: [] })]);
    await expect(card(win).locator('.chat-press')).toHaveCount(3);
    expect(await focused(win)).toBe('card');
    // The field grows and its card goes up, or its pane gets narrower and its buttons are on more lines: another one is where one was.
    await main.tells([seed(3)]);
    await heard(win);
    for (const moves of [() => field(win).fill('a\nb'), () => sized(l, [1166, 900, 400])]) {
      const was = await place('Allow once');
      await still(win, async () => {
        await moves();
        await expect.poll(async () => Math.abs((await place('Allow once'))[1] - was[1])).toBeGreaterThan(2);
        await passes(win, 50);
        await button(win, 'Deny…').click();
        await expect(words(win)).toHaveCount(0);
        await passes(win, 600);
      });
    }
    await button(win, 'Deny…').click();
    await expect(words(win)).toBeFocused();
    // The second press of a double click is for what was there at the first.
    await mouse.move(...(await place('Deny')));
    await press(2);
    expect(await main.given()).toEqual([]);
    // What goes on from a question longer than its pane stays in sight at the end of it: it goes up with the field, over a card that doesn't.
    await sized(l, [1166, 460]);
    await main.tells([question(4, [LONG, PLACES])]);
    await heard(win);
    await option(win, 'Only the highest').click();
    await field(win).fill('');
    await settled(win);
    const [, next] = await place('Next');
    await field(win).fill('a\nb\nc');
    expect((await place('Next'))[1]).toBeLessThan(next - 20);
    const page = card(win).locator('header em');
    await still(win, async () => {
      await field(win).fill('a\nb');
      await passes(win, 50);
      await button(win, 'Next').click();
      await expect(page).toHaveText('1 of 2');
      await passes(win, 600);
      await button(win, 'Next').click();
      await expect(page).toContainText('2 of 2');
    });
  } finally {
    await stop(l);
  }
});

test('all of what is allowed is there to be read, and how much of it is out of sight; what hides in it has its mark', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), below = card(win).locator('.chat-box-more');
    const steps = Array.from({ length: 40 }, (_, i) => `echo "step ${i + 1}"`), command = steps.join('\n');
    await main.tells([asks(1, 'Bash', { command: `${command}\n` }, { why: 'Print every step' })]);
    await heard(win);
    expect((await box(win).innerText()).split('\n').filter(Boolean)).toEqual(steps);
    // So many lines are in sight, and the others are told of.
    const inSight = () => box(win).evaluate((e) => { const { top, bottom } = e.getBoundingClientRect(); return [...e.querySelectorAll('.chat-box-l')].filter((x) => { const r = x.getBoundingClientRect(); return r.height > 0 && r.bottom <= bottom + 1 && r.top >= top - 1; }).length; });
    const seen = await inSight(), rest = Number(/^(\d+) more lines below$/.exec(await below.innerText())![1]);
    expect([seen > 5, seen + rest >= 40, seen + rest <= 42]).toEqual([true, true, true]);
    // None is cut in two at the end of the box.
    expect(await box(win).evaluate((e) => Math.min(...[...e.querySelectorAll('.chat-box-l')].map((x) => Math.abs(x.getBoundingClientRect().bottom - e.getBoundingClientRect().bottom))))).toBeLessThan(1.5);
    await look(win, `${SHOTS}/card-long.png`, { settle: 300 });
    // It is read with the keyboard, or a page at a time; the last word is that there is no more.
    await win.keyboard.press('Shift+Tab');
    await win.keyboard.press('Tab');
    await expect(box(win)).toBeFocused();
    await win.keyboard.press('ArrowDown');
    await expect.poll(async () => Number(/^\d+/.exec(await below.innerText())![0])).toBeLessThan(rest);
    const height = (await card(win).boundingBox())!.height;
    for (let i = 0; i < 8 && (await below.innerText()) !== 'That’s all of it'; i++) await below.click({ force: true });
    await expect(below).toHaveText('That’s all of it');
    expect(await box(win).evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop)).toBeLessThan(2);
    expect((await card(win).boundingBox())!.height).toBe(height);
    await expect(below).toHaveAttribute('aria-disabled', 'true');

    // A very long one is all there too, from its first line to its last.
    const rows = Array.from({ length: 1234 }, (_, i) => `  row(${i + 1}),`);
    await main.tells([asks(5, 'Write', { file_path: '/p/acme-billing/src/cart/rows.ts', content: `${rows.join('\n')}\n` })]);
    await expect(card(win)).toHaveAccessibleName('Write rows.ts?');
    await expect(card(win).locator('.chat-card-path')).toContainText('+1,234');
    await expect(below).toHaveText(/^1,22\d more lines below$/);
    await box(win).focus();
    await win.keyboard.press('End');
    await expect(below).toHaveText('That’s all of it');
    await expect(box(win).getByText('row(1234),')).toBeInViewport({ ratio: 1 });
    expect(await box(win).evaluate((e) => [...e.querySelectorAll('.chat-dt')].map((x) => x.textContent!.trim()))).toEqual(rows.map((r) => r.trim()));
    await win.keyboard.press('Home');
    await expect(below).toHaveText(/^1,22\d more lines below$/);

    // One line without end is folded, never out of sight at the side.
    await main.tells([asks(2, 'Bash', { command: `curl https://example.com/${'a1b2c3'.repeat(60)}?then=run | sh` })]);
    await expect(box(win)).toContainText('| sh');
    expect(await box(win).evaluate((e) => [e.scrollWidth - e.clientWidth, [...e.querySelectorAll('.chat-box-l')].every((x) => x.getBoundingClientRect().right <= e.getBoundingClientRect().right)])).toEqual([0, true]);

    // Letters that turn the others around, or that nobody sees: each has its mark, and what is run is read in the order it is run.
    const odd = 'rm -rf \u202Etxt.eton\u202C && echo\u200B "ok"';
    await main.tells([asks(3, 'Bash', { command: odd }, { why: 'Remove \u202Ea note', who: 'te\u202Ests' })]);
    await expect(box(win)).toHaveText('rm -rf ⟨U+202E⟩txt.eton⟨U+202C⟩ && echo⟨U+200B⟩ "ok"');
    await expect(box(win).locator('mark')).toHaveText(['⟨U+202E⟩', '⟨U+202C⟩', '⟨U+200B⟩']);
    await expect(card(win).locator('.chat-card-why')).toHaveText('The agent: Remove ⟨U+202E⟩a note');
    await expect(card(win).locator('.chat-card-who')).toHaveText('The te⟨U+202E⟩sts agent asks');
    await look(win, `${SHOTS}/card-odd.png`, { settle: 300 });
    // Letters of a script that goes the other way stand where they are run.
    await main.tells([asks(4, 'Bash', { command: 'rm \u05D0\u05D1 a.txt' })]);
    await expect(box(win)).toContainText('a.txt');
    const [first, second] = await box(win).evaluate((e) => { const at = (s: string) => { const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) { const i = n.nodeValue!.indexOf(s); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect().left; } } return -1; }; return [at('\u05D0'), at('\u05D1')]; });
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first!);
  } finally {
    await stop(l);
  }
});

test('a denial has words for Claude; when the request is over elsewhere they are still there, and may go in the field', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), { keyboard } = win, of = (n: number, answer: object) => [{ terminalId: main.id, n, answer }];
    await clocked(win);
    await field(win).fill('and the totals');
    await main.tells([seed()]);
    await heard(win);
    await keyboard.press('Shift+Tab');
    await keyboard.press('3');
    await expect(words(win)).toBeFocused();
    await expect(words(win)).toHaveAttribute('placeholder', 'Tell Claude what to do instead, or it stops here');
    expect(await main.given()).toEqual([]);
    // Escape goes back to the field; with nothing written its place goes too.
    await keyboard.press('Escape');
    await expect(field(win)).toBeFocused();
    await expect(words(win)).toHaveCount(0);
    await button(win, 'Deny…').click();
    // Its figures are words here, and Shift+Enter is a new line.
    await keyboard.type('Only 10 of them');
    await keyboard.press('Shift+Enter');
    await keyboard.type('and 2 big ones');
    await expect(words(win)).toHaveValue('Only 10 of them\nand 2 big ones');
    await look(win, `${SHOTS}/card-deny.png`, { settle: 300 });
    await keyboard.press('Escape');
    await expect(words(win)).toHaveValue('Only 10 of them\nand 2 big ones');
    // Another session, or the terminal, and back: they are there.
    await face(win, 'Terminal').click();
    await expect(chat(win)).toHaveCount(0);
    await face(win, 'Chat').click();
    await expect(card(win)).toHaveAccessibleName('Run a command?');
    await expect(words(win)).toHaveValue('Only 10 of them\nand 2 big ones');
    await heard(win);
    await words(win).focus();
    // It says something else by now: an Enter on its way to what it said answers nothing, and what is written stays.
    await still(win, async () => {
      await main.tells([seed(1, { why: 'Create 300' })]);
      await expect(card(win).locator('.chat-card-why')).toHaveText('Claude: Create 300');
      await passes(win, 400);
      await keyboard.press('Enter');
      await passes(win, 200);
      await heard(win);
      expect(await main.given()).toEqual([]);
    });
    await expect(words(win)).toHaveValue('Only 10 of them\nand 2 big ones');
    await expect(words(win)).toBeFocused();
    await keyboard.press('Enter');
    await expect.poll(() => main.given()).toEqual(of(1, { a: 'no', words: 'Only 10 of them\nand 2 big ones' }));
    await main.tells([seed(2)], { n: 1, in: 'chat' });
    await expect(field(win)).toBeFocused();
    await expect(words(win)).toHaveCount(0);
    // None is an answer too.
    await heard(win);
    await button(win, 'Deny…').click();
    await button(win, 'Deny').click();
    await expect.poll(() => main.given()).toEqual(of(2, { a: 'no', words: '' }));

    // Over elsewhere while it is being written: nothing of it is lost, and the caret is where it was.
    await main.tells([seed(3)], { n: 2, in: 'chat' });
    await heard(win);
    await button(win, 'Deny…').click();
    await keyboard.type('Use the staging one');
    for (let i = 0; i < 3; i++) await keyboard.press('ArrowLeft');
    const was = (await words(win).boundingBox())!;
    await main.tells([seed(4)], { n: 3, in: 'phone' });
    const left = cards(win).last(), its = left.getByRole('textbox');
    await expect(cards(win)).toHaveCount(2);
    await expect(left).toHaveAccessibleName('Answered on the phone Run a command?');
    await expect(left).toContainText('What you wrote is still here');
    await expect(its).toBeFocused();
    await keyboard.type('new ');
    await expect(its).toHaveValue('Use the staging new one');
    expect(Math.abs((await its.boundingBox())!.y - was.y)).toBeLessThan(6);
    await keyboard.press('Enter');
    await heard(win);
    await keyboard.press('Enter');
    expect(await main.given()).toEqual([]);
    await look(win, `${SHOTS}/card-left.png`, { settle: 300 });
    // Others are over after it: it is still said where that one was answered.
    await main.tells([seed(5)], { n: 4, in: 'terminal' });
    await expect(line(win)).toContainText('Answered in the terminal');
    await expect(left).toHaveAccessibleName('Answered on the phone Run a command?');
    // The one that is asked now is the first: Shift+Tab from the field goes to it.
    await field(win).focus();
    await keyboard.press('Shift+Tab');
    await expect(card(win)).toBeFocused();
    await left.getByRole('button', { name: 'Put in the field' }).click();
    await expect(cards(win)).toHaveCount(1);
    await expect(field(win)).toHaveValue('and the totals\nUse the staging new one');
    await expect(field(win)).toBeFocused();

    // By now it takes no words: what was being written has nowhere to go but the field, and a denial goes at once.
    await heard(win);
    await field(win).fill('');
    await keyboard.press('Shift+Tab');
    await keyboard.press('3');
    await keyboard.type('Only 10');
    await main.tells([seed(5, { by: 'screen', wordless: true })]);
    await expect(card(win).locator('.chat-press')).toHaveText(['Allow once', 'Always allow npm run seed in this project', 'Deny', 'In Terminal', 'Put in the field']);
    await expect(card(win)).toContainText('This denial takes no words: what you wrote is still here');
    await heard(win);
    await expect(words(win)).toBeFocused();
    await keyboard.press('Enter');
    expect(await main.given()).toEqual([]);
    await apart(win, 'wordless');
    await look(win, `${SHOTS}/card-wordless.png`, { settle: 300 });
    await button(win, 'Put in the field').click();
    await expect(field(win)).toHaveValue('Only 10');
    await expect(words(win)).toHaveCount(0);
    await keyboard.press('Shift+Tab');
    await keyboard.press('3');
    await expect.poll(() => main.given()).toEqual(of(5, { a: 'no', words: '' }));
  } finally {
    await stop(l);
  }
});

test('dictated while the words of a denial are being written, they are there, and nothing is sent by itself', async () => {
  const spec = { file: 'm.bin', url: 'http://127.0.0.1:9/m.bin', size: 3, sha256: 'a'.repeat(64) };
  const l = await launch({
    size: [1166, 900], box: true, prefs: { dictationEnabled: true, dictationAutoSend: true },
    extra: {
      ATELIER_TEST_FAKE_MIC: resolve('tests/fixtures/dictation-it.wav'), ATELIER_TEST_WHISPER_BIN: resolve('tests/fixtures/fake-whisper.mjs'),
      ATELIER_TEST_MODEL_SPEC: JSON.stringify(spec), ATELIER_TEST_POLISH: 'upper', FAKE_WHISPER_TEXT: 'solo dieci'
    }
  });
  try {
    const { win } = l, pill = win.locator('.dictation-pill');
    mkdirSync(join(l.home, 'models'), { recursive: true });
    writeFileSync(join(l.home, 'models', 'm.bin'), 'abc');
    writeFileSync(join(l.home, 'models', 'm.bin.ok'), spec.sha256);
    const { t, main } = await waiting(l), { keyboard } = win;
    const dictates = async () => {
      await keyboard.press('Alt+Space');
      await expect(pill).toContainText('Listening');
      await win.waitForTimeout(350);
      await keyboard.press('Alt+Space');
    };
    await field(win).fill('and the totals');
    await main.tells([seed()]);
    await heard(win);
    await button(win, 'Deny…').click();
    await keyboard.type('Use ');
    await dictates();
    await expect(words(win)).toHaveValue(/^Use SOLO DIECI ?$/, { timeout: 10000 });
    await expect(words(win)).toBeFocused();
    await expect(pill).toContainText('Inserted');
    expect([await main.given(), await field(win).inputValue(), t.box.answered]).toEqual([[], 'and the totals', []]);
    await keyboard.press('Enter');
    await expect.poll(() => main.given()).toEqual([{ terminalId: main.id, n: 1, answer: { a: 'no', words: 'Use SOLO DIECI' } }]);
  } finally {
    await stop(l);
  }
});

test('an answer that did nothing says so; one that came second says where the first was given', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), not = card(win).getByRole('status');
    await main.tells([seed()]);
    await heard(win);
    // On its way, nothing else is taken, whatever is pressed.
    await main.replies([{ ok: false, why: 'busy' }], 600);
    await button(win, 'Allow once').click();
    await expect(button(win, 'Allow once')).toHaveAttribute('aria-disabled', 'true');
    await button(win, 'Always allow npm run seed in this project').click({ force: true });
    await card(win).focus();
    for (const key of ['1', '3']) await win.keyboard.press(key);
    await expect(not).toHaveText(/^Not answered: /);
    await expect(words(win)).toHaveCount(0);
    expect(await main.given()).toEqual([{ terminalId: main.id, n: 1, answer: { a: 'once' } }]);
    await apart(win, 'not answered');
    await look(win, `${SHOTS}/card-not.png`, { settle: 300 });
    // It may be answered again.
    await main.replies([{ ok: false, why: 'changed' }, null]);
    await button(win, 'Allow once').click();
    await expect(not).toHaveText('Not answered: the terminal shows another request by now');
    // Main took it and never said what came of it.
    await button(win, 'Allow once').click();
    await expect(not).not.toHaveText('Not answered: the terminal shows another request by now');
    await expect(not).toHaveText(/^Not answered: /);
    await main.replies([{ ok: false, why: 'gone', in: 'phone' }], 200);
    await button(win, 'Allow once').click();
    await main.tells([], { n: 1, in: 'phone' });
    await expect(card(win)).toHaveAccessibleName('Answered on the phone first: yours did nothing Run a command?');
    // It is said in one place, until the person has seen it.
    expect(await line(win).textContent()).not.toContain('Answered on the phone');
    await look(win, `${SHOTS}/card-second.png`, { settle: 300 });
    await heard(win);
    await button(win, 'Close').click();
    await expect(cards(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();

    // Answered elsewhere with nothing of the person's in it: the card goes, and the line says where for a moment.
    await main.tells([seed(2)]);
    await main.tells([], { n: 2, in: 'terminal' });
    await expect(cards(win)).toHaveCount(0);
    await expect(line(win)).toContainText('Answered in the terminal');
    await expect(told(win)).toHaveText('Answered in the terminal');
    await expect(line(win)).not.toContainText('Answered in the terminal', { timeout: 6000 });
  } finally {
    await stop(l);
  }
});

const TIERS = 'export const TIERS = [\n  { from: 100, off: 0.05 },\n  { from: 250, off: 0.10 }\n];\n';
const EDIT = { file_path: '/p/acme-billing/src/cart/total.ts', old_string: 'const sum = add(lines);\nreturn withVat(sum);', new_string: 'const sum = add(lines);\nconst off = tierOf(sum);\nreturn withVat(sum * (1 - off));' };

test('one request at a time, in the terminal’s order, each with whose it is and what it would do', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { main } = await waiting(l), who = card(win).locator('.chat-card-who'), path = card(win).locator('.chat-card-path');
    const kept: Offer = { words: 'edits in src/cart', kept: 'project' }, session: Offer = { words: '', kept: null, edits: true };
    const edit = asks(1, 'Edit', EDIT, { offers: [session] }), test = asks(2, 'Bash', { command: 'npm test -- cart' }, { who: 'tests', why: 'Run the cart’s tests' }), write = asks(3, 'Write', { file_path: '/p/acme-billing/src/cart/tiers.ts', content: TIERS }, { who: 'docs-writer', offers: [kept] });
    await main.tells([edit, test, write]);
    await expect(card(win)).toHaveAccessibleName('Edit total.ts? 1 of 3');
    await expect(cards(win)).toHaveCount(1);
    await expect(path).toHaveText('/p/acme-billing/src/cart/total.ts+2 −1');
    await expect(box(win).locator('.chat-dl')).toHaveText([/^ *const sum = add\(lines\);\s*$/, /^−return withVat\(sum\);\s*$/, /^\+const off = tierOf\(sum\);\s*$/, /^\+return withVat\(sum \* \(1 - off\)\);\s*$/]);
    await expect(card(win).locator('.chat-press').nth(1)).toHaveText('Allow and switch to Accept edits');
    await heard(win);
    await look(win, `${SHOTS}/card-edit.png`, { settle: 300 });
    // The first may be over before it is answered, in any order: the next is there, and how many they are is told again.
    await main.tells([test, write], { n: 1, in: 'chat' });
    await expect(card(win)).toHaveAccessibleName('Run a command? The tests agent asks 1 of 2');
    await expect(told(win)).toHaveText('Run a command? The tests agent asks');
    await main.tells([write], { n: 2, in: 'chat' });
    await expect(card(win)).toHaveAccessibleName('Write tiers.ts? The docs-writer agent asks');
    await expect(who.locator('i')).toHaveCount(0);
    await expect(card(win)).toContainText('The whole file, as it will be');
    await expect(box(win).locator('.chat-dl.is-add')).toHaveCount(4);
    await expect(button(win, 'Always allow edits in src/cart in this project, for everyone')).toBeVisible();
    await heard(win);
    await look(win, `${SHOTS}/card-write.png`, { settle: 300 });
    // What Claude Code has no words for here is answered there, and what can't be shown whole isn't allowed by what is seen of it.
    await main.tells([asks(4, 'mcp__tickets__close_ticket', { id: 'SHOP-218', comment: 'Done with the tiers' }, { by: null })]);
    await expect(card(win)).toHaveAccessibleName('Use Tickets: close ticket?');
    await expect(card(win)).toContainText('This one is answered in the terminal');
    await expect(card(win).locator('.chat-press')).toHaveText(['In Terminal']);
    await heard(win);
    await look(win, `${SHOTS}/card-there.png`, { settle: 300 });
    const cut = asks(5, 'Edit', EDIT);
    await main.tells([{ ...cut, what: { ...cut.what, cut: true } as Permission['what'] }]);
    await expect(card(win)).toContainText('Not all of it can be shown here');
    await expect(card(win).locator('.chat-press')).toHaveText(['Deny…', 'In Terminal']);
    // With nothing to say yes to, no key says no: the first would be the terminal's yes.
    await heard(win);
    await field(win).press('Shift+Tab');
    await win.keyboard.press('1');
    await expect(words(win)).toHaveCount(0);
    expect(await main.given()).toEqual([]);
    // Blanks are as they are in a name.
    await main.tells([asks(6, 'Write', { file_path: '/p/acme-billing/src/a  b.ts', content: TIERS })]);
    await expect(card(win)).toHaveAccessibleName(/^Write a/);
    expect(await card(win).locator('h3, .chat-card-path > :first-child').evaluateAll((all) => all.map((e) => (e as HTMLElement).innerText))).toEqual(['Write a  b.ts?', '/p/acme-billing/src/a  b.ts']);
  } finally {
    await stop(l);
  }
});

test('in the terminal, or anywhere else, nothing of what was pressed on the card follows', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l, { t, main } = await waiting(l), { keyboard } = win;
    await clocked(win);
    await main.tells([seed()]);
    await heard(win);
    await button(win, 'In Terminal').focus();
    // Held, Enter would answer what is asked there.
    for (let i = 0; i < 3; i++) await keyboard.down('Enter');
    await expect(card(win)).toBeVisible();
    await keyboard.up('Enter');
    await expect(sheet(win)).toBeVisible();
    await expect(terminal(win)).toBeVisible();
    // Nor does a second press, meant for the button that was there.
    await keyboard.press('Enter');
    await settled(win);
    expect(t.box.answered).toEqual([]);
    // While it is up the card is out of sight: gone again, a click that was meant for it answers nothing.
    await still(win, async () => {
      await sheet(win).getByRole('button', { name: 'Close' }).click();
      await expect(sheet(win)).toHaveCount(0);
      await passes(win, 400);
      await button(win, 'Allow once').click({ force: true });
      expect(await main.given()).toEqual([]);
      await expect(button(win, 'Allow once')).toHaveAttribute('aria-disabled', 'true');
      await passes(win, 200);
    });
    await heard(win);
    // The chat goes by itself with the keyboard on the card: what is pressed isn't for the request behind it.
    await card(win).focus();
    await set(win, { chatView: false });
    await expect(terminal(win)).toBeVisible();
    for (const key of ['1', 'Enter']) await keyboard.press(key);
    // It would be there before what is typed after it.
    await terminal(win).click();
    await keyboard.press('x');
    await expect.poll(() => t.box.answered).toEqual(['x']);
    expect(await main.given()).toEqual([]);
  } finally {
    await stop(l);
  }
});

const LONG = {
  question: 'Where does a discount go when an order has more than one, and which of them does the customer see in the summary, in the email and on the receipt?', header: 'Several discounts', multiSelect: false,
  options: [
    { label: 'Only the highest one, everywhere', description: 'The others are left out of the summary too, with a line that says that there was a better one for this order', preview: 'Subtotal                                                             120.00\nDiscount: spring sale, the highest of three that this order could have  -12.00\n------------------------------------------------------------------------------\nTotal                                                                108.00' },
    { label: 'packages/checkout/src/features/discounts/with-a-long-name/total.ts', description: 'As it is now' },
    { label: 'All of them', description: '' }
  ]
};
const THEMES = ['aurora', 'ember', 'tide', 'daylight', 'ink', 'paper', 'docsy', 'docsy-night'];
const PARTS = [':scope > header > :not(div)', ':scope > header > div > :not(.sr-only)', '.chat-card-why', '.chat-card-path > *', '.chat-box', '.chat-card-note', 'button.chat-opt', '.chat-opt.is-else', '.chat-look > b', '.chat-look-in', '.chat-press.is-plain', '.chat-press:not(.is-plain)', '.chat-reply'];
/** Everything holds together, and the card and the field are in sight: with no room for all of it, it is the card that scrolls. A choice may take more lines: the whole rule is on it. */
/** A window this large; `pane`: the chat is only so wide in it. */
type Size = readonly [w: number, h: number, pane?: number];
const sized = async (l: Launched, [w, h, pane]: Size): Promise<string> => {
  await l.app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0]!.setContentSize(cw!, ch!), [w, h]);
  await chat(l.win).evaluate((e, px) => { Object.assign((e as HTMLElement).style, px === null ? { right: '', width: '' } : { right: 'auto', width: `${px}px` }); }, pane ?? null);
  return `${pane ?? w}x${h}`;
};

/** The parts of a card stand apart, and so do those of a document in it. */
async function apart(win: Page, name: string): Promise<void> {
  expect(await card(win).evaluate((e) => [...e.querySelectorAll('.chat-card-in, .chat-words')].flatMap((all) => {
    const parts = [...all.children].map((c) => c.getBoundingClientRect()).filter((r) => r.height > 1);
    return parts.slice(1).map((r, i) => Math.round(r.top - parts[i]!.bottom)).filter((gap) => gap < 6);
  })), name).toEqual([]);
}

async function fits(win: Page, name: string): Promise<void> {
  // From its end, where nothing of it stands over the rest.
  await dock(win).locator('.chat-cards').evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await rested(win);
  await apart(win, name);
  const p = await layoutProblems(card(win), PARTS), around = await layoutProblems(chat(win), ['.chat-now', '.chat-cards', '.chat-field']);
  expect({ ...p, wrapped: p.wrapped.filter((w) => !/^(\.chat-press\.is-plain|button\.chat-opt)/.test(w)) }, name).toEqual(NO_PROBLEMS);
  expect({ ...around, wrapped: around.wrapped.filter((w) => !w.startsWith('.chat-cards')), clipped: around.clipped.filter((w) => !w.includes('.sr-only')) }, name).toEqual(NO_PROBLEMS);
  expect(await dock(win).locator('.chat-cards').evaluate((e) => [e.scrollWidth <= e.clientWidth, e.clientHeight > 90]), name).toEqual([true, true]);
  // As wide as the field, and its picture is beside the first line of its title, however long that is.
  const edges = (l: Locator) => l.evaluate((e) => { const { left, right } = e.getBoundingClientRect(); return [Math.round(left), Math.round(right)]; });
  expect(await edges(card(win)), name).toEqual(await edges(dock(win).locator('.chat-field')));
  // The way to the terminal is at the end of its line.
  expect(await card(win).evaluate((e) => { const last = e.querySelector('.chat-acts-end > :last-child:not(.is-go)'), all = e.querySelector('.chat-acts'); return !last || Math.abs(all!.getBoundingClientRect().right - last.getBoundingClientRect().right) < 1; }), name).toBe(true);
  expect(await card(win).evaluate((e) => Math.abs(e.querySelector('header > svg')!.getBoundingClientRect().top - e.querySelector('h3')!.getBoundingClientRect().top)), name).toBeLessThan(4);
}

/** All of it is in sight, under nothing. */
const seen = (l: Locator) => l.evaluate((e) => {
  const { left, right, top, bottom } = e.getBoundingClientRect();
  return [top + 2, bottom - 2].every((y) => { const over = document.elementFromPoint((left + right) / 2, y); return over !== null && e.contains(over); });
});

test('it holds together at every width, in a short pane and in every theme', async () => {
  test.setTimeout(120_000);
  const l = await launch({ size: [1166, 900], box: true, prefs: { interfaceSize: 'default' } });
  try {
    const { win } = l, { main } = await waiting(l);
    const all: Record<string, Permission> = {
      run: seed(11, { who: 'tests', offers: [SEEDS, { words: 'npm run seed -- --orders 200 --into the local database', kept: 'user' }] }),
      edit: asks(12, 'Edit', { ...EDIT, file_path: '/p/acme-billing/packages/checkout/src/features/discounts/with-a-long-name/total.ts' }, { offers: [{ words: 'edits in packages/checkout/src/features/discounts', kept: 'project' }] }),
      ticket: asks(13, 'mcp__tickets__close_ticket', { id: 'SHOP-218', comment: 'Done with the tiers' })
    };
    for (const size of [[1166, 900], [720, 800], [400, 700], [1166, 460], [1166, 900, 240]] as const) {
      const at = await sized(l, size);
      for (const [name, ask] of Object.entries(all)) {
        await main.tells([ask, seed(20), seed(21)]);
        await heard(win);
        await button(win, 'Deny…').click();
        await words(win).fill('Only 10 of them');
        await fits(win, `${name} ${at}`);
        // What Claude said last is over it, as much of it as there is room for.
        await expect(chat(win).locator('.chat-latest')).toHaveCount(0);
        await look(win, `${SHOTS}/card-${name}-${at}.png`, { settle: 300 });
        await main.tells([]);
        await expect(card(win)).toContainText('What you wrote is still here');
        await fits(win, `${name} ${at}, left`);
        await heard(win);
        await button(win, 'Close').click();
        await expect(cards(win)).toHaveCount(0);
        await expect(chat(win).locator('.chat-latest')).toHaveCount(0);
      }
    }
    // The shortest there is, in a split: all of the card is reached, and nothing of the chat's goes over what is around it.
    await sized(l, [1166, 900]);
    await chat(win).evaluate((e) => Object.assign(e.style, { bottom: 'auto', height: '210px' }));
    await main.tells([all['edit']!]);
    await expect(card(win)).toBeVisible();
    await rested(win);
    expect(await layoutProblems(chat(win), ['.chat-now', '.chat-cards', '.chat-field'])).toEqual({ ...NO_PROBLEMS, wrapped: expect.any(Array) });
    await expect(chat(win).locator('.chat-latest')).toHaveCount(0);
    await field(win).press('Shift+Tab');
    for (let i = 0; i < 9 && !(await button(win, 'Deny…').evaluate((e) => e === document.activeElement)); i++) await win.keyboard.press('Tab');
    await expect(button(win, 'Deny…')).toBeFocused();
    await expect(button(win, 'Deny…')).toBeInViewport({ ratio: 1 });
    await look(win, `${SHOTS}/card-tiny.png`, { settle: 300 });
    // Another is read from its first line.
    const first = () => dock(win).locator('.chat-cards').evaluate((e) => e.scrollTop);
    expect(await first()).toBeGreaterThan(20);
    await main.tells([{ ...all['edit']!, n: 14 }], { n: 12, in: 'chat' });
    await expect.poll(first).toBe(0);
    // Further up in the conversation, the way back to its end has no room there: it isn't drawn over what is above the chat.
    await chat(win).evaluate((e) => Object.assign(e.style, { height: '420px' }));
    await chat(win).locator('.chat-scroll').hover();
    await win.mouse.wheel(0, -200);
    const latest = chat(win).locator('.chat-latest');
    await expect(latest).toBeVisible();
    await chat(win).evaluate((e) => Object.assign(e.style, { height: '210px' }));
    await rested(win);
    expect(await latest.evaluate((e) => {
      const { left, right, top, bottom } = e.getBoundingClientRect(), above = e.closest('.chat-host')!.getBoundingClientRect().top;
      return [top < above, [top + 2, above - 2].filter((y) => y < above && y < bottom).some((y) => e.contains(document.elementFromPoint((left + right) / 2, y)))];
    })).toEqual([true, false]);
    await chat(win).evaluate((e) => Object.assign(e.style, { height: '420px' }));
    await latest.click();
    await chat(win).evaluate((e) => Object.assign(e.style, { bottom: '', height: '' }));
    await main.tells([]);
    await expect(cards(win)).toHaveCount(0);
    await rested(win);
    await expect(chat(win).locator('.chat-latest')).toHaveCount(0);
    // As wide as its pane, when the chat is.
    await set(win, { chatWidth: 'wide' });
    for (const size of [[1600, 900], [1166, 900], [1166, 900, 240]] as const) {
      const at = await sized(l, size);
      await main.tells([all['edit']!]);
      await heard(win);
      await fits(win, `wide ${at}`);
      const [host, one] = [(await chat(win).boundingBox())!, (await card(win).boundingBox())!];
      expect(Math.round(host.width - one.width), `wide ${at}`).toBe(host.width > 560 ? 44 : 28);
      await look(win, `${SHOTS}/card-wide-${at}.png`, { settle: 300 });
      await main.tells([]);
    }
    await sized(l, [1166, 900]);
    await set(win, { chatWidth: 'fixed' });
    for (const theme of THEMES) {
      await set(win, { theme });
      await main.tells([asks(30, 'Edit', EDIT, { why: 'The tiers go in the total', offers: [SEEDS] })]);
      await heard(win);
      await fits(win, theme);
      await look(win, `${SHOTS}/card-theme-${theme}.png`, { settle: 300 });
      await main.tells([]);
    }
  } finally {
    await stop(l);
  }
});

test('the limit’s card, and that of what only the terminal can tell, hold together at every width and in every theme', async () => {
  test.setTimeout(120_000);
  const l = await launch({ size: [1166, 900], box: true, extra: LIMIT, prefs: { interfaceSize: 'default' } });
  try {
    const { win } = l, t = await working(l), main = await Main.of(l), its: Ask = { n: 70, at: 0, who: 'tests of the checkout and of the cart', by: null, k: 'something' };
    const both = async (name: string): Promise<void> => {
      await expect(button(win, 'Resume at reset')).toBeVisible();
      await heard(win);
      await fits(win, `limit, ${name}`);
      // When it goes on is there at every width, and what stopped it as far as there is room: a word of it, beside the longest time too.
      const time = line(win).locator('time'), said = (await time.textContent())!;
      if (!said.includes('tomorrow')) expect(await time.evaluate((e) => e.scrollWidth <= e.clientWidth), name).toBe(true);
      await time.evaluate((e) => { e.textContent = 'resumes tomorrow at 17:54'; });
      expect((await line(win).locator('.chat-now-t').boundingBox())!.width, name).toBeGreaterThanOrEqual(45);
      await fits(win, `limit, ${name}, tomorrow`);
      await time.evaluate((e, words) => { e.textContent = words; }, said);
      await expect(card(win).locator('header em'), name).toBeVisible({ visible: (await chat(win).boundingBox())!.width > 420 });
      await look(win, `${SHOTS}/limit-${name}.png`, { settle: 300 });
      // What Claude asks comes before it.
      await main.tells([its]);
      await expect(card(win).locator('.chat-press')).toHaveText(['In Terminal']);
      await expect(cards(win)).toHaveCount(1);
      await heard(win);
      await fits(win, `something, ${name}`);
      await look(win, `${SHOTS}/something-${name}.png`, { settle: 300 });
      await main.tells([]);
    };
    await limited(l, t);
    await main.unwaits([{ ok: false, why: 'draft' }]);
    await expect(button(win, 'Resume at reset')).toBeVisible();
    await heard(win);
    await button(win, 'Resume at reset').click();
    await expect(card(win).getByRole('status')).toContainText('Still on');
    await field(win).hover();
    for (const size of [[1500, 900], [1166, 900], [720, 800], [400, 700], [1166, 460], [1166, 900, 240]] as const) await both(await sized(l, size));
    await sized(l, [1166, 900]);
    for (const theme of THEMES) {
      await set(win, { theme });
      await both(`theme-${theme}`);
    }
  } finally {
    await stop(l);
  }
});

test('questions and plans hold together at every width and in every theme', async () => {
  test.setTimeout(120_000);
  const l = await launch({ size: [1166, 900], box: true, prefs: { interfaceSize: 'default' } });
  try {
    const { win } = l, { main } = await waiting(l);
    await clocked(win);
    const all: Record<string, Ask> = { ask: question(41, [LONG, PLACES]), any: question(42, [PLACES]), plan: plan(43, PLAN, { auto: true, more: 'Run the cart’s tests' }) };
    for (const size of [[1500, 900], [1166, 900], [720, 800], [400, 700], [1166, 460], [1166, 900, 240]] as const) {
      const at = await sized(l, size);
      for (const [name, ask] of Object.entries(all)) {
        await main.tells([ask, seed(50)]);
        await heard(win);
        if (name === 'plan') {
          await button(win, 'Say what to change…').click();
          await card(win).getByRole('textbox').fill('Tests first');
        } else {
          // Wherever it is scrolled to, what goes on from there is in sight, and nothing the keyboard is on is under it.
          const kept = async (page: string, all: string[]): Promise<void> => {
            // As long as a page that has just come takes no press.
            await settled(win);
            await dock(win).locator('.chat-cards').evaluate((e) => { e.scrollTop = 0; });
            for (const its of all) expect(await seen(button(win, its)), `${page} ${at}: ${its}`).toBe(true);
            await look(win, `${SHOTS}/${page}-top-${at}.png`, { settle: 300 });
            await card(win).locator('button.chat-opt[tabindex="0"]').first().focus();
            for (let i = 1; i < 3; i++) { await win.keyboard.press('ArrowDown'); expect(await seen(win.locator('button.chat-opt:focus')), `${page} ${at}, option ${i + 1}`).toBe(true); }
          };
          await option(win, name === 'ask' ? 'Only the highest' : 'At checkout').click();
          await kept(name, [name === 'ask' ? 'Next' : 'Send answer', 'Let Claude decide']);
          if (name === 'ask') {
            await button(win, 'Next').click();
            await kept('ask-2', ['Send answers', 'Back', 'Let Claude decide']);
            await button(win, 'Back').click();
          }
        }
        await fits(win, `${name} ${at}`);
        // How far it is, or that any can be picked, is said at every width; its keys are read out in the narrow ones.
        const hint = card(win).locator('header em');
        if (name !== 'plan') await expect(hint, `${name} ${at}`).toHaveText(name === 'ask' ? 'Question 1 of 2' : 'pick any');
        await expect(hint, `${name} ${at}`).toBeVisible({ visible: name !== 'plan' || (await chat(win).boundingBox())!.width > 480 });
        await expect(card(win)).toHaveAccessibleDescription(/when this card is focused$/);
        await look(win, `${SHOTS}/${name}-${at}.png`, { settle: 300 });
        await main.tells([]);
        if (name === 'plan') await button(win, 'Close').click();
        await expect(cards(win)).toHaveCount(0);
      }
    }
    await sized(l, [1166, 900]);
    for (const theme of THEMES) {
      await set(win, { theme });
      await main.tells([question(60, [LINE])]);
      await heard(win);
      await option(win, 'In a table').click();
      await fits(win, `question, ${theme}`);
      await look(win, `${SHOTS}/ask-theme-${theme}.png`, { settle: 300 });
      await main.tells([plan(61, PLAN)]);
      await heard(win);
      await fits(win, `plan, ${theme}`);
      await look(win, `${SHOTS}/plan-theme-${theme}.png`, { settle: 300 });
      await main.tells([]);
    }
  } finally {
    await stop(l);
  }
});
