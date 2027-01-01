import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PASSES, Story, TIERS, chatter, editing, shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, face, field, fromEnd, launch, missed, reopen, say, stop, terminal } from './chat-app';
import { silent, talking } from './chat-talk';
import { NO_PROBLEMS, eachFrame, layoutProblems, rested, type Frames } from './layout';
import { look } from './shots';

// The chat while Claude works: its words as they are written, what it is at in one window as tall as what there is to see of
// it, and a line above the field that says it in plain words. Nothing already there moves, or is drawn again.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const page = (win: Page) => chat(win).getByRole('log');
const last = (win: Page) => chat(win).locator('.chat-turn').last();
/** The words being written, or written last. */
const words = (win: Page) => last(win).locator('.chat-words').last();
/** What the session is at, above the field. */
const now = (win: Page) => chat(win).locator('.chat-now');
/** The window with what Claude is at: its head, and what is in it. */
const live = (win: Page) => chat(win).locator('.chat-live');
const head = (win: Page) => live(win).locator('.chat-live-h');
const inside = (win: Page) => live(win).locator('.chat-live-b');
/** What Claude is writing, line by line, as far as it is written. */
const writing = (win: Page) => inside(win).locator('.chat-live-text > *');
/** How tall the window is, once it has stopped changing: its head alone, or with so many lines under it. */
const tall = (win: Page) => live(win).evaluate((e) => (e.getAnimations().length > 0 ? null : e.getBoundingClientRect().height));
const HEAD = 32, tallWith = (lines: number, each = 19.8) => expect.closeTo(HEAD + 1 + 16 + lines * each, 0);
/** The lines of the last turn. */
const lines = (win: Page) => last(win).locator('[data-row]:not(.chat-live) .chat-l .chat-t').allTextContents();
const drawn = (win: Page) => win.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** From here on: what of the conversation was drawn again, by the name of its row, or `words <n>` for a part of Claude's text. */
const watch = (win: Page) => page(win).evaluate((e) => {
  const seen = new Set<string>(), name = (n: Node) => {
    const el = n instanceof Element ? n : n.parentElement!, words = el.closest('.chat-words'), part = words && el !== words ? el.closest('.chat-words > *') : null;
    return part ? `words ${[...words!.children].indexOf(part)}` : words ? 'words' : el.closest<HTMLElement>('[data-row]')?.dataset['row'] ?? el.closest<HTMLElement>('[data-turn]')?.dataset['turn'] ?? 'page';
  };
  new MutationObserver((all) => { for (const m of all) seen.add(name(m.target)); }).observe(e, { subtree: true, childList: true, characterData: true, attributes: true });
  (window as unknown as { seen: Set<string> }).seen = seen;
});
/** What it was since the last look. */
const again = (win: Page) => win.evaluate(() => { const { seen } = window as unknown as { seen: Set<string> }, all = [...seen].sort(); seen.clear(); return all; });

/**
 * From here on, as each frame is shown: how far a row went from where it was drawn first, at most; by how much the page got shorter;
 * and the greatest height the window had.
 */
async function still(win: Page): Promise<void> {
  await eachFrame(win);
  await page(win).evaluate((e) => {
    const at = new Map<Element, number>(), worst = { moved: 0, who: '', shorter: 0, tall: 0 }, w = window as unknown as Frames & { worst: typeof worst };
    let height = e.scrollHeight;
    w.worst = worst;
    w.eachFrame(() => {
      const over = e.getBoundingClientRect().top - e.scrollTop;
      for (const r of e.querySelectorAll('[data-row]:not(.chat-live)')) {
        const top = r.getBoundingClientRect().top - over, was = at.get(r);
        if (was === undefined) at.set(r, top); else if (Math.abs(top - was) > worst.moved) Object.assign(worst, { moved: Math.abs(top - was), who: r.textContent?.slice(0, 40) });
      }
      worst.tall = Math.max(worst.tall, e.querySelector('.chat-live')?.getBoundingClientRect().height ?? 0);
      worst.shorter = Math.max(worst.shorter, height - e.scrollHeight);
      height = Math.max(height, e.scrollHeight);
    });
  });
}
/** From here on: what the window's head said, one thing after the other. */
const headsOf = (win: Page) => page(win).evaluate((e) => {
  const heads: string[] = [], look = () => {
    const head = e.querySelector('.chat-live-h')?.textContent;
    if (head && head !== heads.at(-1)) heads.push(head);
  };
  new MutationObserver(look).observe(e, { subtree: true, childList: true, characterData: true });
  (window as unknown as { heads: string[] }).heads = heads;
  look();
});
const heads = (win: Page) => win.evaluate(() => (window as unknown as { heads: string[] }).heads);
const moved = (win: Page) => win.evaluate(() => (window as unknown as { worst: { moved: number; who: string; shorter: number; tall: number } }).worst);

test('Claude’s words come as they are written: only the last of them is drawn again, and the transcript takes their place in silence', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await expect(now(win)).toHaveText('1 file changed in 38 s');
    await t.asks('Where else is a total worked out?');
    await expect(now(win).locator('.chat-now-w')).toHaveText('Thinking');

    t.text('There are ', 'two more places, ', 'both in `src/ad');
    await expect(words(win).locator('> *')).toHaveText(['There are two more places, both in src/ad']);
    await expect(now(win).locator('.chat-now-w')).toHaveText('Writing the answer');
    await expect(live(win)).toHaveCount(0);
    t.more('min`:\n\n1. The **receipts**', '\n2. The weekly ');
    await expect(words(win).locator('li')).toHaveText(['The receipts', 'The weekly']);
    await look(win, `${SHOTS}/live-words.png`, { settle: 300 });

    // Each part that is there is the same to the end, and what is finished isn't touched any more.
    await words(win).evaluate((e) => { for (const p of e.children) (p as unknown as { was: true }).was = true; });
    await watch(win);
    for (const [piece, shown] of [['report', 'The receiptsThe weekly report'], ['.\n\nNeither ', 'Neither'], ['rounds at the end.', 'Neither rounds at the end.']] as const) {
      t.more(piece);
      await expect(words(win).locator('> *').last()).toHaveText(shown);
    }
    expect(await again(win)).toEqual(['words', 'words 1', 'words 2']);

    const all = 'There are two more places, both in `src/admin`:\n\n1. The **receipts**\n2. The weekly report.\n\nNeither rounds at the end.';
    t.said(all);
    // How long it took is said as it ends, and stays as it is once the transcript says so too.
    t.tell({ t: 'end', how: 'answer', ms: 9000 }, { t: 'state', status: 'idle' });
    await say(win, 'ev:stop');
    await expect(now(win)).toHaveText('Done in 9 s');
    await t.over(9);
    await expect(last(win).locator('[data-row="ops"]')).toContainText('9 s');
    await expect(now(win)).toHaveText('Done in 9 s');
    await expect(words(win).locator('> *')).toHaveText(['There are two more places, both in src/admin:', /receipts.*weekly report\./s, 'Neither rounds at the end.']);
    expect(await words(win).evaluate((e) => [...e.children].map((p) => (p as unknown as { was?: true }).was ?? false))).toEqual([true, true, false]);
    expect((await again(win)).filter((x) => x !== 'words 0' && x !== 'words 2' && !x.startsWith('story-') && x !== 'ops')).toEqual([]);
    expect(await win.locator('.chat-words').last().evaluate((e) => e.closest('.chat-turn')!.querySelectorAll('.chat-words').length)).toBe(1);
  } finally { await stop(l); }
});

test('what Claude is at is in one window, as tall as what there is to see: its lines go over it as they are finished, and none of them ever moves', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop), at = (rel: string) => join(l.project, rel);
    await still(win);
    await t.asks('Add a tiered discount: 5% from 100, 10% from 250. It must show in the cart and in the checkout.');
    const shot = (name: string) => look(win, `${SHOTS}/live-${name}.png`, { settle: 300 });

    t.thinking();
    await expect(head(win)).toHaveText('Thinking');
    // Nothing to see yet: one line.
    await expect.poll(() => tall(win)).toBe(HEAD);
    await expect(inside(win)).toHaveCount(0);
    await shot('thinking');
    t.thought(3);

    const read = (rel: string) => ['1\tx', { type: 'text', file: { filePath: at(rel), content: 'x', startLine: 1, numLines: 1, totalLines: 1 } }] as const;
    t.calls('Read', { file_path: at('src/cart/total.ts') });
    await expect(head(win)).toHaveText('Reading total.ts');
    await expect(now(win).locator('.chat-now-w')).toHaveText('Reading total.ts');
    t.got(...read('src/cart/total.ts')).calls('Read', { file_path: at('src/checkout/Checkout.tsx') }).got(...read('src/checkout/Checkout.tsx'));
    t.calls('Grep', { pattern: 'addVat(', path: at('src') });
    await expect(head(win)).toHaveText('Searching for addVat( in src');
    await expect(inside(win).locator('> *')).toHaveText(['src/cart/total.ts', 'src/checkout/Checkout.tsx', 'addVat(in src']);
    t.got('x', { mode: 'files_with_matches', numFiles: 2, filenames: [] });
    await expect(inside(win).locator('> *')).toHaveText(['src/cart/total.ts', 'src/checkout/Checkout.tsx', 'addVat(2 files']);
    expect(await lines(win)).toEqual([]);
    await expect.poll(() => tall(win)).toEqual(tallWith(3));
    await shot('looks');

    // Claude says something: what it looked at is a line, and the words go on where the window was.
    const goes = 'The total all goes through `src/cart/total.ts`, so the discount goes there, before the tax. The tiers get a file of their own.';
    t.step().text(goes.slice(0, 40));
    await expect(live(win)).toHaveCount(0);
    await expect(words(win)).toHaveText('The total all goes through src/cart/tot');
    expect(await lines(win)).toEqual(['Thought for 3 s, read 2 files, searched once']);
    t.more(goes.slice(40)).said(goes);

    // A file being written has the window; written, its line goes over it.
    t.calling('Write', `{"file_path":${JSON.stringify(at('src/cart/tiers.ts'))},"content":"`);
    await expect(head(win)).toHaveText('tiers.ts');
    await expect(now(win).locator('.chat-now-w')).toHaveText('Writing tiers.ts');
    await expect.poll(() => tall(win)).toBe(HEAD);
    await expect(inside(win)).toHaveCount(0);
    await shot('writes');
    // It grows as the file does, and shows its end.
    const file = JSON.stringify(TIERS).slice(1), some = file.indexOf('off: number') + 11;
    t.more(file.slice(0, some));
    await expect(head(win)).toHaveText('tiers.tsline 3');
    await expect(writing(win)).toHaveText(['import type { Money } from \'./money\';', '', 'export interface Tier { from: Money; off: number']);
    await expect(inside(win).locator('.chat-caret')).toHaveCount(1);
    await expect.poll(() => tall(win)).toEqual(tallWith(3));
    await shot('written');
    t.more(`${file.slice(some)}}`);
    const end = TIERS.split('\n').slice(-6);
    await expect(writing(win)).toHaveText(end);
    await expect(head(win)).toHaveText('tiers.tsline 14');
    await expect.poll(() => tall(win)).toEqual(tallWith(6));
    // Whole, it is there as it was.
    t.called('Write', { file_path: at('src/cart/tiers.ts'), content: TIERS });
    await expect(head(win)).toHaveText('tiers.ts+14');
    await expect(writing(win)).toHaveText(end);
    await expect(inside(win).locator('.chat-caret')).toHaveCount(0);
    t.got('ok', { type: 'create', filePath: at('src/cart/tiers.ts'), content: TIERS, structuredPatch: [], originalFile: null });
    await expect.poll(() => lines(win)).toEqual(['Thought for 3 s, read 2 files, searched once', 'Created tiers.ts +14']);

    const [tool, input, said, result] = editing(at('src/cart/total.ts'), 11, [' export function total(lines: Line[]): Money {', '-  return addVat(sumOf(lines));', '+  const sum = sumOf(lines);', '+  return addVat(applyTiers(sum));', ' }']);
    t.step().calls(tool, input);
    await expect(head(win)).toHaveText('total.ts+2 −1');
    await headsOf(win);
    t.got(said, result);
    await expect.poll(async () => (await lines(win)).length).toBe(3);
    await expect(inside(win).locator('.chat-dl.is-add')).toHaveCount(2);
    await expect.poll(() => tall(win)).toEqual(tallWith(5, 18));
    await shot('edit');

    // Claude is at the next step: what the last one was stays there, in the shade.
    t.step().thinking();
    await expect(head(win)).toHaveText('Thinking');
    await expect(inside(win)).toHaveClass(/is-over/);
    expect(await heads(win)).toEqual(['total.ts+2 −1', 'Thinking']);
    await shot('after');
    t.thought(2).calling('Bash');
    await expect(head(win)).toHaveText('Writing a command');
    await expect(inside(win)).toHaveClass(/is-over/);
    await expect(inside(win).locator('.chat-dl.is-add')).toHaveCount(2);
    t.more('"command":"npx vitest run src/cart --repor');
    await expect(writing(win)).toHaveText(['npx vitest run src/cart --repor']);
    await expect(inside(win)).not.toHaveClass(/is-over/);
    t.more('ter=verbose"').called('Bash', { command: 'npx vitest run src/cart --reporter=verbose', description: 'Run the cart’s tests' });
    await expect(head(win)).toHaveText('Running the cart’s testsoutput comes when it ends');
    await expect(inside(win)).toHaveText('npx vitest run src/cart --reporter=verbose');
    await expect.poll(() => tall(win)).toEqual(tallWith(1));
    await shot('command');
    t.got(PASSES(26), { stdout: PASSES(26), stderr: '', interrupted: false, isImage: false });
    await expect.poll(async () => (await lines(win)).at(-1)).toBe('Run the cart’s tests');

    // The answer takes the window's place, and the page doesn't get shorter.
    const all = 'The tiered discount is in, in the cart and in the checkout.\n\n| Sum of the lines | Discount | Before tax |\n|---:|---|---:|\n| 80.00 | none | 80.00 |\n| 120.00 | **5%** | 114.00 |\n| 300.00 | **10%** | 270.00 |\n\n- The tiers are in `src/cart/tiers.ts`: to change them, that list is enough.\n- Two more tests, one for each threshold.';
    t.step().text(all.slice(0, 170));
    await expect(words(win).locator('table')).toBeVisible();
    await shot('answer');
    t.more(all.slice(170)).said(all);
    await t.over(72);
    await expect(now(win)).toHaveText('2 files changed in 1 min 12 s');
    await expect(last(win).locator('.chat-strip')).toContainText('2 files changed');
    expect((await last(win).locator('.chat-strip').boundingBox())!.height, 'the strip is one line').toBeLessThan(44);
    await shot('done');
    expect(await moved(win)).toEqual({ moved: 0, who: '', shorter: 0, tall: tallWith(6) });
  } finally { await stop(l); }
});

test('what Claude writes is there as it comes: a change, a long command, what an agent is asked', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    writeShop(l.project);
    const { win } = l, file = join(l.project, 'src/cart/total.ts'), json = (s: string) => JSON.stringify(s).slice(1, -1);
    const caret = inside(win).locator('.chat-caret');
    /** Its lines, each with its sign. */
    const change = () => inside(win).locator('.chat-dl').evaluateAll((all) => all.map((e) => `${e.children[1]!.textContent || ' '}${e.children[2]!.textContent!.trimEnd()}`));
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Take the discount off the total.');

    // What is there now, then what takes its place.
    const was = 'export function total(lines: Line[]): Money {\n  return addVat(sumOf(lines));\n}', is = 'export function total(lines: Line[]): Money {\n  const sum = sumOf(lines);\n  return addVat(applyTiers(sum));\n}';
    t.calling('Edit', `{"replace_all":false,"file_path":${JSON.stringify(file)},"old_string":"${json(was.slice(0, 61))}`);
    await expect(head(win)).toHaveText('total.ts');
    await expect.poll(change).toEqual([' export function total(lines: Line[]): Money {', '   return addVat']);
    t.more(`${json(was.slice(61))}","new_string":"${json(is.slice(0, 95))}`);
    await expect.poll(change).toEqual([' export function total(lines: Line[]): Money {', '+  const sum = sumOf(lines);', '+  return addVat(apply']);
    await expect(caret).toHaveCount(1);
    await expect(inside(win).locator('.chat-dt span[style]').first()).toHaveCSS('color', /rgb/);
    await look(win, `${SHOTS}/live-change.png`, { settle: 300 });
    t.more(`${json(is.slice(95))}"}`).called('Edit', { replace_all: false, file_path: file, old_string: was, new_string: is });
    await expect(head(win)).toHaveText('total.ts+2 −1');
    await expect.poll(change).toEqual([' export function total(lines: Line[]): Money {', '−  return addVat(sumOf(lines));', '+  const sum = sumOf(lines);', '+  return addVat(applyTiers(sum));', ' }']);
    await expect(caret).toHaveCount(0);

    // From one step to the next it doesn't go down and up again: it gets lower once there is less to see for a while.
    await expect.poll(() => tall(win)).toEqual(tallWith(5, 18));
    await eachFrame(win);
    await live(win).evaluate((e) => {
      const w = window as unknown as Frames & { heights: number[] };
      w.heights = [];
      w.eachFrame(() => { const h = e.getAnimations().length === 0 ? Math.round(e.getBoundingClientRect().height) : null; if (h !== null && h !== w.heights.at(-1)) w.heights.push(h); });
    });
    t.got('ok', { filePath: file, oldString: was, newString: is, structuredPatch: [{ oldStart: 11, oldLines: 3, newStart: 11, newLines: 4, lines: [' export function total(lines: Line[]): Money {', '-  return addVat(sumOf(lines));', '+  const sum = sumOf(lines);', '+  return addVat(applyTiers(sum));', ' }'] }] });
    const notes = Array.from({ length: 9 }, (_, i) => `- what is left to do about the totals, number ${i + 1} of them, with all that it takes to have it done, and by whom, before the end of the month`);
    t.step().thinking().thought(1).calling('Bash', '{"command":"cat <<\'EOF\'');
    await expect(writing(win)).toHaveText(["cat <<'EOF'"]);
    await expect.poll(() => tall(win)).toEqual(tallWith(1));
    expect(await win.evaluate(() => (window as unknown as { heights: number[] }).heights)).toEqual([139, 69]);

    // Lines longer than the window is wide go on under themselves, and the end is always in sight.
    const inSight = async () => {
      const box = (await live(win).boundingBox())!, at = (await caret.boundingBox())!;
      return at.y > box.y + HEAD && at.y + at.height <= box.y + box.height && at.x + at.width <= box.x + box.width;
    };
    t.more(json(` > notes.md\n${notes.join('\n').slice(0, -20)}`));
    await expect(writing(win).last()).toContainText('number 9 of them');
    await expect.poll(() => tall(win)).toEqual(tallWith(6));
    expect(await inSight()).toBe(true);
    await look(win, `${SHOTS}/live-long-command.png`, { settle: 300 });
    const command = `cat <<'EOF' > notes.md\n${notes.join('\n')}\nEOF`;
    t.more(`${json(`${notes.join('\n').slice(-20)}\nEOF`)}"}`).called('Bash', { command });
    await expect(writing(win).last()).toHaveText('EOF');
    await expect(caret).toHaveCount(0);
    t.got('', { stdout: '', stderr: '', interrupted: false, isImage: false });

    const prompt = 'Find every place where a total is worked out by hand, and say whether it goes through the cart. '.repeat(12);
    t.step().calling('Agent', `{"description":"Look for other totals","subagent_type":"Explore","prompt":"${prompt.slice(0, -30)}`);
    await expect(head(win)).toHaveText('Preparing an agent');
    await expect(writing(win)).toHaveCount(1);
    await expect.poll(() => tall(win)).toEqual(tallWith(6));
    expect(await inSight()).toBe(true);
    await look(win, `${SHOTS}/live-agent.png`, { settle: 300 });
    expect(await layoutProblems(chat(win), ['.chat-live', '.chat-live-h > *'])).toEqual(NO_PROBLEMS);
  } finally { await stop(l); }
});

test('scrolled up, nothing moves while Claude goes on; its end is a click away', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l;
    const t = await talking(l, 'Alfa', (o) => chatter(new Story(o), 30));
    await t.asks('One more, please.');
    t.text('Here it ', 'begins.');
    await expect(words(win)).toHaveText('Here it begins.');
    await page(win).evaluate((e) => { e.scrollTop -= 700; });
    await expect(chat(win).getByRole('button', { name: 'Latest' })).toBeVisible();
    await drawn(win);
    const top = await page(win).evaluate((e) => e.scrollTop);
    await still(win);
    for (let i = 1; i <= 30; i++) { t.more(` Word ${i} of many`, i % 5 === 0 ? '.\n\n' : ','); await win.waitForTimeout(15); }
    await expect(words(win)).toContainText('Word 30');
    t.said('Here it begins.').calls('Bash', { command: 'npm test', description: 'Run the tests' });
    await expect(live(win)).toHaveCount(1);
    expect((await moved(win)).moved).toBeLessThanOrEqual(1);
    expect(await page(win).evaluate((e) => e.scrollTop)).toBe(top);
    await chat(win).getByRole('button', { name: 'Latest' }).click();
    await expect(live(win)).toBeInViewport();
    await expect.poll(() => fromEnd(win)).toBe(0);

    // On its way there, the page is taken back up by hand: it stays where it is put.
    await page(win).evaluate((e) => { e.scrollTop -= 1200; });
    await expect(chat(win).getByRole('button', { name: 'Latest' })).toBeVisible();
    await page(win).evaluate((e) => new Promise<void>((done) => {
      const near = () => {
        if (e.scrollHeight - e.scrollTop - e.clientHeight > 300) return;
        e.removeEventListener('scroll', near);
        e.dispatchEvent(new WheelEvent('wheel'));
        e.addEventListener('scrollend', () => { requestAnimationFrame(() => done()); }, { once: true });
        e.scrollTo({ top: e.scrollTop - 50, behavior: 'instant' });
      };
      e.addEventListener('scroll', near);
      e.parentElement!.querySelector<HTMLElement>('.chat-latest')!.click();
    }));
    expect(await fromEnd(win)).toBeGreaterThan(40);
    await chat(win).getByRole('button', { name: 'Latest' }).click();
    await expect.poll(() => fromEnd(win)).toBe(0);

    // A little over the end, and the window goes: for a moment the page is too short to be there. It is moved as by hand:
    // what is left of its way down doesn't take it back.
    await drawn(win);
    await page(win).evaluate((e) => { e.dispatchEvent(new WheelEvent('wheel')); e.scrollTop -= 90; });
    await expect(chat(win).getByRole('button', { name: 'Latest' })).toBeVisible();
    const near = await page(win).evaluate((e) => e.scrollTop);
    t.got('', { stdout: '', stderr: '', interrupted: false, isImage: false }).step().text('So');
    await expect(live(win)).toHaveCount(0);
    await drawn(win);
    expect(await page(win).evaluate((e) => e.scrollTop)).toBe(near);
  } finally { await stop(l); }
});

test('a line opened at the end of the page stays where it is, however fast the words come under it', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Are the tests green?');
    t.calls('Bash', { command: 'npm test', description: 'Run the tests' }).got(PASSES(26), { stdout: PASSES(26), stderr: '', interrupted: false, isImage: false }).step().text('They are.\n\n'.repeat(8));
    const line = last(win).locator('button.chat-l', { hasText: 'Run the tests' });
    await expect(words(win).locator('p')).toHaveCount(8);
    let writing = true;
    const pieces = (async () => { while (writing) { t.more('a '); await new Promise((r) => setTimeout(r, 4)); } })();
    for (let i = 0; i < 12; i++) {
      await page(win).press('End');
      await expect.poll(() => fromEnd(win)).toBe(0);
      const went = await line.evaluate(async (e: HTMLElement) => {
        const { top } = e.getBoundingClientRect();
        e.click();
        for (let n = 0; n < 4; n++) await new Promise((done) => requestAnimationFrame(done));
        return [e.ariaExpanded, Math.round(e.getBoundingClientRect().top - top)];
      });
      expect(went, `time ${i + 1}`).toEqual(['true', 0]);
      await line.evaluate((e: HTMLElement) => { e.click(); });
      await expect(line).toHaveAttribute('aria-expanded', 'false');
    }
    writing = false;
    await pieces;
  } finally { await stop(l); }
});

test('steps that go on together share the window, until the first of them has its line; a compaction has none', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l, ok = { stdout: '', stderr: '', interrupted: false, isImage: false };
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Check all of it.');
    const run = (command: string, description: string) => t.calls('Bash', { command, description }).story.call;
    const tests = run('npm test', 'Run the tests'), types = run('npx tsc --noEmit', 'Check the types');
    await expect(head(win)).toHaveText('Running 2 commands');
    await expect(now(win).locator('.chat-now-w')).toHaveText('Running 2 commands');
    await expect(now(win).locator('time')).toHaveText(/^\d+ s$/);
    await expect(inside(win).locator('> *')).toHaveText(['Running the tests', 'Checking the types']);
    await look(win, `${SHOTS}/live-together.png`, { settle: 300 });
    t.got('', ok, { of: types });
    await expect(inside(win).locator('> *')).toHaveText(['Running the tests', 'Check the types']);
    await expect(now(win).locator('.chat-now-w')).toHaveText('Running the tests');
    await expect(head(win)).toHaveText('Running the tests');
    expect(await lines(win)).toEqual([]);
    t.got('', ok, { of: tests });
    await expect.poll(() => lines(win)).toEqual(['Run the tests', 'Check the types']);

    await expect(live(win)).toHaveCount(1);
    await say(win, 'ev:compact');
    await expect(now(win).locator('.chat-now-w')).toHaveText('Compacting…');
    await expect(live(win)).toHaveCount(0);
    await say(win, 'ev:compacted');
    await expect(now(win).locator('.chat-now-w')).not.toHaveText('Compacting…');
  } finally { await stop(l); }
});

/** What the session is at, in the words of the line above the field: its bar and its row in the sidebar say the same. */
async function says(win: Page, words: string | RegExp) {
  await expect(now(win).locator('.chat-now-w')).toHaveText(words);
  await expect(win.locator('.session-bar .sb-activity')).toHaveText(words);
  await expect(win.locator('.session-row.is-selected .session-activity')).toHaveText(words);
}
const dot = (win: Page) => now(win).locator('.chat-dot');

test('agents, an API that is busy, a question: the line says each in plain words, and leads to where it can be seen', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l, line = now(win).locator('.chat-now-w');
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Look for other totals, in two places at once.');
    const agent = (description: string) => t.calls('Agent', { description, subagent_type: 'Explore', prompt: 'Look.' }).story.call;
    const one = agent('Look for other totals'), two = agent('Check the rounding');
    await says(win, '2 agents working');
    // Each has its line in the turn, that says how far it is: there is no window.
    await expect(live(win)).toHaveCount(0);
    await line.click();
    const agents = win.getByRole('dialog', { name: 'Agents at work' });
    await expect(agents.locator('li > span')).toHaveText(['Explore: Look for other totals', 'Explore: Check the rounding']);
    await expect(agents.locator('li > i').first()).toHaveText(/^\d+ s$/);
    await look(win, `${SHOTS}/live-agents.png`, { settle: 300 });
    await win.keyboard.press('Escape');
    await expect(agents).toHaveCount(0);
    await expect(line).toBeFocused();
    // It grows with what comes to be in it; a click elsewhere closes it.
    await line.click();
    await expect(agents.locator('li')).toHaveCount(2);
    const three = agent('Look for the prices that are rounded twice, in the emails and in the invoices of the last two years');
    await expect(agents.locator('li')).toHaveCount(3);
    await expect.poll(() => agents.evaluate((e) => e.scrollHeight - e.clientHeight)).toBe(0);
    await win.mouse.click(700, 200);
    await expect(agents).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    const report = [{ type: 'text', text: 'Nothing else.' }], done = { status: 'completed', agentId: 'a1', totalToolUseCount: 5, totalDurationMs: 4000 };
    t.got(report, done, { of: three }).got(report, done, { of: one });
    await says(win, 'An agent is working: Check the rounding');
    t.got(report, done, { of: two });
    await says(win, 'Thinking');

    // One Claude doesn't wait for has a place beside what Claude is at.
    t.step().sends('a2', 'Read the old orders').step().calls('Bash', { command: 'npm test', description: 'Run the tests' });
    await says(win, 'Running the tests');
    await expect(live(win)).toHaveCount(1);
    await now(win).getByRole('button', { name: '1 agent' }).click();
    await expect(agents.locator('li > span')).toHaveText(['Explore: Read the old orders']);
    await look(win, `${SHOTS}/live-agent-beside.png`, { settle: 300 });
    // It is done: there is nothing left to show, and the keyboard is back in the field.
    t.reports('a2', 'None of them has one.');
    await expect(agents).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    await expect(now(win).getByRole('button')).toHaveText(['Stop']);
    t.got('', { stdout: '', stderr: '', interrupted: false, isImage: false });

    t.step();
    await says(win, 'Thinking');
    await say(win, 'ev:line:✻ 529 Overloaded · retrying in 9s · attempt 3/10');
    t.tell({ t: 'retry', n: 3 });
    await expect(line).toHaveText(/^The API is busy, trying again in \d s \(3 of 10\)$/);
    await expect(head(win)).toHaveText('The API is busy, trying again');
    const left = async () => Number(/in (\d) s/.exec((await line.textContent())!)?.[1]), was = await left();
    await expect.poll(left).toBeLessThan(was);
    await look(win, `${SHOTS}/live-busy.png`, { settle: 300 });
    t.step().text('Nothing else works out a total.');
    await says(win, 'Writing the answer');

    t.said('Nothing else works out a total.').step().calls('Bash', { command: 'npm publish', description: 'Publish it' });
    await say(win, 'ev:permission');
    await expect(line).toHaveText('Waiting for your answer');
    await expect(dot(win)).toHaveClass(/is-waiting/);
    // What it is asked about stays in the window, and nothing turns.
    await expect(head(win)).toHaveText(/^Publish/);
    await expect(live(win).locator('.chat-spin')).toHaveCount(0);
    await look(win, `${SHOTS}/live-waiting.png`, { settle: 300 });
    // The terminal comes up over the chat, and from there takes all the place.
    const toTerminal = now(win).getByRole('button', { name: 'Show Terminal' }), sheet = chat(win).getByRole('group', { name: 'Terminal' });
    await toTerminal.click();
    await expect(sheet).toBeVisible();
    await expect(terminal(win)).toBeVisible();
    await sheet.getByRole('button', { name: 'Open Terminal' }).click();
    await expect(chat(win)).toHaveCount(0);
    await expect(terminal(win)).toBeVisible();

    // A menu of Claude Code's own, which no hook tells of: the line says it, and who listens is told.
    await face(win, 'Chat').click();
    await say(win, 'ev:stop');
    t.over(9);
    await expect(toTerminal).toHaveCount(0);
    t.tell({ t: 'state', status: 'waiting', for: 'dialog open' });
    await expect(line).toHaveText('Claude Code opened a menu');
    await expect(chat(win).locator('[aria-live="polite"] > :last-child')).toHaveText('Claude Code opened a menu');
    await look(win, `${SHOTS}/live-menu.png`, { settle: 300 });
    await toTerminal.click();
    await expect(sheet).toBeVisible();
    // It is over, and what came up for it goes.
    t.tell({ t: 'state', status: 'idle' });
    await expect(sheet).toHaveCount(0);
    await expect(line).not.toHaveText('Claude Code opened a menu');
    await expect(toTerminal).toHaveCount(0);
  } finally { await stop(l); }
});

test('a turn that is stopped, or that fails: the window goes, what was written stays, and the line says how it went', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l;
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Where else is a total worked out?');
    t.text('There are two ').said('There are two ').step().calls('Bash', { command: 'npm test', description: 'Run the tests' });
    await expect(live(win)).toHaveCount(1);
    await t.over(12, 'aborted');
    await expect(live(win)).toHaveCount(0);
    await expect(now(win).locator('.chat-now-w')).toHaveText('Stopped');
    await expect(words(win)).toHaveText('There are two');
    await expect(last(win)).toContainText('You stopped Claude');
    await expect(chat(win).locator('.chat-spin, .chat-caret, .chat-dot.is-running')).toHaveCount(0);
    await look(win, `${SHOTS}/live-stopped.png`, { settle: 300 });

    // Half a sentence, and the API gives up: Claude Code keeps what there was, and says it.
    await t.asks('Go on.');
    t.text('There are two more ', 'places, ');
    await expect(words(win)).toHaveText('There are two more places,');
    t.said('There are two more places, ').story.gaveUp('API Error: Connection lost mid-response. The response above may be incomplete.');
    t.write().tell({ t: 'end', how: 'error', ms: 9000 }, { t: 'state', status: 'idle' });
    await say(win, 'ev:fail:server_error');
    await expect(dot(win)).toHaveClass(/is-error/);
    await says(win, /^API error/);
    await expect(live(win)).toHaveCount(0);
    await expect(words(win)).toHaveText('There are two more places,');
    await expect(last(win).locator('.chat-line.is-bad')).toContainText('Connection lost mid-response');
    await look(win, `${SHOTS}/live-failed.png`, { settle: 300 });
  } finally { await stop(l); }
});

test('the first words of a session, and Atelier closed and opened again while Claude writes: nothing is lost, nothing is there twice', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const t = await silent(l, 'Checkout totals');
    await expect(chat(l.win)).toContainText('No messages yet');
    await expect(now(l.win).locator('.chat-now-w')).toHaveText('Ready');
    await t.asks('Where is a total worked out?');
    await expect(chat(l.win).locator('.chat-bub')).toHaveText('Where is a total worked out?');
    t.text('In ', '`src/cart/total.ts`, ');
    await expect(words(l.win)).toHaveText('In src/cart/total.ts,');
    const line = await last(l.win).getAttribute('data-turn');

    t.cut();
    // It goes on with nobody there to hear it.
    await reopen(l, [1166, 900], () => { t.said('In `src/cart/total.ts`, once.').calls('Bash', { command: 'npm test', description: 'Run the tests' }); });
    const { win } = l;
    await win.locator('.session-row', { hasText: 'Checkout totals' }).click();
    await expect(words(win)).toHaveText('In src/cart/total.ts, once.', { timeout: 20_000 });
    await expect(head(win)).toHaveText(/^Running the tests/);
    // Its bridge is back in the middle of the next words.
    t.got('', { stdout: '', stderr: '', interrupted: false, isImage: false }).step().text('And ');
    await t.call({ status: 'busy', turn: { id: 't1', line }, step: { n: 2, blocks: [{ i: 0, kind: 'text', s: 'And ' }] } });
    await expect(words(win)).toHaveText('And');
    t.more('that is all.').said('And that is all.');
    await t.over(30);
    await expect(last(win).locator('.chat-words')).toHaveText(['In src/cart/total.ts, once.', 'And that is all.']);
    await expect(now(win).locator('.chat-now-w')).toHaveText('Done in 30 s');
  } finally { await stop(l); }
});

test('the line with Claude Code cut halfway: what is written stays, the transcript brings the rest, and it goes on live once it is back', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l, mark = now(win).locator('.chat-without');
    await win.clock.install();
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Where else is a total worked out?');
    t.text('There are ', 'two more ');
    await expect(words(win)).toHaveText('There are two more');
    t.cut();
    await win.waitForTimeout(500);
    await expect(words(win)).toHaveText('There are two more');
    // It may be back in a moment, or as soon as it tries again: nothing is said of it yet.
    await win.clock.fastForward(15_000);
    await win.waitForTimeout(100);
    await expect(mark).toHaveCount(0);
    t.story.says('There are two more places.');
    t.write();
    await expect(words(win)).toHaveText('There are two more places.');
    await expect(last(win).locator('.chat-words')).toHaveCount(1);
    await missed(win);
    await expect(mark).toHaveText('Words arrive in blocks here');
    t.story.begins('Bash', { command: 'npm test', description: 'Run the tests' });
    t.write();
    await expect(head(win)).toHaveText(/^Running the tests/);
    await look(win, `${SHOTS}/live-cut.png`, { settle: 300 });

    await t.call({ status: 'busy', turn: { id: 't1', line: await last(win).getAttribute('data-turn') }, step: { n: 1, blocks: [] } });
    await expect(mark).toHaveCount(0);
    t.got('', { stdout: '', stderr: '', interrupted: false, isImage: false }).step().text('And ', 'that ', 'is ');
    await expect(words(win)).toHaveText('And that is');
    t.more('all.').said('And that is all.');
    await t.over(20);
    await expect(last(win).locator('.chat-words')).toHaveText(['There are two more places.', 'And that is all.']);
  } finally { await stop(l); }
});

test('behind its terminal the chat draws nothing; in front again it is all there', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l;
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Where else is a total worked out?');
    t.text('There are ');
    await expect(words(win)).toHaveText('There are');
    await face(win, 'Terminal').click();
    await expect(chat(win)).toHaveCount(0);
    t.more('two more places.').said('There are two more places.').calls('Read', { file_path: join(l.project, 'src/admin/report.ts') });
    // Its bar goes on saying what it is at.
    await expect(win.locator('.session-bar .sb-activity')).toHaveText('Reading report.ts');
    await expect(win.locator('.chat-turn')).toHaveCount(0);
    await face(win, 'Chat').click();
    await expect(words(win)).toHaveText('There are two more places.');
    await expect(head(win)).toHaveText('Reading report.ts');
    await expect.poll(() => fromEnd(win)).toBe(0);
  } finally { await stop(l); }
});

test('without live words: they come a block at a time, a mark says why, and Restart Session where that brings them', async () => {
  const old = await launch({ size: [1166, 900], extra: { ATELIER_TEST_CLAUDE_VERSION: '2.1.332' } });
  try {
    const { win } = old, mark = now(win).locator('.chat-without'), why = win.getByRole('dialog', { name: 'Words arrive in blocks here' });
    const t = await talking(old, 'Checkout totals', shop, false);
    await expect(mark).toHaveText('Words arrive in blocks here');
    await expect(mark).toHaveAttribute('data-tip', 'Words arrive in blocks here\nClick to see why');
    await say(win, 'ev:work');
    t.story.live().prompt('Where else is a total worked out?');
    t.write();
    await expect(now(win).locator('.chat-now-w')).toHaveText('Thinking');
    await expect(head(win)).toHaveText('Thinking');
    t.story.says('There are two more places.').begins('Bash', { command: 'npm test', description: 'Run the tests' });
    t.write();
    await expect(words(win)).toHaveText('There are two more places.');
    await expect(inside(win)).toHaveText('npm test');
    // Who listens to the page hears them all the same.
    expect(await chat(win).locator('[aria-live="polite"] > p').allTextContents()).toEqual(['There are two more places.']);
    await mark.click();
    await expect(why).toContainText('Claude Code 2.1.339 or later');
    await expect(why.getByRole('button', { name: 'Restart Session' })).toBeVisible();
    await look(win, `${SHOTS}/live-without.png`, { settle: 300 });
    // Read once, it is only an icon.
    await win.keyboard.press('Escape');
    await expect(mark).toBeFocused();
    await expect(mark.locator('span')).toBeHidden();
    await win.reload();
    await expect(mark).toHaveClass(/is-quiet/, { timeout: 20_000 });
    // And what was there before isn't read out.
    await expect(words(win)).toHaveText('There are two more places.');
    expect(await chat(win).locator('[aria-live="polite"] > p').count()).toBe(0);
  } finally { await stop(old); }

  const l = await launch({ on: false, size: [1166, 900], extra: { ATELIER_FAKE_WORKING_HINT: '1' } });
  try {
    const { win } = l, mark = now(win).locator('.chat-without'), why = win.getByRole('dialog', { name: 'Words arrive in blocks here' });
    await claudeSession(win, 'Checkout totals');
    await win.evaluate(() => (window as unknown as { atelier: { settings: { set(p: object): Promise<unknown> } } }).atelier.settings.set({ chatView: true }));
    await face(win, 'Chat').click();
    await mark.click();
    await expect(why).toContainText('This session started without');
    await why.getByRole('button', { name: 'Restart Session' }).click();
    // Its Claude is there again, with what tells them, and the chat with it.
    await expect.poll(() => { try { return readFileSync(join(l.home, 'chat', 'bridges.json'), 'utf8'); } catch { return ''; } }, { timeout: 20_000 }).toContain('plugin-');
    await expect(mark).toHaveCount(0, { timeout: 20_000 });
    await expect(chat(win)).toBeVisible({ timeout: 20_000 });
    await expect(win.locator('.session-row.is-selected .session-activity')).not.toHaveText(/Restarting/);
  } finally { await stop(l); }
});

test('code, a table and a folded part keep their shape while they are written', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l;
    const t = await talking(l, 'Checkout totals', shop);
    await t.asks('Show me.');
    t.text('Here:\n\n```ts\nexport const a = 1;\nexport const b = ');
    const code = words(win).locator('.chat-code');
    await expect(code.locator('.chat-caret')).toHaveCount(1);
    await expect(code.locator('code span[style]').first()).toHaveCSS('color', /rgb/);
    await look(win, `${SHOTS}/live-code.png`, { settle: 300 });
    t.more('2;\n', 'export const c = 3;\n```\n\nAnd:\n\n| Where | What |\n|---|---|\n', `| ${'the checkout '.repeat(5)}| x |\n`);
    await expect(words(win).locator('td').first()).toContainText('the checkout');
    await expect(code.locator('.chat-caret')).toHaveCount(0);
    await expect(code.locator('code')).toContainText('export const c = 3;');
    // What comes in one column takes nothing from the other.
    const first = () => words(win).locator('th').first().evaluate((e) => Math.round(e.getBoundingClientRect().width)), was = await first();
    t.more(`| y | ${'a longer cell '.repeat(4)}|\n`);
    await expect(words(win).locator('td')).toHaveCount(4);
    expect(await first()).toBeGreaterThanOrEqual(was);
    // Opened by hand, a folded part stays so while more of it comes.
    t.more('\n<details><summary>Why</summary>\n\nIt is rounded once.\n');
    const fold = words(win).locator('.chat-fold');
    await fold.locator('summary').click();
    await expect(fold).toContainText('It is rounded once.');
    t.more('\nAnd at the end.\n');
    await expect(fold).toContainText('And at the end.');
    t.more('\n</details>\n\nThat is all.');
    await expect(words(win).locator('> *').last()).toHaveText('That is all.');
    await expect(fold).toContainText('And at the end.');
  } finally { await stop(l); }
});

test('who listens to the page hears each part once it is finished, and how it went; never a letter at a time', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l, heard = () => chat(win).locator('[aria-live="polite"] > p').allTextContents();
    const t = await talking(l, 'Checkout totals', shop);
    await expect(page(win)).toHaveAttribute('aria-live', 'off');
    await t.asks('Where else is a total worked out?');
    t.text('There are **two** more ', 'places:\n\n');
    await expect(words(win)).toContainText('places:');
    expect(await heard()).toEqual([]);
    t.more('- the receipts\n- the report\n\n```ts\nconst a = 1;\n```\n\n');
    await expect.poll(heard).toEqual(['There are two more places:', 'the receipts. the report']);
    t.more('Neither rounds.\n\n');
    await expect.poll(heard).toEqual(['There are two more places:', 'the receipts. the report', 'Code in TypeScript, 1 line']);
    t.said('There are **two** more places:\n\n- the receipts\n- the report\n\n```ts\nconst a = 1;\n```\n\nNeither rounds.');
    await t.over(9);
    await expect.poll(async () => (await heard()).slice(3)).toEqual(['Neither rounds.', 'Done in 9 s']);

    // Of a text that was there halfway when the chat came in front, only what comes after.
    await t.asks('Why?');
    t.text('It is older.\n\n', 'Much older.\n\n', 'By ');
    await expect(words(win).locator('> *')).toHaveText(['It is older.', 'Much older.', 'By']);
    await face(win, 'Terminal').click();
    await face(win, 'Chat').click();
    await expect(words(win).locator('> *')).toHaveText(['It is older.', 'Much older.', 'By']);
    t.more('two years.\n\n', 'So.\n\n', 'Yes');
    await expect.poll(heard).toEqual(['Much older.', 'By two years.']);
  } finally { await stop(l); }
});

test('it fits, whatever Claude is at: from a whole window to a narrow pane, with larger text, in the light, without motion', async () => {
  test.setTimeout(150_000);
  const l = await launch({ size: [1400, 900] });
  try {
    writeShop(l.project);
    const { win } = l, at = (rel: string) => join(l.project, rel);
    await win.clock.install();
    const t = await talking(l, 'Checkout totals', shop);
    const parts = ['.chat-live', '.chat-live-h > *', '.chat-live-b > *', '.chat-now', '.chat-now > *', '.chat-now-end > *', '.chat-row', '.chat-bub'];
    const set = (p: object) => win.evaluate((v) => (window as unknown as { atelier: { settings: { set(p: object): Promise<unknown> } } }).atelier.settings.set(v), p);
    const resize = (w: number) => l.app.evaluate(({ BrowserWindow }, w) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w, 900); }, w);
    const fits = async (name: string) => {
      for (const [size, width] of [['wide', 1400], ['window', 1166], ['small', 830], ['narrow', 690]] as const) {
        await resize(width);
        await expect.poll(() => win.evaluate(() => window.outerWidth)).toBe(width);
        await rested(win);
        // The window is there, as tall as it gets, and the page is laid out at this width.
        await expect.poll(() => live(win).evaluateAll((all) => all.flatMap((e) => e.getAnimations()).length)).toBe(0);
        await drawn(win);
        expect(await layoutProblems(chat(win), parts), `${name}, ${size}`).toEqual(NO_PROBLEMS);
        expect(await page(win).evaluate((e) => e.scrollWidth - e.clientWidth), `${name}, ${size}: sideways`).toBe(0);
        // That Claude waits for the person is said whole, however little room there is.
        if (await dot(win).evaluate((e) => e.classList.contains('is-waiting'))) expect(await now(win).locator('.chat-now-t').evaluate((e) => e.scrollWidth - e.clientWidth), `${name}, ${size}: cut`).toBe(0);
        await look(win, `${SHOTS}/fits-live-${name}-${size}.png`, { settle: 200 });
      }
    };
    await t.asks('Go through all of it, from the cart to the receipts, and tell me where a total is worked out.');
    for (const f of ['src/cart/total.ts', 'src/checkout/a-folder-with-a-long-name/and-another-one-in-it/the-summary-of-the-checkout.tsx', 'src/cart/money.ts']) {
      t.calls('Read', { file_path: at(f) }).got('x', { type: 'text', file: { filePath: at(f), content: 'x', startLine: 1, numLines: 1, totalLines: 1 } });
    }
    t.calls('Grep', { pattern: 'export function [a-zA-Z]+Total\\(lines: Line\\[\\]', path: at('src') });
    await expect(inside(win).locator('> *')).toHaveCount(4);
    await fits('looks');
    t.got('x', { mode: 'files_with_matches', numFiles: 2, filenames: [] });
    const lines = Array.from({ length: 14 }, (_, i) => `+  const theTotalOfTheLine${i} = priceOf(lines[${i}]!) * discountOf(lines[${i}]!, tiers) + vatOf(lines[${i}]!);`);
    t.step().calls(...(editing(at('src/checkout/the-summary-of-the-checkout-with-its-discounts.tsx'), 11, lines).slice(0, 2) as ['Edit', Record<string, unknown>]));
    await expect(inside(win)).toContainText('8 more lines');
    await fits('edit');
    t.got('ok', editing(at('src/checkout/the-summary-of-the-checkout-with-its-discounts.tsx'), 11, lines)[3]);
    t.step().calls('Bash', { command: `cat <<'EOF' > notes.md\n${Array.from({ length: 12 }, (_, i) => `- what is left to do about the totals, number ${i + 1} of them, with all that it takes`).join('\n')}\nEOF`, description: 'Write down what is left to do about the totals, one line for each of the places' });
    await expect(head(win)).toContainText('output comes when it ends');
    await fits('command');
    await say(win, 'ev:permission');
    await expect(now(win).locator('.chat-now-w')).toHaveText('Waiting for your answer');
    t.cut();
    await missed(win);
    await fits('waiting');

    // Its bridge is there again, and a file half written: lines longer than the window, and empty ones.
    await say(win, 'ev:answered');
    await t.call({ status: 'busy', turn: { id: 't1', line: await last(win).getAttribute('data-turn') }, step: { n: 1, blocks: [] } });
    t.got('', { stdout: '', stderr: '', interrupted: false, isImage: false });
    const long = lines.map((l) => l.slice(1)).join('\n\n');
    t.step().calling('Write', JSON.stringify({ file_path: at('src/checkout/the-summary-of-the-checkout-with-its-discounts.tsx'), content: long }).slice(0, -40));
    await expect(head(win)).toContainText('line 27');
    await fits('written');
    await set({ theme: 'daylight', motion: 'reduced' });
    await expect.poll(() => win.evaluate(() => document.documentElement.dataset['theme'])).toBe('daylight');
    await fits('light');
    await set({ interfaceSize: 'larger' });
    await fits('large');
    expect(await live(win).evaluate((e) => e.getAnimations({ subtree: true }).length)).toBe(0);
  } finally { await stop(l); }
});
