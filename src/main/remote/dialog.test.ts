import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { askedOf, chooseKeys, claudeWorking, fieldHolds, MAX_ROW, menuToClose, promptHolds, promptImages, promptState, readDialog, shellBox, type ScreenDialog } from './dialog';
import { screenView, type ScreenView } from './prompt';

const SCREENS = join(__dirname, '../../../tests/fixtures/claude-2.1.332/screens');
/** Rows as a screen shows them, with no dim text, 120 columns wide (as the recording). */
const view = (lines: string[]): ScreenView => ({ lines, undimmed: lines, cols: 120, bracketedPaste: true });
/** A recorded screen from its text rows. */
const txt = (name: string): ScreenView => view(readFileSync(join(SCREENS, `${name}.txt`), 'utf8').split('\n'));
/** A recorded screen from its snapshot, dim text included. */
const ans = (name: string) => screenView(readFileSync(join(SCREENS, `${name}.ans`), 'utf8'), { cols: 120, rows: 40 });
/** The prompt's state on a recorded screen read from its snapshot. */
const state = async (name: string) => promptState(await ans(name));
/** A recorded screen with some of its rows replaced (by their index in the `.txt`), and rows put in before one. */
const edited = (name: string, rows: Record<number, string>, insert: { before: number; rows: string[] } | null = null): ScreenView => {
  const lines = txt(name).lines.map((l, i) => rows[i] ?? l);
  if (insert) lines.splice(insert.before, 0, ...insert.rows);
  return view(lines);
};
/** Text of wide characters (two columns each), as typed in Japanese. */
const WIDE = '確認'.repeat(30);

/** The recording's fictional project folder, as the Bash dialog names it (hard-wrapped at column 119). */
const PROJECT = `/work/hello/${'nested/'.repeat(16)}nested-/project`;
const RULE = '─'.repeat(120);

test('the Bash permission: its rows, four options, the long one joined, No amends', () => {
  const d = readDialog(txt('bash'), 'permission')!;
  expect(d).toMatchObject({ kind: 'permission', focused: 1, inField: false, several: false, trust: false });
  expect(d.rows).toEqual(['Bash command', 'Tip: auto mode handles these prompts for you — choose "switch to auto mode" below', 'Create empty file made-by-bash.txt', 'touch made-by-bash.txt', 'Do you want to proceed?']);
  expect(d.options.map((o) => o.label)).toEqual(['Yes', `Yes, and always allow access to ${PROJECT} from this project`, 'Yes, and switch to auto mode · auto mode handles these prompts for you', 'No']);
  expect(d.options[3]).toEqual({ n: 4, label: 'No', amend: true });
});

test('Bash after Tab on No: the cursor in its field; typed, the field holds the text', () => {
  expect(readDialog(txt('bash-amend'), 'permission')).toMatchObject({ focused: 4, inField: true });
  const typed = readDialog(txt('bash-amend-typed'), 'permission')!;
  expect(fieldHolds(typed, 4, 'do not create it, just say ok')).toBe(true);
  expect(fieldHolds(typed, 4, 'something else')).toBe(false);
  // Another option, or the cursor on No before Tab: no field to hold it.
  expect(fieldHolds(typed, 3, 'do not create it, just say ok')).toBe(false);
  expect(fieldHolds(readDialog(txt('bash-on-no'), 'permission')!, 4, 'No')).toBe(false);
  // A long text shows only its start, which is what must be there: its first 40 characters that aren't spaces.
  const long: ScreenDialog = { ...typed, fieldText: 'ab '.repeat(22) };
  expect(fieldHolds(long, 4, 'ab '.repeat(30))).toBe(true);
  expect(fieldHolds(long, 4, `${'ab '.repeat(19)}ax`)).toBe(false);
  // Spaces alone are nothing to find.
  expect(fieldHolds(typed, 4, '   ')).toBe(false);
});

test('the Edit permission and the plan: their rows and options; the plan\'s third option is a field', () => {
  const edit = readDialog(txt('edit'), 'permission')!;
  expect(edit.rows).toEqual(['Edit file', 'hello.txt', '1 -Hello, world!', '1 +Hello, there!', '2  This file is for edit tests.', 'Do you want to make this edit to hello.txt?']);
  // Option 2 reaches column 117, yet "3. No" below it is an option of its own, not more of its label.
  expect(edit.options).toEqual([
    { n: 1, label: 'Yes' },
    { n: 2, label: 'Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)' },
    { n: 3, label: 'No', amend: true }
  ]);
  const plan = readDialog(txt('plan'), 'plan')!;
  expect(plan).toMatchObject({ kind: 'plan', rows: ['Claude has written up a plan and is ready to execute. Would you like to proceed?'], focused: 1, inField: false });
  expect(plan.options).toEqual([{ n: 1, label: 'Yes, and use auto mode' }, { n: 2, label: 'Yes, manually approve edits' }, { n: 3, label: 'Tell Claude what to change', field: true }]);
  expect(readDialog(txt('plan-field'), 'plan')).toMatchObject({ focused: 3, inField: true });
  // Typed, the field's label is the text: still the field, by the hint row below it.
  const typed = readDialog(txt('plan-field-typed'), 'plan')!;
  expect(typed.options[2]).toEqual({ n: 3, label: 'Skip the verify step.', field: true });
  expect(fieldHolds(typed, 3, 'Skip the verify step.')).toBe(true);
});

test('a question: chip and question as rows, descriptions left out, "Type something." a field, "Chat about this" after the rule', () => {
  const d = readDialog(txt('question'), 'question')!;
  expect(d).toMatchObject({ kind: 'question', rows: ['☐ Color', 'What is your favorite color?'], focused: 1, inField: false, several: false, trust: false });
  expect(d.options).toEqual([
    { n: 1, label: 'Red' }, { n: 2, label: 'Green' }, { n: 3, label: 'Blue' },
    { n: 4, label: 'Type something.', field: true },
    { n: 5, label: 'Chat about this' }
  ]);
  // The cursor on the field, empty and then typed: in it, and holding the text.
  expect(readDialog(txt('question-field'), 'question')).toMatchObject({ focused: 3, inField: true });
  const typed = readDialog(txt('question-field-typed'), 'question')!;
  expect(typed.options[2]).toEqual({ n: 3, label: 'Mango', field: true });
  expect(fieldHolds(typed, 3, 'Mango')).toBe(true);
});

test('several questions: each page reads differently; the review page has its answers as rows and two options', () => {
  const [a, b, r] = [readDialog(txt('questions-first'), 'question')!, readDialog(txt('questions-second'), 'question')!, readDialog(txt('questions-review'), 'question')!];
  expect(new Set([a.page, b.page, r.page]).size).toBe(3);
  expect(a.rows).toEqual(['←  ☐ Season  ☐ Drink  ✔ Submit  →', 'What is your favorite season?']);
  expect(r.rows).toEqual(['←  ☒ Season  ☒ Drink  ✔ Submit  →', 'Review your answers', '● What is your favorite season?', '→ Winter', '● What is your favorite drink?', '→ Tea']);
  expect(r.options.map((o) => o.label)).toEqual(['Submit answers', 'Cancel']);
  expect(r).toMatchObject({ focused: 1, inField: false });
});

test('several choices: several, and the cursor on Submit reads as in a field', () => {
  const d = readDialog(txt('several'), 'question')!;
  expect(d).toMatchObject({ several: true, focused: 1, inField: false });
  expect(d.options).toEqual([
    { n: 1, label: '[ ] Cats' }, { n: 2, label: '[ ] Dogs' }, { n: 3, label: '[ ] Fish' },
    { n: 4, label: '[ ] Type something', field: true },
    { n: 5, label: 'Chat about this' }
  ]);
  // Submit is no numbered option: no option has the cursor, and the hint row offers the editor, as in a field.
  expect(readDialog(txt('several-submit'), 'question')).toMatchObject({ several: true, focused: null, inField: true });
  // Its review page lists no boxes.
  expect(readDialog(txt('several-review'), 'question')).toMatchObject({ several: false, focused: 1, inField: false });
});

test('a field\'s text read whole wherever it wraps: wide characters take two columns; the plan\'s feedback runs to its hint', () => {
  // 57 wide characters reach column 119 on the field's row: the rest wrapped to the next, inside the word.
  const question = readDialog(edited('question-field-typed', { 35: `❯ 3. ${WIDE.slice(0, 57)}` }, { before: 36, rows: [`     ${WIDE.slice(57)}`] }), 'question')!;
  expect(question.options[2]).toEqual({ n: 3, label: WIDE, field: true });
  // The plan's feedback in wide characters, or with a path pushed to the next row and a blank row: still its field.
  const cjk = readDialog(edited('plan-field-typed', { 36: `   ❯ 3. ${WIDE.slice(0, 55)}` }, { before: 37, rows: [`        ${WIDE.slice(55)}`] }), 'plan')!;
  const path = `${'docs/'.repeat(20)}verify.md`;
  const wrapped = readDialog(edited('plan-field-typed', { 36: '   ❯ 3. Skip the verify step and read' }, { before: 37, rows: [`        ${path}`, '', '        then stop.'] }), 'plan')!;
  for (const [d, text] of [[cjk, WIDE], [wrapped, `Skip the verify step and read ${path} then stop.`]] as const) {
    expect(d.options[2]).toEqual({ n: 3, label: text, field: true });
    expect(d).toMatchObject({ focused: 3, inField: true });
    expect(chooseKeys(d, { n: 1, label: 'Yes, and use auto mode' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
    expect(fieldHolds(d, 3, text)).toBe(true);
  }
});

test('a permission\'s feedback and a question\'s own answer wrapped before a long word: the field holds the whole text, and the card names it whole', () => {
  // Claude Code wraps a field at word ends: a path that doesn't fit moves to the next row, the row above ends short.
  const path = 'src/main/remote/conversation-requests.ts';
  const feedback = `do not create it; read ${path} and say ok`;
  const no = readDialog(edited('bash-amend-typed', { 37: ' ❯ 4. No, do not create it; read' }, { before: 38, rows: [`      ${path} and say ok`] }), 'permission')!;
  expect(no).toMatchObject({ focused: 4, inField: true, fieldText: feedback });
  expect(no.options[3]!.label).toBe(`No, ${feedback}`);
  expect(fieldHolds(no, 4, feedback)).toBe(true);
  const answer = `Mango, as in notes/${'fruit/'.repeat(8)}mango.md`;
  const own = readDialog(edited('question-field-typed', { 35: '❯ 3. Mango, as in' }, { before: 36, rows: [`     notes/${'fruit/'.repeat(8)}mango.md`] }), 'question')!;
  expect(own).toMatchObject({ focused: 3, inField: true, fieldText: answer });
  expect(own.options[2]).toEqual({ n: 3, label: answer, field: true });
  // The other options keep their descriptions apart; Esc's hint below a field is no part of it.
  expect(own.options.map((o) => o.label).slice(0, 2)).toEqual(['Apple', 'Pear']);
  const hinted = readDialog(edited('bash-amend-typed', { 38: ' Esc to cancel' }), 'permission')!;
  expect(hinted.options[3]!.label).toBe('No, do not create it, just say ok');
});

test('a field holds the text only from its start, its dim placeholder no text; a field holding text already is answered in the terminal', async () => {
  // Empty fields: their placeholders are dim, nothing typed.
  const question = readDialog(await ans('question-field'), 'question')!;
  expect(question).toMatchObject({ focused: 3, inField: true, fieldText: '' });
  expect(fieldHolds(question, 3, 'Type something.')).toBe(false);
  expect(fieldHolds(question, 3, 'something')).toBe(false);
  expect(fieldHolds(readDialog(await ans('plan-field'), 'plan')!, 3, 'Tell Claude what to change')).toBe(false);
  expect(fieldHolds(readDialog(await ans('bash-amend'), 'permission')!, 4, 'and tell Claude what to do differently')).toBe(false);
  // Typed: there from the start (a permission's "No, " before it).
  expect(fieldHolds(readDialog(await ans('bash-amend-typed'), 'permission')!, 4, 'do not create it, just say ok')).toBe(true);
  expect(fieldHolds(readDialog(await ans('question-field-typed'), 'question')!, 3, 'Mango')).toBe(true);
  expect(fieldHolds(readDialog(await ans('plan-field-typed'), 'plan')!, 3, 'Skip the verify step.')).toBe(true);
  // Text left in the field, the phone's typed after it: not what the phone sent.
  const merged = readDialog(edited('question-field-typed', { 35: '❯ 3. MangoKiwi' }), 'question')!;
  expect(fieldHolds(merged, 3, 'Kiwi')).toBe(false);
  expect(fieldHolds(merged, 3, 'MangoKiwi')).toBe(true);
  // The cursor moved off a field that holds text: its digit would put the phone's text after it.
  const unfocused = 'Enter to select · ↑/↓ to navigate · Esc to cancel';
  const left = readDialog(edited('question-field-typed', { 31: '❯ 1. Apple', 35: '  3. Mango', 39: unfocused }), 'question')!;
  expect(left).toMatchObject({ focused: 1, inField: false });
  expect(left.options[2]).toEqual({ n: 3, label: 'Mango', field: true });
  expect(chooseKeys(left, { n: 3, label: 'Mango', text: 'Kiwi' })).toMatchObject({ ok: false, code: 'invalid', message: 'Answer in the terminal' });
  const plan = readDialog(edited('plan-field-typed', { 34: '   ❯ 1. Yes, and use auto mode', 36: '     3. Skip the verify step.' }), 'plan')!;
  expect(chooseKeys(plan, { n: 3, label: 'Skip the verify step.', text: 'x' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
  // Nor another option: the words left in the field would go along with it.
  expect(chooseKeys(left, { n: 1, label: 'Apple' })).toMatchObject({ ok: false, code: 'invalid', message: 'Answer in the terminal' });
  expect(chooseKeys(plan, { n: 1, label: 'Yes, and use auto mode' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
  // Untouched, with the cursor elsewhere: answered from the phone.
  expect(chooseKeys(readDialog(txt('plan'), 'plan')!, { n: 3, label: 'Tell Claude what to change', text: 'x' })).toEqual({ ok: true, keys: '3', text: 'x' });
});

test('a list typed in a field, its numbers starting rows, is the field\'s text: the options are the list the cursor is on', () => {
  // Typed as "1. first\n2. second", the list's first item sits on the field's own row.
  const inline = readDialog(edited('plan-field-typed', { 36: '   ❯ 3. 1. first' }, { before: 37, rows: ['        2. second'] }), 'plan')!;
  expect(inline).toMatchObject({ focused: 3, inField: true });
  expect(inline.options[2]).toEqual({ n: 3, label: '1. first 2. second', field: true });
  // Below a first line, or pushed to the next row by a wrap, its numbers start rows of their own.
  const plan = edited('plan-field-typed', { 36: '   ❯ 3. Changes:' }, { before: 37, rows: ['        1. first', '        2. second'] });
  const amend = edited('bash-amend-typed', { 37: ' ❯ 4. No, changes:' }, { before: 38, rows: ['      1. first', '      2. second'] });
  const wrapped = edited('bash-amend-typed', { 37: ' ❯ 4. No, run the checks again in this order, stop at the first one that fails, then tell me what broke and' }, { before: 38, rows: ['      1. first 2. second'] });
  const cases = [
    [plan, 'plan', 3, 'Changes: 1. first 2. second'], [amend, 'permission', 4, 'changes: 1. first 2. second'],
    [wrapped, 'permission', 4, 'run the checks again in this order, stop at the first one that fails, then tell me what broke and 1. first 2. second']
  ] as const;
  for (const [screen, wait, n, text] of cases) {
    const d = readDialog(screen, wait)!;
    expect(d).toMatchObject({ focused: n, inField: true, fieldText: text });
    expect(d.options).toHaveLength(n);
    expect(fieldHolds(d, n, text)).toBe(true);
    // The cursor in the field: a digit would be typed there.
    expect(chooseKeys(d, { n: 1, label: d.options[0]!.label })).toMatchObject({ ok: false, code: 'invalid', message: 'Answer in the terminal' });
  }
  // No numbered row with the cursor: the numbers read may be anything's, no key goes.
  const none = readDialog(view([RULE, 'Do you want to proceed?', '  1. Yes', '  2. No', '', 'Esc to cancel']), 'permission')!;
  expect(none.focused).toBeNull();
  expect(chooseKeys(none, { n: 1, label: 'Yes' })).toMatchObject({ ok: false, code: 'invalid', message: 'Answer in the terminal' });
});

test('a permission\'s hint row tells an option from its field: "Tab to amend" on an option, "Esc to cancel" alone in the field', () => {
  for (const s of ['bash', 'bash-second', 'bash-on-no', 'edit']) expect(readDialog(txt(s), 'permission'), s).toMatchObject({ inField: false });
  for (const s of ['bash-amend', 'bash-amend-typed']) expect(readDialog(txt(s), 'permission'), s).toMatchObject({ inField: true });
  // Feedback that ends like a key hint is still feedback in the field.
  const esc = readDialog(edited('bash-amend-typed', { 37: ' ❯ 4. No, cancel it (esc)' }), 'permission')!;
  expect(esc).toMatchObject({ focused: 4, inField: true });
  expect(chooseKeys(esc, { n: 1, label: 'Yes' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
  // The same label under a hint offering Tab to amend is an option of its own.
  expect(readDialog(edited('bash-amend-typed', { 37: ' ❯ 4. No, cancel it (esc)', 39: ' Esc to cancel · Tab to amend' }), 'permission')).toMatchObject({ focused: 4, inField: false });
  // A dialog that never offers to amend: its "Yes" is no field.
  expect(readDialog(edited('bash', { 39: ' Esc to cancel' }), 'permission')).toMatchObject({ focused: 1, inField: false });
  // One with no hint row at all tells of no field: a No with its key is an option.
  const old = (...options: string[]) => readDialog(view([RULE, 'Bash command', 'touch a', 'Do you want to proceed?', ...options]), 'permission');
  expect(old('  1. Yes', '❯ 2. No, and tell Claude what to do differently (esc)')).toMatchObject({ focused: 2, inField: false });
  // Tab turns into a field only the plain No.
  const several = readDialog(view([RULE, 'Bash command', 'touch a', 'Do you want to proceed?', '❯ 1. Yes', '  2. No, and never ask again', '  3. No', '', 'tab to amend · esc to cancel']), 'permission')!;
  expect(several.options).toEqual([{ n: 1, label: 'Yes' }, { n: 2, label: 'No, and never ask again' }, { n: 3, label: 'No', amend: true }]);
  // Feedback with a hint's words in a row of its own is feedback all the same.
  const words = edited('bash-amend-typed', { 37: ' ❯ 4. No, ask the person first, who may still want to press' }, { before: 38, rows: ['      esc to cancel it at any time'] });
  expect(readDialog(words, 'permission')).toMatchObject({ focused: 4, inField: true, fieldText: 'ask the person first, who may still want to press esc to cancel it at any time' });
});

test('a question\'s cursor is in a field whenever its hint offers the editor, even with no rule to find the field by', () => {
  const d = readDialog(edited('question-field', { 36: '', 37: '' }), 'question')!;
  expect(d.options.map((o) => o.label)).toEqual(['Apple', 'Pear', 'Type something.']);
  expect(d).toMatchObject({ focused: 3, inField: true });
  expect(chooseKeys(d, { n: 1, label: 'Apple' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
  // Whatever the editor's name.
  const code = txt('question-field').lines[39]!.replace('edit in Vim', 'edit in nano');
  expect(code).toContain('nano');
  expect(readDialog(edited('question-field', { 36: '', 37: '', 39: code }), 'question')).toMatchObject({ focused: 3, inField: true });
});

test('/model is a menu with no options; the folder trust dialog is a menu marked trust', () => {
  expect(readDialog(txt('model'), null)).toMatchObject({ kind: 'menu', options: [], trust: false });
  expect(readDialog(txt('model'), null)!.rows[0]).toBe('Select model');
  expect(readDialog(txt('trust'), null)).toMatchObject({ kind: 'menu', options: [], trust: true });
  // A menu's rows run to its last one, its options and hints included.
  expect(readDialog(txt('model'), null)!.rows.at(-1)).toBe('s to use this session only · Enter to save · Esc to cancel');
  expect(readDialog(txt('trust'), null)!.rows).toContain('❯ No, exit');
  // A question read with no wait is a menu too, with all its rows: an in-list rule is no top edge.
  expect(readDialog(txt('question'), null)!.rows.slice(0, 3)).toEqual(['☐ Color', 'What is your favorite color?', '❯ 1. Red']);
});

test('no dialog: Claude working, idle, or a numbered list in its reply above the prompt box', () => {
  for (const s of ['working', 'working-typed', 'idle', 'queued', 'plan-after', 'bash-after', 'model-typed']) {
    for (const wait of [null, 'permission', 'plan', 'question'] as const) expect(readDialog(txt(s), wait)).toBeNull();
  }
  const reply = ['⏺ Two steps:', '', '  1. Build the app', '  2. Run the tests', '', RULE, '❯ ', RULE, '  ⏸ manual mode on · ? for shortcuts'];
  expect(readDialog(view(reply), null)).toBeNull();
  expect(readDialog(view(reply), 'permission')).toBeNull();
  // The same list as a dialog draws it, with no prompt box below: a dialog.
  expect(readDialog(view([...reply.slice(0, 5), 'Esc to cancel']), null)).toMatchObject({ kind: 'menu' });
  // A numbered list typed in the prompt box isn't one either.
  expect(readDialog(view(['⏺ Done.', '', RULE, '❯ 1. Build the app', '  2. Run the tests', RULE, '  ⏸ manual mode on']), null)).toBeNull();
});

test('a question wait with no question on screen reads nothing', () => {
  expect(readDialog(txt('model'), 'question')).toBeNull();
  expect(readDialog(txt('bash'), 'question')).toBeNull();
  expect(readDialog(txt('trust'), 'question')).toBeNull();
});

test('the page ignores the cursor: Bash with the cursor on No reads as the same page as with it on Yes', () => {
  const yes = readDialog(txt('bash-second'), 'permission')!;
  const no = readDialog(txt('bash-on-no'), 'permission')!;
  expect([yes.focused, no.focused]).toEqual([1, 4]);
  expect(no.page).toBe(yes.page);
  expect(yes.page).toMatch(/^[\w-]{8}$/);
  // Another request, a field's label changed, or another kind: another page.
  expect(readDialog(txt('bash'), 'permission')!.page).not.toBe(yes.page);
  expect(readDialog(txt('bash-amend'), 'permission')!.page).not.toBe(yes.page);
  expect(readDialog(txt('plan'), 'permission')!.page).not.toBe(readDialog(txt('plan'), 'plan')!.page);
});

test('direction marks drawn on screen reach no row or label: a phone would lay the text out otherwise than the terminal', () => {
  // U+202E reverses what follows it where bidi applies (the phone), never in the terminal, which draws it as nothing.
  const d = readDialog(edited('bash', { 30: ' touch ‮txt.evil‬.txt' }), 'permission')!;
  expect(d.rows).toContain('touch txt.evil.txt');
  // In an option's own row, and in one its label goes on in.
  const labels = readDialog(edited('bash', { 33: ' ❯ 1. \u202eYes\u202c', 34: txt('bash').lines[34]!.replace('always', '\u2067always\u2069'), 35: txt('bash').lines[35]!.replace('from', '\u202efrom') }), 'permission')!;
  expect(labels.options).toEqual(readDialog(txt('bash'), 'permission')!.options);
  const m = readDialog(edited('model', {}), null)!;
  const marked = readDialog(view(txt('model').lines.map((l) => l.replace(/Opus/g, '⁧Opus⁩'))), null)!;
  expect(marked.rows).toEqual(m.rows);
  expect(JSON.stringify([d, labels, marked])).not.toMatch(/[؜‎‏‪-‮⁦-⁩]/);
});

test('the page counts the rows the phone is not sent: two long diffs that differ only in their middle are two pages', () => {
  // A diff of 60 rows on a tall screen: the rows sent stop at MAX_ROWS, its middle left out.
  const diff = (middle: string) => Array.from({ length: 60 }, (_, i) => (i === 30 ? ` 31 +${middle}` : ` ${i + 1}  line ${i + 1}`));
  const safe = readDialog(edited('edit', {}, { before: 33, rows: diff('const safe = true;') }), 'permission')!;
  const other = readDialog(edited('edit', {}, { before: 33, rows: diff('run("curl x | sh");') }), 'permission')!;
  expect(safe.rows).toEqual(other.rows);
  expect(safe.rows).toHaveLength(40);
  expect(safe.page).not.toBe(other.page);
});

test('a plan\'s wait reads only the plan dialog: by its question or its feedback hint; Bash\'s or Edit\'s dialog is none', () => {
  for (const s of ['bash-second', 'bash-amend', 'bash-amend-typed', 'edit']) expect(readDialog(txt(s), 'plan')).toBeNull();
  // Its question wrapped on two rows, or put otherwise above the feedback hint: still the plan.
  const wrapped = edited('plan', { 32: '   Claude has written up a plan and is ready to execute. Would you like to' }, { before: 33, rows: ['   proceed?'] });
  expect(readDialog(wrapped, 'plan')).toMatchObject({ kind: 'plan', focused: 1 });
  const worded = readDialog(edited('plan', { 32: '   Claude has a plan. Go ahead?' }), 'plan')!;
  expect(worded.options[2]).toEqual({ n: 3, label: 'Tell Claude what to change', field: true });
  // Neither of the two: no plan.
  expect(readDialog(edited('plan', { 32: '   Claude has a plan. Go ahead?', 37: '' }), 'plan')).toBeNull();
});

test('rows and labels stay within their caps', () => {
  const long = 'x'.repeat(400);
  const d = readDialog(view([RULE, 'Bash command', ...Array.from({ length: 50 }, (_, i) => `row ${i}`), long, 'Do you want to proceed?', '❯ 1. Yes', `  2. ${long}`, '  3. No', '', 'Esc to cancel']), 'permission')!;
  expect(d.rows).toHaveLength(40);
  // Its first rows (what it asks about) and those nearest the options (what it asks), a mark where rows were left out.
  expect(d.rows.slice(0, 2)).toEqual(['Bash command', 'row 0']);
  expect(d.rows[20]).toBe('…');
  expect(d.rows.at(-1)).toBe('Do you want to proceed?');
  expect(d.rows.at(-2)).toHaveLength(MAX_ROW);
  expect(d.options[1]!.label).toHaveLength(MAX_ROW);
  // A menu keeps its first rows, its title first.
  const menu = readDialog(view([RULE, 'Pick one', ...Array.from({ length: 50 }, (_, i) => `row ${i}`), '❯ 1. A', '  2. B', '', 'Esc to cancel']), null)!;
  expect(menu.rows).toHaveLength(40);
  expect(menu.rows[0]).toBe('Pick one');
});

test('promptState: empty, a dim placeholder or suggestion, typed text, or no prompt at all', async () => {
  expect(await state('idle')).toBe('empty');
  expect(await state('queued')).toBe('empty');      // "Press up to edit queued messages", dim
  expect(await state('plan-after')).toBe('empty');  // "commit this", a dim suggestion
  expect(await state('working')).toBe('empty');
  expect(await state('working-typed')).toBe('typed');
  expect(await state('model-typed')).toBe('typed');
  for (const s of ['bash', 'model', 'trust']) expect(await state(s)).toBe('none');
  // No box on screen; a box whose text is a numbered list.
  expect(promptState(view(['⏺ Done.', '', 'Esc to cancel']))).toBe('none');
  expect(promptState(view(['⏺ Done.', '', RULE, '❯ 1. Build the app', '  2. Run the tests', RULE, '  ⏸ manual mode on']))).toBe('typed');
  // Text typed on the box's second row only, under a titled rule.
  expect(promptState(view([`${'─'.repeat(100)} a-title ─`, '❯ ', '  second line', RULE]))).toBe('typed');
});

test('shellBox: whether the prompt box takes a command for the shell', () => {
  const box = (...rows: string[]) => shellBox(['❯ ! what is this?', '! ls', '  ⎿ a.txt', '', RULE, ...rows, RULE, '  ! for shell mode']);
  expect([box('! git status'), box('!'), box('! ls -la', '  echo done')]).toEqual([true, true, true]);
  expect([box('❯ '), box('❯ !important'), box('❯ one', '! two')]).toEqual([false, false, false]);
  // No box on screen: a command run before isn't it.
  expect(shellBox(['! ls', '  ⎿ a.txt', RULE, ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No'])).toBe(false);
  expect(shellBox([RULE, '! ls', '  ⎿ a.txt', RULE, '❯ ', RULE])).toBe(false);
  // What is typed there would run: for who writes to Claude it is no box.
  expect(promptState(view([RULE, '! ', RULE, '  ! for shell mode']))).toBe('none');
});

test('subject: a request\'s rows outside the dashed rules (its title, its path) and its question, never the diff or command between them', () => {
  expect(readDialog(txt('edit'), 'permission')!.subject).toEqual(['Edit file', 'hello.txt', 'Do you want to make this edit to hello.txt?']);
  expect(readDialog(txt('bash'), 'permission')!.subject).toEqual(['Bash command', 'Tip: auto mode handles these prompts for you — choose "switch to auto mode" below', 'Create empty file made-by-bash.txt', 'Do you want to proceed?']);
  // No dashed rules: only its question, wrapped over two rows.
  const lines = txt('edit').lines;
  const at = lines.findIndex((l) => l.includes('Do you want to make'));
  const plain = view([...lines.slice(0, at).filter((l) => !/╌/.test(l)), ' Do you want to make this edit to', ' hello.txt?', ...lines.slice(at + 1)]);
  expect(readDialog(plain, 'permission')!.subject).toEqual(['Do you want to make this edit to', 'hello.txt?']);
  expect(readDialog(txt('model'), null)!.subject).toEqual([]);
});

test('claudeWorking: Claude Code\'s "esc to interrupt" under its prompt box, with no dialog; nowhere else', async () => {
  expect(claudeWorking(await ans('working'))).toBe(true);
  expect(claudeWorking(await ans('queued'))).toBe(true);
  // Text typed in the prompt takes the hint's place; a turn over, a dialog or a menu has none.
  for (const s of ['working-typed', 'idle', 'plan-after', 'bash-after', 'bash', 'question', 'model', 'trust']) expect(claudeWorking(await ans(s)), s).toBe(false);
  // The words in a reply above the box, or under it but not as the hint's own part of its row.
  const working = txt('working').lines;
  expect(claudeWorking(view([...working.slice(0, 25), '⏺ Press esc to interrupt it.', ...working.slice(26, 39), '  ⏸ manual mode on']))).toBe(false);
  expect(claudeWorking(view([...working.slice(0, 39), '  ⏸ manual mode on · press esc to interrupt it']))).toBe(false);
  // Another mode's row, a status line below it.
  expect(claudeWorking(view([...working.slice(0, 39), '  ⏵⏵ accept edits on · esc to interrupt', '  main · Opus 5.5']))).toBe(true);
  // A numbered list at the bottom (a menu over the box) wins: Esc would close it.
  expect(claudeWorking(view([...working.slice(0, 40), '❯ 1. Yes', '  2. No']))).toBe(false);
});

test('chooseKeys: a digit, a field\'s digit and text, No amended through arrows and Tab; refusals in words', () => {
  const bash = readDialog(txt('bash'), 'permission')!;
  const question = readDialog(txt('question'), 'question')!;
  const several = readDialog(txt('several'), 'question')!;
  const planField = readDialog(txt('plan-field'), 'plan')!;
  expect(chooseKeys(bash, { n: 1, label: 'Yes' })).toEqual({ ok: true, keys: '1' });
  expect(chooseKeys(bash, { n: 4, label: 'No' })).toEqual({ ok: true, keys: '4' });
  expect(chooseKeys(bash, { n: 4, label: 'No', text: 'use pnpm' })).toEqual({ ok: true, keys: '\x1b[B\x1b[B\x1b[B\t', text: 'use pnpm' });
  expect(chooseKeys(question, { n: 4, label: 'Type something.', text: 'Mango' })).toEqual({ ok: true, keys: '4', text: 'Mango' });
  expect(chooseKeys(question, { n: 4, label: 'Type something.' })).toMatchObject({ ok: false, code: 'invalid', message: 'This option needs text.' });
  expect(chooseKeys(question, { n: 2, label: 'Green', text: 'x' })).toMatchObject({ ok: false, message: 'This option takes no text.' });
  expect(chooseKeys(question, { n: 2, label: 'Blue' })).toMatchObject({ ok: false, code: 'busy', message: 'The request changed' });
  expect(chooseKeys(several, { n: 1, label: '[ ] Cats' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
  expect(chooseKeys(planField, { n: 1, label: 'Yes, and use auto mode' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
  // No such option on this page; a menu; arrows up to an amend above the cursor; no cursor to start the arrows from.
  expect(chooseKeys(question, { n: 7, label: 'Purple' })).toMatchObject({ ok: false, code: 'invalid', message: 'Answer in the terminal' });
  expect(chooseKeys(readDialog(txt('model'), null)!, { n: 1, label: 'Default' })).toMatchObject({ ok: false, code: 'invalid', message: 'Answer in the terminal' });
  const noFirst: ScreenDialog = { ...bash, options: [{ n: 1, label: 'No', amend: true }, { n: 2, label: 'Yes' }], focused: 2 };
  expect(chooseKeys(noFirst, { n: 1, label: 'No', text: 'x' })).toEqual({ ok: true, keys: '\x1b[A\t', text: 'x' });
  expect(chooseKeys({ ...noFirst, focused: null }, { n: 1, label: 'No', text: 'x' })).toMatchObject({ ok: false, code: 'invalid', message: 'Answer in the terminal' });
});

test('promptHolds: the prompt box holds the text and nothing else, wrapped anywhere, its echoed paste markers no text', async () => {
  /** The idle screen's prompt box holding `rows` as typed. */
  const typed = (...rows: string[]) => edited('idle', { 37: `❯ ${rows[0]}` }, { before: 38, rows: rows.slice(1).map((r) => `  ${r}`) });
  expect(promptHolds(typed('fix the tests'), 'fix the tests')).toBe(true);
  // Wrapped inside a word or at a space; its lines on rows of their own; a tab drawn as spaces.
  expect(promptHolds(typed('fix the te', 'sts'), 'fix the tests')).toBe(true);
  expect(promptHolds(typed('fix the tests', 'then run them'), 'fix the tests\nthen run them')).toBe(true);
  expect(promptHolds(typed('fix    the tests'), 'fix\tthe tests')).toBe(true);
  // A bracketed paste's markers as a terminal echoing its input draws them, wrapped too.
  expect(promptHolds(typed('^[[200~fix the tests^[[201~'), 'fix the tests')).toBe(true);
  expect(promptHolds(typed('^[[200~fix the tests^[[2', '01~'), 'fix the tests')).toBe(true);
  // A slash command with Claude Code's list of commands above the box.
  expect(promptHolds(txt('model-typed'), '/model')).toBe(true);
  // Another text, the text and more before or after it, part of it, one line of two, nothing.
  expect(promptHolds(txt('working-typed'), 'fix the tests')).toBe(false);
  expect(promptHolds(typed('fix the tests and the build'), 'fix the tests')).toBe(false);
  expect(promptHolds(typed('lint, then fix the tests'), 'fix the tests')).toBe(false);
  expect(promptHolds(typed('fix the'), 'fix the tests')).toBe(false);
  expect(promptHolds(typed('fix the tests'), 'fix the tests\nthen run them')).toBe(false);
  expect(promptHolds(txt('idle'), 'fix the tests')).toBe(false);
  // Dim text is no text (the queued prompt's placeholder); no prompt box; a dialog at the bottom, the box above it.
  expect(promptHolds(await ans('queued'), 'Press up to edit queued messages')).toBe(false);
  expect(promptHolds(view(['⏺ fix the tests']), 'fix the tests')).toBe(false);
  expect(promptHolds(view([RULE, '❯ fix the tests', RULE, 'Do you want to proceed?', '❯ 1. Yes', '  2. No', '', 'Esc to cancel']), 'fix the tests')).toBe(false);
});

test('promptHolds: all the box shows must be the text, whatever it is drawn in, but for what is offered after a slash command', async () => {
  const GREY = '\x1b[38;2;168;168;168m', DIM = '\x1b[2m', END = '\x1b[0m';
  const box = (...rows: string[]) => screenView(['⏺ Done.', '', RULE, ...rows, RULE, '  ? for shortcuts'].join('\r\n'), { cols: 120, rows: 40 });
  // A draft drawn as hints are: the Enter would send it with the text typed after it.
  for (const style of [GREY, DIM, '\x1b[90m', '\x1b[38;5;245m']) {
    expect(promptHolds(await box(`❯ ${style}drop the table${END} and push`), 'and push')).toBe(false);
    expect(promptHolds(await box(`❯ and push${style} drop the table${END}`), 'and push')).toBe(false);
    expect(promptHolds(await box(`❯ ${style}drop the table${END}/compact`), '/compact')).toBe(false);
    // The very text, offered and not typed.
    expect(promptHolds(await box(`❯ ${style}and push${END}`), 'and push')).toBe(false);
    // Claude Code offers what may follow a command, wherever the command stands.
    for (const text of ['/compact', '/compact ', '/fix 12', 'then run /comp']) expect(promptHolds(await box(`❯ ${text}${style} act keep the plan${END}`), text), text).toBe(true);
    // Not a hint: typed after the command.
    expect(promptHolds(await box(`❯ /compact keep ${style}the plan${END}`), '/compact')).toBe(false);
  }
  // A path is no command.
  expect(promptHolds(await box(`❯ read src/app${DIM} now${END}`), 'read src/app')).toBe(false);
});

test('promptImages: the [Image #N] markers in Claude\'s prompt box, whatever their numbers, dim or not; none without a box', () => {
  const typed = (...rows: string[]) => edited('idle', { 37: `❯ ${rows[0]}` }, { before: 38, rows: rows.slice(1).map((r) => `  ${r}`) });
  expect(promptImages(txt('idle'))).toBe(0);
  expect(promptImages(typed('[Image #1]'))).toBe(1);
  expect(promptImages(typed('[Image #3][Image #4] What color is it?'))).toBe(2);
  // Wrapped across rows; text that only looks like one (no number, a word inside).
  expect(promptImages(typed('[Image #1][Ima', 'ge #2]'))).toBe(2);
  expect(promptImages(typed('[Image #] [Image one]'))).toBe(0);
  // Drawn dim, it still counts.
  const dim = typed('[Image #1]');
  expect(promptImages({ ...dim, undimmed: dim.undimmed.map((r) => r.replace('[Image #1]', ' '.repeat(10))) })).toBe(1);
  // No box, or a dialog at the bottom: none to count.
  expect(promptImages(view(['⏺ [Image #1]']))).toBeNull();
  expect(promptImages(view([RULE, '❯ [Image #1]', RULE, 'Do you want to proceed?', '❯ 1. Yes', '  2. No', '', 'Esc to cancel']))).toBeNull();
});

test('promptHolds: a command for the shell is there without its `!`, that the box has for its mark then', async () => {
  const DIM = '\x1b[2m', END = '\x1b[0m', typed = (row: string) => edited('idle', { 37: `❯ ${row}` });
  const box = (...rows: string[]) => screenView(['⏺ Done.', '', RULE, ...rows, RULE, '  ! for shell mode'].join('\r\n'), { cols: 120, rows: 40 });
  const shell = (first: string, ...more: string[]) => view(['⏺ Done.', RULE, `! ${first}`, ...more.map((r) => `  ${r}`), RULE, '  ! for shell mode']);
  expect(promptHolds(shell('echo hi'), '!echo hi')).toBe(true);
  expect(promptHolds(shell('sort < a.txt > b.txt'), '!sort < a.txt > b.txt')).toBe(true);
  expect(promptHolds(shell('echo a', 'echo b'), '!echo a\necho b')).toBe(true);
  expect(promptHolds(shell('[Pasted text #1 +3 lines]'), '!a\nb\nc\nd')).toBe(true);
  // Another one, words that read the same, and a box where it isn't yet.
  expect(promptHolds(shell('echo hi there'), '!echo hi')).toBe(false);
  expect(promptHolds(shell('[Pasted text #1 +3 lines]'), '!a\nb\nc')).toBe(false);
  expect(promptHolds(shell('echo hi'), 'echo hi')).toBe(false);
  expect(promptHolds(shell(''), '!echo hi')).toBe(false);
  expect(promptHolds(shell('[Image #1] ls'), '!ls', 1)).toBe(false);
  expect(promptHolds(shell('ls'), '!ls', 1)).toBe(false);
  expect(promptHolds(shell('ls'), 'als')).toBe(false);
  expect(promptHolds(await box(`! ls${DIM} -la${END}`), '!ls')).toBe(false);
  // Words that the box holds as they are, `!` included.
  expect(promptHolds(typed('!echo hi'), '!echo hi')).toBe(true);
  expect(promptHolds(view([RULE, '! ls', RULE, 'Do you want to proceed?', '❯ 1. Yes', '  2. No', '', 'Esc to cancel']), '!ls')).toBe(false);
});

test('promptHolds with images: the text after its markers, and exactly that many markers; the text check leaves them out', () => {
  const typed = (...rows: string[]) => edited('idle', { 37: `❯ ${rows[0]}` }, { before: 38, rows: rows.slice(1).map((r) => `  ${r}`) });
  // Pasted right after the marker (no space), or after the space the computer pasted first; two images.
  expect(promptHolds(typed('[Image #1]What color is it?'), ' What color is it?', 1)).toBe(true);
  expect(promptHolds(typed('[Image #1] What color is it?'), ' What color is it?', 1)).toBe(true);
  expect(promptHolds(typed('[Image #2][Image #3] Compare th', 'em.'), ' Compare them.', 2)).toBe(true);
  // Images alone: the markers and nothing else.
  expect(promptHolds(typed('[Image #1]'), '', 1)).toBe(true);
  expect(promptHolds(typed('[Image #1][Image #2]'), '', 2)).toBe(true);
  // One marker short or one too many, its path still drawn as text, text after it, nothing at all.
  expect(promptHolds(typed('[Image #1]'), '', 2)).toBe(false);
  expect(promptHolds(typed('[Image #1][Image #2]'), '', 1)).toBe(false);
  expect(promptHolds(typed('[Image #1] /tmp/atelier-clipboard/clipboard-2.png'), '', 2)).toBe(false);
  expect(promptHolds(typed('[Image #1] a draft'), '', 1)).toBe(false);
  expect(promptHolds(txt('idle'), '', 1)).toBe(false);
  expect(promptHolds(txt('idle'), '', 0)).toBe(false);
  // Without images, a marker in the prompt is more than the text: an Enter would send that image too.
  expect(promptHolds(typed('[Image #1]fix the tests'), 'fix the tests')).toBe(false);
  // A text that names a marker itself counts it.
  expect(promptHolds(typed('[Image #1] see [Image #1]'), ' see [Image #1]', 1)).toBe(true);
  // A text that is only a marker's characters, with no image: typed as text, it is that text (as before images).
  expect(promptHolds(typed('[Image #1]'), '[Image #1]')).toBe(true);
  expect(promptHolds(typed('[Image #1][Image #2]'), '[Image #1] [Image #2]')).toBe(true);
  // Folded after its marker, as a long paste is.
  expect(promptHolds(typed('[Image #1][Pasted text #2 +40 lines]'), ` ${Array.from({ length: 41 }, (_, i) => `Line ${i}`).join('\n')}`, 1)).toBe(true);
});

test('on Claude Code\'s own screens: an image\'s path pasted alone is one marker, the text pasted after it holds with it', async () => {
  const pasted = await ans('image-pasted');
  const text = await ans('image-text');
  expect(promptImages(pasted)).toBe(1);
  expect(promptImages(text)).toBe(1);
  // The marker is text in the box (an Enter would send it), drawn in plain text, not dim.
  expect(promptState(pasted)).toBe('typed');
  expect(promptHolds(pasted, '', 1)).toBe(true);
  expect(promptHolds(pasted, '', 2)).toBe(false);
  expect(promptHolds(pasted, '')).toBe(false);
  // The text as pasted after it (a space first), and only with its image.
  expect(promptHolds(text, ' What color is this image?', 1)).toBe(true);
  expect(promptHolds(text, '', 1)).toBe(false);
  expect(promptHolds(text, ' What color is this image?')).toBe(false);
  expect(promptHolds(text, ' What color is this?', 1)).toBe(false);
});

/** A recorded paste's text: `n` characters of one sentence again and again, a last space made a full stop. */
const sentences = (n: number) => {
  const s = 'The quick brown fox jumps over the lazy dog. '.repeat(Math.ceil(n / 45)).slice(0, n);
  return s.endsWith(' ') ? `${s.slice(0, -1)}.` : s;
};
/** Each recorded paste's screen, by fixture, and the text pasted there. */
const PASTED: Record<string, string> = {
  'paste-three-lines': ['Line one of the pasted text.', 'Line two of the pasted text.', 'Line three of the pasted text.'].join('\n'),
  'paste-four-lines': ['Line 1.', 'Line 2.', 'Line 3.', 'Line 4.'].join('\n'),
  'paste-forty-lines': Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the long pasted text.`).join('\n'),
  'paste-two-long-lines': [sentences(450), sentences(450)].join('\n'),
  'paste-three-long-lines': [sentences(300), sentences(300), sentences(300)].map((l) => `${l.trimEnd()}.`).join('\n'),
  'paste-line-500': sentences(500),
  'paste-line-800': sentences(800),
  'paste-line-801': sentences(801),
  'paste-line-1000': sentences(1000),
  'paste-line-2000': sentences(2000)
};

test('promptHolds on recorded pastes: each text as Claude Code draws it, inline or folded; one key typed after it, refused', async () => {
  for (const [name, text] of Object.entries(PASTED)) expect(promptHolds(await ans(name), text), name).toBe(true);
  // A key typed on the computer right after the paste, drawn inline or after the stand-in.
  expect(promptHolds(await ans('paste-three-lines-typed'), PASTED['paste-three-lines']!)).toBe(false);
  expect(promptHolds(await ans('paste-forty-lines-typed'), PASTED['paste-forty-lines']!)).toBe(false);
});

test('promptHolds: the stand-in only for a text Claude Code folds, with the count of its line breaks', async () => {
  // A text that is drawn inline (800 characters at most, 2 line breaks at most) is never a stand-in's.
  expect(promptHolds(await ans('paste-line-801'), PASTED['paste-line-800']!)).toBe(false);
  expect(promptHolds(await ans('paste-three-long-lines'), PASTED['paste-three-lines']!)).toBe(false);
  // Another count of line breaks, a count for a single line, none for a text of several.
  expect(promptHolds(await ans('paste-forty-lines'), PASTED['paste-four-lines']!)).toBe(false);
  expect(promptHolds(await ans('paste-four-lines'), PASTED['paste-line-2000']!)).toBe(false);
  expect(promptHolds(await ans('paste-line-2000'), PASTED['paste-forty-lines']!)).toBe(false);
  // The two folds a text may get, one by its length, one by its line breaks; the stand-in's number is any.
  const folded = (row: string) => edited('idle', { 37: `❯ ${row}` });
  expect(promptHolds(folded('[Pasted text #3 +1 lines]'), PASTED['paste-two-long-lines']!)).toBe(true);
  // From 2.1.339 on one break is a line.
  expect(promptHolds(folded('[Pasted text #1 +1 line]'), PASTED['paste-two-long-lines']!)).toBe(true);
  expect(promptHolds(folded('[Pasted text #1 +2 lines]'), PASTED['paste-two-long-lines']!)).toBe(false);
  expect(promptHolds(folded('lint [Pasted text #1 +3 lines]'), PASTED['paste-four-lines']!)).toBe(false);
  // A tab is four blanks in a paste, before it is measured.
  expect([796, 797].map((n) => promptHolds(folded('[Pasted text #1]'), `${'x'.repeat(n)}\t`))).toEqual([false, true]);
});

test('promptHolds: a long command, whose name is typed before the rest', async () => {
  const long = 'the cart\nand\nthe\ntotal', shows = (row: string, text: string, images = 0) => promptHolds(edited('idle', { 37: `❯ ${row}` }), text, images);
  expect([shows('/tidy [Pasted text #4 +3 lines]', `/tidy ${long}`), shows('/tidy [Pasted text #4 +3 lines]', `/tidy\n${long}`), shows('/tidy [Pasted text #4]', `/tidy ${'x'.repeat(801)}`)]).toEqual([true, true, true]);
  // Another command, words of another length, or anything beside it.
  expect([shows('/tid [Pasted text #4 +3 lines]', `/tidy ${long}`), shows('/tidy [Pasted text #4 +4 lines]', `/tidy ${long}`), shows('/tidy now [Pasted text #4 +3 lines]', `/tidy ${long}`), shows('/tidy [Pasted text #4 +3 lines] now', `/tidy ${long}`)]).toEqual([false, false, false, false]);
  // Words are only ever pasted in one piece.
  expect([shows('look [Pasted text #4 +3 lines]', `look ${long}`), shows('/usr/bin [Pasted text #4 +3 lines]', `/usr/bin ${long}`)]).toEqual([false, false]);
});

test('promptHolds: characters nobody sees, which the prompt leaves out, count for nothing', async () => {
  const typed = edited('idle', { 37: '❯ va bene' });
  expect(promptHolds(typed, '\ufeffva\u200b be\u00adne\u2060')).toBe(true);
  expect(promptHolds(typed, 'va\u200b ben')).toBe(false);
  expect(promptHolds(edited('idle', { 37: '❯ ' }), '\u200b')).toBe(false);
});

test('menuToClose: a menu; a permission, a plan or a question drawn before its hook is none; the trust dialog exits', () => {
  expect(menuToClose(txt('model'))).toBe('menu');
  const requests = ['bash', 'bash-second', 'bash-on-no', 'bash-amend', 'edit', 'plan', 'plan-field', 'question', 'question-fruit', 'questions-first', 'questions-review', 'several', 'several-review'];
  for (const s of requests) expect(menuToClose(txt(s))).toBeNull();
  for (const s of ['idle', 'working', 'working-typed', 'queued', 'model-typed']) expect(menuToClose(txt(s))).toBeNull();
  // Each of a request's own marks alone, in a list otherwise a menu's.
  const list = (o: { above?: string; hint?: string } = {}) =>
    view([RULE, 'Pick one', ...(o.above ? [o.above] : []), '❯ 1. A', '  2. B', '', o.hint ?? 'Enter to select · Esc to cancel']);
  expect(menuToClose(list())).toBe('menu');
  const marks = ['Do you want to proceed?', 'Do you want to make this edit to a.ts?', 'Would you like to proceed?', '☐ Color', '←  ☐ Season  ✔ Submit  →', 'Review your answers'];
  for (const above of marks) expect(menuToClose(list({ above }))).toBeNull();
  expect(menuToClose(list({ hint: 'Esc to cancel · Tab to amend' }))).toBeNull();
  expect(menuToClose(list({ hint: 'shift+tab to approve with this feedback' }))).toBeNull();
  // A permission longer than the rows a menu keeps (a long diff): its marks near the options still count.
  const long = edited('edit', {}, { before: 33, rows: Array.from({ length: 45 }, (_, i) => ` ${i + 3} +added line ${i}`) });
  expect(readDialog(long, null)!.rows).not.toContain('Do you want to make this edit to hello.txt?');
  expect(menuToClose(long)).toBeNull();
  // The trust dialog as this version draws it, numbered as others do, and another dialog Esc exits Claude Code from.
  expect(menuToClose(txt('trust'))).toBe('exits');
  const framed = (row: string) => `│ ${row.padEnd(56)} │`;
  const numbered = view([`╭${'─'.repeat(58)}╮`, framed('Do you trust the files in this folder?'), framed(''), framed('/work/app'), framed(''),
    framed('❯ 1. Yes, proceed'), framed('  2. No, exit'), framed(''), `╰${'─'.repeat(58)}╯`, '   Enter to confirm · Esc to exit']);
  expect(readDialog(numbered, null)).toMatchObject({ kind: 'menu', trust: false });
  expect(menuToClose(numbered)).toBe('exits');
  expect(menuToClose(view([RULE, 'WARNING: Claude Code running in Bypass Permissions mode', '❯ 1. No, exit', '  2. Yes, I accept', '', 'Enter to confirm · Esc to exit']))).toBe('exits');
});

/**
 * The screens of 2.1.358: its dialogs are drawn another way (its README says how). The terminal's size goes with the
 * name: a phone's for the narrow ones.
 */
const LATER = join(__dirname, '../../../tests/fixtures/claude-2.1.358/screens');
const later = (name: string, change: (line: string) => string = (l) => l) =>
  screenView(readFileSync(join(LATER, `${name}.ans`), 'utf8').split('\r\n').map(change).join('\r\n'),
    name.startsWith('short-') ? { cols: 44, rows: 16 } : name.startsWith('narrow-') ? { cols: 44, rows: 30 } : { cols: 120, rows: 40 });
/** What the recorded long question asks, its first option, and the answer and the feedback typed on the screens. */
const RETRY = 'Which way should an upload go on when the network drops in the middle of a big file, keeping in mind that the server only keeps a partial upload for one hour?';
const RESUME = 'Resume from the last chunk the server confirmed, asking it first which one that was (recommended)';
const OWN = 'Ask the server first, then resume from there; when it no longer has the upload, start again and tell the person why it took longer.';

test('later screens: a question of one page, its last option the field; the text typed there', async () => {
  const d = readDialog(await later('question'), 'question')!;
  expect(d).toMatchObject({ kind: 'question', rows: ['Ask · Color', 'What is your favorite color?'], focused: 1, inField: false, several: false, trust: false });
  expect(d.options).toEqual([{ n: 1, label: 'Red' }, { n: 2, label: 'Green' }, { n: 3, label: 'Blue' }, { n: 4, label: 'Type something else', field: true }]);
  expect(chooseKeys(d, { n: 2, label: 'Green' })).toEqual({ ok: true, keys: '2' });
  expect(chooseKeys(d, { n: 4, label: 'Type something else', text: 'Mango' })).toEqual({ ok: true, keys: '4', text: 'Mango' });
  expect(chooseKeys(d, { n: 4, label: 'Type something else' })).toMatchObject({ ok: false, code: 'invalid', message: 'This option needs text.' });
  // The cursor on the field: empty (its placeholder is dim), then holding the text. No digit goes there.
  const field = readDialog(await later('question-field'), 'question')!;
  expect(field).toMatchObject({ rows: ['Ask · Fruit', 'What is your favorite fruit?'], focused: 3, inField: true, fieldText: '' });
  expect(chooseKeys(field, { n: 1, label: 'Apple' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
  const typed = readDialog(await later('question-field-typed'), 'question')!;
  expect(typed).toMatchObject({ focused: 3, inField: true, fieldText: 'Mango' });
  expect(typed.options[2]).toEqual({ n: 3, label: 'Mango', field: true });
  expect(fieldHolds(typed, 3, 'Mango')).toBe(true);
  // The two versions in between write the same dialog with their hints in capitals.
  const capitals = await later('question-field-typed', (l) => l.replace('enter to submit', 'Enter to submit').replace('esc to cancel', 'Esc to cancel'));
  expect(capitals.lines.some((l) => l.includes('Enter to submit · ctrl+g to edit in Vim · Esc to cancel'))).toBe(true);
  expect(readDialog(capitals, 'question')).toEqual(typed);
});

test('later screens: several questions, a page each and a review page with two options and no field', async () => {
  const [a, b, r] = [readDialog(await later('questions-first'), 'question')!, readDialog(await later('questions-second'), 'question')!, readDialog(await later('questions-review'), 'question')!];
  expect(new Set([a.page, b.page, r.page]).size).toBe(3);
  expect(a.rows).toEqual(['Ask  Season   Drink   Submit', 'What is your favorite season?']);
  expect(b.rows).toEqual(['Ask  Season ✔   Drink   Submit', 'What is your favorite drink?']);
  expect(b.options).toEqual([{ n: 1, label: 'Tea' }, { n: 2, label: 'Coffee' }, { n: 3, label: 'Type something else', field: true }]);
  expect(r.rows).toEqual(['Ask  Season ✔   Drink ✔   Submit', 'Season:  Winter', 'Drink:   Tea']);
  expect(r.options).toEqual([{ n: 1, label: 'Submit answers' }, { n: 2, label: 'Cancel' }]);
  expect(r).toMatchObject({ focused: 1, inField: false });
  expect(chooseKeys(r, { n: 1, label: 'Submit answers' })).toEqual({ ok: true, keys: '1' });
});

test('later screens: several choices are answered in the terminal, on an option or on Submit', async () => {
  const d = readDialog(await later('several'), 'question')!;
  expect(d).toMatchObject({ several: true, focused: 1, inField: false });
  expect(d.options).toEqual([{ n: 1, label: '[ ] Cats' }, { n: 2, label: '[ ] Dogs' }, { n: 3, label: '[ ] Fish' }, { n: 4, label: '[ ] Type something else', field: true }]);
  expect(chooseKeys(d, { n: 1, label: '[ ] Cats' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
  const submit = readDialog(await later('several-submit'), 'question')!;
  expect(submit).toMatchObject({ several: true, focused: null });
  expect(chooseKeys(submit, { n: 1, label: '[✔] Cats' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
});

test('later screens: a permission\'s No takes feedback, its hint in lower case, a background agent\'s longer one too', async () => {
  const bash = readDialog(await later('bash'), 'permission')!;
  expect(bash.rows).toEqual(['Bash command', 'Create empty file made-by-bash.txt', 'touch made-by-bash.txt', 'Do you want to proceed?']);
  expect(bash.options[3]).toEqual({ n: 4, label: 'No', amend: true });
  expect(chooseKeys(bash, { n: 4, label: 'No', text: 'use pnpm' })).toEqual({ ok: true, keys: '\x1b[B\x1b[B\x1b[B\t', text: 'use pnpm' });
  expect(readDialog(await later('bash-on-no'), 'permission')).toMatchObject({ focused: 4, inField: false });
  expect(readDialog(await later('bash-amend'), 'permission')).toMatchObject({ focused: 4, inField: true, fieldText: '' });
  const typed = readDialog(await later('bash-amend-typed'), 'permission')!;
  expect(typed).toMatchObject({ focused: 4, inField: true, fieldText: 'do not create it, just say ok' });
  expect(fieldHolds(typed, 4, 'do not create it, just say ok')).toBe(true);
  // Feedback that ends like a key hint: the field's own hint tells it is one.
  const esc = readDialog(await later('bash-amend-typed', (l) => l.replace('do not create it, just say ok', 'cancel it (esc)')), 'permission')!;
  expect(esc).toMatchObject({ focused: 4, inField: true });
  expect(readDialog(await later('edit'), 'permission')!.options.at(-1)).toEqual({ n: 3, label: 'No', amend: true });
  // Its title has the place in the queue at the terminal's far edge: the gap between them is no text.
  const agent = readDialog(await later('agent'), 'permission')!;
  expect(agent.rows).toEqual(['Bash command · from the general-purpose agent  1 of 2', 'Create the first file', 'touch first-file && echo first', 'Do you want to proceed?']);
  expect(agent.options[3]).toEqual({ n: 4, label: 'No', amend: true });
});

test('later screens: feedback to a background agent\'s request is read in its field, whatever its hint adds', async () => {
  const typed = readDialog(await later('agent-amend-typed'), 'permission')!;
  // "cancel it (esc)" reads like an option with its key: the hint, with no "tab to amend", tells it is the field.
  expect(typed.options[3]).toEqual({ n: 4, label: 'No, cancel it (esc)' });
  expect(typed).toMatchObject({ focused: 4, inField: true, fieldText: 'cancel it (esc)' });
  expect(chooseKeys(typed, { n: 1, label: 'Yes' })).toMatchObject({ ok: false, message: 'Answer in the terminal' });
});

test('later screens: the plan and its feedback', async () => {
  const plan = readDialog(await later('plan'), 'plan')!;
  expect(plan).toMatchObject({ kind: 'plan', rows: ['Would you like to proceed?'], focused: 1, inField: false });
  expect(plan.options).toEqual([{ n: 1, label: 'Yes, and use auto mode' }, { n: 2, label: 'Yes, manually approve edits' }, { n: 3, label: 'Tell Claude what to change', field: true }]);
  expect(readDialog(await later('plan-field'), 'plan')).toMatchObject({ focused: 3, inField: true, fieldText: '' });
  expect(readDialog(await later('plan-field-typed'), 'plan')).toMatchObject({ focused: 3, inField: true, fieldText: 'Skip the verify step.' });
});

test('in Claude Code\'s other colour themes: a placeholder is no text whatever it is drawn in, and what is typed is read whole', async () => {
  // A light theme draws its placeholders in a grey, not dim; an ANSI one draws an option's own number dim.
  for (const theme of ['light', 'ansi']) {
    expect(readDialog(await later(`${theme}-question-field`), 'question'), theme).toMatchObject({ focused: 3, inField: true, fieldText: '' });
    const typed = readDialog(await later(`${theme}-question-field-typed`), 'question')!;
    expect(typed, theme).toMatchObject({ focused: 3, inField: true, fieldText: 'Mango' });
    expect(fieldHolds(typed, 3, 'Mango'), theme).toBe(true);
  }
  expect(readDialog(await later('light-bash-amend'), 'permission')).toMatchObject({ focused: 4, inField: true, fieldText: '' });
  expect(readDialog(await later('ansi-bash-amend-typed'), 'permission')).toMatchObject({ focused: 4, inField: true, fieldText: 'do not create it, just say ok' });
  // The prompt box: a placeholder while a message is queued, and a prompt Claude Code suggests.
  for (const name of ['light-queued', 'light-suggested']) expect(promptState(await later(name)), name).toBe('empty');
});

test('with colours off (NO_COLOR) a field\'s placeholder is known by its words', async () => {
  const plain = async (name: string, wait: 'question' | 'permission' | 'plan', change: (l: string) => string = (l) => l) =>
    readDialog(await later(name, (l) => change(l.replace(/\x1b\[[\d;]*m/g, ''))), wait)!;
  expect(await plain('question-field', 'question')).toMatchObject({ focused: 3, inField: true, fieldText: '' });
  expect(await plain('bash-amend', 'permission')).toMatchObject({ focused: 4, inField: true, fieldText: '' });
  expect(await plain('plan-field', 'plan')).toMatchObject({ focused: 3, inField: true, fieldText: '' });
  // A narrow terminal cuts it short; another text cut the same way is one typed there.
  expect(await plain('bash-amend', 'permission', (l) => l.replace('what to do differently', 'what to do differ…'))).toMatchObject({ focused: 4, inField: true, fieldText: '' });
  expect(await plain('bash-amend', 'permission', (l) => l.replace('what to do differently', 'what to skip…'))).toMatchObject({ inField: true, fieldText: 'and tell Claude what to skip…' });
  expect(await plain('question-field-typed', 'question')).toMatchObject({ focused: 3, inField: true, fieldText: 'Mango' });
  expect(await plain('question-odd-typed', 'question')).toMatchObject({ inField: true, fieldText: (readDialog(await later('question-odd-typed'), 'question')!).fieldText });
  expect(await plain('bash-amend-typed', 'permission')).toMatchObject({ focused: 4, inField: true, fieldText: 'do not create it, just say ok' });
});

test('a slash command typed in the prompt: the arguments Claude Code offers after it are no text', async () => {
  const view = await later('command-hint');
  expect(view.lines.some((l) => l.includes('/compact  <optional custom summarization instructions>'))).toBe(true);
  expect(promptState(view)).toBe('typed');
  expect(promptHolds(view, '/compact ')).toBe(true);
  expect(promptHolds(view, '/compact keep the plan')).toBe(false);
});

test('a long question reads the same at any width: whole, without its bar, each label apart from its description', async () => {
  const wide = readDialog(await later('question-long'), 'question')!;
  expect(wide.rows).toEqual(['Ask  Retry   Formats   Submit', RETRY]);
  expect(wide.options).toEqual([{ n: 1, label: RESUME }, { n: 2, label: 'Start again' }, { n: 3, label: 'Type something else', field: true }]);
  const narrow = readDialog(await later('narrow-question'), 'question')!;
  expect(narrow.rows).toEqual(wide.rows);
  expect(narrow.options).toEqual(wide.options);
  expect(narrow.page).toBe(wide.page);
  // An answer of its own on two rows, or on four with a hint that takes two more: in the field, whole.
  for (const name of ['question-long-typed', 'narrow-question-typed']) {
    const typed = readDialog(await later(name), 'question')!;
    expect(typed, name).toMatchObject({ rows: wide.rows, focused: 3, inField: true, fieldText: OWN });
    expect(fieldHolds(typed, 3, OWN), name).toBe(true);
    expect(typed.options.slice(0, 2), name).toEqual(wide.options.slice(0, 2));
  }
});

test('the review page reads the same at any width: each answer whole beside its name, words left in its field on a row of their own', async () => {
  const wide = readDialog(await later('question-long-review'), 'question')!;
  expect(wide.rows).toEqual(['Ask  Retry ✔   Formats ✔   Submit', `Retry:    ${RESUME}`, `Note: ${OWN}`, 'Formats:  PNG, WebP']);
  expect(wide.options).toEqual([{ n: 1, label: 'Submit answers' }, { n: 2, label: 'Cancel' }]);
  const narrow = readDialog(await later('narrow-question-review'), 'question')!;
  expect(narrow.rows).toEqual(wide.rows);
  expect(narrow.options).toEqual(wide.options);
  expect(narrow.page).toBe(wide.page);
  // An answer that fills its row: the next answer's name, at the left of it, starts another one.
  const full = await later('questions-review', (l) => l.replace('Winter', 'w'.repeat(107)));
  expect(readDialog(full, 'question')!.rows.slice(1)).toEqual([`Season:  ${'w'.repeat(107)}`, 'Drink:   Tea']);
});

test('before 2.1.339 too, a question on several rows is one line, and its next line another', () => {
  const at40 = (...own: string[]) => {
    const lines = txt('question').lines.flatMap((l) => (l === 'What is your favorite color?' ? own : [l]));
    return readDialog({ ...view(lines), cols: 40 }, 'question')!.rows;
  };
  expect(at40('Which color would you like the icons in', 'the Dock to have, and why?')).toEqual(['☐ Color', 'Which color would you like the icons in the Dock to have, and why?']);
  expect(at40('Which color would you pick for icons?', 'It shows in the Dock.')).toEqual(['☐ Color', 'Which color would you pick for icons?', 'It shows in the Dock.']);
  // Wider than the terminal: not drawn again since it got narrower, so whole already.
  expect(at40('Which color would you like the icons in the Dock to have?', 'It shows there.')).toEqual(['☐ Color', 'Which color would you like the icons in the Dock to have?', 'It shows there.']);
});

test('a row after a full one has a column less, for the space that did not fit: a word that would just fit there is on the next', () => {
  const rows = ['abc efgh ijkl mnop qrst uvwx yzab cdef', 'Abc Efgh Ijkl Mnop Qrst Uvwx Yzab', 'Cdef Abc Efgh Ijkl Mnop Qrst Uvwx Yzab', 'Cdef tail here?'];
  const d = readDialog({ ...view([RULE, '  Ask · Rows', '', ...rows.map((r) => `  │ ${r}`), '', '  ❯ 1. One', '    2. Two', '    3. Type something else', '', '  enter to select · esc to cancel']), cols: 44 }, 'question')!;
  expect(d.rows).toEqual(['Ask · Rows', rows.join(' ')]);
});

test('before 2.1.339 the review page in a narrow terminal: each question, barred, apart from its answer', () => {
  const page = ['←  ☒ Retry  ☒ Formats  ✔ Submit  →', '', 'Review your answers', '', ' │ ● Which way should an upload go on when', ' │   the network drops in the middle of it?',
    '   → Resume from the last chunk the server ', '   confirmed, asking it first which one that', '   was (recommended)', ' ● Which formats should it accept?', '   → PNG, WebP', '', '❯ 1. Submit answers', '  2. Cancel'];
  expect(readDialog({ ...view([RULE, ...page]), cols: 44 }, 'question')!.rows).toEqual([
    '←  ☒ Retry  ☒ Formats  ✔ Submit  →', 'Review your answers', '● Which way should an upload go on when the network drops in the middle of it?',
    '→ Resume from the last chunk the server confirmed, asking it first which one that was (recommended)', '● Which formats should it accept?', '→ PNG, WebP']);
});

test('an option Claude names like the review page\'s own is one of a question: its last option is still the field', () => {
  const d = readDialog(view([RULE, '  Ask · Next', '', '  Send them?', '', '  ❯ 1. Submit answers', '    2. Wait', '    3. Type something else', '', '  enter to select · esc to cancel']), 'question')!;
  expect(d.options).toEqual([{ n: 1, label: 'Submit answers' }, { n: 2, label: 'Wait' }, { n: 3, label: 'Type something else', field: true }]);
});

test('an address longer than a row reads whole: only the rows Claude Code cut inside a word join with no space', async () => {
  const url = 'https://example.com/docs/guides/uploads/retry/resume-from-the-last-chunk/how-the-server-keeps-it';
  const d = readDialog(await later('narrow-question-words'), 'question')!;
  // "when" ends its row at the very edge, as a cut word does: the word after it is short, so it is another one.
  expect(d.rows).toEqual(['Ask · Source', `Which ways should an upload go on when the network drops, and shall I read ${url} first or guess?`]);
  expect(d.options.map((o) => o.label)).toEqual([`Read ${url} first`, 'Guess', 'Type something else']);
});

test('what a question asks: its rows without the head, all of them when it has none', () => {
  expect(askedOf(['Ask · Color', 'Which one?'])).toEqual(['Which one?']);
  expect(askedOf(['←  ☐ Season  ✔ Submit  →', 'Which one?'])).toEqual(['Which one?']);
  expect(askedOf(['Ask the server first?', '☐ is a box'])).toEqual(['Ask the server first?', '☐ is a box']);
  expect(askedOf([])).toEqual([]);
});

test('the tabs of four questions on two rows read as one: the page is the same as in a wide terminal', async () => {
  const d = readDialog(await later('narrow-questions-four'), 'question')!;
  expect(d.rows).toEqual(['Ask  Retry policy ✔   File formats ✔   Naming rules ✔   UI languages   Submit', 'What about the ui languages?']);
  expect(d.options.map((o) => o.label)).toEqual(['One', 'Two', 'Type something else']);
});

test('a question worded like Claude Code\'s own rows: its list, its numbers and its hints stay text', async () => {
  const d = readDialog(await later('question-odd'), 'question')!;
  expect(d.rows).toEqual(['Ask · Next step', 'Before I go on, three things:', '1. the build is green', '2. the tests are not', 'What first?']);
  expect(d.options).toEqual([{ n: 1, label: 'Fix the tests' }, { n: 2, label: '2. Release as it is' }, { n: 3, label: 'Do you want to stop?' }, { n: 4, label: 'Type something else', field: true }]);
  expect(d).toMatchObject({ focused: 1, inField: false });
  const typed = readDialog(await later('question-odd-typed'), 'question')!;
  expect(typed).toMatchObject({ focused: 4, inField: true, fieldText: '1. nothing yet' });
  expect(typed.rows).toEqual(d.rows);
});

test('a list of checkboxes in a narrow terminal: the button right under it is no part of the last label', async () => {
  const d = readDialog(await later('narrow-several'), 'question')!;
  expect(d.rows).toEqual(['Ask  Retry ✔   Formats   Submit', 'Which formats should it accept?']);
  expect(d.options.map((o) => o.label)).toEqual(['[ ] PNG', '[ ] JPEG', '[ ] Type something else']);
  // Under no checkbox, the same word ends a label that wraps.
  const plain = view([RULE, '  Ask · Next', '', '  How?', '', '  ❯ 1. Fill the form once more, then press', '       Submit', '    2. Wait', '    3. Type something else', '', '  enter to select · esc to cancel']);
  expect(readDialog({ ...plain, cols: 44 }, 'question')!.options.map((o) => o.label)).toEqual(['Fill the form once more, then press Submit', 'Wait', 'Type something else']);
});

test('a dialog\'s hint on two rows in a very narrow terminal is read whole, and no part of the last label', () => {
  const d = readDialog({ ...view([RULE, ' Bash command', '', '   touch a.txt', '', ' Do you want to', ' proceed?', ' ❯ 1. Yes', '   2. No', '', ' tab to amend · esc to', ' cancel']), cols: 24 }, 'permission')!;
  expect(d.options).toEqual([{ n: 1, label: 'Yes' }, { n: 2, label: 'No', amend: true }]);
  // The plan's question too.
  const plan = readDialog({ ...view([RULE, ' Would you like to', ' proceed?', ' ❯ 1. Yes', '   2. No', '', ' esc to cancel']), cols: 24 }, 'plan')!;
  expect(plan).toMatchObject({ kind: 'plan', rows: ['Would you like to', 'proceed?'] });
});

test('labels that all wrap end where the colour changes, however far their rows reach', async () => {
  const GREY = '\x1b[38;2;168;168;168m', END = '\x1b[0m';
  const option = (n: number, mark: string, label: string[], about: string[]) =>
    [`  ${mark} ${GREY}${n}. ${END}${label[0]}`, ...label.slice(1).map((l) => `       ${l}`), ...about.map((l) => `       ${GREY}${l}${END}`)];
  const rows = [
    '─'.repeat(44), '  Ask · Retry', '', '  How?',
    ...option(1, '❯', ['Resume from the last chunk, asking', 'first'], ['Keeps the position in a small file', 'next to it.']),
    ...option(2, ' ', ['Start', 'https://example.com/a/very/long/one'], ['Nothing to remember, nothing to', 'keep.']),
    '    3. Type something else', '', '  enter to select · esc to cancel'
  ];
  const d = readDialog(await screenView(rows.join('\r\n'), { cols: 44, rows: 30 }), 'question')!;
  expect(d.options.map((o) => o.label)).toEqual(['Resume from the last chunk, asking first', 'Start https://example.com/a/very/long/one', 'Type something else']);
});

test('without colours to tell a description, a label goes on only from a row that reached near the edge', async () => {
  // As with NO_COLOR: every character in the terminal's own colour.
  // eslint-disable-next-line no-control-regex
  const plain = (l: string) => l.replace(/\x1b\[[\d;]*m/g, '');
  for (const name of ['question', 'questions-second', 'question-odd']) {
    const labels = async (change?: (l: string) => string) => readDialog(await later(name, change), 'question')!.options.map((o) => o.label);
    expect(await labels(plain), name).toEqual(await labels());
    // A blank row has no colour: it tells nothing either.
    expect(await labels((l) => (/\b2\. /.test(plain(l)) ? `\r\n${plain(l)}` : plain(l))), name).toEqual(await labels());
  }
});

test('a `|` that ends a row is text: a command cut there, a message and an answer that hold one; a frame\'s right side only with its left one', () => {
  const bash = readDialog(view([RULE, ' Bash command', '', '   grep error app.log |', '   sort | uniq -c', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' tab to amend · esc to cancel']), 'permission')!;
  expect(bash.rows).toEqual(['Bash command', 'grep error app.log |', 'sort | uniq -c', 'Do you want to proceed?']);
  const field = readDialog(view([RULE, '  Ask · Next', '', '  How?', '', '    1. Wait', '  ❯ 2. grep error app.log |', '       sort | uniq -c |', '', '  enter to submit · ctrl+g to edit in Vim · esc to cancel']), 'question')!;
  expect(field).toMatchObject({ focused: 2, fieldText: 'grep error app.log | sort | uniq -c |' });
  const table = readDialog(view([RULE, '  Ask · Next', '', '  │ Which row?', '  │ | a | b |', '', '    1. Wait', '  ❯ 2. | 1 | 2 |', '', '  enter to submit · ctrl+g to edit in Vim · esc to cancel']), 'question')!;
  expect(table).toMatchObject({ rows: ['Ask · Next', 'Which row?', '| a | b |'], fieldText: '| 1 | 2 |' });
  const box = (...rows: string[]) => view(['⏺ Done.', '', RULE, ...rows, RULE, '  ? for shortcuts']);
  expect(promptHolds(box('❯ | a | b |', '  | 1 | 2 |'), '| a | b |\n| 1 | 2 |')).toBe(true);
  expect(promptHolds(box('❯ | a | b |', '  | 1 | 2 |'), '| a | b |\n| 1 | 2')).toBe(false);
  // A box drawn with sides, as older versions did.
  expect(promptHolds(box('│ ❯ grep error app.log |      │', '│   sort                      │'), 'grep error app.log | sort')).toBe(true);
  expect(promptState(box('│ ❯                           │'))).toBe('empty');
});

test('a question\'s own lines stay apart, and one too long for a row is on as many as it takes', () => {
  const ask = (...rows: string[]) => readDialog(view([RULE, '  Ask · Next', '', ...rows.map((r) => `  │ ${r}`), '', '  ❯ 1. A', '    2. B', '    3. Type something else', '', '  enter to select · esc to cancel']), 'question')!.rows;
  // A line that ends with room for the next word is a line of its own; a blank one is nothing.
  expect(ask('Before I go on:', '', '1. the build is green', '2. the tests are not', '', 'What first?')).toEqual(['Ask · Next', 'Before I go on:', '1. the build is green', '2. the tests are not', 'What first?']);
  // Words up to the edge, the next one below: one line. A word longer than a row is cut anywhere.
  const words = `${'word '.repeat(22)}wide`;
  expect(ask(words, 'and more')).toEqual(['Ask · Next', `${words} and more`]);
  expect(ask(words, '', 'and more')).toEqual(['Ask · Next', words, 'and more']);
  expect(ask('x'.repeat(114), 'xx yy')).toEqual(['Ask · Next', `${'x'.repeat(116)} yy`]);
  // Past what a row may hold it goes on in another one: nothing of the question is lost.
  const rows = ask(...Array.from({ length: 5 }, () => words), 'the end?');
  expect(rows.length).toBeGreaterThan(2);
  for (const r of rows) expect(r.length).toBeLessThanOrEqual(MAX_ROW);
  expect(rows.slice(1).join(' ')).toBe(`${Array.from({ length: 5 }, () => words).join(' ')} the end?`);
});

test('in a phone\'s narrow terminal: labels joined across rows, feedback on four rows, the plan\'s hint on two', async () => {
  const project = '/work/hello/nested/nested/nested/nested/nested---/project';
  const labels = ['Yes', `Yes, and always allow access to ${project} from this project`, 'Yes, and switch to auto mode · auto mode handles these prompts for you'];
  const bash = readDialog(await later('narrow-bash'), 'permission')!;
  expect(bash.options.map((o) => o.label)).toEqual([...labels, 'No']);
  expect(bash.options[3]).toEqual({ n: 4, label: 'No', amend: true });
  const typed = readDialog(await later('narrow-bash-typed'), 'permission')!;
  expect(typed).toMatchObject({ focused: 4, inField: true, fieldText: OWN });
  expect(typed.options.map((o) => o.label)).toEqual([...labels, `No, ${OWN}`]);
  // The agent's name stands beside the title, each wrapped in a column of its own.
  const agent = readDialog(await later('narrow-agent'), 'permission')!;
  expect(agent.rows).toEqual(['Bash command · from the general-purpose agent', 'Create the first file', 'touch first-file && echo first', 'Do you want to proceed?']);
  expect(agent.subject).toEqual(['Bash command · from the general-purpose agent', 'Create the first file', 'Do you want to proceed?']);
  expect(agent.options[3]).toEqual({ n: 4, label: 'No', amend: true });
  // Taller than the terminal: the row that says so under its options is no part of the last one.
  expect(readDialog(await later('short-bash'), 'permission')!.options[3]).toEqual({ n: 4, label: 'No', amend: true });
  const plan = readDialog(await later('narrow-plan'), 'plan')!;
  expect(plan.options).toEqual([{ n: 1, label: 'Yes, and use auto mode' }, { n: 2, label: 'Yes, manually approve edits' }, { n: 3, label: 'Tell Claude what to change', field: true }]);
  const feedback = readDialog(await later('narrow-plan-typed'), 'plan')!;
  expect(feedback).toMatchObject({ focused: 3, inField: true, fieldText: OWN });
  expect(feedback.options[2]).toEqual({ n: 3, label: OWN, field: true });
});

test('later screens: with no wait each dialog is a menu; Esc closes only one that asks nothing and exits nothing', async () => {
  expect(readDialog(await later('trust'), null)).toMatchObject({ kind: 'menu', trust: true });
  expect(menuToClose(await later('trust'))).toBe('exits');
  expect(readDialog(await later('model'), null)).toMatchObject({ kind: 'menu', trust: false });
  expect(menuToClose(await later('model'))).toBe('menu');
  const requests = ['bash', 'bash-on-no', 'bash-amend', 'edit', 'plan', 'plan-field', 'question', 'question-fruit', 'question-field', 'question-field-typed', 'questions-first',
    'questions-second', 'questions-review', 'several', 'several-submit', 'agent', 'question-long', 'question-long-review', 'narrow-question', 'narrow-plan', 'narrow-agent'];
  for (const s of requests) {
    expect(readDialog(await later(s), null), s).toMatchObject({ kind: 'menu' });
    expect(menuToClose(await later(s)), s).toBeNull();
  }
});

test('a question taller than the terminal, its head cut: not read as one, and never a menu Esc may close', async () => {
  for (const [name, from] of [['narrow-question', 'keeping in mind that'], ['narrow-question-review', 'start again and tell the'], ['question', 'What is your favorite color?']] as const) {
    const v = await later(name);
    const lines = v.lines.slice(v.lines.findIndex((l) => l.includes(from)));
    const cut = { ...v, lines, undimmed: lines, inks: undefined };
    expect(readDialog(cut, 'question'), name).toBeNull();
    expect(readDialog(cut, null), name).toMatchObject({ kind: 'menu' });
    expect(menuToClose(cut), name).toBeNull();
  }
  // Cut right above its options, with words typed in its field: neither its question nor its placeholder shows.
  for (const name of ['narrow-question-typed', 'question-field-typed', 'question-long-typed', 'question-odd-typed', 'bash-amend', 'bash-amend-typed', 'narrow-bash-typed', 'agent-amend-typed', 'plan-field-typed', 'narrow-plan-typed', 'bash', 'edit', 'questions-review']) {
    const v = await later(name);
    const lines = v.lines.slice(v.lines.findLastIndex((l) => /^\s*❯?\s*1\. /.test(l)));
    const cut = { ...v, lines, undimmed: lines, inks: undefined };
    expect(readDialog(cut, null), name).toMatchObject({ kind: 'menu' });
    expect(menuToClose(cut), name).toBeNull();
  }
  // The one before 2.1.339 too.
  const old = txt('question').lines;
  expect(menuToClose(view(old.slice(old.findIndex((l) => l.startsWith('What is your favorite color?')))))).toBeNull();
});

test('a message that starts like the prompt\'s own mark is read whole, the mark drawn as a hint or not', async () => {
  // While Claude works the mark is grey; at rest it has the colour of the text.
  for (const name of ['working-typed', 'light-suggested']) {
    const quote = await later(name, (l) => l.replace('and then stop', '> and then stop').replace(/\x1b\[38;2;95;95;95m(now add the second file too)/, '\x1b[0m> $1'));
    const text = name === 'working-typed' ? '> and then stop' : '> now add the second file too';
    expect(promptState(quote), name).toBe('typed');
    expect(promptHolds(quote, text), name).toBe(true);
    expect(promptHolds(quote, text.slice(2)), name).toBe(false);
  }
});

test('later screens: Claude\'s prompt box, its text and "esc to interrupt" read as before', async () => {
  const states = { idle: 'empty', working: 'empty', queued: 'empty', 'working-typed': 'typed', 'model-typed': 'typed', trust: 'none', question: 'none', several: 'none', bash: 'none', model: 'none' };
  for (const [name, is] of Object.entries(states)) expect(promptState(await later(name)), name).toBe(is);
  for (const name of ['working', 'queued']) expect(claudeWorking(await later(name)), name).toBe(true);
  for (const name of ['idle', 'working-typed', 'question', 'trust']) expect(claudeWorking(await later(name)), name).toBe(false);
  for (const name of ['idle', 'working', 'queued', 'working-typed', 'model-typed']) for (const wait of [null, 'permission', 'plan', 'question'] as const) expect(readDialog(await later(name), wait), name).toBeNull();
});

test('a wait for a question reads only a question: another agent\'s permission in front, or a row that merely starts with "Ask"', async () => {
  for (const s of ['bash', 'agent', 'plan', 'model', 'trust']) expect(readDialog(await later(s), 'question'), s).toBeNull();
  const list = (...rows: string[]) => view([RULE, ...rows, '❯ 1. Yes', '  2. No', '', 'enter to select · esc to cancel']);
  expect(readDialog(list('Asks for more', 'Go on?'), 'question')).toBeNull();
  expect(readDialog(list('Ask the server first', 'Go on?'), 'question')).toBeNull();
  // Its head is its first row: the same words further down are what another dialog shows.
  expect(readDialog(list('Bash command', 'Ask · Color', 'Do you want to proceed?'), 'question')).toBeNull();
  expect(readDialog(list('Ask · Color', 'Which one?'), 'question')).not.toBeNull();
});

test('a number that starts a row of a description is no option: the options are the ones at the left of it', () => {
  const rows = (own: string[]) => view([RULE, '  Ask · Order', '', '  What first?', '  ❯ 1. The tests', ...own, '    2. The build', '       Then the release.', '    3. Type something else', '', '  enter to select · esc to cancel']);
  const plain = readDialog(rows(['       First the parser, then the reader.']), 'question')!;
  expect(plain.options.map((o) => o.n)).toEqual([1, 2, 3]);
  for (const own of [['       1. the parser'], ['       In this order:', '       1. the parser', '       2. the reader']]) {
    const d = readDialog(rows(own), 'question')!;
    expect(d.options).toEqual(plain.options);
    expect(d).toMatchObject({ focused: 1, inField: false });
  }
});

test('a list that carries a mark of its own in the dialog\'s texts is never taken for the options', () => {
  const HINT = '  enter to select · esc to cancel';
  const ask = (...rows: string[]) => readDialog(view([RULE, '  Ask · Next', '', ...rows, '', HINT]), 'question');
  const QUOTE = ['       > 1. Keep it', '       > 2. Ask later'];
  // In a description, below the options\' own cursor: which of the two is the dialog\'s can\'t be told.
  expect(ask('  What now?', '  ❯ 1. Delete the branch', ...QUOTE, '    2. Keep the branch', '       Nothing changes.', '    3. Type something else')).toBeNull();
  expect(ask('  What now?', '    1. Delete the branch', '    2. Keep the branch', '  ❯ 3. Something else', ...QUOTE)).toBeNull();
  // In a permission\'s label.
  const bash = (...own: string[]) => readDialog(view([RULE, ' Bash command', ' Make a file', ' touch x', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. Yes, and always allow access to', ...own, '      from this project', '   3. No', '', ' tab to amend · esc to cancel']), 'permission');
  expect(bash('      > 1. No', '      > 2. Yes')).toBeNull();
  expect(bash('      1. No', '      2. Yes')!.options.map((o) => o.label)).toEqual(['Yes', 'Yes, and always allow access to 1. No 2. Yes from this project', 'No']);
  // In the question, right above the options and further in: these are the ones the cursor is on, below it.
  const above = ask('  As you said:', '     > 1. Keep it', '     > 2. Ask later', '  ❯ 1. Go on', '    2. Stop', '    3. Type something else')!;
  expect(above).toMatchObject({ focused: 1, options: [{ n: 1, label: 'Go on' }, { n: 2, label: 'Stop' }, { n: 3, label: 'Type something else', field: true }] });
  // Further out than the options, it may be what they stand in.
  expect(ask('> 1. Keep it', '> 2. Ask later', '  ❯ 1. Go on', '    2. Stop', '    3. Type something else')).toBeNull();
  // The only mark seen is in the text of an option, or of the question.
  expect(ask('  What now?', '    1. Delete the branch', ...QUOTE, '    2. Keep the branch', '    3. Type something else')).toBeNull();
  expect(ask('  As you said:', '     > 1. Keep it', '     > 2. Ask later', '    1. Go on', '    2. Stop', '    3. Type something else')).toBeNull();
  // The cursor on the button under a list of checkboxes: a marked list in the question, or in a description, is not it.
  const boxes = ['    1. [ ] Cats', '    2. [ ] Dogs', '    3. [ ] Type something else'];
  expect(ask('  Which?', ...QUOTE, ...boxes, '  ❯    Submit')).toBeNull();
  expect(ask('> 1. Keep it', ...boxes, '  ❯    Submit')).toBeNull();
  expect(ask('  Which?', ...boxes, ...QUOTE, '  ❯    Submit')).toBeNull();
  // One with no mark: the checkboxes are the options.
  const plain = ask('  Which?', ...boxes, '       1. Keep it', '       2. Ask later', '  ❯    Submit')!;
  expect(plain).toMatchObject({ several: true, focused: null });
  expect(plain.options.map((o) => o.label).slice(0, 2)).toEqual(['[ ] Cats', '[ ] Dogs']);
});
