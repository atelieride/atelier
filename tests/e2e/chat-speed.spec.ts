import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { bigTranscript } from '../support/big-transcript';
import { Story, chatter } from '../support/chat-story';
import { chat, claudeSession, field, launch, stop, transcript, type Launched } from './chat-app';
import { talking, type Talk } from './chat-talk';

// How long the chat takes on a conversation of 1,500 turns and 143 MB, from the click to what is on screen. The budgets are
// for a Mac at rest (ATELIER_CHAT_BUDGET=1 asks for them as they are); one that runs other tests too has three times as long.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const ROOM = process.env.ATELIER_CHAT_BUDGET === '1' ? 1 : 3;
/** In milliseconds. */
const BUDGET = { opening: 150, face: 100, page: 50, frame: 33, piece: 33, key: 16, main: 8, find: 400 };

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

    // With all of it on the page, and seen, the same: all but one frame in a hundred, as Chromium goes over every box of the
    // page three times in each of them (where the window can be dragged by is looked for among them all), half of its time.
    await pages(win, 1500);
    await expect(chat(win).locator('.chat-bub').first()).toHaveText(prompts[0]!);
    within('a frame, scrolling down all of it', almostAll(await scrolled(win, 900, 300)), BUDGET.frame);
    within('a frame, scrolling up all of it', almostAll(await scrolled(win, -900, 200)), BUDGET.frame);
    // A quarter of a million boxes go, and only then: as it leaves, the page keeps no more than its last turns.
    within('all of it to the terminal', await turned(win, 'terminal'), 1.5 * BUDGET.face);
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

/** An answer of every kind of part, over and over, as pieces of a word each: every word has its number. */
function pieces(count: number): string[] {
  const all: string[] = [], word = (before = ' ', after = '') => { all.push(`${before}w${all.length + 1}${after}`); };
  const some = (n: number, before = ' ', after = '') => { for (let i = 0; i < n; i++) word(i === 0 ? before : ' ', i === n - 1 ? after : ''); };
  while (all.length < count) {
    some(5, '\n\n## ');
    some(45, '\n\n', '.');
    some(30, '\n\n', ', and');
    for (let i = 0; i < 12; i++) some(8, i === 0 ? '\n\n- ' : '\n- ');
    // The first line of a table is one with the line under it: before that nobody knows what it is.
    word('\n\n| ', ' | b | c |\n|---|---|---|\n');
    for (let i = 0; i < 8; i++) { word('| '); word(' | '); word(' | ', ' |\n'); }
    for (let i = 0; i < 20; i++) some(5, i === 0 ? '\n```ts\n' : '\n  ', i === 19 ? '\n```' : '');
  }
  return all;
}

/** Tells the pieces one by one, as fast as Claude ever writes: how long each took to be on screen. */
async function streamed(win: Page, t: Talk, all: readonly string[], every: number): Promise<number[]> {
  await win.evaluate(() => {
    const { nextFrame } = window as unknown as { nextFrame: () => Promise<void> }, seen: [number, number][] = [];
    Object.assign(window, { seen, watching: true });
    void (async () => {
      while ((window as unknown as { watching: boolean }).watching) {
        await nextFrame();
        const text = [...document.querySelectorAll('.chat-words')].at(-1)?.lastElementChild?.textContent ?? '', n = Number(/w(\d+)\D*$/.exec(text.slice(-60))?.[1] ?? 0);
        if (n > (seen.at(-1)?.[0] ?? 0)) seen.push([n, performance.timeOrigin + performance.now()]);
      }
    })();
  });
  const now = () => performance.timeOrigin + performance.now(), told: number[] = [], from = now();
  for (const [i, piece] of all.entries()) {
    while (now() < from + i * every) await new Promise((done) => { setTimeout(done, 1); });
    t.more(piece);
    told.push(now());
  }
  const last = Number(/w(\d+)/.exec(all.at(-1)!)![1]), first = last - all.length + 1;
  await expect.poll(() => win.evaluate(() => (window as unknown as { seen: [number, number][] }).seen.at(-1)?.[0])).toBe(last);
  const seen = await win.evaluate(() => { const w = window as unknown as { seen: [number, number][]; watching: boolean }; w.watching = false; return w.seen; });
  let at = 0;
  return told.map((then, i) => { while (seen[at]![0] < first + i) at++; return seen[at]![1] - then; });
}
const almostAll = (list: number[]) => [...list].sort((a, b) => a - b)[Math.ceil(list.length * 0.99) - 1]!;

test('what Claude writes is on screen in two frames, at the end of a long answer too; the page scrolls meanwhile', async () => {
  test.setTimeout(240_000);
  const l = await launch({ size: [1280, 900] });
  try {
    const { win } = l;
    const t = await talking(l, 'Alfa', (o) => chatter(new Story(o), 400));
    await frames(win);
    await t.asks('Tell me everything.');
    const all = pieces(9000);
    t.text();
    const start = await streamed(win, t, all.slice(0, 800), 10);
    if (ROOM === 1) console.log(`a piece: ${middle(start).toFixed(1)} ms, at most ${most(start).toFixed(1)}`);
    within('a piece, from Claude to the screen', almostAll(start), BUDGET.piece);
    // Much of it at once, as after a silence, and then on as before.
    t.more(all.slice(800, 8000).join(''));
    await expect(chat(win).locator('.chat-words').last()).toContainText('w8000');
    await win.waitForTimeout(1000);
    let end: number[] = [];
    within('main, meanwhile', await heldMain(l, async () => { end = await streamed(win, t, all.slice(8000, 8800), 10); }), BUDGET.main);
    if (ROOM === 1) console.log(`a piece, after 8,000 words: ${middle(end).toFixed(1)} ms, at most ${most(end).toFixed(1)}`);
    within('a piece, after 8,000 words', almostAll(end), BUDGET.piece);
    const [frame] = await Promise.all([scrolled(win, -60, 150), streamed(win, t, all.slice(8800, 9000), 10)]);
    within('a frame, scrolling up meanwhile', most(frame), BUDGET.frame);
  } finally { await stop(l); }
});

test('with a long answer in every turn it opens as soon, and earlier ones come as the page scrolls: no frame waits for them', async () => {
  test.setTimeout(240_000);
  const l = await launch({ size: [1280, 900] });
  try {
    const { win } = l, answer = pieces(1600).join('');
    await claudeSession(win, 'Alfa');
    await frames(win);
    const t = transcript(l), turns = () => chat(win).locator('.chat-turn').count();
    writeFileSync(t.file, Array.from({ length: 100 }, (_, i) => i + 1).reduce((s, n) => s.prompt(`Question ${n}.`).says(`Answer ${n}.\n\n${answer}`).over(2), new Story(t)).toString());
    await expect(win.locator('.chat-switch')).toBeVisible();
    await win.waitForTimeout(1500);
    within('opening it', await turned(win, 'chat'), BUDGET.opening);
    await expect(chat(win)).toContainText('Answer 100.');
    await expect.poll(turns).toBe(40);
    within('a frame, scrolling up as earlier ones come', most(await scrolled(win, -1500, 120)), BUDGET.frame);
    expect(await turns()).toBeGreaterThan(40);
  } finally { await stop(l); }
});

/** Types these keys in the field, one after the other: how long each took to be on screen. */
async function keys(win: Page, all: readonly string[], every = 12): Promise<number[]> {
  await win.evaluate(() => {
    const { nextFrame } = window as unknown as { nextFrame: () => Promise<void> }, took: number[] = [];
    const heard = (e: KeyboardEvent) => { void nextFrame().then(() => { took.push(performance.now() - e.timeStamp); }); };
    document.addEventListener('keydown', heard, true);
    Object.assign(window, { taken: () => { document.removeEventListener('keydown', heard, true); return took; } });
  });
  for (const key of all) { await win.keyboard.press(key); await win.waitForTimeout(every); }
  return win.evaluate(() => (window as unknown as { taken: () => number[] }).taken());
}
/** From one letter to the next of a key held down, at the fastest. */
const HELD = 30;
/** So many letters. */
async function letters(win: Page, count: number): Promise<number[]> {
  const had = await field(win).inputValue(), took = await keys(win, Array.from({ length: count }, (_, i) => (i % 6 === 5 ? 'Space' : 'e')));
  expect((await field(win).inputValue()).length).toBe(had.length + count);
  return took;
}

test('a letter is in the field at once, with much written in it and Claude writing over it', async () => {
  test.setTimeout(240_000);
  const l = await launch({ size: [1280, 900] });
  try {
    const { win } = l;
    const t = await talking(l, 'Alfa', (o) => chatter(new Story(o), 400));
    await frames(win);
    const all = pieces(4000);
    await t.asks('Tell me everything.');
    t.text(all.slice(0, 2000).join(''));
    await expect(chat(win).locator('.chat-words').last()).toContainText('w2000');
    await field(win).focus();
    let at = 2000;
    for (const [name, more] of [['a letter', ''], ['a letter, at the end of a long text', 'a line of what is asked, and what for\n'.repeat(400)]] as const) {
      if (more) await win.keyboard.insertText(more);
      const quiet = await letters(win, 100);
      if (ROOM === 1) console.log(`${name}: ${middle(quiet).toFixed(1)} ms, at most ${most(quiet).toFixed(1)}`);
      within(name, almostAll(quiet), BUDGET.key);
      let took: number[] = [];
      await Promise.all([streamed(win, t, all.slice(at, at += 500), 10), letters(win, 200).then((x) => { took = x; })]);
      if (ROOM === 1) console.log(`${name}, while Claude writes: ${middle(took).toFixed(1)} ms, at most ${most(took).toFixed(1)}`);
      within(`${name}, while Claude writes`, almostAll(took), BUDGET.key);
    }
  } finally { await stop(l); }
});

/** The longest the window was held up while `what` went on. */
async function heldWindow(win: Page, what: () => Promise<unknown>): Promise<number> {
  await win.evaluate(() => {
    const { port1, port2 } = new MessageChannel();
    let last = performance.now(), longest = 0, on = true;
    port1.onmessage = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; if (on) port2.postMessage(0); };
    port2.postMessage(0);
    Object.assign(window, { held: () => { on = false; return longest; } });
  });
  await what();
  return win.evaluate(() => (window as unknown as { held: () => number }).held());
}

test('so is one of a file’s name, or a command’s, with the menu open over 50,000 files; and the sign that opens it', async () => {
  test.setTimeout(240_000);
  const l = await launch({ size: [1280, 900], box: true });
  try {
    const { win } = l;
    // As many as main ever lists, which is of a repository.
    for (let i = 0; i < 500; i++) {
      const dir = join(l.project, 'src', `part-${i}`);
      mkdirSync(dir, { recursive: true });
      for (let k = 0; k < 100; k++) writeFileSync(join(dir, `file-${k}.ts`), '');
    }
    // Each one's name is worked out from where the session is: the deeper that is, the longer it takes.
    const deep = join(l.project, 'src', 'part-1', 'a', 'b', 'c', 'd', 'e');
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, 'here.ts'), '');
    execFileSync('git', ['init', '-q'], { cwd: l.project });
    await expect.poll(() => win.evaluate(async () => (await (window as unknown as { atelier: AtelierApi }).atelier.files.index()).length), { timeout: 90_000, intervals: [16_000] }).toBeGreaterThan(49_000);
    await frames(win);
    const rows = chat(win).getByRole('option');
    const id = await win.evaluate(async (cwd) => (await (window as unknown as { atelier: AtelierApi }).atelier.terminals.createSession({ cols: 80, rows: 24, cwd })).id, deep);
    await win.locator(`[data-term-row="${id}"]`).click({ timeout: 20_000 });
    await win.locator('.chat-switch [data-face="chat"]').click({ timeout: 20_000 });
    await field(win).focus();
    const opens = (say: string) => heldWindow(win, async () => { await win.keyboard.type(say); await expect(rows).not.toHaveCount(0, { timeout: 30_000 }); await win.waitForTimeout(300); });
    const first = await opens('Look at @');
    const signs: number[] = [];
    for (let i = 0; i < 10; i++) {
      await field(win).fill('Look at ');
      await expect(rows).toHaveCount(0);
      signs.push(...await keys(win, ['@'], 0));
      await expect(rows).not.toHaveCount(0);
    }
    if (ROOM === 1) console.log(`the @ itself: ${middle(signs).toFixed(1)} ms, at most ${most(signs).toFixed(1)}`);
    // All of it comes from main in one go: the first time soon after the sign, and later on in no letter's way.
    writeFileSync(join(deep, 'newer.ts'), '');
    await field(win).fill('');
    await win.waitForTimeout(16_000);
    const later = await keys(win, ['@', ...'file-7file-7file-7file-7file-7'], HELD);
    within('the window, as the list comes', first, BUDGET.opening);
    within('the @ itself', middle(signs), BUDGET.key);
    within('a letter, with an old list', most(later), BUDGET.frame);
    await field(win).fill('');
    await win.keyboard.type('@newer');
    await expect(rows.first()).toContainText('newer.ts', { timeout: 30_000 });
    await field(win).fill('');
    await talking(l, 'Alfa', (o) => chatter(new Story(o), 40));
    await field(win).focus();
    for (const [name, first, word] of [['a file’s name', 'Look at @', 'file-7'], ['a command’s', '/', 'compact']] as const) {
      await win.keyboard.type(first);
      await expect(rows).not.toHaveCount(0, { timeout: 20_000 });
      const there = [...word], round = [...there, ...there.map(() => 'Backspace')], took = await keys(win, Array.from({ length: 12 }, () => round).flat(), HELD);
      if (ROOM === 1) console.log(`a letter of ${name}: ${middle(took).toFixed(1)} ms, at most ${most(took).toFixed(1)}`);
      within(`a letter of ${name}`, almostAll(took), BUDGET.key);
      await win.keyboard.type(word);
      await expect(rows.first()).toContainText(word);
      await field(win).fill('');
    }
  } finally { await stop(l); }
});

test('nor does it take longer at the end of a long list, or of a long table', async () => {
  test.setTimeout(240_000);
  const l = await launch({ size: [1280, 900] });
  try {
    const { win } = l;
    const t = await talking(l, 'Alfa', (o) => chatter(new Story(o), 40));
    await frames(win);
    await t.asks('Tell me everything.');
    let n = 0;
    const word = () => `w${++n}`;
    const item = () => ['\n- ', ' **', ' ', '** and `', '` ', ' ', ' ', ' ', ' ', ' '].map((before) => before + word());
    const row = () => [`| ${word()}`, ` **${word()}**`, ` ${word()}`, ` | \`${word()}\``, ` ${word()}`, ` ${word()} |\n`];
    const some = (count: number, part: () => string[]) => Array.from({ length: count }, part).flat();
    t.text();
    for (const [name, before, part, more] of [['a list', '\n', item, 80], ['a table', `\n\n| ${word()} | b |\n|---|---|\n`, row, 130]] as const) {
      t.more(before + some(600, part).join(''));
      await expect(chat(win).locator('.chat-words').last()).toContainText(`w${n}`);
      await win.waitForTimeout(1000);
      const took = await streamed(win, t, some(more, part), 10);
      if (ROOM === 1) console.log(`a piece, at the end of ${name}: ${middle(took).toFixed(1)} ms, at most ${most(took).toFixed(1)}`);
      within(`a piece, at the end of ${name}`, almostAll(took), BUDGET.piece);
    }
  } finally { await stop(l); }
});

/** Writes these words in the find box, all at once: how long until it has gone to one of them, and until all of them are counted. */
const found = (win: Page, words: string) => chat(win).getByRole('search').evaluate(async (box, all) => {
  const { nextFrame } = window as unknown as { nextFrame: () => Promise<void> }, its = box.querySelector('input')!, count = box.querySelector('output')!;
  const write = (s: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(its, s); its.dispatchEvent(new InputEvent('input', { bubbles: true })); };
  write('');
  do await nextFrame(); while (count.textContent !== '');
  const start = performance.now();
  write(all);
  do await nextFrame(); while (!CSS.highlights.get('chat-hit-now')?.size);
  const there = performance.now() - start;
  while (count.getAttribute('aria-busy') === 'true') await nextFrame();
  return { there, counted: performance.now() - start, says: count.textContent! };
}, words);

test('words are found at once in a long conversation; a letter of them is in the box as it is typed, and the page scrolls', async () => {
  test.setTimeout(240_000);
  const l = await launch({ size: [1280, 900] });
  try {
    const { win } = l;
    await claudeSession(win, 'Alfa');
    await frames(win);
    const prompts = bigTranscript(transcript(l).file, { turns: 1500, bytes: 143e6 });
    await expect(win.locator('.chat-switch')).toBeVisible();
    await win.waitForTimeout(1500);
    await turned(win, 'chat');
    await field(win).focus();
    await win.keyboard.press('Meta+f');
    await expect(chat(win).getByRole('search')).toBeVisible();
    const all: Awaited<ReturnType<typeof found>>[] = [];
    // Everywhere; at its very beginning, and nowhere else.
    within('main, as words are looked for', await heldMain(l, async () => { for (const words of ['never drifts', prompts[0]!, 'the total', prompts[700]!]) all.push(await found(win, words)); }), BUDGET.main);
    if (ROOM === 1) for (const a of all) console.log(`${a.says}: there in ${a.there.toFixed(1)} ms, counted in ${a.counted.toFixed(1)}`);
    expect(all.map((a) => a.says)).toEqual([expect.stringMatching(/ of 5,\d{3}$/), '1 of 1', expect.stringMatching(/^10,0\d\d\+ results$/), '1 of 1']);
    within('words said everywhere', Math.max(all[0]!.there, all[2]!.there), BUDGET.find);
    within('words said once, at its beginning', all[1]!.there, BUDGET.find + BUDGET.opening);
    const typed = [...'price a line'].map((c) => (c === ' ' ? 'Space' : c)), took = await keys(win, Array.from({ length: 5 }, () => [...typed, ...typed.map(() => 'Backspace')]).flat(), HELD);
    if (ROOM === 1) console.log(`a letter of what is looked for: ${middle(took).toFixed(1)} ms, at most ${most(took).toFixed(1)}`);
    within('a letter of what is looked for', almostAll(took), BUDGET.key);
    await chat(win).getByRole('search').getByRole('textbox').fill('e');
    await expect(chat(win).getByRole('search').getByRole('status')).toHaveText(/^\d\d,\d{3}\+ results$/);
    within('a frame, scrolling with a letter marked everywhere', most(await scrolled(win, -300, 150)), BUDGET.frame);
  } finally { await stop(l); }
});
