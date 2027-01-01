import { expect, test, type Page } from '@playwright/test';
import { appendFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Story, chatter, shop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, command, cwdOf, face, field, fromEnd, launch, menu, reading, reopen, say, stop, transcript, type Launched } from './chat-app';
import { talking } from './chat-talk';
import { NO_PROBLEMS, eachFrame, layoutProblems, rested, type Frames } from './layout';
import { look } from './shots';

// The way through a conversation by what the person wrote: a mark for each message at the side of the page, the keys that
// go from one to the next, and what came while nobody looked.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const page = (win: Page) => chat(win).getByRole('log');
const rail = (win: Page) => chat(win).getByRole('slider', { name: 'Your messages' });
const marks = (win: Page) => rail(win).locator('.chat-tick');
const tip = (win: Page) => rail(win).locator('.tooltip');
/** Which message the marks say is being read. */
const at = (win: Page) => rail(win).getAttribute('aria-valuenow').then(Number);
/** How far under the page's top a message's turn begins; null: it isn't on the page. */
const start = (win: Page, words: string) => page(win).evaluate((e, w) => {
  const turn = [...e.querySelectorAll('.chat-col > .chat-turn')].find((t) => t.querySelector('.chat-bub')?.textContent?.startsWith(w));
  return turn ? Math.round(turn.getBoundingClientRect().top - e.getBoundingClientRect().top) : null;
}, words);
/** It is at the top of the page; the first one, with the page at its very top. */
const begins = async (win: Page, words: string) => { await expect.poll(() => start(win, words), words).toBe(words === 'Prompt 1.' ? 20 : 12); };
/** By hand, as with the wheel: a page that is still on its way to its end isn't any more. */
const scrollTo = (win: Page, top: number) => page(win).evaluate((e, y) => { e.dispatchEvent(new WheelEvent('wheel')); e.scrollTop = y; }, top);
const size = (l: Launched, w: number, h: number) => l.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w!, h!); }, [w, h]);
const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: { settings: { set(v: object): Promise<unknown> } } }).atelier.settings.set(v), to);
/** Every question about the marks, from here on. */
const asked = async (l: Launched) => {
  await l.app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers, was = handlers.get('chat:marks')!;
    (globalThis as unknown as { asked: number }).asked = 0;
    handlers.set('chat:marks', (...a) => { (globalThis as unknown as { asked: number }).asked++; return was(...a); });
  });
  return () => l.app.evaluate(() => (globalThis as unknown as { asked: number }).asked);
};

test('a mark for each message, back to the first: what came of it, which one is being read, and the way there', async () => {
  const l = await launch({ size: [1600, 900] });
  try {
    let story!: Story;
    await reading(l, 'A long one', (o) => (story = chatter(new Story(o), 40)).toString());
    const { win } = l;
    await expect(marks(win)).toHaveCount(40);
    // The page has the last turns alone; the changes of the others are known all the same.
    await expect(rail(win).locator('.is-changed')).toHaveCount(8);
    expect(await marks(win).evaluateAll((all) => all.flatMap((e, i) => (e.classList.contains('is-changed') ? [i + 1] : [])))).toEqual([5, 10, 15, 20, 25, 30, 35, 40]);
    expect(await at(win)).toBe(40);
    await expect(rail(win)).toHaveAttribute('aria-valuetext', /^40 of 40: Prompt 40\. .*, Files changed$/);
    expect(await rail(win).evaluate((e) => [e.getAttribute('aria-valuemin'), e.getAttribute('aria-valuemax'), e.getAttribute('aria-orientation')])).toEqual(['1', '40', 'vertical']);
    await look(win, `${SHOTS}/ticks.png`, { settle: 400 });

    // What it says under the pointer: its first words, when, what came of it.
    await marks(win).nth(9).hover();
    // Its year too, in any other.
    await expect(tip(win)).toHaveText(/^Prompt 10\.\w{3} 25 Nov(?: 2026)?, \d\d:\d\d · Files changed$/);
    await look(win, `${SHOTS}/ticks-tip.png`, { settle: 400 });
    // A click goes there, wherever it is, and the keyboard stays where it was.
    await marks(win).nth(9).click();
    await begins(win, 'Prompt 10.');
    expect(await at(win)).toBe(10);
    await expect(field(win)).toBeFocused();
    // What it said would be over what is to be read now. The next one says what it is as the pointer comes to it.
    await expect(tip(win)).toHaveCount(0);
    await marks(win).nth(10).hover();
    await expect(tip(win)).toContainText('Prompt 11.');
    // To one near, the page glides.
    await marks(win).nth(10).click();
    await begins(win, 'Prompt 11.');
    expect(await at(win)).toBe(11);
    // Scrolled by hand, the mark follows what is read.
    await page(win).evaluate((e) => { const t = [...e.querySelectorAll('.chat-col > .chat-turn')].find((x) => x.querySelector('.chat-bub')?.textContent?.startsWith('Prompt 13.'))!; e.dispatchEvent(new WheelEvent('wheel')); e.scrollTop += t.getBoundingClientRect().top - e.getBoundingClientRect().top + 60; });
    await expect.poll(() => at(win)).toBe(13);
    await win.locator('.chat-latest').click();
    await expect.poll(() => fromEnd(win)).toBe(0);
    await expect.poll(() => at(win)).toBe(40);

    // As the conversation goes on there is one more; not under the pointer, where nothing moves.
    const file = transcript(l).file, box = async (n: number) => Math.round((await marks(win).nth(n).boundingBox())!.y), was = story.lines.length;
    await marks(win).nth(20).hover();
    const y = await box(20);
    chatter(story, 2, 41);
    appendFileSync(file, `${story.lines.slice(was).map((x) => JSON.stringify(x)).join('\n')}\n`);
    await expect(chat(win)).toContainText('Prompt 42.');
    await expect(marks(win)).toHaveCount(40);
    expect(await box(20)).toBe(y);
    await win.mouse.move(600, 300);
    await expect(marks(win)).toHaveCount(42);
    expect(await at(win)).toBe(42);
  } finally { await stop(l); }
});

test('1,500 messages: a mark for several, and the way to each of them all the same', async () => {
  const l = await launch({ size: [1600, 900] });
  try {
    await reading(l, 'The longest', (o) => chatter(new Story(o), 1500).toString());
    const { win } = l;
    // One for 32, as few as it takes: there is no room for one for 16.
    await expect(marks(win)).toHaveCount(47);
    await expect(rail(win)).toHaveAttribute('aria-valuemax', '1500');
    expect(await at(win)).toBe(1500);
    await expect(rail(win).locator('.is-changed')).toHaveCount(47);
    await rested(win);
    for (const beside of ['.chat-tick', '.chat-turn', '.chat-dock']) expect(await layoutProblems(chat(win), ['.chat-marks', beside])).toEqual(NO_PROBLEMS);
    await marks(win).nth(10).hover();
    await expect(tip(win)).toHaveText(/^Prompt 321\.First of 32 messages · \w{3} 2\d Nov(?: 2026)?, \d\d:\d\d · Files changed in some$/);
    // Whole: what came of them is its last words.
    expect(await tip(win).locator('.tooltip-line').last().evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    await look(win, `${SHOTS}/ticks-many.png`, { settle: 400 });
    await marks(win).nth(10).click();
    await begins(win, 'Prompt 321.');
    expect(await at(win)).toBe(321);
    await win.mouse.move(600, 300);
    // One after the other from there, and all the way to both ends.
    await rail(win).focus();
    for (const [key, to] of [['ArrowDown', 322], ['ArrowUp', 321], ['PageDown', 331], ['PageUp', 321], ['Home', 1]] as const) { await win.keyboard.press(key); await begins(win, `Prompt ${to}.`); expect(await at(win), key).toBe(to); }
    await win.keyboard.press('End');
    await expect.poll(() => fromEnd(win)).toBe(0);
    expect(await at(win)).toBe(1500);
    await expect(chat(win)).toContainText('Prompt 1500.');
  } finally { await stop(l); }
});

/** The number of the message whose turn begins at the top of the page. */
const first = (win: Page) => page(win).evaluate((e) => {
  const turn = [...e.querySelectorAll('.chat-col > .chat-turn')].find((t) => Math.abs(t.getBoundingClientRect().top - e.getBoundingClientRect().top - 12) <= 1);
  return Number(/^Prompt (\d+)\./.exec(turn?.querySelector('.chat-bub')?.textContent ?? '')?.[1] ?? 0);
});

test('from message to message with the keys, in the conversation and from the empty field, where there is no room for marks too', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    await reading(l, 'A long one', (o) => chatter(new Story(o), 90).toString());
    const { win } = l, questions = await asked(l), top = () => page(win).evaluate((e) => e.scrollTop);
    await expect(rail(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    // From the end, up to the beginning of what is at the top, and on.
    await win.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => first(win)).toBeGreaterThan(80);
    const from = await first(win);
    await win.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => first(win)).toBe(from - 1);
    await win.keyboard.press('Alt+ArrowDown');
    await expect.poll(() => first(win)).toBe(from);
    await expect(field(win)).toBeFocused();
    expect(await questions()).toBe(0);

    // With words in it, they are the field's own.
    await win.keyboard.type('Some words');
    const y = await top();
    await win.keyboard.press('Alt+ArrowUp');
    await win.keyboard.press('Alt+ArrowUp');
    await win.waitForTimeout(300);
    expect(await top()).toBe(y);
    // In the conversation they are its own whatever the field holds: held down, one goes on from where the page is going.
    await win.keyboard.press('Shift+Tab');
    await expect(page(win)).toBeFocused();
    for (let i = 0; i < 60; i++) { await win.keyboard.press('Alt+ArrowUp'); if (i % 3 === 0) await win.waitForTimeout(30); }
    await expect.poll(() => first(win), { timeout: 10_000 }).toBe(from - 60);
    // In the middle of a message, up is its beginning.
    await win.mouse.move(600, 400);
    await win.mouse.wheel(0, 150);
    await expect.poll(() => first(win)).toBe(0);
    await win.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => first(win)).toBe(from - 60);

    // Over the first there is the top, under the last the end.
    for (let i = 0; i < 40; i++) await win.keyboard.press('Alt+ArrowUp');
    await expect.poll(top).toBe(0);
    await expect(chat(win).locator('.chat-bub').first()).toHaveText('Prompt 1.');
    for (let i = 0; i < 100; i++) await win.keyboard.press('Alt+ArrowDown');
    await expect.poll(() => fromEnd(win)).toBe(0);
    await expect(win.locator('.chat-latest')).toHaveCount(0);
    await expect(page(win)).toBeFocused();

    // The page glides to one that is near; for whoever wants no motion, it is there at once.
    await eachFrame(win);
    for (const motion of ['full', 'reduced']) {
      await set(win, { motion });
      await expect.poll(() => win.evaluate(() => document.documentElement.dataset['motion'] ?? 'full')).toBe(motion);
      await win.keyboard.press('End');
      await expect.poll(() => fromEnd(win)).toBe(0);
      await win.waitForTimeout(500);
      await page(win).evaluate((e) => {
        const seen = new Set<number>();
        (window as unknown as { seen: Set<number> }).seen = seen;
        (window as unknown as { off: () => void }).off = (window as unknown as Frames).eachFrame(() => { seen.add(Math.round(e.scrollTop)); });
      });
      await win.keyboard.press('Alt+ArrowUp');
      await expect.poll(() => first(win)).toBeGreaterThan(80);
      await win.waitForTimeout(300);
      const places = await win.evaluate(() => { const { seen, off } = window as unknown as { seen: Set<number>; off: () => void }; off(); return seen.size; });
      if (motion === 'full') expect(places).toBeGreaterThan(4); else expect(places).toBeLessThanOrEqual(2);
    }

    // One that begins a few pixels from the end of the page isn't its end: it stays where it is, whatever changes around it.
    await win.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => first(win)).toBe(from - 1);
    await win.keyboard.press('Alt+ArrowDown');
    await expect.poll(() => first(win)).toBe(from);
    expect(await fromEnd(win)).toBeLessThan(40);
    await size(l, 1166, 798);
    await win.waitForTimeout(300);
    expect([await first(win), await fromEnd(win) > 1]).toEqual([from, true]);
    // As it is for whoever left it there and comes back.
    await face(win, 'Terminal').click();
    await expect(chat(win)).toHaveCount(0);
    await face(win, 'Chat').click();
    await expect.poll(() => first(win)).toBe(from);
    await size(l, 1166, 796);
    await win.waitForTimeout(300);
    expect([await first(win), await fromEnd(win) > 1]).toEqual([from, true]);
  } finally { await stop(l); }
});

test('with the keyboard alone: the marks are one stop, before the conversation, and what is typed there goes to the field', async () => {
  const l = await launch({ size: [1600, 900] });
  try {
    await reading(l, 'A long one', (o) => chatter(new Story(o), 40).toString());
    const { win } = l;
    await expect(marks(win)).toHaveCount(40);
    await expect(field(win)).toBeFocused();
    await win.keyboard.press('Shift+Tab');
    await expect(page(win)).toBeFocused();
    await win.keyboard.press('Shift+Tab');
    await expect(rail(win)).toBeFocused();
    await win.keyboard.press('ArrowUp');
    await expect.poll(() => at(win)).toBe(39);
    await expect(rail(win)).toHaveAttribute('aria-valuetext', /^39 of 40: Prompt 39\., \w{3} 25 Nov(?: 2026)?, \d\d:\d\d$/);
    await win.keyboard.press('Home');
    await begins(win, 'Prompt 1.');
    await look(win, `${SHOTS}/ticks-keyboard.png`, { settle: 400 });
    // The keys that go from message to message do so from here too.
    await win.keyboard.press('Alt+ArrowDown');
    await begins(win, 'Prompt 2.');
    await win.keyboard.press('Tab');
    await expect(page(win)).toBeFocused();
    await win.keyboard.press('Shift+Tab');
    await win.keyboard.type('Hi');
    await expect(field(win)).toBeFocused();
    await expect(field(win)).toHaveValue('Hi');
  } finally { await stop(l); }
});

test('amber while Claude waits for an answer; and where the page leaves no margin there is nothing, drawn or asked', async () => {
  const l = await launch({ size: [1600, 900] });
  try {
    const { win } = l, t = await talking(l, 'Checkout totals', shop);
    await expect(marks(win).first()).toBeVisible();
    await t.asks('Publish it.');
    t.calls('Bash', { command: 'npm publish', description: 'Publish it' });
    await say(win, 'ev:permission');
    const last = marks(win).last();
    await expect(last).toHaveClass(/is-waits/);
    expect(await last.evaluate((e) => getComputedStyle(e, '::before').width)).toBe('20px');
    await last.hover();
    await expect(tip(win)).toContainText('Claude waits for your answer');
    await expect(rail(win)).toHaveAttribute('aria-valuetext', /Claude waits for your answer$/);
    await marks(win).first().click();
    await win.mouse.move(600, 300);
    await expect.poll(() => at(win)).toBe(1);
    await expect(rail(win)).toHaveAttribute('aria-valuetext', /^1 of 3: /);
    await expect(rail(win)).not.toHaveAttribute('aria-valuetext', /waits/);
    await look(win, `${SHOTS}/ticks-waits.png`, { settle: 400 });
    await say(win, 'ev:stop');
    t.over(9);
    await expect(rail(win).locator('.is-waits')).toHaveCount(0);
    // More than one begins on the last page, and can't come to the top of it: the one gone to is the one being read.
    await t.asks('Thanks.');
    t.text('Done.').said('Done.');
    await t.over(1);
    await expect(marks(win)).toHaveCount(4);
    for (const [n, to] of [[2, 3], [3, 4]] as const) {
      await marks(win).nth(n).click();
      await expect.poll(() => at(win)).toBe(to);
      await win.waitForTimeout(300);
      expect([await at(win), await fromEnd(win)]).toEqual([to, 0]);
    }
  } finally { await stop(l); }
});

test('beside the page at every width, over nothing: the words, the scroll bar and the way to the end stay clear', async () => {
  const l = await launch({ size: [1600, 900], prefs: { interfaceSize: 'default' } });
  try {
    await reading(l, 'A long one', (o) => chatter(new Story(o), 70).toString());
    const { win } = l;
    await expect(marks(win)).toHaveCount(70);
    await scrollTo(win, 4000);
    await expect(win.locator('.chat-latest')).toBeVisible();
    for (const theme of ['aurora', 'daylight']) {
      await set(win, { theme });
      for (const wide of [1100, 860, 820, 819, 700, 548, 400, 280]) {
        await size(l, 618 + wide, 900);
        await expect.poll(async () => Math.round((await chat(win).boundingBox())!.width), `${wide}`).toBe(wide);
        await rested(win);
        await expect(rail(win), `${wide}`).toHaveCount(wide >= 820 ? 1 : 0);
        // What was said goes under the way to the end, and under the field.
        for (const beside of ['.chat-turn', '.chat-latest', '.chat-dock']) expect(await layoutProblems(chat(win), ['.chat-marks', beside]), `${theme}, ${wide}`).toEqual(NO_PROBLEMS);
        if (wide < 820) continue;
        const [m, p] = [(await rail(win).boundingBox())!, await page(win).evaluate((e) => { const { left, top, bottom } = e.getBoundingClientRect(); return { right: left + e.clientWidth, top, bottom }; })];
        expect(m.x + m.width, `${wide}: the scroll bar`).toBeLessThanOrEqual(p.right);
        expect([m.y >= p.top + 20, m.y + m.height <= p.bottom - 20], `${wide}`).toEqual([true, true]);
        await marks(win).first().hover();
        await expect(tip(win)).toBeVisible();
        expect(await layoutProblems(chat(win), ['.tooltip', '.tooltip-line', '.chat-tick']), `${theme}, ${wide}: what it says`).toEqual(NO_PROBLEMS);
        await win.mouse.move(600, 300);
      }
      await size(l, 1500, 900);
      await marks(win).nth(40).hover();
      await look(win, `${SHOTS}/ticks-${theme}.png`, { settle: 400 });
      await win.mouse.move(600, 300);
    }
    // A wheel turned over them moves the page.
    const top = () => page(win).evaluate((e) => Math.round(e.scrollTop)), was = await top();
    await marks(win).nth(40).hover();
    await win.mouse.wheel(0, -200);
    await expect.poll(top).toBe(was - 200);
  } finally { await stop(l); }
});

test('not where there is no room for them: nothing is asked for until there is', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l, questions = await asked(l);
    await reading(l, 'A long one', (o) => chatter(new Story(o), 70).toString());
    await win.waitForTimeout(500);
    expect([await questions(), await rail(win).count()]).toEqual([0, 0]);
    await command(l, 'toggle-changes');
    await command(l, 'toggle-sidebar');
    await expect(marks(win)).toHaveCount(70);
    await expect(rail(win).locator('.is-changed')).toHaveCount(14);
    const some = await questions();
    expect(some).toBeGreaterThan(0);
    // All is known: nothing more is asked while the conversation is read.
    await scrollTo(win, 3000);
    await win.waitForTimeout(500);
    expect(await questions()).toBe(some);
    // Away, and there again: once more, for what happened meanwhile.
    await menu(l.app, 'Toggle Chat');
    await expect(chat(win)).toHaveCount(0);
    await win.waitForTimeout(300);
    expect(await questions()).toBe(some);
    await menu(l.app, 'Toggle Chat');
    await expect(marks(win)).toHaveCount(70);
    await expect.poll(questions).toBeGreaterThan(some);
  } finally { await stop(l); }
});

/** Somebody looks at the window, or nobody does. Under a test every window says it has the focus, hidden as it is. */
async function looking(win: Page, is: boolean) {
  await win.evaluate((on) => { document.hasFocus = () => on; window.dispatchEvent(new Event(on ? 'focus' : 'blur')); }, is);
  // What Claude does next is later by the clock too.
  const at = Date.now();
  await expect.poll(() => Date.now(), { intervals: [1] }).toBeGreaterThan(at);
}
/** Longer than passing by. */
const aWhile = (win: Page) => win.waitForTimeout(1200);
const since = (win: Page) => chat(win).locator('.chat-since');
/** The messages with the line over them. */
const news = (win: Page) => since(win).evaluateAll((all) => all.map((e) => e.nextElementSibling?.querySelector('.chat-bub')?.textContent ?? null));
/** Where everything on the page is. */
const places = (win: Page) => page(win).evaluate((e) => [...e.querySelectorAll('.chat-col > *')].map((x) => Math.round(x.getBoundingClientRect().top)));
/** The chat closed, and opened again by somebody who looked at it last at that moment. */
async function backAfter(win: Page, at: number) {
  const id = await chat(win).getAttribute('data-chat');
  await face(win, 'Terminal').click();
  await expect(chat(win)).toHaveCount(0);
  await win.evaluate((looked) => { localStorage.setItem('atelier.chat.looked', JSON.stringify([looked])); }, [id, at]);
  await face(win, 'Chat').click();
  await expect(chat(win).locator('.chat-turn').last()).toBeVisible();
}
/** When a message's turn was over, as the transcript says it. */
const over = (story: Story, message: number) => {
  const next = story.lines.findIndex((x) => { const c = (x['message'] as { content?: unknown } | undefined)?.content; return typeof c === 'string' && c.startsWith(`Prompt ${message + 1}.`); });
  return Date.parse(story.lines[next - 1]!['timestamp'] as string);
};

test('a line over what ended while nobody looked: it comes meanwhile, and nothing moves in front of whoever is back', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    await looking(win, true);
    const t = await talking(l, 'Checkout totals', shop);
    await aWhile(win);
    await t.asks('Is the receipt right?');
    // Asked, and left to it.
    await looking(win, false);
    t.text('It rounds once, like the cart.').said('It rounds once, like the cart.');
    await expect(page(win).getByText('It rounds once, like the cart.')).toBeVisible();
    expect(await news(win)).toEqual([]);
    await t.over(4);
    await expect.poll(() => news(win)).toEqual(['Is the receipt right?']);
    await expect(since(win).getByRole('separator')).toHaveText('New since you looked');
    // It was a short absence: there is no Recap of it.
    await expect(since(win).getByRole('button')).toHaveCount(0);
    expect(await fromEnd(win)).toBe(0);
    // The last two turns are drawn whole, in sight or not, with the line between them too.
    expect(await page(win).locator('.chat-col > .chat-turn').evaluateAll((all) => all.slice(-3).map((e) => getComputedStyle(e).contentVisibility))).toEqual(['auto', 'visible', 'visible']);
    await look(win, `${SHOTS}/ticks-since.png`, { settle: 400 });

    const was = await places(win);
    await looking(win, true);
    await aWhile(win);
    expect(await places(win)).toEqual(was);
    // One that ends in front of them is no news; and with nothing new, going and coming back moves nothing.
    await t.asks('And the invoice?');
    t.text('The same.').said('The same.');
    await t.over(2);
    for (const is of [false, true]) { await looking(win, is); await aWhile(win); expect(await news(win)).toEqual(['Is the receipt right?']); }
    // Something newer: from there on.
    await t.asks('Then publish it.');
    await looking(win, false);
    t.text('Published.').said('Published.');
    await t.over(3);
    await expect.poll(() => news(win)).toEqual(['Then publish it.']);
    await looking(win, true);
    await aWhile(win);

    // Another face, and back: it was read. What ended there is new here.
    await face(win, 'Terminal').click();
    await expect(chat(win)).toHaveCount(0);
    await aWhile(win);
    await face(win, 'Chat').click();
    await expect(page(win).getByText('Published.')).toBeVisible();
    await win.waitForTimeout(300);
    expect(await news(win)).toEqual([]);
    await aWhile(win);
    await face(win, 'Terminal').click();
    await t.asks('Who reviews it?');
    t.text('Nobody yet.').said('Nobody yet.');
    await t.over(2);
    await face(win, 'Chat').click();
    await expect.poll(() => news(win)).toEqual(['Who reviews it?']);

    // Written: it goes, with the page at its end.
    await field(win).fill('I will.');
    await field(win).press('Enter');
    await t.takes('I will.');
    expect(await news(win)).toEqual([]);
    expect(await fromEnd(win)).toBe(0);

    // Back, with the page away from its end, and a message for Claude, who is at something else by now: they know of what is new.
    await looking(win, false);
    t.text('Good.').said('Good.');
    await t.over(2);
    await expect.poll(() => news(win)).toEqual(['I will.']);
    await scrollTo(win, 0);
    await looking(win, true);
    await aWhile(win);
    await t.asks('Tell them.');
    await field(win).fill('And the shop.');
    await field(win).press('Enter');
    await t.waits('And the shop.');
    expect(await news(win)).toEqual(['I will.']);
    expect(await fromEnd(win)).toBeGreaterThan(100);
    await looking(win, false);
    t.text('I tell them.').said('I tell them.').reads().text('Told.').said('Told.');
    await t.over(2);
    await expect.poll(() => news(win)).toEqual(['Tell them.']);
  } finally { await stop(l); }
});

test('left with the window in front, or with Atelier closed: the line is there all the same', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    await looking(l.win, true);
    let story!: Story;
    await reading(l, 'Checkout totals', (o) => (story = shop({ ...o, from: Date.now() - 7_200_000 })).toString());
    const { file } = transcript(l);
    const goesOn = (prompt: string, said: string, later = 0) => {
      const from = story.lines.length, at = (x: Record<string, unknown>) => new Date(Date.parse(x['timestamp'] as string) + later * 60_000).toISOString();
      story.live().prompt(prompt).says(said).over(3);
      appendFileSync(file, story.lines.slice(from).map((x) => `${JSON.stringify({ ...x, timestamp: at(x) })}\n`).join(''));
    };
    /** So many minutes go by, for the window. */
    const passes = (minutes: number) => l.win.evaluate((ms) => { const now = Date.now; Date.now = () => now() + ms; }, minutes * 60_000);
    await aWhile(l.win);
    await reopen(l, [1166, 900], () => goesOn('Check the receipt too.', 'It is right.'));
    await expect(page(l.win).getByText('It is right.')).toBeVisible({ timeout: 20000 });
    // The window opens in front, with the line where it goes: so short an absence has no Recap.
    await expect.poll(() => news(l.win)).toEqual(['Check the receipt too.']);
    const recap = since(l.win).getByRole('button', { name: /^Recap since \d\d:\d\d$/ });
    await expect(recap).toHaveCount(0);
    // Nobody stayed: they are back after a long time. There is the way to the Recap of it all too, and nothing moves for that.
    const was = await places(l.win);
    await passes(11);
    await looking(l.win, true);
    await expect(recap).toBeVisible();
    expect(await places(l.win)).toEqual(was);

    // Lunch, with the window as it was: the first touch is of somebody who is back.
    await aWhile(l.win);
    await l.win.mouse.move(400, 400);
    goesOn('And the invoice.', 'It is right too.', 12);
    await expect(page(l.win).getByText('It is right too.')).toBeVisible();
    expect(await news(l.win)).toEqual(['Check the receipt too.']);
    await passes(11);
    await l.win.mouse.move(500, 500);
    await expect.poll(() => news(l.win)).toEqual(['And the invoice.']);
    await expect(recap).toBeVisible();
  } finally { await stop(l); }
});

/**
 * Up as the wheel does, until there is one of these on the page: how far what was being read moved by itself, at most, and
 * how many messages came meanwhile.
 */
const upTo = (win: Page, what: string) => page(win).evaluate(async (e, what) => {
  const frame = () => new Promise<void>((done) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => done(); c.port2.postMessage(0); }));
  const all = () => [...e.querySelectorAll<HTMLElement>('.chat-col > .chat-turn')], top = (t: Element) => t.getBoundingClientRect().top - e.getBoundingClientRect().top;
  const had = all().length;
  let far = 0;
  for (let i = 0; i < 200 && !e.querySelector(what); i++) {
    e.scrollTop -= 500;
    const turn = all().find((t) => top(t) >= 40)!, was = top(turn);
    for (let still = 0, n = all().length; still < 8; still++) {
      await frame();
      if (Math.abs(top(turn) - was) > 1) { await frame(); far = Math.max(far, Math.abs(top(turn) - was)); }
      if (all().length !== n) { n = all().length; still = 0; }
    }
  }
  return { far, came: all().length - had };
}, what);

test('more than a page ago: the line is there once the page gets to it, with the Recap over it, and nothing moves for them', async () => {
  const l = await launch({ size: [1500, 900] });
  try {
    const { win } = l;
    let story!: Story;
    // Some days ago, as far back as Recap goes.
    await reading(l, 'A long one', (o) => (story = chatter(new Story({ ...o, from: Date.now() - 50 * 3600_000 }), 100)).toString());
    // Another session has later news, more than there is room for in the Recap's list.
    const folder = dirname(transcript(l).file), first = readdirSync(folder);
    await claudeSession(win, 'Another one');
    const other = () => readdirSync(folder).find((n) => !first.includes(n));
    await expect.poll(other).toBeDefined();
    const name = other()!, session = name.slice(0, -'.jsonl'.length);
    appendFileSync(join(folder, name), chatter(new Story({ cwd: cwdOf(l), session, name: 'another', from: Date.now() - 3600_000 }), 30).toString());
    await win.locator('.session-row', { hasText: 'A long one' }).click();
    await expect(chat(win).locator('.chat-turn').last()).toBeVisible();
    await looking(win, true);
    await backAfter(win, over(story, 45));
    await expect(chat(win).locator('.chat-col > .chat-turn')).toHaveCount(40);
    expect(await news(win)).toEqual([]);

    // What is read stays where it is, frame by frame, when the page before comes with the line in it, and beside the marks.
    await expect(rail(win)).toBeVisible();
    expect(await upTo(win, '.chat-since')).toEqual({ far: expect.closeTo(0, 0), came: 20 });
    expect(await news(win)).toEqual(['Prompt 46.']);

    await since(win).evaluate((e) => { e.scrollIntoView({ block: 'center' }); });
    const recap = since(win).getByRole('button', { name: /^Recap since [A-Z][a-z]{2} \d+, \d\d:\d\d$/ });
    await expect(recap).toBeVisible();
    await look(win, `${SHOTS}/ticks-recap.png`, { settle: 400 });
    // It opens on this session, since then.
    await recap.click();
    const sheet = win.locator('.rcp-sheet');
    const then = sheet.getByRole('radio', { name: /^Since [A-Z][a-z]{2} \d+/ });
    await expect(then).toBeChecked({ timeout: 20000 });
    await expect(sheet.locator('.rcp-dhead h3')).toHaveText('A long one');
    await expect(sheet.getByRole('option').first()).toContainText('Another one');
    await expect(sheet.getByRole('option', { selected: true })).toBeInViewport();
    await look(win, `${SHOTS}/ticks-recap-open.png`, { settle: 400 });
    await win.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    // What was clicked is where it was.
    await expect(recap).toBeVisible();
    // Opened from elsewhere, it is about all there is.
    await command(l, 'recap');
    await expect(sheet.getByRole('radio', { checked: true })).toBeVisible();
    await expect(then).toHaveCount(0);
  } finally { await stop(l); }
});

test('the line and the way to the Recap at every width: over nothing, whole, after a long turn and after a short one', async () => {
  const l = await launch({ size: [1166, 900], prefs: { interfaceSize: 'default' } });
  try {
    const { win } = l;
    let story!: Story;
    await reading(l, 'A long one', (o) => (story = chatter(new Story({ ...o, from: Date.now() - 50 * 3600_000 }), 40)).toString());
    // A turn out of sight keeps the size it had: here they are all drawn.
    await win.addStyleTag({ content: '.chat-turn { content-visibility: visible !important; }' });
    // After what changed files, after an answer alone.
    for (const message of [35, 34]) {
      await backAfter(win, over(story, message));
      await win.mouse.move(2, 2);
      await expect.poll(() => news(win)).toEqual([`Prompt ${message + 1}.${message === 35 ? ' and' : ''}`.slice(0, 10)].map((w) => expect.stringContaining(w)));
      for (const theme of ['aurora', 'daylight']) {
        await set(win, { theme });
        for (const wide of [1100, 700, 548, 400, 280]) {
          await size(l, 618 + wide, 900);
          await expect.poll(async () => Math.round((await chat(win).boundingBox())!.width), `${wide}`).toBe(wide);
          await since(win).evaluate((e) => { e.scrollIntoView({ block: 'center' }); });
          await rested(win);
          expect(await layoutProblems(chat(win), ['.chat-recap', '.chat-sep', '.chat-ops', '.chat-strip', '.chat-me']), `${theme}, ${wide}, after ${message}`).toEqual(NO_PROBLEMS);
          if (message === 35 && [700, 400].includes(wide)) await look(win, `${SHOTS}/ticks-since-${theme}-${wide}.png`, { settle: 400 });
        }
      }
    }
  } finally { await stop(l); }
});
