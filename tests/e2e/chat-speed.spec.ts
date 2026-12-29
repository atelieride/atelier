import { expect, test, type Page } from '@playwright/test';
import { statSync, writeFileSync } from 'node:fs';
import { bigTranscript } from '../support/big-transcript';
import { Story } from '../support/chat-story';
import { chat, claudeSession, launch, stop, transcript, type Launched } from './chat-app';

// How long the chat takes on a conversation of 1,500 turns and 143 MB, from the click to what is on screen. The budgets are
// for a Mac at rest (ATELIER_CHAT_BUDGET=1 asks for them as they are); one that runs other tests too has three times as long.

test.skip(process.platform !== 'darwin', 'the chat is offered on the Mac only');

const ROOM = process.env.ATELIER_CHAT_BUDGET === '1' ? 1 : 3;
/** In milliseconds. */
const BUDGET = { opening: 150, face: 100, page: 50, frame: 33, main: 8 };

const page = (win: Page) => chat(win).getByRole('log');
const within = (what: string, took: number, budget: number) => {
  if (ROOM === 1) console.log(`${what}: ${took.toFixed(1)} ms of ${budget}`);
  expect(took, `${what}, in ms`).toBeLessThanOrEqual(budget * ROOM);
};
const most = (list: number[]) => Math.max(...list);
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;

/** Puts in the page `nextFrame`: until what was drawn last has been laid out and painted. */
const frames = (win: Page) => win.evaluate(() => {
  (window as unknown as { nextFrame: () => Promise<void> }).nextFrame = () => new Promise((done) => {
    requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => done(); c.port2.postMessage(0); });
  });
});

/** From a click on a side of the switch to the frame that shows it: `there`, what to look for. */
const turned = (win: Page, to: 'chat' | 'terminal') => win.evaluate(async (face) => {
  const { nextFrame } = window as unknown as { nextFrame: () => Promise<void> };
  const there = () => [...document.querySelectorAll(face === 'chat' ? '.chat-turn .chat-say' : '.terminal-slot .xterm-rows')].some((e) => e.checkVisibility());
  await nextFrame();
  const start = performance.now();
  document.querySelector<HTMLElement>(`.chat-switch [data-face="${face}"]`)!.click();
  do await nextFrame(); while (!there());
  return performance.now() - start;
}, to);

/** Scrolls by `by` at each frame, `count` times: how long each frame took. */
const scrolled = (win: Page, by: number, count: number) => page(win).evaluate(async (e, o) => {
  const next = () => new Promise<number>((done) => { requestAnimationFrame(done); });
  const took: number[] = [];
  let last = await next();
  for (let i = 0; i < o.count; i++) { e.scrollTop += o.by; const now = await next(); took.push(now - last); last = now; }
  return took;
}, { by, count });

/** To the top of the page until earlier turns are drawn over it, and again until there are `all` of them: how long each took. */
const pages = (win: Page, all: number) => page(win).evaluate(async (e, n) => {
  const { nextFrame } = window as unknown as { nextFrame: () => Promise<void> };
  const turns = () => e.querySelectorAll('.chat-turn').length, took: number[] = [];
  while (turns() < n) {
    const had = turns(), start = performance.now();
    e.scrollTop = 0;
    do await nextFrame(); while (turns() === had);
    took.push(performance.now() - start);
  }
  return took;
}, all);

/** The longest main was held while `what` went on: all but the one time in a thousand something else held it. */
async function heldMain(l: Launched, what: () => Promise<unknown>): Promise<number> {
  interface Held { percentile(n: number): number; enable(): void; disable(): void }
  await l.app.evaluate(() => {
    const held: Held = process.getBuiltinModule('node:perf_hooks').monitorEventLoopDelay({ resolution: 1 });
    (globalThis as unknown as { held: Held }).held = held;
    held.enable();
  });
  await what();
  return l.app.evaluate(() => { const { held } = globalThis as unknown as { held: Held }; held.disable(); return held.percentile(99.9) / 1e6; });
}

test('a long conversation: it opens, scrolls and gives way to the terminal at once', async () => {
  test.setTimeout(240_000);
  const l = await launch({ size: [1280, 900] });
  try {
    const { win } = l;
    await claudeSession(win, 'Alfa');
    await frames(win);
    const t = transcript(l), prompts = bigTranscript(t.file, { turns: 1500, bytes: 143e6 });
    expect(statSync(t.file).size / 1e6).toBeGreaterThan(130);
    // The view is there soon after the app shows that there is one.
    await expect(win.locator('.chat-switch')).toBeVisible();
    await win.waitForTimeout(1500);

    let [opening, back, again, more]: [number, number[], number[], number[]] = [0, [], [], []];
    within('main, as it opens', await heldMain(l, async () => { opening = await turned(win, 'chat'); await win.waitForTimeout(500); }), BUDGET.main);
    within('opening it', opening, BUDGET.opening);
    await expect(chat(win)).toContainText(prompts.at(-1)!);
    for (let i = 0; i < 5; i++) { back.push(await turned(win, 'terminal')); again.push(await turned(win, 'chat')); }
    within('to the terminal', middle(back), BUDGET.face);
    within('to the chat', middle(again), BUDGET.face);

    within('main, as earlier turns come', await heldMain(l, async () => { more = await pages(win, 400); }), BUDGET.main);
    within('earlier turns', middle(more), BUDGET.page);
    within('a frame, scrolling up', most(await scrolled(win, -400, 200)), BUDGET.frame);

    // With all of it on the page, the same.
    await pages(win, 1500);
    await expect(chat(win).locator('.chat-bub').first()).toHaveText(prompts[0]!);
    within('a frame, scrolling down all of it', most(await scrolled(win, 900, 300)), BUDGET.frame);
    within('a frame, scrolling up all of it', most(await scrolled(win, -900, 200)), BUDGET.frame);
    within('all of it to the terminal', await turned(win, 'terminal'), BUDGET.face);
    // So far up that coming back there would take long, it is back at its end.
    within('and back', await turned(win, 'chat'), BUDGET.face);
    await expect(chat(win)).toContainText(prompts.at(-1)!);
    await expect(win.locator('.chat-latest')).toHaveCount(0);
  } finally { await stop(l); }
});

test('a turn of 1,600 steps: its line opens, scrolls and closes at once', async () => {
  const l = await launch({ size: [1280, 900] });
  try {
    const { win } = l;
    await claudeSession(win, 'Alfa');
    await frames(win);
    const t = transcript(l), s = new Story(t).prompt('Look at all of it');
    for (let i = 0; i < 1600; i++) s.read(`${t.cwd}/src/file-${i + 1}.ts`, 'one\ntwo\nthree');
    writeFileSync(t.file, s.says('That is all of it.').over(900).toString());
    await expect(win.locator('.chat-switch')).toBeVisible();
    await win.waitForTimeout(1000);
    within('opening it', await turned(win, 'chat'), BUDGET.opening);
    const line = chat(win).locator('.chat-l', { hasText: 'Read 1,600 files' });
    const clicked = () => line.evaluate(async (e) => {
      const { nextFrame } = window as unknown as { nextFrame: () => Promise<void> };
      await nextFrame();
      const start = performance.now();
      (e as HTMLElement).click();
      await nextFrame();
      return performance.now() - start;
    });
    const [opens, closes]: [number[], number[]] = [[], []];
    for (let i = 0; i < 5; i++) { opens.push(await clicked()); closes.push(await clicked()); }
    within('its line opens', middle(opens), BUDGET.face);
    within('and closes', middle(closes), BUDGET.face);
    await line.click();
    await expect(chat(win).locator('.chat-steps > .chat-line')).toHaveCount(1600);
    within('a frame, scrolling through its steps', most(await scrolled(win, 300, 120)), BUDGET.frame);
  } finally { await stop(l); }
});
