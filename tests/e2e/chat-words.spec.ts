import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Story, picture, writeShop } from '../support/chat-story';
import { SHOTS, chat, copySelected, launch, reading, stop, type Launched } from './chat-app';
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

const tab = (win: Page) => win.locator('.tab.is-active .tab-name');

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

test('a sign that turns the letters around is seen in a code, and turns nothing; copied, the code is still what it was', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    // Written \u202e, the letters after it would read from the right: "lla-- dlo/~".
    const run = 'rm \u202e~/old\u202c --all', js = `const at = "${run}"; // \u2066gone\u2069 \u061cagain`, name = 'let שלום;';
    writeShop(l.project);
    await reading(l, 'Turned', (o) => new Story(o)
      .prompt('Show me code.').says(['Run `x`:'.replace('x', run), `\`\`\`\n${run}\n${name}\n\`\`\``, `\`\`\`ts\n${js}\n\`\`\``, `\`\`\`diff\n-${run}\n+${run} -f\n\`\`\``, `\`\`\`console\n$ ${run}\n${run}\n\`\`\``].join('\n\n')).over(2)
      .prompt('Show me words.').says(`It said \u202eno more\u202c than this.\n\nThe name is שלום\u200f, as before.`).over(2)
      .prompt('Do it.').runs(run, 'Tidy up', `gone: ${run}\n`, 2).edits('src/a.ts', 1, [` ${js}`, `-${run}`, `+${run} -f`]).says('Done.').over(4).toString());
    const { win } = l;
    await all(win);
    /** Its letters from left to right, line by line, with those that are drawn for a sign. */
    const drawn = (at: Locator) => at.evaluate((e) => {
      const lines: { to: number; of: { x: number; c: string }[] }[] = [], texts = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), r = document.createRange();
      for (let t = texts.nextNode() as Text | null; t; t = texts.nextNode() as Text | null) {
        const sign = t.parentElement!.dataset['sign'];
        for (let i = 0; i < t.data.length; i++) {
          r.setStart(t, i); r.setEnd(t, i + 1);
          const b = sign ? t.parentElement!.getBoundingClientRect() : r.getBoundingClientRect();
          if (b.width === 0) continue;
          if (b.top + b.height / 2 >= (lines.at(-1)?.to ?? -Infinity)) lines.push({ to: b.bottom, of: [] });
          lines.at(-1)!.of.push({ x: b.left, c: sign ?? t.data[i]! });
        }
      }
      return lines.map((l) => l.of.sort((a, b) => a.x - b.x).map((c) => c.c).join(''));
    });
    const seen = 'rm ⟨U+202E⟩~/old⟨U+202C⟩ --all', words = sample(win, 'code'), codes = words.locator('.chat-code code');
    await expect(codes.nth(1).locator('span[style]').first()).toHaveCSS('color', /rgb/);
    expect(await drawn(words.locator('p code'))).toEqual([seen]);
    // A name that is written from the right is as it always is.
    expect(await drawn(codes.nth(0))).toEqual([seen, 'let םולש;']);
    expect(await drawn(codes.nth(1))).toEqual([`const at = "${seen}"; // ⟨U+2066⟩gone⟨U+2069⟩ ⟨U+061C⟩again`]);
    expect(await drawn(codes.nth(2))).toEqual([`−${seen}`, `+${seen} -f`]);
    expect(await drawn(codes.nth(3))).toEqual([`$ ${seen}`, seen]);
    // Among words only those that turn any letter are news: the others are how some languages are written.
    const said = sample(win, 'words').locator('p');
    expect(await drawn(said.nth(0))).toEqual(['It said ⟨U+202E⟩no more than this.']);
    expect(await said.nth(1).locator('[data-sign]').count()).toBe(0);
    await look(turn(win, 'Show me code.'), join(SHOTS, 'words/turned.png'));

    const did = turn(win, 'Do it.');
    for (const line of await did.locator('.chat-line > button').all()) await line.click();
    expect(await drawn(did.locator('.chat-given'))).toEqual([seen]);
    expect(await drawn(did.locator('.chat-out pre'))).toEqual([`gone: ${seen}`]);
    await expect(did.locator('.chat-diff .chat-dt span[style]').first()).toHaveCSS('color', /rgb/);
    for (const [n, is] of [`const at = "${seen}"; // ⟨U+2066⟩gone⟨U+2069⟩ ⟨U+061C⟩again`, seen, `${seen} -f`].entries()) expect((await drawn(did.locator('.chat-diff .chat-dt').nth(n))).join('')).toBe(is);

    // Copied, by the button or from what is selected, it is what Claude wrote.
    await words.locator('.chat-code').nth(1).getByRole('button', { name: 'Copy Code' }).click();
    await expect.poll(() => copied(l)).toBe(js);
    await words.locator('p code').evaluate((e) => getSelection()!.selectAllChildren(e));
    await copySelected(l);
    await expect.poll(() => (JSON.parse(lastLine(l.env.ATELIER_TEST_CLIPBOARD_LOG!)) as { text: string }).text).toBe(run);
  } finally { await stop(l); }
});

test('what is selected is copied as it was written, for a document and in plain words, with nothing of how it looks here', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const long = Array.from({ length: 45 }, (_, i) => `const line${i + 1} = ${i + 1};`);
    await show(l, { answer: SAMPLES['answer']!, lists: SAMPLES['lists']!, quotes: SAMPLES['quotes']!, long: `Here:\n\n\`\`\`ts\n${long.join('\n')}\n\`\`\`\n\nAnd then.` });
    const { win } = l;
    await all(win);
    const log = l.env.ATELIER_TEST_CLIPBOARD_LOG!, count = () => { try { return readFileSync(log, 'utf8').trim().split('\n').length; } catch { return 0; } };
    const copy = async (): Promise<{ text: string; html: string }> => {
      const n = count();
      await copySelected(l);
      await expect.poll(count).toBe(n + 1);
      return JSON.parse(lastLine(log)) as { text: string; html: string };
    };
    /** Selects from the letter `a` of the words that are in one element to the letter `b` of those in another. */
    const select = (from: Locator, a: number, to: Locator, b: number) => from.evaluateHandle((e) => e).then(async (first) => to.evaluate((e, [f, a, b]) => {
      const letter = (el: Element, n: number): [Node, number] => {
        const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let t = texts.nextNode() as Text | null; t; t = texts.nextNode() as Text | null) { if (n <= t.data.length) return [t, n]; n -= t.data.length; }
        return [el, el.childNodes.length];
      };
      window.getSelection()!.setBaseAndExtent(...letter(f as Element, a as number), ...letter(e, b as number));
    }, [first, a, b] as const));

    // All of an answer.
    const answer = sample(win, 'answer');
    await answer.scrollIntoViewIfNeeded();
    await expect(answer.locator('.chat-file')).toHaveCount(1);
    await answer.evaluate((e) => window.getSelection()!.selectAllChildren(e));
    const whole = await copy();
    expect(whole.text).toBe([
      'How the discounts work', '',
      'The total goes through three steps, always in this order, and lives in src/cart/total.ts:12. The old field discount isn\'t needed any more[1].', '',
      '1. sum of the lines', '2. discount by tiers', '   - under 100 € none', '   - the rest is up to applyTiers', '3. tax, with the rounding up (https://example.com/rounding)', '',
      'From\tOff\tExample', '0 €\tnone\t80.00 €', '100 €\t5%\t114.00 €', '250 €\t10%\t270.00 €', '',
      'export function applyTiers(sum: Money): Money {', '  const tier = TIERS.find((t) => sum >= t.from); // from the top', '  return tier ? sum * (1 - tier.off) : sum;', '}', '',
      '> Warning', '>', '> The discount comes before the tax: another order is another price.', '',
      '- [x] function and tests', '- [ ] label in the cart', '',
      'Why not in the database', '',
      'To try it: ⌘ ⇧ B, then', '',
      '-return addVat(lines);', '+return addVat(applyTiers(lines));', '',
      '---', '',
      'A component like <Price /> written in the text stays in sight, and $5 stays $5.', '',
      '[1] It can still be read in old orders.'
    ].join('\n'));
    for (const part of [
      '<h2>How the discounts work</h2><p>The total goes through <strong>three steps</strong>, <em>always</em> in this order, and lives in <code>src/cart/total.ts:12</code>.',
      '<ol><li>sum of the lines</li><li>discount by tiers<ul><li>under 100 € none</li>', 'with <a href="https://example.com/rounding">the rounding up</a></li></ol><table border="1"><thead><tr><th>From</th>',
      '<tr><td>100 €</td><td><strong>5%</strong></td>', '<pre><code>export function applyTiers(sum: Money): Money {\n  const tier = TIERS.find((t) =&gt; sum &gt;= t.from); // from the top\n',
      '<blockquote><p><strong>Warning</strong></p><p>The discount comes <strong>before</strong>', '<li>☑ function and tests</li><li>☐ label in the cart</li>', 'A component like &lt;Price /&gt; written'
    ]) expect(whole.html).toContain(part);
    expect(whole.html).not.toMatch(/ (?:class|style|dir|data-\w+)=|<span|<div|<button|<svg/);
    // The menu's is the same.
    await answer.locator('p').first().click({ button: 'right', position: { x: 60, y: 10 } });
    await win.getByRole('menuitem', { name: 'Copy', exact: true }).click();
    await expect.poll(() => JSON.parse(lastLine(log)) as unknown).toEqual(whole);

    // From the middle of what the person wrote to the middle of what Claude did.
    await select(turn(win, 'Show me answer.').locator('.chat-bub'), 'Show me '.length, answer.locator('p').first(), 'The total goes through three'.length);
    expect(await copy()).toEqual({ text: '> answer.\n\nHow the discounts work\n\nThe total goes through three', html: '<blockquote><p>answer.</p></blockquote><h2>How the discounts work</h2><p>The total goes through <strong>three</strong></p>' });
    // Some of a list, and of a table.
    const items = sample(win, 'lists').locator('ol').first().locator('> li');
    await select(items.nth(1), 0, items.nth(2), 3);
    expect(await copy()).toEqual({ text: '2. second\n   - mixed\n   - again\n3. thi', html: '<ol start="2"><li>second<ul><li>mixed</li><li>again</li></ul></li><li>thi</li></ol>' });
    const rows = answer.locator('tbody tr');
    await select(rows.nth(1), 0, rows.nth(2), 6);
    expect((await copy()).text).toBe('100 €\t5%\t114.00 €\n250 €\t1');
    // A few words of a line are only those.
    await select(answer.locator('p').first(), 'The '.length, answer.locator('p').first(), 'The total goes through three'.length);
    expect(await copy()).toEqual({ text: 'total goes through three', html: 'total goes through <strong>three</strong>' });
    // Three clicks take a paragraph, and nothing of what is under it.
    const quotes = sample(win, 'quotes');
    await quotes.locator('p', { hasText: 'A rule:' }).click({ clickCount: 3 });
    expect(await copy()).toEqual({ text: 'A rule:', html: '<p>A rule:</p>' });

    // A long code is all of it, though the page doesn't show it all; a part of it is that part.
    const code = sample(win, 'long').locator('pre code');
    await code.scrollIntoViewIfNeeded();
    await expect(code).not.toContainText('line31');
    await select(code, 0, sample(win, 'long').locator('p').last(), 'And'.length);
    expect(await copy()).toEqual({ text: `${long.join('\n')}\n\nAnd`, html: `<pre><code>${long.join('\n')}</code></pre><p>And</p>` });
    await select(code, 6, code, `${long[0]}\n${long[1]}`.length);
    expect((await copy()).text).toBe(`line1 = 1;\n${long[1]}`);

    // Past the conversation it ends with it; what is written in the field is the field's.
    await select(sample(win, 'long').locator('p').last(), 4, win.locator('.chat-now'), 1);
    expect(await copy()).toEqual({ text: 'then.', html: '<p>then.</p>' });
    expect(await win.evaluate(() => document.body.dataset['own'])).toBe(undefined);
  } finally { await stop(l); }
});

test('a file that isn’t the project’s opens too, however its place is written: read only, looked for at the click', async () => {
  const l = await launch({ size: [1166, 900] });
  try {
    const { win } = l, away = realpathSync(mkdtempSync(join(tmpdir(), 'atl-away-')));
    writeFileSync(join(away, 'invoice late.png'), Buffer.from(picture(), 'base64'));
    writeFileSync(join(away, 'notes.txt'), 'one\ntwo\nthree\n');
    const shot = `file://${away}/invoice%20late.png`;
    await show(l, {
      code: `Preview: \`${shot}\`, notes \`${away}/notes.txt:2\`, gone \`${away}/gone.md\`.\n\nNot files: \`/api/users.json\`, \`${l.project}/docs/gone.md\`.`,
      words: `It is at ${shot}, or [here](${shot}).\n\n![The invoice](${shot})`
    });
    await all(win);
    const code = sample(win, 'code'), chips = code.locator('.chat-file'), words = sample(win, 'words');
    await code.scrollIntoViewIfNeeded();
    await expect(chips).toHaveCount(3);
    // All of it is there, as it was written; what is seen is its name.
    expect(await chips.evaluateAll((all) => all.map((e) => e.textContent))).toEqual([shot, `${away}/notes.txt:2`, `${away}/gone.md`]);
    await expect(chips.first()).toHaveAttribute('data-tip', `${away}/invoice late.png`);
    await expect(code.locator('code', { hasText: '/api/users.json' })).toBeVisible();
    await look(win, 'test-results/chat/words-away.png', { settle: 300 });

    await chips.first().click();
    await expect(tab(win)).toHaveText('invoice late.png');
    await expect(win.locator('.image-view:visible .file-note.is-outside')).toHaveText('Outside project');
    await win.locator('.tab', { hasText: 'Formats' }).click();
    await chips.nth(1).click();
    await expect(win.locator('.file-view:visible .cm-content')).toContainText('two', { timeout: 10000 });
    await expect(win.locator('.file-view:visible .file-note.is-outside')).toHaveText('Outside project');
    await win.locator('.tab', { hasText: 'Formats' }).click();
    await chips.nth(2).click();
    await expect(win.locator('.toast')).toContainText('gone.md isn’t there any more');

    for (const at of [words.getByRole('link', { name: shot }), words.getByRole('link', { name: 'here' }), words.getByRole('button', { name: 'Open File' })]) {
      await win.locator('.tab', { hasText: 'Formats' }).click();
      await at.click();
      await expect(tab(win)).toHaveText('invoice late.png');
    }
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
