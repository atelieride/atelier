import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { block } from '../support/chat-box';
import { Story, cart, chatter, picture, writeShop } from '../support/chat-story';
import { SHOTS, chat, entry, face, field, fromEnd, launch, palette, reading, say, stop, terminal } from './chat-app';
import { talking } from './chat-talk';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// Finding words in a conversation: wherever they are, whatever they are behind, and back to what one was reading.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

const page = (win: Page) => chat(win).getByRole('log');
const box = (win: Page) => chat(win).getByRole('search');
const words = (win: Page) => box(win).getByRole('textbox', { name: 'Find in this conversation' });
const count = (win: Page) => box(win).getByRole('status');
const scrollTop = (win: Page) => page(win).evaluate((e) => Math.round(e.scrollTop));

/** What is marked on the page; `now`: the one gone to, and whether a person sees it there. */
const marked = (win: Page) => win.evaluate(() => {
  const read = (name: string) => [...CSS.highlights.get(name) ?? []].map(({ startContainer, startOffset, endContainer, endOffset }) => {
    const r = document.createRange();
    r.setStart(startContainer, startOffset);
    r.setEnd(endContainer, endOffset);
    return r;
  });
  const [now] = read('chat-hit-now'), at = now?.getClientRects()[0], over = at && document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
  return { all: read('chat-hit').map(String), now: now ? String(now) : null, seen: !!over?.contains(now!.startContainer) };
});
const current = async (win: Page) => { const { now, seen } = await marked(win); return { now, seen }; };

const rows = (n: number, at: number, word: string) => Array.from({ length: n }, (_, i) => `row ${i + 1}${i + 1 === at ? `: ${word}` : ''}`).join('\n');

/** Every place a word can be in, each with one that nothing else has. */
const PLACES: [where: string, word: string][] = [
  ['an answer', 'linseed'],
  ['a turn gone back from', 'acorn'],
  ['a long text pasted in a prompt', 'hickory'],
  ['a column of a table that is out of sight', 'coconut'],
  ['the rest of a long code', 'brazil'],
  ['a section that folds', 'macadamia'],
  ['a word half in bold', 'pistachio'],
  ['what an option of a question says', 'sesame'],
  ['an agent’s report', 'peanut'],
  ['the end of a line that is cut short', 'ginkgo'],
  ['the rest of a long change', 'chestnut'],
  ['why a step failed, on a line that is cut short', 'cashew'],
  ['what a command printed, before what the row has of it', 'pecan'],
  ['a file’s name, among steps that share a line', 'hazel.ts'],
  ['what Claude thought', 'almond'],
  ['the rest of a long prompt', 'quince']
];
/** Those that are looked at beside each other: something opened by its chip, a wide table, a change in an open step. */
const PICTURES = new Set(['hickory', 'coconut', 'chestnut']);
/** Those that have no line of their own in the calm density. */
const QUIET = ['ginkgo', 'pecan', 'hazel.ts', 'almond', 'peanut'];

function everywhere(o: { cwd: string; session: string }): Story {
  const s = new Story(o), at = (rel: string) => join(o.cwd, rel), text = (t: string) => ({ type: 'text', text: t });
  s.prompt(`What is each of these called?\n${rows(24, 23, 'quince')}`);
  s.thinks(6, 'The list begins with an almond.').read(at('src/nuts/hazel.ts'), 'export {};');
  s.runs('npm run prices', 'Print the prices', rows(400, 40, 'pecan'), 2);
  const why = `File does not exist: ${at('src/none.ts')}. There is no such file in this folder nor in those around it, and none is named cashew`;
  s.step('Read', { file_path: at('src/none.ts') }, why, `Error: ${why}`, 0.3, { is_error: true });
  s.edits(at('src/list.ts'), 1, rows(120, 90, 'chestnut').split('\n').map((l) => `+${l}`));
  s.step('Bash', { command: `npm run build -- ${'--shell=hard '.repeat(16)}--tree=ginkgo` }, 'ok', { stdout: 'ok', stderr: '', interrupted: false, isImage: false }, 1);
  s.step('Agent', { description: 'Look for the others', subagent_type: 'Explore', prompt: 'Look.' }, [text('Two of them:\n\n- the *peanut*\n- the walnut')], { status: 'completed', agentId: 'a1', totalToolUseCount: 5, totalDurationMs: 48_000 }, 48);
  s.step('AskUserQuestion', { questions: [
    { question: 'Which seeds go in?', header: 'Seeds', multiSelect: false, options: [{ label: 'All', description: 'The poppy too' }, { label: 'One', description: 'Only the sesame' }] }
  ] }, 'x', { questions: [], answers: { 'Which seeds go in?': 'All' }, annotations: {} }, 21);
  const columns = Array.from({ length: 14 }, (_, i) => `Column number ${i + 1}`);
  s.says([
    'This one is a **pista**chio.', '<details><summary>The others</summary>\n\nOne of them is a macadamia.\n\n</details>', `\`\`\`\n${rows(80, 70, 'brazil')}\n\`\`\``,
    `| ${columns.join(' | ')} |\n|${columns.map(() => '---|').join('')}\n| ${columns.map((_, i) => (i === 12 ? 'coconut' : i)).join(' | ')} |`
  ].join('\n\n')).over(60);
  s.prompt(`And this list?${block(rows(60, 50, 'hickory'))}`).says('It has sixty rows.').over(2);
  const before = s.last;
  s.prompt('Are they all here?').says('They are.').over(2).prompt('Take the acorn out').says('It is out.').over(2);
  return s.backTo(before).prompt('Is there anything else?').says(`${'Nothing that matters.\n\n'.repeat(12)}Only the linseed.${'\n\nNothing that matters.'.repeat(20)}`).over(2);
}

test('what is found is opened, put in sight and marked, whatever it was behind', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    await reading(l, 'Nuts', (o) => everywhere(o).toString());
    const { win } = l;
    const finds = async (all: readonly (readonly [string, string])[]) => {
      for (const [where, word] of all) {
        await words(win).fill(word);
        await expect(count(win), where).toHaveText('1 of 1');
        await expect.poll(() => current(win), where).toEqual({ now: word, seen: true });
        await expect.poll(async () => (await marked(win)).all, where).toEqual([word]);
        if (PICTURES.has(word)) await look(win, `${SHOTS}/find-${word}.png`, { settle: 250 });
      }
    };
    await expect(field(win)).toBeFocused();
    await win.keyboard.press('Meta+f');
    await expect(words(win)).toBeFocused();
    await finds(PLACES);

    // With only answers and changed files on the page, a step that is found has a line all the same.
    await win.getByRole('button', { name: /^What to show/ }).click();
    await win.getByRole('menuitemradio', { name: /^Calm/ }).click();
    await finds(PLACES.filter(([, word]) => QUIET.includes(word)));

    // What was pasted is drawn over the conversation, for as long as nobody goes on there or with something else.
    const over = win.getByRole('group', { name: 'Pasted text #1' });
    await expect(over).toHaveCount(0);
    await words(win).fill('hickory');
    await expect(over).toContainText('row 50: hickory');
    const middle = () => over.evaluate((e) => {
      const [{ startContainer, startOffset, endContainer, endOffset }] = CSS.highlights.get('chat-hit-now')! as unknown as [StaticRange], r = document.createRange(), box = e.getBoundingClientRect();
      r.setStart(startContainer, startOffset);
      r.setEnd(endContainer, endOffset);
      return (r.getBoundingClientRect().top - box.top) / box.height;
    });
    expect(await middle()).toBeGreaterThan(0.25);
    expect(await middle()).toBeLessThan(0.75);
    await expect(words(win)).toBeFocused();
    await page(win).click({ position: { x: 8, y: 400 } });
    await expect(over).toHaveCount(0);
  } finally { await stop(l); }
});

/** Eight times: once in a prompt, once in a file's name, twice in what a command printed, twice in the answer; then once more in a prompt, and in its answer. */
const tariffs = (o: { cwd: string; session: string }): Story => new Story(o)
  .prompt('What is the tariff for Rome?').read(join(o.cwd, 'src/tariff.ts'), 'export {};').runs('npm run prices', 'Print the prices', 'Rome: Tariff 12\nMilan: tariff 14', 2)
  .says(`The **tar**iff is 12.\n\nThe one of Milan is another: \`tariff(14)\`.${'\n\nIt goes on for a while.'.repeat(60)}`).over(12)
  .prompt('And the TÀRIFF of Naples, then?').says(`Naples has no tariff.${'\n\nIt goes on for a while.'.repeat(8)}`).over(3);

test('from one to the next with the keys and the buttons, among what one asks for, and back', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    await reading(l, 'Tariffs', (o) => tariffs(o).toString());
    const { win } = l, lens = win.getByRole('button', { name: 'Find in this conversation' });
    const is = async (n: number, of: number, now?: string) => {
      await expect(count(win)).toHaveText(`${n} of ${of}`);
      await expect.poll(() => current(win)).toEqual({ now: now ?? expect.stringMatching(/^t[aà]riff$/i), seen: true });
    };
    await field(win).fill('What I was writing');
    await win.keyboard.press('Meta+f');
    await expect(words(win)).toBeFocused();
    await expect(count(win)).toHaveText('');
    // The last thing said comes first.
    await win.keyboard.type('tariff');
    await is(8, 8, 'tariff');
    await look(win, `${SHOTS}/find-last.png`, { settle: 250 });
    await win.keyboard.press('Enter');
    await is(7, 8, 'TÀRIFF');
    await win.keyboard.press('Enter');
    await is(6, 8);
    await win.keyboard.press('Shift+Enter');
    await is(7, 8);
    await win.keyboard.press('ArrowDown');
    await is(8, 8);
    // Around, from the last to the first.
    await win.keyboard.press('ArrowDown');
    await is(1, 8);
    await win.keyboard.press('ArrowUp');
    await is(8, 8);
    await box(win).getByRole('button', { name: 'Previous' }).click();
    await is(7, 8);
    await box(win).getByRole('button', { name: 'Next' }).click();
    await is(8, 8);
    await win.keyboard.press('Meta+g');
    await is(7, 8);
    await win.keyboard.press('Meta+Shift+g');
    await is(8, 8);
    await expect(words(win)).toBeFocused();

    // Only what one asks for is counted, gone to and marked: of the others in sight, nothing.
    const among = (name: string) => box(win).getByRole('radiogroup', { name: 'Where' }).getByRole('radio', { name, exact: true });
    await expect(among('All')).toBeChecked();
    for (const [name, n, all] of [['My prompts', 2, ['TÀRIFF']], ['Claude', 3, ['tariff']], ['Files and commands', 3, ['tariff', 'Tariff', 'tariff']]] as const) {
      await among(name).click();
      await expect(among(name)).toBeChecked();
      await is(n, n);
      await expect.poll(async () => (await marked(win)).all, name).toEqual(all);
    }
    // The arrows choose too, and where one started from is still the end.
    await among('Files and commands').focus();
    await win.keyboard.press('ArrowRight');
    await expect(among('All')).toBeChecked();
    await is(8, 8);

    // Closed, the page stays where it is, nothing is marked any more, and one goes on writing.
    await win.waitForTimeout(500);
    const was = await scrollTop(win);
    await win.keyboard.press('Escape');
    await expect(box(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    await win.keyboard.type(', and more');
    await expect(field(win)).toHaveValue('What I was writing, and more');
    expect(await marked(win)).toEqual({ all: [], now: null, seen: false });
    expect(await scrollTop(win)).toBe(was);

    // Open again it has the same words, and the page doesn't move for them until one goes on: from what is in sight.
    await page(win).evaluate((e) => { e.scrollTop = 0; });
    await lens.click();
    await expect(lens).toHaveAttribute('aria-expanded', 'true');
    await expect(words(win)).toBeFocused();
    await expect(words(win)).toHaveValue('tariff');
    await expect(count(win)).toHaveText('8 results');
    expect(await scrollTop(win)).toBe(0);
    // What comes in sight is marked, and what isn't any more is not.
    const all = async () => (await marked(win)).all;
    await expect.poll(all).toEqual(['tariff', 'tariff', 'Tariff', 'tariff', 'tariff', 'tariff']);
    await page(win).evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await expect.poll(all).toEqual(['TÀRIFF', 'tariff']);
    await page(win).evaluate((e) => { e.scrollTop = 0; });
    await win.keyboard.press('Enter');
    await is(6, 8);
    // The first thing said has some room above it, or it would be behind the box: that goes with the box, and what one reads stays.
    const first = page(win).locator('.chat-bub').first(), milan = page(win).getByText('The one of Milan is another'), top = (of: Locator) => of.evaluate((e) => Math.round(e.getBoundingClientRect().top));
    for (const n of [5, 4, 3, 2, 1]) { await win.keyboard.press('Enter'); await is(n, 8); }
    const under = await top(first), room = await box(win).evaluate((e) => Math.round(e.getBoundingClientRect().bottom));
    expect(under).toBeGreaterThan(room);
    await page(win).hover();
    await win.mouse.wheel(0, 300);
    await expect.poll(() => top(first)).toBeLessThan(under - 200);
    await win.waitForTimeout(300);
    const reads = await top(milan);
    await win.keyboard.press('Escape');
    await expect(box(win)).toHaveCount(0);
    expect(await top(milan)).toBe(reads);
    await page(win).evaluate((e) => { e.scrollTop = 0; });
    expect(await top(first)).toBeLessThan(room);
    await win.keyboard.press('Meta+f');

    await win.keyboard.type('zz');
    await expect(count(win)).toHaveText('No results');
    await expect.poll(() => marked(win)).toEqual({ all: [], now: null, seen: false });
    await lens.click();
    await expect(box(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();
  } finally { await stop(l); }
});

test('the keyboard is where one left it, and never the terminal’s by itself', async () => {
  const l = await launch({ size: [1166, 800] });
  try {
    await reading(l, 'Tariffs', (o) => tariffs(o).toString());
    const { win } = l, keys = win.locator('.terminal-slot:visible .xterm-helper-textarea');
    // Escape in the field closes it first, whatever else it would do.
    await win.keyboard.press('Meta+f');
    await win.keyboard.type('Naples');
    await expect(count(win)).toHaveText('2 of 2');
    await field(win).click();
    await win.keyboard.press('Escape');
    await expect(box(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();

    // From the conversation, with some words of it selected; Escape there closes it as well.
    await page(win).evaluate((e) => {
      const p = [...e.querySelectorAll('.chat-words p')].find((x) => x.textContent!.includes('Milan'))!;
      window.getSelection()!.selectAllChildren(p.querySelector('code')!);
    });
    await page(win).focus();
    await win.keyboard.press('Meta+f');
    await expect(words(win)).toHaveValue('tariff(14)');
    // It is the one gone to, where it is.
    await expect(count(win)).toHaveText('1 of 1');
    await expect.poll(() => current(win)).toEqual({ now: 'tariff(14)', seen: true });
    await page(win).focus();
    await win.keyboard.press('Escape');
    await expect(box(win)).toHaveCount(0);
    await expect(field(win)).toBeFocused();
    // Asked for once more while it is open, its words are there to be written over.
    await win.keyboard.press('Meta+f');
    await win.keyboard.press('Meta+f');
    await win.keyboard.type('Milan');
    await expect(words(win)).toHaveValue('Milan');

    // Behind its terminal it has nothing; back in front it is there, and the keyboard is the field's.
    await face(win, 'Terminal').click();
    await expect(terminal(win)).toBeVisible();
    expect(await marked(win)).toEqual({ all: [], now: null, seen: false });
    await keys.focus();
    await win.keyboard.press('Meta+f');
    await expect(win.locator('.find-card')).toBeVisible();
    await expect(box(win)).toHaveCount(0);
    await win.keyboard.press('Escape');
    await face(win, 'Chat').click();
    await expect(words(win)).toHaveValue('Milan');
    await expect(field(win)).toBeFocused();

    // Claude ends while something is being written there: the conversation stays, and that goes on.
    await win.keyboard.press('Meta+f');
    await expect(words(win)).toBeFocused();
    await say(win, 'ev:session-end');
    await expect(chat(win).getByRole('group', { name: 'A session that is over' })).toBeVisible();
    await expect(words(win)).toBeFocused();
    await win.keyboard.type('Turin');
    await expect(words(win)).toHaveValue('Turin');
    // The terminal comes in its place by itself: nothing of it is for the shell there.
    await win.evaluate(() => (window as unknown as { atelier: { settings: { set(p: object): Promise<void> } } }).atelier.settings.set({ chatView: false }));
    await expect(terminal(win)).toBeVisible();
    await expect(keys).toHaveCount(1);
    await expect(keys).not.toBeFocused();
  } finally { await stop(l); }
});

/** Every format Claude writes in, and every kind of step. */
const SAMPLES = join(__dirname, '../fixtures/chat/markdown');
const formats = (o: { cwd: string; session: string }): Story => readdirSync(SAMPLES).filter((f) => f.endsWith('.md')).sort()
  .reduce((s, f) => s.prompt(`Show me ${f.slice(0, -3)}.`).says(readFileSync(join(SAMPLES, f), 'utf8')).over(2), cart(o));

test('all that is counted is on the page, in its order, whatever it is written in', async () => {
  test.setTimeout(180_000);
  const l = await launch({ size: [1166, 900] });
  try {
    writeShop(l.project);
    mkdirSync(join(l.project, 'docs'), { recursive: true });
    writeFileSync(join(l.project, 'docs/cart.png'), Buffer.from(picture(), 'base64'));
    await reading(l, 'Formats', (o) => formats(o).toString());
    const { win } = l, word = 'the';
    await win.keyboard.press('Meta+f');
    await win.keyboard.type(word);
    await expect(count(win)).toHaveText(/^(\d+) of \1$/);
    const of = Number((await count(win).textContent())!.split(' ')[0]);
    expect(of).toBeGreaterThan(100);
    for (let n = of; n > 0; n--) {
      if (n < of) await win.keyboard.press('Enter');
      await expect(count(win)).toHaveText(`${n} of ${of}`);
      await expect.poll(async () => { const { now, seen } = await current(win); return { now: now?.toLowerCase(), seen }; }, `${n} of ${of}`).toEqual({ now: word, seen: true });
      // It comes before the one gone to last, should that still be there.
      expect(await win.evaluate(() => {
        const w = window as unknown as { last?: AbstractRange }, [now] = CSS.highlights.get('chat-hit-now')!, { last } = w;
        w.last = now;
        if (!last?.startContainer.isConnected) return true;
        return last.startContainer === now!.startContainer ? now!.startOffset < last.startOffset : !!(last.startContainer.compareDocumentPosition(now!.startContainer) & Node.DOCUMENT_POSITION_PRECEDING);
      }), `${n} of ${of}: before the one after it`).toBe(true);
    }
    // Of a file named in a text the folder isn't seen: its name says that it is there.
    await words(win).fill('src/checkout');
    await expect.poll(() => current(win)).toEqual({ now: 'src/checkout/sum.ts', seen: true });
  } finally { await stop(l); }
});

test('while Claude goes on: the page stays, and what comes is counted, after a /clear too', async () => {
  const l = await launch({ size: [1166, 800], box: true });
  try {
    const t = await talking(l, 'Walnuts', (o) => chatter(chatter(new Story(o), 2).prompt('Is there a walnut?').read(join(o.cwd, 'src/walnut.ts'), 'export {};').says('There is one walnut.').over(2), 300, 3));
    const { win } = l, is = async (says: string) => { await expect(count(win)).toHaveText(says); await expect.poll(() => current(win), says).toEqual({ now: 'walnut', seen: true }); };
    await win.keyboard.press('Meta+f');
    await win.keyboard.type('walnut');
    // Three hundred turns up from its end.
    await is('3 of 3');
    await win.waitForTimeout(500);
    const was = await scrollTop(win);
    await t.asks('Look for the walnut again.');
    await is('3 of 4');
    t.text('The wal', 'nut is').more(' in its shell.').said('The walnut is in its shell.');
    await is('3 of 5');
    expect(await scrollTop(win)).toBe(was);
    // End leads to where the conversation is at, not to the last of the turns that are on the page. The next ones are there.
    const ends = async (text: string) => { await expect(page(win).getByText(text)).toBeInViewport(); await expect.poll(() => fromEnd(win)).toBe(0); };
    await page(win).focus();
    await win.keyboard.press('End');
    await ends('The walnut is in its shell.');
    await words(win).focus();
    await win.keyboard.press('Shift+Enter');
    await is('4 of 5');
    await win.keyboard.press('Shift+Enter');
    await is('5 of 5');
    // It is marked and counted while it is being written, and is the same one once it is.
    const all = async () => (await marked(win)).all;
    await expect.poll(all).toEqual(['walnut', 'walnut']);
    const goesOn = t.text('No other walnut').more(' here.');
    await expect.poll(all).toEqual(['walnut', 'walnut', 'walnut']);
    await is('5 of 6');
    goesOn.said('No other walnut here.');
    await is('5 of 6');
    await expect.poll(all).toEqual(['walnut', 'walnut', 'walnut']);
    await t.over(3);
    for (const n of [4, 3, 2]) { await win.keyboard.press('Enter'); await is(`${n} of 6`); }

    // With less of Claude's work on the page they are as many, and the one gone to gets its line back.
    await palette(l, 'show in the chat');
    await entry(win, 'Calm').click();
    await expect(page(win).locator('[data-row]', { hasText: 'walnut.ts' })).toHaveCount(0);
    await expect(count(win)).toHaveText('2 of 6');
    await words(win).focus();
    await win.keyboard.press('Enter');
    await is('1 of 6');
    await win.keyboard.press('Shift+Enter');
    await is('2 of 6');
    await chat(win).getByRole('button', { name: 'Latest' }).click();
    await ends('No other walnut here.');

    await field(win).fill('/clear');
    await win.keyboard.press('Enter');
    await t.clears();
    await expect(page(win).getByText('New conversation')).toBeInViewport();
    await expect(count(win)).toHaveText('2 of 6');
    await field(win).fill('Is the walnut here?');
    await win.keyboard.press('Enter');
    await t.takes('Is the walnut here?');
    await expect(count(win)).toHaveText('2 of 7');
    // From the first one around to the last.
    await words(win).focus();
    await win.keyboard.press('Enter');
    await is('1 of 7');
    await win.keyboard.press('Enter');
    await is('7 of 7');
  } finally { await stop(l); }
});

test('it fits: a narrow bar has one button for it and for what to show, and with no room for that the page’s menu has it', async () => {
  const l = await launch({ size: [1166, 800], prefs: { interfaceSize: 'default' } });
  try {
    writeShop(l.project);
    await reading(l, 'Checkout totals', (o) => cart(o).toString());
    const { win } = l, bar = win.locator('.session-bar'), button = (name: string | RegExp) => bar.getByRole('button', { name });
    const [lens, eye, both] = [button('Find in this conversation'), button(/^What to show/), button('Find, and what to show')];
    const wide = async (w: number) => {
      await l.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w!, h!); }, [w, 800]);
      // Until everybody has heard of it: a menu closes at that.
      await win.evaluate((w) => new Promise<void>((done) => { const is = () => { requestAnimationFrame(innerWidth === w ? () => requestAnimationFrame(() => done()) : is); }; is(); }), w);
      await rested(win);
    };
    const opens = async () => {
      await win.getByRole('menuitem', { name: 'Find…' }).click();
      await expect(words(win)).toBeFocused();
      await expect.poll(() => words(win).evaluate((e: HTMLInputElement) => e.value.slice(e.selectionStart!, e.selectionEnd!))).toBe('total');
    };
    await palette(l, 'find in conversation');
    await entry(win, 'Find in conversation').click();
    await expect(words(win)).toBeFocused();
    await win.keyboard.type('total');
    await expect(count(win)).toHaveText(/ of /);
    for (const [w, its] of [[1166, [true, true, false]], [1000, [false, false, true]], [720, [false, false, false]], [400, [false, false, false]]] as const) {
      await wide(w);
      expect(await layoutProblems(chat(win), ['.chat-find input', '.chat-find output', '.chat-find .chat-ib', '.chat-find [role="radio"]']), `${w}: the box`).toEqual(NO_PROBLEMS);
      expect(await layoutProblems(bar, ['button']), `${w}: the bar`).toEqual(NO_PROBLEMS);
      expect(await Promise.all([lens, eye, both].map((b) => b.isVisible())), `${w}: its buttons`).toEqual(its);
      await expect(bar.getByRole('radiogroup', { name: 'Show this session as' })).toBeVisible();
      await look(win, `${SHOTS}/find-${w}.png`, { settle: 200 });
    }
    await field(win).focus();
    await page(win).locator('.chat-say').last().click({ button: 'right', position: { x: 12, y: 12 } });
    await opens();
    await wide(1000);
    await field(win).focus();
    await both.click();
    await win.getByRole('menuitem', { name: 'What to Show' }).click();
    await win.getByRole('menuitemradio', { name: /^Calm/ }).click();
    await expect(page(win).locator('.chat-col')).toHaveClass(/is-calm/);
    await both.click();
    await opens();
    await wide(1166);
    await win.evaluate(() => (window as unknown as { atelier: { settings: { set(p: object): Promise<void> } } }).atelier.settings.set({ theme: 'daylight' }));
    await expect(win.locator('html')).toHaveAttribute('data-theme', 'daylight');
    await look(win, `${SHOTS}/find-daylight.png`, { settle: 400 });
  } finally { await stop(l); }
});
