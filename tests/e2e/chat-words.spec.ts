import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Story, picture, writeShop } from '../support/chat-story';
import { SHOTS, chat, launch, reading, stop, type Launched } from './chat-app';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// What Claude writes, drawn: every format as what it is, its marks never seen, and nothing in it that can do anything by itself.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const FOLDER = join(__dirname, '../fixtures/chat/markdown');
const SAMPLES: Record<string, string> = Object.fromEntries(readdirSync(FOLDER).filter((f) => f.endsWith('.md')).sort().map((f) => [f.slice(0, -3), readFileSync(join(FOLDER, f), 'utf8')]));

const page = (win: Page) => chat(win).getByRole('log');
const turn = (win: Page, prompt: string) => chat(win).locator('.chat-turn', { has: win.locator('.chat-bub', { hasText: prompt }) });
/** The words of the turn about a sample. */
const sample = (win: Page, name: string) => turn(win, `Show me ${name}.`).locator('.chat-words');
const lastLine = (file: string): string => { try { return readFileSync(file, 'utf8').trim().split('\n').at(-1)!; } catch { return ''; } };
const copied = (l: Launched): string => { try { return JSON.parse(lastLine(l.env.ATELIER_TEST_CLIPBOARD_LOG!)) as string; } catch { return ''; } };
/** A turn out of sight keeps the size it had, whatever is in it: here they are all looked at. */
const all = (win: Page) => win.addStyleTag({ content: '.chat-turn { content-visibility: visible !important; }' });

/** A turn for each of them, in a shop that has the files they name. */
async function show(l: Launched, of: Record<string, string> = SAMPLES) {
  writeShop(l.project);
  mkdirSync(join(l.project, 'docs'), { recursive: true });
  writeFileSync(join(l.project, 'docs/cart.png'), Buffer.from(picture(), 'base64'));
  await reading(l, 'Formats', (o) => { const s = new Story(o); for (const [name, md] of Object.entries(of)) s.prompt(`Show me ${name}.`).says(md).over(2); return s.toString(); });
}

const css = (at: Locator, name: string) => at.evaluate((e, n) => getComputedStyle(e).getPropertyValue(n), name);

test('each format is drawn as what it is', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    // Another text with notes of the same names, before the one they are followed in.
    await show(l, { 'other notes': 'The tax[^order] and the rounding[^2].\n\n[^order]: Here it comes last.\n[^2]: Here it goes down.', ...SAMPLES });
    const { win } = l;
    await all(win);

    const headings = sample(win, 'headings');
    for (const [n, size] of [[1, 17], [2, 15.5], [3, 14.5], [4, 14], [5, 14], [6, 14]] as const) expect(await css(headings.locator(`h${n}`).first(), 'font-size'), `h${n}`).toBe(`${size}px`);
    await expect(headings.locator('h3 strong')).toHaveText('bold');
    await expect(sample(win, 'emphasis').locator('del strong')).toHaveText('both');
    await expect(sample(win, 'emphasis').locator('strong em, em strong')).toHaveCount(3);

    const lists = sample(win, 'lists');
    await expect(lists.locator('ul ul ul > li')).toHaveText('deeper');
    await expect(lists.locator('ol').nth(1)).toHaveAttribute('start', '4');
    await expect(lists.locator('li p', { hasText: 'another in the same item' })).toBeVisible();
    const checks = sample(win, 'checks');
    await expect(checks.getByRole('img', { name: 'Done', exact: true }).first()).toBeVisible();
    await expect(checks.getByRole('img', { name: 'To do', exact: true }).first()).toBeVisible();

    const table = sample(win, 'tables').locator('table').first();
    await expect(table.locator('th')).toHaveText(['From', 'Off', 'Example']);
    await expect(table.locator('tbody tr').nth(2).locator('td')).toHaveText(['250 €', 'a | b', 'the rule']);
    expect(await Promise.all([0, 1, 2].map((i) => css(table.locator('th').nth(i), 'text-align')))).toEqual(['left', 'center', 'right']);

    const alerts = sample(win, 'alerts').locator('.chat-alert');
    await expect(alerts.locator('.chat-alert-name')).toHaveText(['Note', 'Tip', 'Important', 'Warning', 'Caution']);
    expect(new Set(await alerts.locator('.chat-alert-name').evaluateAll((all) => all.map((e) => getComputedStyle(e).color))).size).toBe(5);
    await expect(sample(win, 'quotes').locator('blockquote blockquote')).toHaveText('And one in it');
    await expect(sample(win, 'quotes').locator('hr')).toHaveCount(3);

    // What isn't said is told from what it holds, or left as it is.
    const plain = sample(win, 'plain-code').locator('.chat-code');
    await expect(plain.locator('.chat-code-head > .mono')).toHaveText(['folders', 'json', 'output', 'diff', 'text']);
    await expect(plain.nth(0).locator('.is-folder')).toHaveText(['src/', 'cart/']);
    await plain.nth(1).scrollIntoViewIfNeeded();
    await expect(plain.nth(1).locator('code span[style]').first()).toHaveCSS('color', /rgb/);
    await expect(plain.nth(2).locator('.chat-command')).toHaveText('npm test');
    const change = sample(win, 'diff').locator('.chat-code');
    await expect(change.locator('.is-add')).toHaveText('+return addVat(applyTiers(sum));');
    await expect(change.locator('.is-del')).toHaveText('−return addVat(sum);');

    const html = sample(win, 'html');
    await expect(html.locator('kbd')).toHaveText(['⌘', '⇧', 'B', 'Esc']);
    await expect(html.locator('sub')).toHaveText('2');
    // A section opens and closes by its name, and stays as it is left.
    const why = html.locator('details').first();
    await expect(why.getByText('and tried better')).toBeHidden();
    await why.locator('summary').click();
    await expect(why.getByText('and tried better')).toBeVisible();

    // A note's number leads to it, and back.
    const notes = sample(win, 'quotes');
    await expect(notes.locator('.chat-foot')).toHaveText([/^1\s*The discount comes before the tax\.$/, /^2\s*Always up,\s*to the cent\.$/]);
    await expect(notes.locator('.chat-ref')).toHaveText(['1', '2', '1']);
    await notes.locator('.chat-ref').nth(1).click();
    await expect(notes.locator('.chat-foot').nth(1).locator('a').first()).toBeFocused();
    await win.keyboard.press('Enter');
    await expect(notes.locator('.chat-ref').nth(1)).toBeFocused();
    // Named twice, it leads back to where it was left from.
    for (const n of [2, 0]) {
      await notes.locator('.chat-ref').nth(n).click();
      await expect(notes.locator('.chat-foot').first().locator('a').first()).toBeFocused();
      await win.keyboard.press('Enter');
      await expect(notes.locator('.chat-ref').nth(n)).toBeFocused();
    }

    // Right to left goes its own way, beside what doesn't.
    const words = sample(win, 'long-words').locator('p');
    expect(await css(words.filter({ hasText: 'المجموع' }), 'direction')).toBe('rtl');
    expect(await css(words.first(), 'direction')).toBe('ltr');
    await rested(win);
    for (const name of ['answer', 'plain-code', 'alerts', 'lists', 'html']) {
      await turn(win, `Show me ${name}.`).evaluate((e) => e.scrollIntoView());
      await look(win, `${SHOTS}/words-${name}.png`, { settle: 250 });
    }
  } finally { await stop(l); }
});

test('code: its language’s colors, copied as it is, wrapped, and no longer than it is worth', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const long = Array.from({ length: 45 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n'), wide = `const words = '${'word '.repeat(60)}';`;
    const same = '```ts\nconst same = 1;\n```';
    await show(l, { first: `${same}\n\nAnd again:\n\n${same}`, second: same, long: `\`\`\`ts\n${long}\n\`\`\``, wide: `\`\`\`ts\n${wide}\n\`\`\``, just: `\`\`\`\n${Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n')}\n\`\`\`` });
    const { win } = l;
    // The same code three times: each has its colors.
    for (const at of [sample(win, 'first').locator('.chat-code').nth(0), sample(win, 'first').locator('.chat-code').nth(1), sample(win, 'second').locator('.chat-code')]) {
      await at.scrollIntoViewIfNeeded();
      await expect(at.locator('code span[style]').first()).toHaveCSS('color', /rgb/);
    }

    const code = sample(win, 'long').locator('.chat-code');
    await code.scrollIntoViewIfNeeded();
    await code.getByRole('button', { name: 'Copy Code' }).click();
    await expect.poll(() => copied(l)).toBe(long);
    await expect(code.locator('code')).toContainText('line30 = 30');
    await expect(code.locator('code')).not.toContainText('line31');
    await code.getByRole('button', { name: 'Show all 45 lines' }).click();
    await expect(code.locator('code')).toContainText('line45 = 45');
    await expect(code.locator('code span[style]', { hasText: /^45$/ })).toHaveCSS('color', /rgb/);
    await code.getByRole('button', { name: 'Show less' }).click();
    await expect(code.locator('code')).not.toContainText('line31');
    await expect(sample(win, 'just').getByRole('button', { name: /^Show/ })).toHaveCount(0);

    // Longer than its frame it scrolls in it, or goes on under itself.
    const box = sample(win, 'wide').locator('.chat-code'), pre = box.locator('pre'), over = () => pre.evaluate((e) => e.scrollWidth - e.clientWidth);
    expect(await over()).toBeGreaterThan(100);
    // With the bar it scrolls by, there is as much room under it as over it.
    const room = await pre.evaluate((e) => { const p = e.getBoundingClientRect(), c = e.firstElementChild!.getBoundingClientRect(); return [c.top - p.top, p.bottom - c.bottom]; });
    expect(Math.abs(room[0]! - room[1]!), room.join()).toBeLessThan(4);
    await box.getByRole('button', { name: 'Wrap' }).click();
    await expect.poll(over).toBe(0);
    await expect(box.getByRole('button', { name: 'Wrap' })).toHaveAttribute('aria-pressed', 'true');
    await expect(code.getByRole('button', { name: 'Wrap' })).toHaveCount(0);
  } finally { await stop(l); }
});

test('files open where they are named, links say where they lead, and pictures from elsewhere wait to be asked for', async () => {
  const urls = join(mkdtempSync(join(tmpdir(), 'atl-urls-')), 'urls.log');
  const l = await launch({ size: [1280, 900], extra: { ATELIER_TEST_URL_LOG: urls } });
  try {
    const { win } = l, asked: string[] = [];
    win.on('request', (r) => { if (/^https?:/.test(r.url()) && !/localhost|127\.0\.0\.1/.test(r.url())) asked.push(r.url()); });
    await show(l, { ...SAMPLES, paths: 'Its picture is ![](/nowhere/cart.png), and `docs/gone.md` isn’t there.\n\nThe same in full: `'.concat(l.project, '/src/cart/money.ts:3`.\n\nWhat leads elsewhere does only that: [`src/cart/tiers.ts`](https://example.com/tiers).'),
      drawing: `![A red square](data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>').toString('base64')})` });
    await all(win);

    // Only what is there is a file.
    const code = sample(win, 'inline-code'), chips = code.locator('.chat-file');
    await code.scrollIntoViewIfNeeded();
    await expect(chips).toHaveCount(2);
    await expect(chips.first()).toHaveAttribute('data-tip', /src\/cart\/total\.ts/);
    // As it reads: its name. As it is copied: all of it.
    expect(await chips.first().evaluate((e) => e.textContent)).toBe('src/cart/total.ts:12');
    expect((await chips.first().boundingBox())!.width).toBeLessThan(110);
    await expect(code.locator('code', { hasText: 'labels.json' })).toHaveCount(1);
    await sample(win, 'paths').scrollIntoViewIfNeeded();
    await expect(sample(win, 'paths').locator('.chat-file')).toHaveCount(1);
    await expect(sample(win, 'paths').getByRole('link', { name: 'src/cart/tiers.ts' })).toHaveAttribute('href', 'https://example.com/tiers');
    await code.scrollIntoViewIfNeeded();
    await expect(code.locator('.chat-swatch')).toHaveCount(2);
    // Part of a name selected with the mouse, to be copied: that isn't a click on it.
    const at = (await chips.first().boundingBox())!, y = at.y + at.height / 2;
    await win.mouse.move(at.x + 30, y);
    await win.mouse.down();
    await win.mouse.move(at.x + at.width - 12, y, { steps: 5 });
    await win.mouse.up();
    expect(await win.evaluate(() => window.getSelection()!.toString())).toMatch(/^\w+/);
    await expect(win.locator('.tab', { hasText: 'total.ts' })).toHaveCount(0);
    await win.evaluate(() => window.getSelection()!.removeAllRanges());
    await chips.first().click();
    await expect(win.locator('.file-view:visible .cm-activeLine')).toContainText('return addVat(sumOf(lines));', { timeout: 10000 });

    await win.locator('.tab', { hasText: 'Formats' }).click();
    const links = sample(win, 'links');
    const rule = links.getByRole('link', { name: 'the rule' });
    await rule.scrollIntoViewIfNeeded();
    await expect(rule).toHaveAttribute('data-tip', 'https://example.com/rule');
    await rule.click();
    await expect.poll(() => lastLine(urls)).toContain('https://example.com/rule');
    // With the keyboard on it, it says where it leads too, for as long as it has it.
    await win.mouse.move(5, 5);
    await win.keyboard.press('Shift+Tab');
    await win.keyboard.press('Tab');
    await expect(rule).toBeFocused();
    await expect(win.getByRole('tooltip')).toHaveText('https://example.com/rule');
    const under = (await win.getByRole('tooltip').boundingBox())!, on = (await rule.boundingBox())!;
    expect([Math.abs(under.y - on.y) < 40, Math.abs(under.x + under.width / 2 - on.x - on.width / 2) < under.width]).toEqual([true, true]);
    await win.keyboard.press('Tab');
    await expect(win.getByRole('tooltip')).not.toHaveText('https://example.com/rule');
    await win.keyboard.press('Shift+Tab');
    await expect(win.getByRole('tooltip')).toHaveText('https://example.com/rule');
    await win.getByRole('log', { name: 'Conversation' }).focus();
    await expect(win.getByRole('tooltip')).toHaveCount(0);
    await links.getByRole('link', { name: 'the tiers' }).click();
    await expect(win.locator('.tab.is-active .tab-name')).toHaveText('tiers.ts');

    await win.locator('.tab', { hasText: 'Formats' }).click();
    const images = sample(win, 'images');
    await images.scrollIntoViewIfNeeded();
    const cart = images.getByRole('button', { name: 'The cart' });
    await expect(cart.locator('img')).toBeVisible();
    await cart.click();
    await expect(win.getByRole('dialog', { name: 'The cart' }).locator('img')).toBeVisible();
    await win.keyboard.press('Escape');
    const chart = images.locator('.chat-pic-off', { hasText: 'A chart of the prices' });
    await expect(chart).toContainText('example.com');
    await chart.getByRole('button', { name: 'Open in Browser' }).click();
    await expect.poll(() => lastLine(urls)).toContain('https://example.com/chart.png');
    await expect(sample(win, 'paths').locator('.chat-pic-off')).toContainText('cart.png');
    // Nor is one whose drawing is in the text itself, whatever it draws.
    const drawing = sample(win, 'drawing');
    await drawing.scrollIntoViewIfNeeded();
    await expect(drawing.locator('.chat-pic-off')).toHaveText('A red square');
    await expect(drawing.locator('.chat-pic-off')).toHaveAttribute('data-tip', 'It is written in the text itself: Atelier doesn’t draw those');
    await expect(drawing.locator('img, button')).toHaveCount(0);

    // What looks like a page's own code is only words.
    const html = sample(win, 'html-text');
    await html.scrollIntoViewIfNeeded();
    await expect(html).toContainText('<Price />');
    await expect(html).toContainText('<img src="x" onerror="alert(1)">');
    await expect(html).toContainText('<script>');
    await expect(html.locator('img, form, input, script, iframe, b, .box')).toHaveCount(0);
    expect(await chat(win).evaluate((e) => [...e.querySelectorAll('a[href]')].filter((a) => !/^https?:/.test(a.getAttribute('href')!)).length)).toBe(0);
    expect(asked).toEqual([]);
  } finally { await stop(l); }
});

test('it fits: every format, in a window and in a narrow pane', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const colors = Array.from({ length: 24 }, (_, i) => `${'x'.repeat(i + 8)} \`#8B5CF6\` ${'y'.repeat(i)} \`rgb(139, 92, 246)\``).join('\n\n');
    await show(l, { ...SAMPLES, colors });
    const { win } = l;
    await all(win);
    const parts = ['.chat-code', '.chat-code-head', '.chat-table', '.chat-alert', '.chat-pic-off', '.chat-fold', '.chat-file'];
    for (const [name, width] of [['window', 1166], ['narrow', 690]] as const) {
      await l.app.evaluate(({ BrowserWindow }, w) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w, 900); }, width);
      await rested(win);
      const p = await layoutProblems(chat(win), parts);
      expect({ ...p, wrapped: p.wrapped.filter((w) => /^\.chat-(code-head|file)/.test(w)) }, name).toEqual(NO_PROBLEMS);
      expect(await page(win).evaluate((e) => e.scrollWidth - e.clientWidth), `${name}: sideways`).toBe(0);
      // A color is seen on the line where it is said.
      expect(await sample(win, 'colors').locator('.chat-swatch').evaluateAll((all) => all.filter((e) => {
        const words = document.createRange();
        words.selectNodeContents(e.closest('code')!);
        words.setStartAfter(e);
        const first = [...words.getClientRects()].find((r) => r.width > 0)!;
        return Math.abs(first.top - e.getBoundingClientRect().top) > 8;
      }).length), `${name}: a color away from its words`).toBe(0);
      for (const of of ['answer', 'long-words', 'tables', 'images', 'plain-code']) {
        await turn(win, `Show me ${of}.`).evaluate((e) => e.scrollIntoView());
        await look(win, `${SHOTS}/words-${name}-${of}.png`, { settle: 250 });
      }
    }
  } finally { await stop(l); }
});
