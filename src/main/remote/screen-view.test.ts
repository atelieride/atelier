import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Terminal as Headless } from '@xterm/headless';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { afterEach, expect, test } from 'vitest';
import { snapshotOf } from '../../daemon/snapshot-modes';
import { dialogAtBottom, screenLines, screenView } from './prompt';

afterEach(resetPlatformForTests);

const SCREENS = join(__dirname, '../../../tests/fixtures/claude-2.1.332/screens');
const ans = (name: string) => readFileSync(join(SCREENS, `${name}.ans`), 'utf8');
const SIZE = { cols: 120, rows: 40 };

test('screenView: the rows as screenLines reads them, and which of their text is a hint', async () => {
  const queued = await screenView(ans('queued'), SIZE);
  // The prompt box's row (the last one starting with the cursor mark; an earlier one is the queued prompt).
  const at = queued.lines.map((l, i) => (l.startsWith('❯') ? i : -1)).filter((i) => i >= 0).at(-1)!;
  expect(queued.lines[at]).toBe('❯ Press up to edit queued messages');
  // While Claude works the mark is as grey as its placeholder.
  expect(queued.undimmed[at]).toBe('');
  expect(queued.cols).toBe(120);
  const expected = readFileSync(join(SCREENS, 'queued.txt'), 'utf8').split('\n');
  const trim = (rows: string[]) => { const r = [...rows]; while (r.length && !r.at(-1)) r.pop(); return r; };
  expect(trim(queued.lines)).toEqual(trim(expected));

  const typed = await screenView(ans('working-typed'), SIZE);
  const row = typed.lines.findLastIndex((l) => l.startsWith('❯'));
  expect(typed.undimmed[row]).toContain('What is 3+4? One word.');
  expect((await screenView('x', null)).cols).toBe(120);
});

test('screenView: the cursor drawn over dim text is dim as the text is; over text that isn\'t, it leaves it as it is', async () => {
  const LATER = join(__dirname, '../../../tests/fixtures/claude-2.1.358/screens');
  const later = (name: string) => screenView(readFileSync(join(LATER, `${name}.ans`), 'utf8'), SIZE);
  // Claude Code draws its cursor as an inverse cell: over a placeholder, its first letter, which is not dim itself.
  const queued = await later('queued');
  const at = queued.lines.findLastIndex((l) => l.startsWith('❯'));
  expect(queued.lines[at]).toBe('❯\u00a0Press up to edit queued messages');
  expect(queued.undimmed[at]).toBe('');
  const field = await later('question-field');
  const row = field.lines.findIndex((l) => l.includes('3. Type something else'));
  // An option's number is grey too.
  expect(field.undimmed[row]).toBe('  ❯');
  // A placeholder that starts with a word of one letter, its spaces skipped by the program (cells never written).
  const { undimmed } = await screenView('❯ \x1b[7mA\x1b[0m\x1b[1C\x1b[2msuggestion\x1b[0m\r\n\x1b[7m確\x1b[27;2m認\x1b[0m', SIZE);
  expect(undimmed.slice(0, 2)).toEqual(['❯', '']);
  // Typed text, the cursor on it or after it, and a tab or a button drawn inverse beside dim text.
  const typed = await screenView('❯ \x1b[7mM\x1b[0mango\r\n❯ Mango\x1b[7m \x1b[0m\r\n❯ x\x1b[7m \x1b[27;2mor this\x1b[0m\r\n\x1b[7mSubmit\x1b[27;2m hint\x1b[0m\r\n\x1b[7mM\x1b[0m', SIZE);
  expect(typed.undimmed.slice(0, 5)).toEqual(['❯ Mango', '❯ Mango', '❯ x', 'Submit', 'M']);
  // One character typed, the cursor on it and a hint further on: it is no letter of that hint's.
  const far = await screenView('❯ \x1b[7my\x1b[0m   \x1b[2mor this\x1b[0m\r\n\x1b[2m│\x1b[0m ❯ \x1b[7my\x1b[0m    \x1b[2m│\x1b[0m', SIZE);
  expect(far.undimmed.slice(0, 2)).toEqual(['❯ y', '  ❯ y']);
  // A cursor drawn dim itself takes its own columns, no more: what comes after it keeps its place.
  const wide = await screenView('\x1b[2;7m確\x1b[27m認\x1b[0m x', SIZE);
  expect(wide.undimmed[0]).toBe('     x');
});

test('screenView: text in a grey is a hint, as dim text is; black, white and colours are not', async () => {
  const rows: [string, string][] = [
    ['38;2;95;95;95', ''], ['38;2;168;168;168', ''], ['90', ''], ['38;5;8', ''], ['38;5;240', ''], ['38;5;248', ''],
    ['38;2;0;0;0', 'grey'], ['38;2;255;255;255', 'grey'], ['37', 'grey'], ['97', 'grey'], ['38;2;76;76;238', 'grey'], ['38;2;95;95;96', 'grey'], ['38;5;63', 'grey'], ['38;5;6', 'grey'], ['0', 'grey']
  ];
  const { lines, undimmed } = await screenView(rows.map(([sgr]) => `\x1b[${sgr}mgrey\x1b[0m`).join('\r\n'), SIZE);
  for (const [i, [sgr, left]] of rows.entries()) expect([lines[i], undimmed[i]], sgr).toEqual(['grey', left]);
  // The cursor drawn over its first letter goes with it.
  const { undimmed: [field] } = await screenView('❯ \x1b[7mT\x1b[27;38;2;95;95;95mype something else\x1b[0m', SIZE);
  expect(field).toBe('❯');
});

test('screenView: each row\'s colour, the one of its last character', async () => {
  const { inks } = await screenView('plain\r\n\x1b[38;2;1;2;3mgrey \x1b[0m \r\n\x1b[38;2;1;2;3m1. \x1b[0mlabel\r\n\x1b[38;5;9mpalette\x1b[0m\r\n\r\nplain', SIZE);
  expect(inks![0]).toBe(inks![5]);
  expect(inks![2]).toBe(inks![0]);
  expect(new Set([inks![0], inks![1], inks![3]]).size).toBe(3);
  // A row with no text has no colour.
  expect(inks![4]).toBeNull();
});

test('screenView: whether the program asked for bracketed paste, as atelierd\'s snapshot of its screen says', async () => {
  /** atelierd's snapshot of a screen the program wrote `data` to. */
  const snapshot = async (data: string) => {
    const screen = new Headless({ cols: 80, rows: 24, allowProposedApi: true });
    const serializer = new SerializeAddon();
    screen.loadAddon(serializer);
    await new Promise<void>((done) => screen.write(data, done));
    return snapshotOf(screen, serializer);
  };
  expect((await screenView(await snapshot('\x1b[?2004h$ '), SIZE)).bracketedPaste).toBe(true);
  expect((await screenView(await snapshot('$ '), SIZE)).bracketedPaste).toBe(false);
  // Asked for, then given back.
  expect((await screenView(await snapshot('\x1b[?2004h$ vim\r\n\x1b[?2004l'), SIZE)).bracketedPaste).toBe(false);
  // Claude Code asks for it.
  expect((await screenView(ans('idle'), SIZE)).bracketedPaste).toBe(true);
});

test('a row as wide as the terminal: what a Windows console writes right after it is the next one', async () => {
  // Drawn by moving the cursor, as Claude Code does; the console goes on from one row to the next with no line break.
  const drawn = `\x1b[?1049h\x1b[H${'─'.repeat(40)}❯ hello\x1b[K\r\n${'─'.repeat(40)}  below\x1b[K\r\n${'─'.repeat(25)}`, size = { cols: 40, rows: 10 };
  initPlatform('win32');
  const { lines, undimmed } = await screenView(drawn, size), rows = ['─'.repeat(40), '❯ hello', '─'.repeat(40), '  below', '─'.repeat(25)];
  expect([lines.filter(Boolean), undimmed.filter(Boolean), (await screenLines(drawn, size)).filter(Boolean)]).toEqual([rows, rows, rows]);
  expect((await screenLines(`\x1b[?1049h\x1b[H${'x'.repeat(40)}next`, size)).filter(Boolean)).toEqual(['x'.repeat(40), 'next']);
  // Its size isn't known before a window has shown it: the rules it is drawn with tell its width.
  const { cols, ...unsized } = await screenView(drawn, null);
  expect([cols, unsized.lines.filter(Boolean), (await screenLines(drawn, null)).filter(Boolean)]).toEqual([40, rows, rows]);
  // Elsewhere it is one that the terminal wrapped: read whole.
  initPlatform('darwin');
  expect((await screenLines(`${'x'.repeat(60)}\r\nafter`, size)).filter(Boolean)).toEqual(['x'.repeat(60), 'after']);
});

test('on Windows the rules of a screen tell its width where nothing else does: one with the session’s name in it, one alone on its row, a panel’s, a request’s', async () => {
  initPlatform('win32');
  const width = async (rows: string[]) => (await screenView(rows.join('\r\n'), null)).cols;
  const rule = '─'.repeat(40), named = (name: string, wide: number) => `${'─'.repeat(38 - wide)} ${name} ─`;
  expect([await width([`${rule}❯ `, `${rule}  below`]), await width(['', rule, '❯ ', rule]), await width([`${'▔'.repeat(40)}  Settings`]), await width(['▔'.repeat(40), '  Settings'])]).toEqual([40, 40, 40, 40]);
  for (const name of [named('fix the cart', 13), named('a', 2), named('カート', 7), named('two ─ parts', 12)]) {
    expect([name, await width([`${name}❯ `, rule]), await width([name, '❯ ', `${rule}  below`])]).toEqual([name, 40, 40]);
  }
  expect(await width([`${named('カート', 7)}❯ `])).toBe(40);
  // One with something right after it is full; one with nothing may be a part of something else.
  expect([await width([`${rule}❯ `, '─'.repeat(25)]), await width([`${rule}  main ─ 3 files`])]).toEqual([40, 40]);
  expect(await width([`${'╌'.repeat(40)} npm test`])).toBe(40);
  expect(await width(['no rule at all'])).toBe(120);
});

test.each(['claude-2.1.332', 'claude-2.1.358'])('on Windows each screen of %s tells its width, as it was drawn and as a console tells it: a row that is full goes on into the next', async (version) => {
  initPlatform('win32');
  const at = join(__dirname, '../../../tests/fixtures', version, 'screens'), all = readdirSync(at).filter((f) => f.endsWith('.ans')), wrong: string[] = [];
  for (const name of all) {
    const cols = /^(narrow|short)-/.test(name) ? 44 : 120, screen = readFileSync(join(at, name), 'utf8');
    const told = (await screenLines(screen, { cols, rows: 40 })).map((row) => (row.length === cols ? row : `${row}\r\n`)).join('');
    for (const [how, text] of [['drawn', screen], ['told', told]] as const) { const is = (await screenView(text, null)).cols; if (is !== cols) wrong.push(`${name} ${how}: ${is}`); }
  }
  expect([all.length > 30, wrong]).toEqual([true, []]);
});

test('screenView: what is before the cursor, on its row', async () => {
  const before = async (data: string) => (await screenView(data, SIZE)).before;
  expect(await before('PS C:\\shop> claude\r\nPS C:\\shop> ')).toBe('PS C:\\shop> ');
  expect(await before('PS C:\\shop> claude\r\n')).toBe('');
  expect(await before('one two\x1b[3D')).toBe('one ');
  expect(await before('日本 x')).toBe('日本 x');
});

test('dialogAtBottom: the rows right under its last option are that option\'s, however many', () => {
  const typed = Array.from({ length: 9 }, (_, i) => `     and row ${i} of a long answer`);
  const lines = ['  Do you want to proceed?', '  1. Yes', '❯ 2. No, do it otherwise', ...typed, '', 'esc to cancel'];
  expect(dialogAtBottom(lines)).toMatchObject({ options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No, do it otherwise' }], inField: true });
  // Below a blank row they are not: a list higher up on the screen, over what came after it.
  expect(dialogAtBottom([...lines.slice(0, 3), '', ...typed, '', 'esc to cancel'])).toBeNull();
});

test('dialogAtBottom: with the cursor on none of its options, a prompt above that starts with a number is not its list', () => {
  const dialog = ['  Which pets do you like?', '  1. [ ] Cats', '  2. [ ] Dogs', '❯ Submit', '', 'esc to cancel'];
  for (const between of ['────────', '⏺ Let me ask.']) {
    const d = dialogAtBottom(['❯ 1. ask me which pets I like', '', between, ...dialog])!;
    expect(d.options.map((o) => o.label), between).toEqual(['[ ] Cats', '[ ] Dogs']);
    expect(d.above, between).toEqual(['Which pets do you like?']);
  }
});

test('dialogAtBottom: its options carry their indices into the untrimmed lines', () => {
  const lines = ['⏺ run', '', '  Do you want to proceed?', '', '❯ 1. Yes', '  2. No', '', 'Esc to cancel'];
  expect(dialogAtBottom(lines)?.options.map((o) => o.line)).toEqual([4, 5]);
});
