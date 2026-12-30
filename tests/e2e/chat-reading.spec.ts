import { expect, test, type Locator, type Page } from '@playwright/test';
import { appendFileSync, chmodSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { block } from '../support/chat-box';
import { Story, cart, chatter, writeShop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, copySelected, entry, face, field, fromEnd, launch, menu, palette, reading, stop, terminal, transcript, type Launched } from './chat-app';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// The conversation as the chat shows it: a line for everything Claude did, what each opens, how much is shown, and a page
// that never moves under who is reading it.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const page = (win: Page) => chat(win).getByRole('log');
const turn = (win: Page, prompt: string) => chat(win).locator('.chat-turn', { has: win.locator('.chat-bub', { hasText: prompt }) });
const line = (at: Locator, words: string) => at.locator('.chat-l', { hasText: words }).first();
/** What a line opens. */
const under = (at: Locator, words: string) => at.locator('.chat-line', { has: at.page().locator('> .chat-l', { hasText: words }) }).first().locator('> .chat-in');

/** Every line of it, as it reads: its words, and after a bar what is at its right. */
const lines = (at: Locator) => at.evaluate((root) => {
  const said = (e: Element | null) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return [...root.querySelectorAll('.chat-say, .chat-l, .chat-first, .chat-answers, .chat-said, .chat-sep, .chat-strip')].map((e) => {
    if (e.matches('.chat-answers')) return `= ${[...e.children].map(said).join(', ')}`;
    if (e.matches('.chat-first')) return `! ${said(e)}`;
    if (e.matches('.chat-strip')) return `[${[...e.querySelectorAll(':scope > *:not(.chat-strip-end)')].map(said).join(' | ')}]`;
    if (e.matches('.chat-say')) return `" ${said(e).split(' ').slice(0, 4).join(' ')}`;
    const right = e.querySelector('.chat-m'), meta = right ? (right.childElementCount > 0 ? [...right.children].map(said) : [said(right)]) : [];
    return [e.matches('.chat-l') ? said(e.querySelector('.chat-t')) : said(e), ...meta].join(' | ');
  });
});

interface At { turn: string; row: string; top: number }
/** How far a row is from where it was; null: it isn't there any more. */
const moved = (win: Page, was: At) => page(win).evaluate((e, { turn, row, top }) => {
  const r = [...e.querySelectorAll<HTMLElement>(`[data-turn="${turn}"] [data-row]`)].find((x) => x.dataset['row'] === row);
  return r ? Math.abs(r.getBoundingClientRect().top - e.getBoundingClientRect().top - top) : null;
}, was);
/** The first row whole in sight, below what is pinned. */
const firstRow = (win: Page): Promise<At | null> => page(win).evaluate((e) => {
  const top = e.getBoundingClientRect().top + 40;
  const r = [...e.querySelectorAll<HTMLElement>('.chat-turn')].filter((t) => t.getBoundingClientRect().bottom > top).slice(0, 2)
    .flatMap((t) => [...t.querySelectorAll<HTMLElement>('[data-row]')]).find((x) => x.getBoundingClientRect().top >= top);
  return r ? { turn: r.closest<HTMLElement>('[data-turn]')!.dataset['turn']!, row: r.dataset['row']!, top: r.getBoundingClientRect().top - e.getBoundingClientRect().top } : null;
});
/**
 * Goes up by as much, and looks at the first row whole in sight until nothing comes any more: how far it went from where
 * it was, at most, and how many turns came. (Looked at after a frame, and again after the next: what has just been put
 * in the page is only laid out at the end of one.)
 */
const goUp = (win: Page, by: number) => page(win).evaluate(async (e, by) => {
  const over = e.getBoundingClientRect().top + 40, count = () => e.querySelectorAll(':scope > .chat-col > .chat-turn').length, had = count();
  const frame = () => new Promise<void>((done) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => done(); c.port2.postMessage(0); }));
  e.scrollTop -= by;
  const row = [...e.querySelectorAll<HTMLElement>('.chat-turn')].filter((t) => t.getBoundingClientRect().bottom > over).slice(0, 4)
    .flatMap((t) => [...t.querySelectorAll<HTMLElement>('[data-row]')]).find((x) => x.getBoundingClientRect().top >= over);
  if (!row) throw new Error('no row in sight');
  const was = row.getBoundingClientRect().top;
  let far = 0;
  for (let still = 0, n = count(); still < 12; still++) {
    await frame();
    if (Math.abs(row.getBoundingClientRect().top - was) > 1) { await frame(); far = Math.max(far, Math.abs(row.getBoundingClientRect().top - was)); }
    if (count() !== n) { n = count(); still = 0; }
  }
  return { far, came: count() - had, top: e.scrollTop };
}, by);
const scrollTo = (win: Page, top: number) => page(win).evaluate((e, y) => { e.scrollTop = y; }, top);
/** Two frames: what changed is drawn. */
const drawn = (win: Page) => win.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
/** What was copied, as plain words. */
const copies = (l: Launched): string[] => { try { return readFileSync(l.env.ATELIER_TEST_CLIPBOARD_LOG!, 'utf8').trim().split('\n').map((x) => { const c = JSON.parse(x) as string | { text: string }; return typeof c === 'string' ? c : c.text; }); } catch { return []; } };

async function show(l: Launched, density: 'Calm' | 'Normal' | 'Everything') {
  await l.win.getByRole('button', { name: /^What to show/ }).click();
  await l.win.getByRole('menuitemradio', { name: new RegExp(`^${density}`) }).click();
  // Picked with the mouse, the keyboard is back in the field.
  await expect(field(l.win)).toBeFocused();
  await drawn(l.win);
}

test('what Claude Code printed for a command opens at its beginning, what the shell did at its end; all of it too', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l, rows = (what: string) => Array.from({ length: 290 }, (_, i) => `${what} ${i + 1}`).join('\n');
    await reading(l, 'Checkout totals', (o) => new Story(o).prompt('Go on').says('Ready.').over(1).command('context', '', rows('part')).shell('npm test', rows('check')).toString());
    const its = chat(win), order = (of: Locator) => of.locator('.chat-out > *').evaluateAll((all) => all.map((e) => e.className));
    for (const [name, first, end, at] of [['/context', 'part 1', 'part 290', 'top'], ['npm test', 'check 1', 'check 290', 'bottom']] as const) {
      await line(its, `You ran ${name}`).click();
      const out = under(its, `You ran ${name}`), text = out.locator('pre').last(), here = at === 'top' ? first : end;
      await expect(text).toContainText(new RegExp(`\\b${here}\\b`));
      expect(await order(out)).toEqual(at === 'top' ? ['mono', 'chat-more'] : ['chat-more', 'mono']);
      await out.getByRole('button', { name: 'Show all 290 lines' }).click();
      await expect(text).toContainText(at === 'top' ? end : first);
      expect(await text.evaluate((e) => [e.scrollHeight > e.clientHeight + 100, e.scrollTop < 1 ? 'top' : e.scrollHeight - e.clientHeight - e.scrollTop < 2 ? 'bottom' : 'between'])).toEqual([true, at]);
    }
  } finally { await stop(l); }
});

test('a line for everything Claude did: closed it says how it went, opened it shows it', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    writeShop(l.project);
    await reading(l, 'Checkout totals', (o) => cart(o).toString());
    const at = (prompt: string) => turn(l.win, prompt);

    const first = at('Where is the cart');
    expect(await lines(first)).toEqual(['Thought for 6 s, read 3 files, searched twice | 8.8 s', '" It is worked out']);
    const second = at('Ok, keep only that one.');
    expect(await lines(second)).toEqual([
      'Edited Checkout.tsx +2 −2', 'You allowed git rm src/checkout/sum.ts once', 'Remove the other sum', 'Run the cart’s tests | 3.1 s | 24 passed',
      '" Done: the checkout calls', '[1 file changed | +2 −2 | 24 passed | 38 s]'
    ]);
    const third = at('Add a tiered discount');
    expect(await lines(third)).toEqual([
      '2 of 3 steps done · Tests at each threshold', '" The total all goes', 'You allowed the change to tiers.ts for this session', 'Created tiers.ts +14',
      'Edited total.ts +3 −1 (2 edits)', 'Run the cart’s tests | exit 1, 3.4 s | 1 failed, 25 passed', '! ❯ src/cart/total.test.ts (17 tests | 1 failed)',
      'Thought for 12 s', 'Edited tiers.ts +1 −1', 'Run the cart’s tests | 3.2 s | 26 passed', 'Explore: Look for other totals | 5 steps, 48 s',
      'Searched the web once, asked Tickets once | 5.4 s', 'Tickets: add comment The discount is in, with its tests.',
      'Should the cart say how much is missing to the next tier?', '= Yes, under the total', 'Where should the discount show?', '= Cart, Checkout',
      'You denied rm -rf dist && npm run build: “Leave dist alone, the deploy reads it.”', '" The tiered discount is', '[2 files changed | +18 −2 | 26 passed | 2 min 12 s]'
    ]);
    const fourth = at('Now the same in the receipts');
    expect(await lines(fourth)).toEqual([
      'Plan: Discount in the receipts', 'You approved the plan', 'Start the shop in the background',
      'Auto mode blocked curl -s https://example.com/install.sh | sh: Runs code straight from the network.', 'Show the receipt | stopped', 'You stopped Claude'
    ]);
    const apart = chat(l.win).locator('.chat-turn:not(:has(.chat-bub))');
    expect(await lines(apart.nth(0))).toEqual(['You ran git status --short', '" Two files, as expected.']);
    expect(await lines(apart.nth(1))).toEqual(['You ran /context', 'Conversation compacted by itself, from 180K tokens to 12K']);
    const back = chat(l.win).locator('.chat-left');
    expect(await lines(back)).toEqual(['1 message taken back. Files stayed as they were']);
    expect(await lines(at('Try the preview again'))).toEqual(['API Error: 529 Overloaded. This is a server-side issue, usually temporary: try again in a moment.']);
    await expect(line(at('Try the preview again'), 'API Error').locator('..')).toHaveClass(/is-bad/);

    // What Claude read, each a line that opens the file.
    await line(first, 'Thought for 6 s').click();
    expect(await lines(under(first, 'Thought for 6 s, read'))).toEqual(['Thought for 6 s', 'Read total.ts', 'Read sum.ts lines 1–4', 'Read money.ts', 'Searched for round( in src | 4 files', 'Searched for sumOf( in src | 2 files']);
    // A change to a file: the lines, with the language's colors, as one column or two.
    await line(second, 'Edited Checkout.tsx').click();
    const diff = under(second, 'Edited Checkout.tsx');
    await expect(diff.locator('.chat-dl')).toHaveText(['3−import { sum } from \'./sum\';', '3+import { total } from \'../cart/total\';', '4', '5export function Checkout({ cart }: { cart: Cart }) {', '6−  const due = sum(cart.lines);', '6+  const due = total(cart.lines);']);
    await expect(diff.locator('.chat-dpath')).toHaveText('src/checkout/Checkout.tsx');
    await expect(diff.locator('.chat-dt span', { hasText: 'import' }).first()).toHaveCSS('color', /rgb/);
    // A command: what it was, and what it printed in the terminal's colors; a failure opens on its first line of error.
    await line(third, '1 failed').click();
    const failed = under(third, '1 failed');
    await expect(failed.locator('.chat-given')).toHaveText('npx vitest run src/cart\n');
    await expect(failed.locator('.chat-out-bad')).toContainText('src/cart/total.test.ts (17 tests | 1 failed)');
    await expect(failed.locator('pre').last()).toContainText('AssertionError: expected 28500 to be 27000');
    await expect(third.locator('.chat-first')).toHaveCount(0);
    // An agent's report, a page's address, a service's answer.
    await line(third, 'Explore').click();
    await expect(under(third, 'Explore')).toContainText('Two more places work out a total');
    await line(third, 'Searched the web once').click();
    await line(third, 'rounding a discount before tax').click();
    await expect(third.getByRole('link', { name: /Rounding money/ })).toHaveAttribute('href', 'https://example.com/rounding');
    await line(third, 'Tickets: get ticket').click();
    await expect(under(third, 'Tickets: get ticket')).toContainText('fields: ["title","status"]');
    await expect(under(third, 'Tickets: get ticket')).toContainText('"title": "Tiered discount in the cart"');
    // A question: what wasn't chosen is there too.
    await line(third, 'Where should the discount show?').click();
    await expect(under(third, 'Where should the discount show?').locator('li')).toHaveText(['Cart Its summary', 'Checkout Above the total', 'Receipt The mail sent after']);
    await expect(under(third, 'Where should the discount show?').locator('li.is-on')).toHaveCount(2);
    // The plan is there to be read; to-dos open.
    await expect(under(fourth, 'Plan').locator('ol > li').nth(1)).toHaveText('Show it above the total.');
    await line(third, '2 of 3 steps').click();
    await expect(under(third, '2 of 3 steps').locator('li.is-completed')).toHaveText(['The tiers, in a file of their own', 'Take them off the total']);
    // Turns taken back, still there to read.
    await line(back, 'taken back').click();
    await expect(back).toContainText('I would add a job to the queue.');
    await rested(l.win);
    await look(l.win, `${SHOTS}/reading-open.png`, { settle: 200 });

    // Closed again, it is as it was; opened by hand, it stays so in the terminal's turn and after a reload.
    await line(third, '1 failed').click();
    await expect(third.locator('.chat-first')).toHaveCount(1);
    await menu(l.app, 'Toggle Chat');
    await expect(terminal(l.win)).toBeVisible();
    await menu(l.app, 'Toggle Chat');
    await expect(under(second, 'Edited Checkout.tsx').locator('.chat-dl')).toHaveCount(6);
  } finally { await stop(l); }
});

test('how much is shown: failures at every measure, and what is being read stays where it is', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    writeShop(l.project);
    await reading(l, 'Checkout totals', (o) => cart(o).toString());
    const third = turn(l.win, 'Add a tiered discount');
    await scrollTo(l.win, 700);
    await drawn(l.win);

    await l.win.getByRole('button', { name: 'What to show: Normal' }).click();
    const items = l.win.getByRole('menuitemradio');
    await expect(items).toHaveCount(3);
    await expect(items.nth(1)).toBeChecked();
    await expect(items.nth(1)).toBeFocused();
    await look(l.win, `${SHOTS}/density-menu.png`, { settle: 250 });
    // By the keyboard: the arrows go round, Escape changes nothing and gives the keyboard back to the eye.
    await l.win.keyboard.press('ArrowDown');
    await l.win.keyboard.press('ArrowDown');
    await expect(items.nth(0)).toBeFocused();
    await l.win.keyboard.press('ArrowUp');
    await expect(items.nth(2)).toBeFocused();
    await l.win.keyboard.press('Escape');
    await expect(items).toHaveCount(0);
    await expect(l.win.getByRole('button', { name: 'What to show: Normal' })).toBeFocused();

    await show(l, 'Calm');
    expect(await lines(third)).toEqual([
      '" The total all goes', 'Created tiers.ts +14', 'Edited total.ts +3 −1 (2 edits)', 'Run the cart’s tests | exit 1, 3.4 s | 1 failed, 25 passed',
      '! ❯ src/cart/total.test.ts (17 tests | 1 failed)', 'Edited tiers.ts +1 −1', 'Run the cart’s tests | 3.2 s | 26 passed', 'Should the cart say how much is missing to the next tier?', '= Yes, under the total',
      'Where should the discount show?', '= Cart, Checkout', 'You denied rm -rf dist && npm run build: “Leave dist alone, the deploy reads it.”', '" The tiered discount is', '[2 files changed | +18 −2 | 26 passed | 2 min 12 s]'
    ]);
    await look(l.win, `${SHOTS}/density-calm.png`, { settle: 200 });
    await show(l, 'Everything');
    await expect(third.locator('.chat-line.is-open')).not.toHaveCount(0);
    await expect(third.locator('.chat-l[aria-expanded="false"]')).toHaveCount(0);
    await look(l.win, `${SHOTS}/density-all.png`, { settle: 200 });
    // It holds in the other windows and after a restart: it is kept with the window's own things.
    expect(await l.win.evaluate(() => localStorage.getItem('atelier.chat.density'))).toBe('all');

    // At any point of the conversation, the row that was being read is where it was.
    await show(l, 'Normal');
    for (const at of [300, 700, 1000, 1250]) {
      await scrollTo(l.win, at);
      await drawn(l.win);
      const was = (await firstRow(l.win))!;
      for (const next of ['Everything', 'Normal'] as const) {
        await show(l, next);
        expect(await moved(l.win, was), `${next} from ${at}: ${was.row}`).toBeLessThanOrEqual(1);
      }
    }
    // At its end it stays there.
    await l.win.locator('.chat-latest').click();
    await expect.poll(() => fromEnd(l.win)).toBeLessThanOrEqual(1);
    for (const next of ['Everything', 'Calm', 'Normal'] as const) {
      await show(l, next);
      await expect.poll(() => fromEnd(l.win), { message: next }).toBeLessThanOrEqual(1);
    }

    // From the conversation's own menu and from the palette too.
    await l.win.locator('.chat-say').last().click({ button: 'right', position: { x: 4, y: 4 } });
    await l.win.getByRole('menuitem', { name: 'What to Show' }).hover();
    await l.win.getByRole('menuitemradio', { name: 'Everything' }).click();
    await expect(l.win.getByRole('button', { name: 'What to show: Everything' })).toBeVisible();
    await palette(l, 'show in the chat');
    await entry(l.win, 'Calm').click();
    await expect(l.win.getByRole('button', { name: 'What to show: Calm' })).toBeVisible();
  } finally { await stop(l); }
});

test('nothing moves under who is reading: earlier messages as the page goes up, new ones below, and the way back to the end', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    let story!: Story;
    await reading(l, 'A long one', (o) => (story = chatter(new Story(o), 90)).toString());
    const { win } = l, turns = chat(win).locator('.chat-col > .chat-turn');
    // It opens at its end, on the last turns only.
    await expect.poll(() => fromEnd(win)).toBeLessThanOrEqual(1);
    await expect(win.locator('.chat-latest')).toHaveCount(0);
    expect(await turns.count()).toBeLessThan(90);
    await expect(chat(win)).toContainText('Prompt 90.');

    // Up to the first message, however many times earlier ones come: what is in sight stays there.
    const pages: number[] = [];
    for (let i = 0, top = 1; i < 400 && top > 0; i++) {
      const up = await goUp(win, 700);
      expect(up.far, `step ${i}, as ${up.came} turns came`).toBeLessThanOrEqual(1);
      if (up.came > 0) pages.push(up.came);
      top = up.top;
    }
    // A page at a time: with its place kept, there is enough above it again.
    expect(pages).toEqual([20, 20, 10]);
    await expect(win.locator('.chat-older')).toHaveCount(0);

    // Claude goes on: the page stays where it is, and there is a way to the end.
    await scrollTo(win, 5000);
    await drawn(win);
    const here = (await firstRow(win))!, file = transcript(l).file, written = story.lines.length;
    chatter(story, 3, 91);
    appendFileSync(file, `${story.lines.slice(written).map((x) => JSON.stringify(x)).join('\n')}\n`);
    await expect(chat(win)).toContainText('Prompt 93.');
    await expect(turns).toHaveCount(93);
    expect(await moved(win, here)).toBeLessThanOrEqual(1);
    await expect(win.locator('.chat-latest')).toBeVisible();
    await win.locator('.chat-latest').click();
    await expect.poll(() => fromEnd(win)).toBeLessThanOrEqual(1);
    await expect(win.locator('.chat-latest')).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    // At the end, it follows.
    const then = story.lines.length;
    chatter(story, 2, 94);
    appendFileSync(file, `${story.lines.slice(then).map((x) => JSON.stringify(x)).join('\n')}\n`);
    await expect(chat(win)).toContainText('Prompt 95.');
    await expect.poll(() => fromEnd(win)).toBeLessThanOrEqual(1);

    // Left in the middle for the terminal, it is there on the way back; left at the end, at the end.
    await scrollTo(win, (await page(win).evaluate((e) => e.scrollHeight)) - 2600);
    await drawn(win);
    const left = (await firstRow(win))!;
    await menu(l.app, 'Toggle Chat');
    await expect(terminal(win)).toBeVisible();
    await menu(l.app, 'Toggle Chat');
    await expect(chat(win)).toBeVisible();
    await rested(win);
    await expect.poll(async () => (await moved(win, left)) ?? 9999).toBeLessThanOrEqual(1);
    await win.locator('.chat-latest').click();
    await expect.poll(() => fromEnd(win)).toBeLessThanOrEqual(1);
    await menu(l.app, 'Toggle Chat');
    await menu(l.app, 'Toggle Chat');
    await expect.poll(() => fromEnd(win)).toBeLessThanOrEqual(1);
    // It is back with its last messages alone, however many had been read.
    expect(await turns.count()).toBeLessThanOrEqual(40);

    // Its file written anew while the first messages are being read: they are to be asked for again, and it goes to its end.
    await expect(async () => { await scrollTo(win, 0); await expect(turns).toHaveCount(95, { timeout: 100 }); }).toPass();
    await scrollTo(win, 300);
    await expect(win.locator('.chat-latest')).toBeVisible();
    writeFileSync(`${file}.new`, story.toString());
    renameSync(`${file}.new`, file);
    await expect.poll(() => turns.count()).toBeLessThanOrEqual(60);
    await expect.poll(() => fromEnd(win)).toBeLessThanOrEqual(1);
    await expect(win.locator('.chat-latest')).toHaveCount(0);
    await expect(chat(win)).toContainText('Prompt 95.');
  } finally { await stop(l); }
});

test('the prompt being read stays at the top, and brings back to it', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    writeShop(l.project);
    await reading(l, 'Checkout totals', (o) => cart(o).toString());
    const { win } = l, third = turn(win, 'Add a tiered discount'), pin = third.locator('.chat-pin button');
    await scrollTo(win, 0);
    await drawn(win);
    await expect(pin).toBeHidden();
    await third.locator('.chat-l', { hasText: 'Explore' }).evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await drawn(win);
    await expect(pin).toBeInViewport();
    await expect(pin).toHaveText('Add a tiered discount: 5% from 100, 10% from 250. It must show in the cart and in the checkout, as in the picture.');
    // At the very top of the page, over what scrolls under it.
    const [p, button] = [(await page(win).boundingBox())!, (await pin.boundingBox())!];
    expect(button.y - p.y).toBeLessThanOrEqual(6);
    expect(await win.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('.chat-pin'), [button.x + 40, button.y + 12])).toBe(true);
    await look(win, `${SHOTS}/pinned.png`, { settle: 200 });
    await pin.click();
    await drawn(win);
    await expect(third.locator('.chat-pics')).toBeInViewport();
    await expect(third.locator('.chat-bub')).toBeInViewport();
    await expect(pin).toBeHidden();
    // It goes with its turn: never over the next one's prompt.
    const next = turn(win, 'Now the same in the receipts').locator('.chat-bub');
    for (const above of [60, 30, 8]) {
      await next.evaluate((e, y) => { const at = e.closest('.chat-scroll')!; at.scrollTop += e.getBoundingClientRect().top - at.getBoundingClientRect().top - y; }, above);
      await drawn(win);
      const [b, c] = [(await next.boundingBox())!, (await pin.boundingBox())!];
      expect(c.y + c.height, `${above}`).toBeLessThanOrEqual(b.y);
    }
  } finally { await stop(l); }
});

test('with the keyboard alone: it scrolls, its lines open, their menu too, and nothing reaches the terminal', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    writeShop(l.project);
    await reading(l, 'Checkout totals', (o) => cart(o).toString());
    const { win } = l, second = turn(win, 'Ok, keep only that one.');
    await expect(field(win)).toBeFocused();
    await win.keyboard.press('Shift+Tab');
    await expect(page(win)).toBeFocused();
    await win.keyboard.press('Home');
    await expect.poll(() => page(win).evaluate((e) => e.scrollTop)).toBe(0);
    await win.keyboard.press('End');
    await expect.poll(() => fromEnd(win)).toBeLessThanOrEqual(1);
    // Also while the page is still on its way up: the browser takes a moment for that, and nothing stops it.
    const latest = chat(win).getByRole('button', { name: 'Latest' });
    for (const [up, down] of [['Home', 'End'], ['PageUp', 'End'], ['Meta+ArrowUp', 'Meta+ArrowDown']] as const) for (const after of [0, 40, 90]) {
      await win.keyboard.press(up);
      if (after > 0) { await expect.poll(() => fromEnd(win), { intervals: [1] }).toBeGreaterThan(1); await win.waitForTimeout(after); }
      await win.keyboard.press(down);
      await win.waitForTimeout(400);
      expect(await fromEnd(win), `${up}, ${down} after ${after}`).toBeLessThanOrEqual(1);
      await expect(latest).toHaveCount(0);
    }
    // The button too, which has no key to turn the page round.
    await win.keyboard.press('Home');
    await latest.dispatchEvent('click');
    await win.waitForTimeout(400);
    expect(await fromEnd(win)).toBeLessThanOrEqual(1);
    await expect(latest).toHaveCount(0);
    // What is above takes another height, and the browser moves the page for that: it is still at its end, as nobody went anywhere.
    await expect(field(win)).toBeFocused();
    await page(win).evaluate((e) => new Promise<void>((done) => requestAnimationFrame(() => {
      const first = e.querySelector<HTMLElement>('.chat-turn')!;
      first.style.minHeight = `${first.offsetHeight + 60}px`;
      e.scrollTop = e.scrollHeight - e.clientHeight - 80;
      requestAnimationFrame(() => requestAnimationFrame(() => done()));
    })));
    expect(await fromEnd(win)).toBeLessThanOrEqual(1);
    await expect(latest).toHaveCount(0);
    await win.keyboard.press('Shift+Tab');
    await expect(page(win)).toBeFocused();
    await win.keyboard.press('Escape');
    await expect(chat(win)).toBeVisible();
    await expect(field(win)).toBeFocused();

    // From the page, Tab goes through what can be used; Enter opens a line and leaves the keyboard on it.
    await scrollTo(win, 0);
    await page(win).focus();
    const names: string[] = [];
    for (let i = 0; i < 8; i++) {
      await win.keyboard.press('Tab');
      names.push(await win.evaluate(() => (document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.querySelector('.chat-t')?.textContent ?? document.activeElement?.textContent ?? '').trim()));
    }
    expect(names).toEqual(['Copy Message', 'Thought for 6 s, read 3 files, searched twice', 'src/cart/total.ts', 'src/checkout/sum.ts', 'Copy Answer', 'Copy Message', 'Edited Checkout.tsx +2 −2', 'Remove the other sum']);
    await win.keyboard.press('Enter');
    await expect(under(second, 'Remove the other sum')).toContainText('rm \'src/checkout/sum.ts\'');
    await expect(line(second, 'Remove the other sum')).toBeFocused();
    await win.keyboard.press('Enter');
    await expect(under(second, 'Remove the other sum')).toHaveCount(0);
    await line(second, 'Remove the other sum').press('Shift+F10');
    await expect(win.getByRole('menuitem')).toHaveText(['Copy Command', 'Copy Output']);
    await win.keyboard.press('ArrowDown');
    await win.keyboard.press('Enter');
    await expect.poll(() => copies(l)).toEqual(['git rm src/checkout/sum.ts']);
    await expect(line(second, 'Remove the other sum')).toBeFocused();
    // Escape goes back to the field: the terminal under it never gets it, nor what is written there.
    await win.keyboard.press('Escape');
    await win.keyboard.type('nobody reads this');
    await expect(field(win)).toHaveValue('nobody reads this');
    await menu(l.app, 'Toggle Chat');
    await expect(terminal(win).locator('.xterm-rows')).toContainText('Try "fix the tests"');
    await expect(terminal(win).locator('.xterm-rows')).not.toContainText('nobody reads this');
  } finally { await stop(l); }
});

test('from the middle of a conversation, Tab goes to what is in sight', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    await reading(l, 'A long one', (o) => chatter(new Story(o), 40).toString());
    const { win } = l;
    await expect.poll(() => fromEnd(win)).toBeLessThanOrEqual(1);
    await goUp(win, 1500);
    await page(win).focus();
    const was = await page(win).evaluate((e) => [e.scrollTop, e.querySelectorAll('.chat-col > .chat-turn').length]);
    await win.keyboard.press('Tab');
    const on = () => page(win).evaluate((e) => {
      const a = document.activeElement!.getBoundingClientRect(), p = e.getBoundingClientRect();
      return { inside: e !== document.activeElement && e.contains(document.activeElement), sight: a.height > 0 && a.top >= p.top && a.bottom <= p.bottom, at: [e.scrollTop, e.querySelectorAll('.chat-col > .chat-turn').length] };
    });
    expect(await on()).toEqual({ inside: true, sight: true, at: was });
    // And back out of it, to the page.
    const first = await win.evaluateHandle(() => document.activeElement);
    await win.keyboard.press('Tab');
    await win.keyboard.press('Shift+Tab');
    expect(await first.evaluate((e) => e === document.activeElement)).toBe(true);
  } finally { await stop(l); }
});

test('a long text pasted in a prompt is a word of it, there to be opened; a short one is read where it is', async () => {
  const l = await launch({ size: [1166, 700] });
  try {
    const log = Array.from({ length: 64 }, (_, i) => `at checkout ${i + 1}: total is ${(i * 1.1).toFixed(2)}`).join('\n'), note = 'Round at the end.\nNever in the middle.\nTwo decimals.\nHalf goes up.', again = 'And again, from the top. '.repeat(20).trim();
    await reading(l, 'Checkout totals', (o) => new Story(o).prompt(`Why does this fail?${block(log)}\nThe rule is${block(note)}\nSee both. ${again}`).says('A total is rounded twice.\n\n'.repeat(40)).over(3).toString());
    const { win } = l, bubble = chat(win).locator('.chat-bub'), chip = bubble.getByRole('button', { name: /^Pasted text #1/ });
    await scrollTo(win, 0);
    await expect(bubble).toHaveText(`Why does this fail?Pasted text #164 lines The rule is ${note} See both. ${again}`);
    await expect(bubble.locator('.chat-chip')).toHaveCount(1);
    // A line with one is as high as any other.
    const high = await bubble.evaluate((e) => {
      const r = document.createRange(), top = (words: string) => { const n = [...e.childNodes].find((x) => x.nodeType === 3 && x.textContent!.includes(words))!, at = n.textContent!.indexOf(words); r.setStart(n, at); r.setEnd(n, at + words.length); return r.getBoundingClientRect().top; };
      return { its: 2 * (top('The rule is') - top('Why does')), two: top('Two decimals') - top('Round at') };
    });
    expect(Math.abs(high.its - high.two), JSON.stringify(high)).toBeLessThanOrEqual(1);
    await look(win, `${SHOTS}/pasted.png`, { settle: 300 });

    // With the keyboard: whole, and back where it was.
    const at = await page(win).evaluate((e) => e.scrollTop);
    await chip.focus();
    await win.keyboard.press('Enter');
    const open = win.getByRole('dialog', { name: 'Pasted text #1' });
    await expect(open).toContainText('at checkout 1: total is 0.00');
    await expect(open).toContainText('at checkout 64: total is 69.30');
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    await look(win, `${SHOTS}/pasted-open.png`, { settle: 300 });
    await win.keyboard.press('Escape');
    await expect(open).toHaveCount(0);
    await expect(chip).toBeFocused();
    expect(await page(win).evaluate((e) => e.scrollTop)).toBe(at);

    // Copied, the message is what was written and pasted, with nothing of Claude Code's around it.
    await bubble.hover();
    await chat(win).getByRole('button', { name: 'Copy Message' }).click();
    const whole = `Why does this fail?\n${log}\nThe rule is\n${note}\nSee both. ${again}`;
    await expect.poll(() => copies(l)).toEqual([whole]);
    // So it is where its words are selected, with that word among them; a part of them is that part.
    await bubble.evaluate((e) => window.getSelection()!.selectAllChildren(e));
    await copySelected(l);
    await expect.poll(() => copies(l)).toEqual([whole, whole]);
    await bubble.evaluate((e) => window.getSelection()!.setBaseAndExtent(e.firstChild!, 9, e.lastChild!, 0));
    await copySelected(l);
    await expect.poll(() => copies(l).at(-1)).toBe(`this fail?\n${log}`);

    // On the line that stays at the top it is a word that isn't pressed by itself: the line brings back to the message.
    await scrollTo(win, 500);
    const pin = chat(win).locator('.chat-pin button');
    await expect(pin).toBeVisible();
    await expect(pin).toHaveText(/^Why does this fail\?Pasted text #164 lines The rule is Round at the end\. Never in the middle\./);
    expect(await pin.evaluate((e) => e.scrollHeight - e.clientHeight)).toBe(0);
    await look(win, `${SHOTS}/pasted-pin.png`, { settle: 300 });
    await pin.locator('.chat-chip').click();
    await expect(open).toHaveCount(0);
    await expect(bubble).toBeInViewport();

    // As narrow as a pane gets, and in a light theme.
    await win.evaluate(() => (window as unknown as { atelier: { settings: { set(v: object): Promise<unknown> } } }).atelier.settings.set({ theme: 'daylight' }));
    await l.app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(760, 700); });
    await rested(win);
    await scrollTo(win, 0);
    expect(await layoutProblems(chat(win), ['.chat-chip', '.chat-ops'])).toEqual(NO_PROBLEMS);
    expect(await page(win).evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    await look(win, `${SHOTS}/pasted-narrow.png`, { settle: 300 });
  } finally { await stop(l); }
});

test('a prompt in a script that goes from right to left is laid out as one', async () => {
  const l = await launch({ size: [1166, 700] });
  try {
    await reading(l, 'Prices', (o) => new Story(o).prompt('أضف خصمًا إلى السلة، ثم شغّل الاختبارات').says('تم.\n\n'.repeat(60)).over(3).toString());
    const { win } = l, direction = (e: Element) => getComputedStyle(e).direction;
    expect(await chat(win).locator('.chat-bub').evaluate(direction)).toBe('rtl');
    expect(await chat(win).locator('.chat-pin button').evaluate(direction)).toBe('rtl');
    // It still stands at the right, where what the person writes is.
    const bubble = (await chat(win).locator('.chat-bub').boundingBox())!, column = (await chat(win).locator('.chat-col').boundingBox())!;
    expect(Math.abs(bubble.x + bubble.width - column.x - column.width)).toBeLessThanOrEqual(1);
  } finally { await stop(l); }
});

test('words are selected and copied, files open here, pictures grow, links leave, and the strip goes to the changes', async () => {
  const l = await launch({ size: [1280, 900], extra: { ATELIER_TEST_URL_LOG: join(mkdtempSync(join(tmpdir(), 'atl-urls-')), 'urls.log') } });
  try {
    writeShop(l.project);
    await reading(l, 'Checkout totals', (o) => cart(o).toString());
    const { win } = l, first = turn(win, 'Where is the cart'), third = turn(win, 'Add a tiered discount');
    // A selection, copied by the keys and by the menu.
    await first.locator('.chat-words').first().scrollIntoViewIfNeeded();
    await first.locator('.chat-words').first().click({ clickCount: 3, position: { x: 60, y: 10 } });
    const words = (await win.evaluate(() => window.getSelection()!.toString())).trim();
    expect(words).toMatch(/^It is worked out in/);
    await first.locator('.chat-words').first().click({ button: 'right', position: { x: 60, y: 10 } });
    await win.getByRole('menuitem', { name: 'Copy', exact: true }).click();
    await expect.poll(() => copies(l).at(-1)).toBe(words);
    // What was said is what is selected of all of it, not what was done for it.
    await page(win).focus();
    await win.keyboard.press('Meta+a');
    const all = await win.evaluate(() => window.getSelection()!.toString());
    expect(all).toContain('Should the cart say how much is missing to the next tier?');
    expect(all).toContain('API Error: 529 Overloaded.');
    expect(all).not.toMatch(/Thought for|Run the cart’s tests|1 file changed|Show Changes|Copy/);
    // The message and the answer, whole.
    await first.hover();
    await first.getByRole('button', { name: 'Copy Message' }).click();
    await expect.poll(() => copies(l).at(-1)).toBe('Where is the cart’s total worked out? In the checkout I sometimes see a cent less.');
    await first.getByRole('button', { name: 'Copy Answer' }).click();
    await expect.poll(() => copies(l).at(-1)).toMatch(/^It is worked out in \*\*two places\*\*/);
    await expect(first.getByRole('button', { name: 'Copy Answer' })).toHaveText('Copied');

    // A button leaves what is selected as it is, and the keyboard with it; the words let go of it.
    expect(await win.evaluate(() => window.getSelection()!.toString())).toBe(all);
    await first.locator('.chat-words').first().click({ position: { x: 60, y: 10 } });
    // The picture, as large as it is; a click or Escape puts it back.
    const pic = third.getByRole('button', { name: 'Picture 1' });
    await pic.scrollIntoViewIfNeeded();
    await expect(pic.locator('img')).toBeVisible();
    await pic.click();
    const large = win.getByRole('dialog', { name: 'Picture 1' });
    await expect(large.locator('img')).toBeVisible();
    await look(win, `${SHOTS}/picture.png`, { settle: 200 });
    await win.keyboard.press('Escape');
    await expect(large).toHaveCount(0);
    await expect(pic).toBeFocused();

    // A page opens in the browser, by its real address.
    await line(third, 'Searched the web once').click();
    await line(third, 'rounding a discount before tax').click();
    const link = third.getByRole('link', { name: /Discounts and VAT/ });
    await expect(link).toHaveAttribute('data-tip', 'https://docs.example.org/vat/discounts?lang=en');
    await link.click();
    await expect.poll(() => { try { return readFileSync(l.env.ATELIER_TEST_URL_LOG!, 'utf8'); } catch { return ''; } }).toContain('https://docs.example.org/vat/discounts?lang=en');

    // The strip goes to what this session changed.
    await menu(l.app, 'Changes');
    await expect(win.locator('.changes-panel, .side-changes').first()).toBeHidden();
    await third.getByRole('button', { name: 'Show Changes' }).click();
    await expect(win.getByText('Changes', { exact: true }).first()).toBeVisible();

    // A file Claude read opens in Atelier's editor, at its line, and the chat is there when its tab is back.
    await line(first, 'Thought for 6 s').click();
    await line(first, 'Read sum.ts').click();
    await expect(win.locator('.cm-content')).toContainText('export const sum');
    await expect(chat(win)).toHaveCount(0);
    await win.locator('.tab', { hasText: 'Checkout totals' }).click();
    await expect(line(first, 'Read sum.ts')).toBeInViewport();
    // One that isn't there any more says so.
    await line(first, 'Read total.ts').click({ button: 'right' });
    await expect(win.getByRole('menuitem')).toHaveText(['Open File', 'Copy Path']);
    await win.keyboard.press('Escape');
  } finally { await stop(l); }
});

test('a conversation that isn\'t there yet, one that is long to say, one with nothing to show', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    await reading(l, 'Alfa', (o) => new Story(o).prompt(`Look at this log:\n${Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n')}`).says('I see.').over(1).toString());
    const { win } = l, bubble = chat(win).locator('.chat-bub');
    await expect(bubble).toContainText('line 10');
    await expect(bubble).not.toContainText('line 40');
    // It stands under the words, where they begin, however short the last line is.
    const under = () => bubble.evaluate((e) => { const text = document.createRange(), more = e.querySelector('button')!; text.selectNodeContents(e.firstChild!); const [t, b] = [text.getBoundingClientRect(), more.getBoundingClientRect()]; return b.top >= t.bottom && b.left + parseFloat(getComputedStyle(more).paddingLeft) - t.left; });
    expect(await under()).toBe(0);
    await bubble.getByRole('button', { name: 'Show all' }).click();
    await expect(bubble).toContainText('line 60');
    await bubble.getByRole('button', { name: 'Show less' }).click();
    await expect(bubble).not.toContainText('line 40');
    // Written by hand, an empty file: there is nothing to say.
    writeFileSync(transcript(l).file, '');
    await menu(l.app, 'Toggle Chat');
    await menu(l.app, 'Toggle Chat');
    await expect(chat(win)).toContainText('No messages yet');
    await expect(face(win, 'Chat')).toBeChecked();
  } finally { await stop(l); }
});

test('a conversation that can\'t be read says so, and leads to the terminal', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    const { win } = l;
    await claudeSession(win, 'Alfa');
    const t = transcript(l);
    writeFileSync(t.file, new Story(t).prompt('Hello').says('Hello to you.').over(1).toString());
    chmodSync(t.file, 0o000);
    await face(win, 'Chat').click();
    await expect(chat(win)).toContainText('This conversation can’t be read');
    await look(win, `${SHOTS}/unreadable.png`, { settle: 200 });
    await chat(win).getByRole('button', { name: 'Open Terminal' }).click();
    await expect(chat(win)).toHaveCount(0);
    await expect(terminal(win)).toBeVisible();
    await expect(terminal(win).locator('textarea')).toBeFocused();
    // Readable again, it is read.
    chmodSync(t.file, 0o644);
    await face(win, 'Chat').click();
    await expect(chat(win)).toContainText('Hello to you.');
  } finally { await stop(l); }
});

test('it fits: closed and open, from a whole window to a narrow pane', async () => {
  const l = await launch({ size: [1400, 900] });
  try {
    writeShop(l.project);
    await reading(l, 'Checkout totals', (o) => cart(o).toString());
    const { win } = l, host = chat(win);
    const parts = ['.chat-l:not(.is-wrap)', '.chat-bub', '.chat-pic', '.chat-ops', '.chat-strip', '.chat-btn', '.chat-dhead', '.chat-diff', '.chat-out pre', '.chat-pick', '.chat-said', '.chat-more'];
    // A turn out of sight keeps the size it had, whatever is in it: here they are all looked at.
    await win.addStyleTag({ content: '.chat-turn, .chat-steps > .chat-line { content-visibility: visible !important; }' });
    // Lines and bubbles meant to be read whole take the lines they need.
    const fits = async (name: string) => {
      const p = await layoutProblems(host, parts);
      expect({ ...p, wrapped: p.wrapped.filter((w) => !w.startsWith('.chat-bub')) }, name).toEqual(NO_PROBLEMS);
      expect(await page(win).evaluate((e) => e.scrollWidth - e.clientWidth), `${name}: sideways`).toBe(0);
    };
    await menu(l.app, 'Changes');
    for (const [name, width] of [['wide', 1400], ['window', 1166], ['small', 830], ['narrow', 690]] as const) {
      await l.app.evaluate(({ BrowserWindow }, w) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w, 900); }, width);
      await rested(win);
      await fits(`${name}, closed`);
      await scrollTo(win, 0);
      await look(win, `${SHOTS}/fits-${name}.png`, { settle: 200 });
    }
    // No room for the eye in so narrow a bar: the palette has it.
    await expect(win.getByRole('button', { name: /^What to show/ })).toBeHidden();
    await palette(l, 'show in the chat');
    await entry(win, 'Everything').click();
    for (const [name, width] of [['narrow', 690], ['small', 830], ['wide', 1400]] as const) {
      await l.app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setContentSize(w, 900), width);
      await rested(win);
      await fits(`${name}, everything`);
      await turn(win, 'Ok, keep only that one.').evaluate((e) => e.scrollIntoView());
      await look(win, `${SHOTS}/fits-${name}-all.png`, { settle: 200 });
    }
    // Two columns where there is room for them; in a narrow pane the same change is one, and there is nothing to choose.
    const change = turn(win, 'Ok, keep only that one.').locator('.chat-in', { has: win.locator('.chat-dhead') });
    await change.getByRole('radio', { name: 'Side by Side' }).click();
    await expect(change.locator('.chat-dpair')).toHaveCount(4);
    await fits('wide, side by side');
    await look(win, `${SHOTS}/fits-wide-split.png`, { settle: 200 });
    await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(690, 900));
    await expect(change.locator('.chat-dpair')).toHaveCount(0);
    await expect(change.locator('.chat-dl')).toHaveCount(6);
    await expect(change.getByRole('radio', { name: 'Side by Side' })).toHaveCount(0);
    await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1400, 900));
    await expect(change.locator('.chat-dpair')).toHaveCount(4);
  } finally { await stop(l); }
});
