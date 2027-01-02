import { expect, test, type Locator, type Page } from '@playwright/test';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { Story, chatter, writeShop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, entry, face, fromEnd, launch, menu, menuItem, palette, reading, stop, terminal, transcript, type Launched } from './chat-app';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// What a conversation names, ready to be opened again: the view among the side ones, its way back to where it was said, and
// the popover of a window of its own.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const tab = (win: Page) => win.locator('.second-sidebar').getByRole('tab', { name: /^Mentioned/ });
const view = (win: Page) => win.locator('aside[data-view="mentioned"]');
const filter = (at: Locator) => at.getByRole('textbox', { name: 'Filter' });
const tree = (at: Locator) => at.getByRole('tree');
const row = (at: Locator, name: string) => tree(at).locator('.mn-row', { has: at.page().locator('.mn-name', { hasText: name }) });
const head = (at: Locator, name: string) => tree(at).locator('.mn-head', { hasText: name });
/** The list as it reads: a head with its number, a name and what is under it. */
const lines = (at: Locator) => tree(at).locator('.mn-head, .mn-row').evaluateAll((all) => all.map((e) => (e.matches('.mn-head') ? [...e.querySelectorAll('.section-label, .mn-of')] : [...e.querySelectorAll('.mn-name, .mn-dir, .mn-note, .mn-more > span')]).map((x) => x.textContent).join(' | ') || e.textContent));
const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);
/** What is marked on the page for a moment, and whether a person sees it. */
const marked = (win: Page) => win.evaluate(() => {
  const all = [...CSS.highlights.get('chat-there') ?? []] as StaticRange[];
  return all.length === 0 ? null : all.map(({ startContainer, startOffset, endContainer, endOffset }) => {
    const r = document.createRange();
    r.setStart(startContainer, startOffset);
    r.setEnd(endContainer, endOffset);
    const at = [...r.getClientRects()].find((x) => x.width > 0), over = at && document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
    return [String(r), !!over && (over.contains(startContainer) || startContainer.contains(over))];
  });
});
const urls = () => { const file = join(mkdtempSync(join(tmpdir(), 'atl-urls-')), 'opened'); return { file, all: () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []) }; };

const LONG = Array.from({ length: 24 }, (_, i) => `row ${i + 1}${i === 22 ? ', see src/cart/tiers.ts' : ''}`).join('\n');

/** A conversation that names one thing of each kind. */
function shop(o: { cwd: string; session: string }, s = new Story(o)): Story {
  const at = (rel: string) => join(o.cwd, rel);
  s.prompt('The cart loses a cent, as in https://www.example.com/cents. Is it src/cart/total.ts?');
  s.read(at('src/cart/total.ts'), 'x').read(at('src/cart/money.ts'), 'x');
  s.says('Yes: `total.ts:9` rounds each line, and `src/checkout/sum.ts:3` does it again. [Rounding money](https://docs.example.com/money/rounding) says why not to.').over(20);
  s.prompt(`Go through these\n${LONG}`).says('Each of them is fine.').over(4);
  s.prompt('Then fix it').says([
    'It is fixed in `src/cart/total.ts:12`, the pull request is [acme/shop#12](https://github.com/acme/shop/pull/12), for [SHOP-7](https://acme.atlassian.net/browse/SHOP-7).',
    'Before and after are in [Rounding, drawn](https://claude.ai/artifact/r0undingdrawn). You can try it at http://localhost:5173/cart, and what is left is in `~/notes/plan.md`.'
  ].join('\n\n')).over(40);
  return s;
}
const ALL = [
  'Files | 4', 'plan.md | ~/notes | outside the project', 'total.ts | src/cart | ×3', 'tiers.ts | src/cart', 'sum.ts | src/checkout',
  'Artifacts | 1', 'Rounding, drawn | claude.ai', 'Pull requests and issues | 1', 'acme/shop#12 | github.com', 'Tasks | 1', 'SHOP-7 | acme.atlassian.net',
  'Web | 3', 'localhost:5173/cart', 'Rounding money | docs.example.com', 'cents | example.com', 'Only in the steps | 1'
];

/** The app on the shop, its conversation in front, with the view in front beside it. */
async function opened(o: Parameters<typeof launch>[0] = {}, write: (o: { cwd: string; session: string }) => Story = shop): Promise<Launched> {
  const l = await launch({ size: [1440, 900], ...o });
  writeShop(l.project);
  await reading(l, 'Checkout', (t) => write(t).toString());
  await menu(l.app, 'Mentioned in Chat');
  await expect(tree(view(l.win))).toBeVisible();
  return l;
}

test('the files, the links and the pages a chat names, by what they are; the last named first', async () => {
  const l = await opened();
  try {
    const { win } = l, its = view(win);
    await expect.poll(() => lines(its)).toEqual(ALL);
    // What nobody named is folded, and isn't in the number.
    await expect(tab(win)).toHaveAccessibleName('Mentioned · 10 mentioned');
    await expect(tab(win).locator('.act-count')).toHaveText('10');
    await rested(win);
    await look(win, `${SHOTS}/mentioned.png`, { settle: 300 });
    await head(its, 'Only in the steps').click();
    await expect(row(its, 'money.ts')).toBeVisible();
    // Only the chat's own words have a way back to them.
    await expect(row(its, 'money.ts').getByRole('button')).toHaveCount(0);

    // A file opens at the line it was named with last, a page in the browser.
    await row(its, 'total.ts').click();
    await expect(win.locator('.tab.is-active, .tab[aria-selected="true"]').filter({ hasText: 'total.ts' })).toBeVisible();
    await expect(win.locator('.cm-activeLine')).toContainText('return addVat');
  } finally { await stop(l); }
});

test('a page opens in the browser, by its real address', async () => {
  const log = urls(), l = await opened({ extra: { ATELIER_TEST_URL_LOG: log.file } });
  try {
    const { win } = l, its = view(win);
    // A double click is one: the browser has it once.
    await row(its, 'Rounding money').dblclick();
    await expect.poll(log.all).toEqual(['https://docs.example.com/money/rounding']);
    await row(its, 'acme/shop#12').click({ button: 'right' });
    await expect(win.getByRole('menuitem')).toHaveText(['Open Link', 'Copy Link', 'Show in Chat']);
    await win.getByRole('menuitem', { name: 'Open Link' }).click();
    await expect.poll(log.all).toEqual(['https://docs.example.com/money/rounding', 'https://github.com/acme/shop/pull/12']);
    await row(its, 'sum.ts').click({ button: 'right' });
    await expect(win.getByRole('menuitem')).toHaveText([/^Open$/, /^Open to the Side/, 'Copy Path', 'Show in Chat']);
    await win.keyboard.press('Escape');
    // One that has gone since says so, and stays where it was.
    rmSync(join(l.project, 'src/checkout/sum.ts'));
    await row(its, 'sum.ts').click();
    await expect(row(its, 'sum.ts')).toHaveClass(/is-gone/);
    await expect(row(its, 'sum.ts')).toContainText('Not there any more');
    await look(win, `${SHOTS}/mentioned-gone.png`, { settle: 300 });
  } finally { await stop(l); }
});

test('the filter, and the keyboard all the way', async () => {
  const l = await opened();
  try {
    const { win } = l, its = view(win), on = () => win.evaluate(() => document.activeElement?.querySelector('.mn-name, .section-label, .mn-words')?.textContent);
    await expect.poll(() => lines(its)).toEqual(ALL);
    await filter(its).fill('cart total');
    await expect.poll(() => lines(its)).toEqual(['Files | 1', 'total.ts | src/cart | ×3']);
    await filter(its).fill('nowhere');
    await expect(its.getByText('No match')).toBeVisible();
    await look(win, `${SHOTS}/mentioned-none.png`, { settle: 200 });
    await win.keyboard.press('Escape');
    await expect(filter(its)).toHaveValue('');

    await win.keyboard.press('ArrowDown');
    await expect.poll(on).toBe('plan.md');
    await win.keyboard.press('ArrowDown');
    await expect.poll(on).toBe('total.ts');
    await win.keyboard.press('ArrowRight');
    await expect(tree(its).locator('.mn-at')).toHaveCount(3);
    await expect(tree(its).locator('.mn-who > b')).toHaveText(['Claude', 'Claude', 'You']);
    await win.keyboard.press('ArrowRight');
    await expect.poll(on).toMatch(/^It is fixed in/);
    await rested(win);
    await look(win, `${SHOTS}/mentioned-open.png`, { settle: 300 });
    await win.keyboard.press('ArrowLeft');
    await expect.poll(on).toBe('total.ts');
    await win.keyboard.press('ArrowLeft');
    await expect(tree(its).locator('.mn-at')).toHaveCount(0);
    await win.keyboard.press('End');
    await expect.poll(on).toBe('Only in the steps');
    // A letter is for the filter; Escape there gives the list back.
    await win.keyboard.press('m');
    await expect(filter(its)).toHaveValue('m');
    await expect(filter(its)).toBeFocused();
  } finally { await stop(l); }
});

test('what is new waits until it is asked for: nothing moves meanwhile', async () => {
  const l = await opened();
  try {
    const { win } = l, its = view(win);
    await expect.poll(() => lines(its)).toEqual(ALL);
    await row(its, 'total.ts').getByRole('button').click();
    await expect(tree(its).locator('.mn-at')).toHaveCount(3);
    const places = () => tree(its).locator('.mn-head, .mn-row').evaluateAll((all) => all.map((e) => [e.querySelector('.mn-name, .section-label')!.textContent, Math.round(e.getBoundingClientRect().top)]));
    const before = await places(), t = transcript(l), s = shop(t);
    const had = s.lines.length;
    s.prompt('And the money?').says('That is `src/cart/money.ts`, as `src/cart/total.ts` has it, and [Cents](https://docs.example.com/cents).').over(3);
    appendFileSync(t.file, `${s.lines.slice(had).map((x) => JSON.stringify(x)).join('\n')}\n`);
    const fresh = its.getByRole('button', { name: '2 new' });
    await expect(fresh).toBeVisible();
    // One that was listed is counted; what is open under it stays as it was.
    await expect(row(its, 'total.ts').getByRole('button')).toHaveText('×4');
    expect(await places()).toEqual(before);
    await expect(tree(its).locator('.mn-at')).toHaveCount(3);
    await expect(tab(win).locator('.act-count')).toHaveText('12');
    await rested(win);
    await look(win, `${SHOTS}/mentioned-new.png`, { settle: 300 });
    await fresh.click();
    await expect(fresh).toHaveCount(0);
    await expect.poll(async () => (await lines(its)).slice(0, 3)).toEqual(['Files | 5', 'total.ts | src/cart | ×4', 'money.ts | src/cart']);
    await expect(tree(its).locator('.mn-at')).toHaveCount(4);
    await expect(filter(its)).toBeFocused();
  } finally { await stop(l); }
});

test('of very many only those in sight are in the page, and Tab comes to them wherever they are', async () => {
  const l = await opened({}, (o) => new Story(o).prompt('What is there to read?').says(Array.from({ length: 400 }, (_, i) => `[Page ${i + 1}](https://docs.example.com/p${i + 1})`).join('\n\n')).over(9));
  try {
    const { win } = l, its = view(win);
    await expect(row(its, 'Page 400')).toBeVisible();
    expect(await tree(its).locator('.mn-row').count()).toBeLessThan(80);
    await its.locator('.mn-list').evaluate((e) => { e.scrollTop = e.scrollHeight / 2; });
    await expect(row(its, 'Page 400')).toHaveCount(0);
    const top = () => its.locator('.mn-list').evaluate((e) => e.scrollTop), before = await top();
    await filter(its).focus();
    await win.keyboard.press('Tab');
    await expect(tree(its).locator('.mn-row:focus')).toHaveCount(1);
    expect(await top()).toBe(before);
  } finally { await stop(l); }
});

test('back to where it was said: behind what is folded, from the terminal, from far away', async () => {
  const l = await opened({}, (o) => {
    const s = new Story(o);
    s.prompt('Is it in src/cart/money.ts?').says('No.').over(1);
    return shop(o, chatter(s, 120));
  });
  try {
    const { win } = l, its = view(win), page = chat(win).getByRole('log');
    const go = async (name: string, n = 0) => {
      const r = row(its, name);
      if (await r.getAttribute('aria-expanded') !== 'true') await r.getByRole('button').click();
      await tree(its).locator('.mn-at').nth(n).click();
      return r;
    };
    // In the part of a long prompt that waits for Show all.
    await filter(its).fill('tiers');
    await go('tiers.ts');
    await expect.poll(() => marked(win)).toEqual([['src/cart/tiers.ts', true]]);
    await expect(chat(win).getByRole('button', { name: 'Show less' })).toBeVisible();
    // For a moment only.
    await expect.poll(() => marked(win)).toBe(null);

    // From the terminal, to the beginning of a long conversation.
    await face(win, 'Terminal').click();
    await expect(terminal(win)).toBeVisible();
    await filter(its).fill('money.ts');
    await go('money.ts');
    await expect(chat(win)).toBeVisible();
    await expect.poll(() => marked(win)).toEqual([['src/cart/money.ts', true]]);
    await look(win, `${SHOTS}/mentioned-there.png`);
    expect(await fromEnd(win)).toBeGreaterThan(2000);

    // In a text of Claude's, its line with it.
    await filter(its).fill('sum.ts');
    await go('sum.ts');
    await expect.poll(() => marked(win)).toEqual([['src/checkout/sum.ts:3', true]]);
    await expect(page).toContainText('rounds each line');
  } finally { await stop(l); }
});

test('what a person names in a message opens from there too, and the message stays as they wrote it', async () => {
  const log = urls(), copied = urls(), l = await opened({ extra: { ATELIER_TEST_URL_LOG: log.file, ATELIER_TEST_CLIPBOARD_LOG: copied.file } });
  try {
    const { win } = l, first = chat(win).locator('.chat-turn').first(), bubble = first.locator('.chat-bub'), wrote = 'The cart loses a cent, as in https://www.example.com/cents. Is it src/cart/total.ts?';
    await bubble.scrollIntoViewIfNeeded();
    await expect(bubble.getByRole('link')).toHaveText(['https://www.example.com/cents', 'src/cart/total.ts']);
    expect(await bubble.evaluate((e) => e.textContent)).toBe(wrote);
    await rested(win);
    await look(win, `${SHOTS}/mentioned-bubble.png`, { settle: 300 });
    await bubble.getByRole('link', { name: 'cents' }).click();
    await expect.poll(log.all).toEqual(['https://www.example.com/cents']);
    await first.hover();
    await first.getByRole('button', { name: 'Copy Message' }).click();
    await expect.poll(() => copied.all().map((x) => JSON.parse(x) as unknown)).toEqual([wrote]);
    const file = bubble.getByRole('link', { name: 'src/cart/total.ts' });
    await file.click({ button: 'right' });
    await expect(win.getByRole('menuitem')).toHaveText(['Open File', 'Copy Path']);
    await win.keyboard.press('Escape');
    await file.click();
    await expect(win.locator('.cm-content')).toContainText('rounded once, at the end');
  } finally { await stop(l); }
});

test('hidden for whoever doesn’t want it, from its menu or in Settings; and only with the chat', async () => {
  const l = await opened();
  try {
    const { win } = l;
    await expect.poll(() => lines(view(win))).toEqual(ALL);
    await tab(win).click({ button: 'right' });
    await rested(win);
    await look(win, `${SHOTS}/mentioned-menu.png`, { settle: 200 });
    await win.getByRole('menuitem', { name: 'Hide Mentioned' }).click();
    await expect(tab(win)).toHaveCount(0);
    await expect(win.getByText('Mentioned is hidden. Settings › Chat brings it back.')).toBeVisible();
    await expect.poll(async () => (await menuItem(l.app, 'Mentioned in Chat'))!.visible).toBe(false);
    await palette(l, 'what the chat mentions');
    await expect(entry(win, 'Show what the chat mentions')).toHaveCount(0);
    await win.keyboard.press('Escape');

    await win.getByRole('button', { name: 'Settings' }).click();
    const sheet = win.getByRole('dialog', { name: 'Settings' });
    await sheet.getByRole('navigation').getByRole('button', { name: 'Chat', exact: true }).click();
    const its = sheet.getByRole('switch', { name: 'Mentioned' });
    await expect(its).not.toBeChecked();
    await rested(win);
    await look(win, `${SHOTS}/mentioned-settings.png`, { settle: 300 });
    await its.click();
    await expect(its).toBeChecked();
    await win.keyboard.press('Escape');
    await expect(tab(win)).toBeVisible();
    await expect.poll(async () => (await menuItem(l.app, 'Mentioned in Chat'))!.visible).toBe(true);
    await palette(l, 'what the chat mentions');
    await expect(entry(win, 'Show what the chat mentions')).toBeVisible();
    await win.keyboard.press('Escape');

    await set(win, { chatView: false });
    await expect(tab(win)).toHaveCount(0);
    await expect.poll(async () => (await menuItem(l.app, 'Mentioned in Chat'))!.visible).toBe(false);
  } finally { await stop(l); }
});

test('with nothing to list it says so, and it fits at any width', async () => {
  const l = await launch({ size: [1440, 900] });
  try {
    const { win } = l, its = view(win);
    writeShop(l.project);
    await expect(tab(win)).toBeVisible();
    await menu(l.app, 'Mentioned in Chat');
    await expect(its.getByText('Nothing here yet')).toBeVisible();
    await look(win, `${SHOTS}/mentioned-no-session.png`, { settle: 300 });
    await claudeSession(win, 'Checkout');
    await expect(its.getByText('Nothing mentioned yet')).toBeVisible();
    await look(win, `${SHOTS}/mentioned-empty.png`, { settle: 300 });

    const t = transcript(l), s = shop(t), deep = `src/${'a-folder-with-a-long-name/'.repeat(4)}a-file-with-a-name-that-is-long-too.ts`;
    mkdirSync(dirname(join(l.project, deep)), { recursive: true });
    writeFileSync(join(l.project, deep), 'x');
    s.prompt('And this?').says(`In \`${deep}:1204\` and [a page whose title goes on for longer than there is room for](https://a-long-subdomain.docs.example.com/x).`).over(2);
    writeFileSync(t.file, s.toString());
    await expect(row(its, 'a-file-with')).toBeVisible();
    // As narrow and as wide as its edge goes.
    const edge = win.getByRole('separator', { name: 'Resize second sidebar' }), widths: number[] = [];
    for (const [key, name] of [['ArrowRight', 'narrow'], ['ArrowLeft', 'wide']] as const) {
      await edge.focus();
      for (let i = 0; i < 40; i++) await win.keyboard.press(key);
      await rested(win);
      widths.push((await its.boundingBox())!.width);
      await row(its, 'total.ts').getByRole('button').click();
      expect(await layoutProblems(its, ['.mn-field', '.mn-head', '.mn-row', '.mn-at', '.mn-ic', '.mn-name', '.mn-under', '.mn-more', '.mn-who', '.mn-words']), name).toEqual(NO_PROBLEMS);
      // What is named is in sight in each of its lines, and so is the line of the file.
      expect(await tree(its).locator('.mn-at').evaluateAll((all) => all.map((e) => {
        const box = e.getBoundingClientRect(), words = e.querySelector('.mn-words')!.getBoundingClientRect(), its = e.querySelector('.mn-words > b')!.getClientRects()[0]!, line = e.querySelector('.mn-who > .mono')?.getBoundingClientRect();
        return its.bottom <= words.bottom + 1 && (!line || line.right <= box.right);
      })), name).toEqual([true, true, true]);
      await look(win, `${SHOTS}/mentioned-${name}.png`, { settle: 300 });
      await row(its, 'total.ts').getByRole('button').click();
    }
    expect(widths[1]! - widths[0]!).toBeGreaterThan(100);
  } finally { await stop(l); }
});

test('a window of its own has it behind a button, with the keyboard back there after', async () => {
  const log = urls(), l = await opened({ extra: { ATELIER_TEST_URL_LOG: log.file } });
  try {
    const { win } = l;
    await win.locator('.tab', { hasText: 'Checkout' }).click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(chat(pop)).toBeVisible({ timeout: 20000 });
    const button = pop.getByRole('button', { name: 'Mentioned, 10 mentioned' }), its = pop.getByRole('dialog', { name: 'Mentioned in this chat' });
    await expect(button).toBeVisible();
    await button.click();
    await expect.poll(() => lines(its)).toEqual(ALL);
    await expect(filter(its)).toBeFocused();
    await rested(pop);
    await look(pop, `${SHOTS}/mentioned-popout.png`, { settle: 300 });
    expect(await layoutProblems(pop.locator('.popout-bar'), ['.sb-title', '.popout-project', '.chat-switch', '.sb-mentioned', '.sb-model', '.sb-btn', '.sb-ask', '.popout-back'])).toEqual(NO_PROBLEMS);
    // The button takes its room from the project's name, not from the session's.
    expect(await pop.locator('.sb-title').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
    await row(its, 'SHOP-7').click({ button: 'right' });
    await expect(pop.getByRole('menuitem')).toHaveText(['Open Link', 'Copy Link', 'Show in Chat']);
    await pop.keyboard.press('Escape');
    await expect(its).toBeVisible();
    await filter(its).focus();
    await pop.keyboard.press('Escape');
    await expect(its).toHaveCount(0);
    await expect(button).toBeFocused();

    // Its own menu opens it too; a row does its work, and it is out of the way.
    await menu(l.app, 'Mentioned in Chat', 'popout');
    await row(its, 'SHOP-7').click();
    await expect.poll(log.all).toEqual(['https://acme.atlassian.net/browse/SHOP-7']);
    await expect(its).toHaveCount(0);
    await button.click();
    await filter(its).fill('sum.ts');
    await row(its, 'sum.ts').getByRole('button').click();
    await tree(its).locator('.mn-at').click();
    await expect(its).toHaveCount(0);
    await expect.poll(() => marked(pop)).toEqual([['src/checkout/sum.ts:3', true]]);

    await set(win, { chatMentioned: false });
    await expect(button).toHaveCount(0);
  } finally { await stop(l); }
});
