// What Claude Code asks, found again in dialogs recorded from the real one: agents' requests, each with what its hook was given.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { Answer } from '@shared/chat/asks';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { recorded } from '../../../tests/support/chat-dialogs';
import { took } from '../../../tests/support/in-time';
import { posixTest } from '../../../tests/support/platform';
import { readDialog } from '../remote/dialog';
import { screenView, type ScreenView } from '../remote/prompt';
import { requestOf, requestOfCall, type Request } from './request';
import { answers, asksThere, bottomOf, choiceFor, drawnOn, frontOf, whoAsks } from './screen-asks';

afterEach(() => { resetPlatformForTests(); });
const FIXTURES = join(__dirname, '../../../tests/fixtures');
interface Recorded { name: string; cols: number; request: { tool_name: string; tool_input: Record<string, unknown>; agent_id?: string }; lines: string[] }
const ALL = JSON.parse(readFileSync(join(FIXTURES, 'chat/asked.json'), 'utf8')) as Recorded[];
const view = (lines: string[], cols = 110): ScreenView => ({ lines, undimmed: lines, cols, bracketedPaste: true });
const asked = (name: string): Recorded => ALL.find((r) => r.name === name)!;
/** The request of a recorded one, with some of it another. */
const of = ({ request }: Recorded, input: object = {}, more: object = {}): Request => requestOf(JSON.stringify({ ...request, tool_input: { ...request.tool_input, ...input }, ...more }))!;
const on = (r: Recorded, change: (lines: string[]) => string[] = (l) => l): ScreenView => view(change([...r.lines]), r.cols);
const DASHES = /^╌{10,}$/;
/** With other rows for what it is about; `more`: it goes on above the screen by so many. */
const about = (r: Recorded, change: (rows: string[]) => string[], more = 0): ScreenView => on(r, (l) => {
  const to = l.findLastIndex((x) => DASHES.test(x)), from = l.slice(0, to).findLastIndex((x) => DASHES.test(x)) + 1, rows = change(l.slice(from, to));
  const end = l.slice(to).filter((x) => !/↑ \d+ more line/.test(x)), hint = end.findIndex((x) => x.includes('esc to cancel'));
  return more === 0 ? [...l.slice(0, from), ...rows, ...end] : [...rows, ...end.slice(0, hint), `↑ ${more} more lines`, ...end.slice(hint)];
});
const isCut = (r: Recorded): boolean => r.lines.some((l) => /↑ \d+ more line/.test(l));
/** Its return would be drawn as another sign: the terminal alone can tell. */
const isOdd = (r: Recorded): boolean => r.name === 'odd lines';
const RUN = asked('a command'), TALL = asked('a command taller than the terminal'), EDIT = asked('an edit'), PAGE = asked('a page');

/** Recorded together: as wide, by the same Claude Code, and by the same asker. */
const group = (r: Recorded): string => `${r.cols} ${/older/.test(r.name)} ${/itself/.test(r.name)}`;
/** Neither of two tools that are given nothing says more than its name, which its service gives it. */
const TWINS = ['a tool given nothing', 'a tool with a name for people'];

describe('which request a dialog is', () => {
  // Of one only what it takes away was on the screen, and one has a sign that isn't drawn.
  const told = ALL.filter((r) => !isOdd(r) && r.name !== 'a tall file written again shorter');
  test.each(told)('$name, among all the others', (r) => {
    const all = told.filter((x) => group(x) === group(r) && (x === r || !TWINS.includes(x.name))), rs = all.map((x) => of(x));
    expect(all[rs.indexOf(frontOf(on(r), rs, true)!.r)]!.name).toBe(r.name);
    // Without it, it is none of them.
    expect(frontOf(on(r), rs.filter((_, i) => all[i] !== r), true)).toBeNull();
  });

  test('not one that could be another as well, nor one that shows nothing of what it does', () => {
    const [one, two] = TWINS.map(asked) as [Recorded, Recorded];
    expect(frontOf(on(one), [of(one), of(two)], true)).toBeNull();
    const shorter = asked('a tall file written again shorter');
    expect(frontOf(on(shorter), [of(shorter)], true)).toBeNull();
  });

  test('nothing else is: another sign, another place, another asker', () => {
    const none = (r: Recorded, input: object, more: object = {}) => expect(frontOf(on(r), [of(r, input, more)], true), JSON.stringify([r.name, input, more])).toBeNull();
    const is = (r: Recorded, input: object, more: object = {}) => expect(frontOf(on(r), [of(r, input, more)], true)?.r.tool, JSON.stringify([r.name, input, more])).toBe(r.request.tool_name);
    const command = RUN.request.tool_input.command as string, long = TALL.request.tool_input.command as string;
    none(RUN, { command: command.replace('made.txt', 'mode.txt') });
    none(RUN, { command: `${command}; rm -rf /` });
    none(RUN, { command: `rm -rf /; ${command}` });
    none(RUN, {}, { agent_type: 'reviewer' });
    none(RUN, {}, { agent_id: undefined });
    none(asked('a command, by Claude itself'), {}, { agent_id: 'a1', agent_type: 'general-purpose' });
    // What Claude says it is for changes nothing of what it does.
    is(RUN, { description: 'Something else' });
    none(TALL, { command: `${long}\nrm -rf /` });
    none(TALL, { command: long.replace('line 59', 'line 58') });
    const { file_path: path } = EDIT.request.tool_input as { file_path: string };
    none(EDIT, { file_path: path.replace('src/a.ts', 'lib/a.ts') });
    none(EDIT, { file_path: path.replace('a.ts', 'b.ts') });
    none(EDIT, { new_string: 'const b = 3;' });
    none(EDIT, { new_string: 'const b = 3;\nconst c = 5;' });
    none(EDIT, { old_string: 'const b = 1;' });
    none(EDIT, { replace_all: true, old_string: 'const', new_string: 'let' });
    none(PAGE, { url: 'https://example.com/docs/a?b=d' });
    none(PAGE, { prompt: 'What is it?' });
    for (const [name, input] of [
      ['a new file', { content: 'x' }], ['a file written again', { content: 'x' }], ['a tool of a service', { title: 'Grocery' }], ['a search', { query: 'x' }],
      ['a cell of a notebook', { new_source: 'print(3)' }], ['a cell of a notebook', { cell_id: 'c2' }], ['a new cell', { new_source: 'x' }], ['a cell taken away', { cell_id: 'c2' }],
      ['a file read outside it', { file_path: '/etc/hosts' }], ['a file read outside it', { offset: 3 }], ['an edit in two places', { new_string: 'x' }], ['an edit of every place', { new_string: 'var' }]
    ] as const) none(asked(name), input);
  });

  test('a command has its blanks where it is drawn with them, also where it goes on in the next row', () => {
    const is = (command: string, ...rows: string[]) => frontOf(about(RUN, () => rows), [of(RUN, { command })], true) !== null;
    expect([is('rm -rf a b', ' rm -rf a b'), is('rm -rf ab', ' rm -rf a b'), is('rm -rf a b', ' rm -rf ab')]).toEqual([true, false, false]);
    expect([is('rm -rf /tmp/x /', ' rm -rf /tmp/x', '  /'), is('rm -rf /tmp/x/', ' rm -rf /tmp/x', '  /'), is('rm -rf /tmp/x/', ' rm -rf /tmp/x', ' /')]).toEqual([true, false, true]);
    // A tab and an empty line are blanks as well, and one at the end of a row isn't drawn.
    expect([is('  cd /tmp\n\n\trm  -rf x y ', ' │ cd /tmp', ' │', ' │         rm  -rf x', ' │ y'), is('cd /tmp\n\trm -rf xy', ' │ cd /tmp', ' │         rm  -rf x y')]).toEqual([true, false]);
    // The same for the end of one that is cut.
    const end = (command: string) => frontOf(about(RUN, () => [' │  and more of a long command', ' │ rm -rf a b'], 9), [of(RUN, { command })], true) !== null;
    expect([end('cd /tmp and more of a long command\nrm -rf a b'), end('cd /tmp and more of a long command\nrm -rf ab'), end('cd /tmpand more of a long command\nrm -rf a b')]).toEqual([true, false, false]);
  });

  test('another service, another notebook, a place whose name only ends so', () => {
    const found = (v: ScreenView, r: Request) => frontOf(v, [r], true) !== null, note = asked('a tool of a service'), cell = asked('a cell of a notebook'), read = asked('a file read outside it');
    expect([found(on(note), of(note)), found(on(note), of(note, {}, { tool_name: 'mcp__notes__make_note' })), found(on(note), of(note, {}, { tool_name: 'Label' }))]).toEqual([true, false, false]);
    // One of no service is no service's, whatever its name.
    expect(found(on(note, (l) => l.map((x) => x.replace('lab — Make Note Tool: (MCP)', 'Label a note'))), of(note))).toBe(false);
    expect(found(on(cell), of(cell, { notebook_path: '/Users/me/other/n.ipynb' }))).toBe(false);
    // Which cell goes has to be said.
    expect(found(on(asked('a cell taken away')), of(asked('a cell taken away'), { cell_id: undefined }))).toBe(false);
    const { file_path: path } = EDIT.request.tool_input as { file_path: string };
    expect(found(on(EDIT), of(EDIT, { file_path: path.replace('/src/', '/mysrc/') }))).toBe(false);
    const home = (shown: string) => on(EDIT, (l) => l.map((x) => (x === ' src/a.ts' ? ` ${shown}` : x)));
    expect([found(home('~/shop/src/a.ts'), of(EDIT)), found(home('~/shop/lib/a.ts'), of(EDIT)), found(home('../'), of(EDIT))]).toEqual([true, false, false]);
    expect(found(on(read, (l) => l.map((x) => x.replace('/etc/paths', '../'))), of(read, { file_path: '/etc/paths/' }))).toBe(false);
  });

  test('all that it is given, and nothing that isn’t drawn as it knows', () => {
    const found = (v: ScreenView, r: Request) => frontOf(v, [r], true) !== null, note = asked('a tool of a service'), many = asked('a tool given more than the terminal has rows'), nothing = asked('a tool given nothing');
    // More is drawn than it was given, or less.
    expect([found(on(note), of(note, { title: undefined })), found(on(note), of(note, { more: true })), found(on(note), of(note, { '\u200b': 'x' }))]).toEqual([false, false, false]);
    // One with a sign that isn't drawn may be any of its asker's, wherever that is.
    for (const odd of [{ '\u200b': 'x' }, { more: ['\u200b'] }]) expect(frontOf(on(note), [of(note), of(note, odd)], true)).toBeNull();
    expect(frontOf(on(note), [of(note), of(note, { more: 'x' })], true)).not.toBeNull();
    // The end of a long one, and too little of it.
    const last = (n: number) => about(many, (rows) => rows.slice(rows.length - n), 9);
    expect([found(last(3), of(many)), found(last(1), of(many)), found(last(0), of(many))]).toEqual([true, false, false]);
    // What is above its options and has no rule isn't seen.
    expect(found(on(nothing, (l) => l.slice(l.findIndex((x) => x.includes('Do you want')))), of(nothing))).toBe(false);
    // A row that no change has.
    expect([found(about(EDIT, (rows) => rows), of(EDIT)), found(about(EDIT, (rows) => [...rows, ' ~~ and more that is said of it']), of(EDIT))]).toEqual([true, false]);
  });

  test('a change is that one: what goes, what comes, and what stays around it', () => {
    const [every, two, over, twoOver, tall, within] = ['an edit of every place', 'an edit in two places', 'a file written again', 'a file written again in two places', 'an edit taller than the terminal', 'a tall edit within a line'].map(asked) as [Recorded, Recorded, Recorded, Recorded, Recorded, Recorded];
    const found = (v: ScreenView, r: Request) => frontOf(v, [r], true) !== null, input = (r: Recorded, key: string) => r.request.tool_input[key] as string;
    const swap = (r: Recorded, from: string, to: string) => Object.fromEntries(['old_string', 'new_string'].map((k) => [k, input(r, k).replace(from, to)]));
    // What stays as it is, before and behind.
    expect(found(on(EDIT), of(EDIT, { old_string: 'const a = 1;\nconst b = 2;\nconst d = 5;', new_string: 'const a = 1;\nconst b = 3;\nconst c = 4;\nconst d = 5;' }))).toBe(true);
    for (const [before, behind] of [['a = 2', 'd = 5'], ['a = 1', 'd = 6']]) expect(found(on(EDIT), of(EDIT, { old_string: `const ${before};\nconst b = 2;\nconst ${behind};`, new_string: `const ${before};\nconst b = 3;\nconst c = 4;\nconst ${behind};` })), before).toBe(false);
    // Another change is drawn besides.
    expect(found(about(EDIT, (rows) => [' 1 +evil();', ...rows]), of(EDIT))).toBe(false);
    const cutTo = (more: string[]) => about(EDIT, (rows) => [...more, ...rows], 9);
    expect([found(cutTo([]), of(EDIT)), found(cutTo([' 0  // same']), of(EDIT)), found(cutTo([' 0 -evil(1);', ' 0 +evil(2);']), of(EDIT))]).toEqual([true, true, false]);
    // In every place, and in two: where all of it is seen.
    const cut = (r: Recorded, from: number) => about(r, (rows) => rows.slice(from), from + 1);
    expect([found(on(every), of(every)), found(cut(every, 0), of(every)), found(cut(every, 2), of(every))]).toEqual([true, false, false]);
    expect([found(on(two), of(two)), found(cut(two, 2), of(two))]).toEqual([true, false]);
    // Its last lines end before what is drawn behind them, its first begin after what is drawn before.
    const short = (s: string) => s.replace(/^export const n1 = 1;\n/, '').replace(/\nexport const n17 = 17;\nexport const n18 = 18;$/, '');
    expect(found(on(two), of(two, { old_string: short(input(two, 'old_string')), new_string: short(input(two, 'new_string')) }))).toBe(true);
    expect([found(on(two), of(two, swap(two, 'n8 = 8', 'n8 = 9'))), found(on(two), of(two, { new_string: input(two, 'new_string').replace('n8 = 8', 'n8 = 9') })), found(on(two), of(two, swap(two, 'n5 = 5', 'n5 = 6')))]).toEqual([true, false, false]);
    // The same twice, each in its turn.
    const around = (it: string) => ['one', 'two', 'three', it, 'four', 'five', 'six'], both = (it: string) => [...around(it), ...'abcdefgh', ...around(it)].join('\n');
    const rows = (from: number) => around('').flatMap((l, i) => (l ? [` ${String(from + i).padStart(2)}  ${l}`] : [` ${String(from + i).padStart(2)} -old`, ` ${String(from + i).padStart(2)} +new`]));
    const twice = about(two, () => [...rows(1), '...', ...rows(16)]);
    expect([found(twice, of(two, { old_string: both('old'), new_string: both('new') })), found(twice, of(two, { old_string: both('old'), new_string: both('other') }))]).toEqual([true, false]);
    // A part of it is of no place there, though with all of them put in it would come out as asked.
    const part = (n: number, was: string, will: string) => [` ${String(n).padStart(2)} -${was}`, ` ${String(n).padStart(2)} +${will}`], strange = about(two, () => [...part(1, 'a', 'x'), '...', ...part(9, 'z', 'w'), '...', ...part(17, 'f', 'y')]);
    expect(found(strange, of(two, { old_string: 'abcdef', new_string: 'xbcdewabcdey' }))).toBe(false);
    // Of one that is cut, what is there of it, and enough of that.
    expect(found(on(tall), of(tall, swap(tall, 'n65 = 65', 'n65 = 66')))).toBe(false);
    expect(found(on(tall), of(tall, { new_string: input(tall, 'new_string').replace('k68 = 68', 'k68 = 69') }))).toBe(false);
    expect(found(on(tall), of(tall, { old_string: input(tall, 'old_string').replace('n64 = 64', 'n64 = 65') }))).toBe(false);
    expect([found(on(within), of(within)), found(about(within, (rows) => rows.slice(-3), 60), of(within)), found(about(within, (rows) => rows.slice(-1), 61), of(within))]).toEqual([true, true, false]);
    // A file: each line in its place, and some of them there.
    expect([found(on(over), of(over)), found(on(over), of(over, { content: 'const z = 26;\nconst a = 1;\n' })), found(about(over, (rows) => rows.slice(0, -2)), of(over))]).toEqual([true, false, false]);
    const wide = (r: Recorded) => about(r, (rows) => rows.flatMap((x) => (x === '  4 +const changed3 = true;' ? ['  4 +const chan', '    +ged3 = true;'] : [x])));
    expect([found(wide(twoOver), of(twoOver)), found(wide(twoOver), of(twoOver, { content: input(twoOver, 'content').replace('changed3', 'chanted3') }))]).toEqual([true, false]);
  });

  test('two that would do the same but for who asks, or for what else they are given, are two', () => {
    const two = (r: Recorded, more: object, input: object = {}) => frontOf(on(r), [of(r), of(r, input, more)], true);
    expect([two(TALL, {}), two(TALL, { agent_type: 'reviewer' })]).toMatchObject([{ r: {} }, null]);
    expect([two(RUN, {}, { description: 'Again' }), two(RUN, {}, { dangerouslyDisableSandbox: true })]).toMatchObject([{ r: {} }, null]);
  });

  test('with a rule of its own within, what is above that isn’t its title', () => {
    const lines = [...RUN.lines.slice(0, 5), ' │ echo', '─'.repeat(20), ' │ made', ...RUN.lines.slice(RUN.lines.findIndex((x) => DASHES.test(x)) + 2)];
    expect(drawnOn(view(lines))).toBeNull();
    expect(drawnOn(view([...lines, '↑ 3 more lines']))).toMatchObject({ whole: false, title: null, who: null });
  });

  test('one that goes on above the screen only where Claude Code told of all that ask, and with enough of it there', () => {
    for (const r of told.filter(isCut)) {
      expect(frontOf(on(r), [of(r)], false), r.name).toBeNull();
      expect(frontOf(on(r), [of(r)], true), r.name).not.toBeNull();
    }
    const end = TALL.lines.findIndex((l) => l.includes('line 59')), rest = (from: number) => on(TALL, (l) => l.slice(from));
    expect(frontOf(rest(end), [of(TALL)], true)).not.toBeNull();
    // Its end alone could be another's.
    expect(frontOf(on(TALL, (l) => [l[end]!.slice(0, 3) + l[end]!.slice(-9), ...l.slice(end + 1)]), [of(TALL)], true)).toBeNull();
    // Two that differ out of sight are two.
    const other = of(TALL, { command: `rm -rf /\n${TALL.request.tool_input.command as string}` });
    expect(frontOf(on(TALL), [of(TALL), other], true)).toBeNull();
    // Nor is one whole that says there is more above it, or that has no word of that and no beginning.
    expect(frontOf(on(TALL, (l) => l.filter((x) => !x.includes('more lines'))), [of(TALL)], true)).toBeNull();
  });

  test('where it doesn’t tell of all that ask, an agent’s is known only if no more ask than are; Claude’s own are all given', () => {
    const own = asked('a command, by Claude itself'), two = (r: Recorded) => on(r, (l) => l.map((x) => (/^ Bash command/.test(x) ? `${x.padEnd(102)}  1 of 2` : x)));
    expect([1, 2].map((known) => frontOf(two(RUN), [of(RUN)], false, known)?.of)).toEqual([undefined, 2]);
    expect([frontOf(two(RUN), [of(RUN)], true, 1)?.of, frontOf(two(own), [of(own)], false, 0)?.of]).toEqual([2, 2]);
  });

  test('is told in no time, however much would be allowed, once that was looked at', () => {
    const long = 'x'.repeat(1_800_000), edit = { file_path: '/Users/me/projects/of/last/year/web/and/more/of/themx/shop/src/a.ts' };
    const all = [of(RUN), of(RUN, { command: `echo ${long}` }), of(RUN, { command: `${long} y` }, { tool_name: 'mcp__lab__make_note' }), of(RUN, {}, { tool_name: 'Write', tool_input: { ...edit, content: `${long.slice(0, 900_000)}\n${long.slice(0, 900_000)}` } })];
    expect(frontOf(on(RUN), all, true)?.r).toBe(all[0]);
    expect(took(() => frontOf(on(RUN), all, true), 20)).toBeLessThan(20);
  });

  test('of two that would do the same it is the older; of one that isn’t drawn as it is, nobody’s', () => {
    const [one, two] = [of(RUN), of(RUN, { description: 'Again' })];
    expect(frontOf(on(RUN), [one, two], true)!.r).toBe(one);
    expect(frontOf(on(RUN), [two, one], true)!.r).toBe(two);
    const command = RUN.request.tool_input.command as string;
    for (const sign of ['\r', '\u200b', '\u202e', '\u00ad', '\u001b[8m', '\ud800']) {
      const odd = of(RUN, { command: `${command}${sign}` });
      expect(frontOf(on(RUN), [odd], true), JSON.stringify(sign)).toBeNull();
      // It may be the one in front: then the other isn't known to be.
      expect(frontOf(on(RUN), [one, odd], true)).toBeNull();
      // Of another asker it can't be.
      expect(frontOf(on(RUN), [one, of(RUN, { command: `x${sign}` }, { agent_id: undefined })], true)!.r).toBe(one);
    }
    expect(frontOf(on(asked('odd lines')), [of(asked('odd lines'))], true)).toBeNull();
  });

  test('says how many ask, when the terminal does', () => {
    const count = (r: Recorded, last: string) => frontOf(on(r, (l) => l.map((x) => (x === ' Bash command · from the general-purpose agent' ? `${x}${last}` : x))), [of(r)], true)?.of;
    expect([count(RUN, ''), count(RUN, `${' '.repeat(56)}1 of 3`), frontOf(on(TALL), [of(TALL)], true)!.of]).toEqual([1, 3, null]);
  });

  test('a dialog of nobody’s has an asker all the same', () => {
    expect([whoAsks(on(RUN)), whoAsks(on(asked('a command, by Claude itself'))), whoAsks(view(['> ']))]).toEqual(['general-purpose', null, null]);
    expect([asksThere(on(RUN)), asksThere(view(['> ', '  ? for shortcuts']))]).toEqual([true, false]);
    // A menu does, and one that a message keeps the keys from.
    const menu = readFileSync(join(FIXTURES, 'claude-2.1.332/screens/model.txt'), 'utf8').split('\n');
    const held = on(RUN, (l) => [...l.slice(0, -1).map((x) => x.replace('❯', ' ')), '  Send or clear your message to answer · esc to decline', '', '─'.repeat(110), '❯ a draft ', '─'.repeat(110)]);
    expect([asksThere(view(menu)), asksThere(held)]).toEqual([true, true]);
    // And one whose upper edge isn't on the screen, which could be anybody's.
    const cut = view([' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel · Tab to amend']);
    expect([asksThere(cut), drawnOn(cut)]).toEqual([true, null]);
    expect(frontOf(view(['> ']), [of(RUN)], true)).toBeNull();
  });
});

describe('what only looks like one', () => {
  const RENDERERS = ['fullscreen', 'classic'], OWN = asked('a command, by Claude itself'), rule = (sign: string) => sign.repeat(40);
  /** Any of them in front, whether there may be others or not. */
  const none = (v: ScreenView, ...all: Request[]) => { for (const told of [true, false]) expect(frontOf(v, all, told)).toBeNull(); };

  test.each(RENDERERS)('a request whose options have no number, its No the first, is answered there: %s', (renderer) => {
    const lines = recorded(renderer, 'the request, in plan mode'), command = 'rm -rf dist', its = [of(OWN, { command }), of(RUN, { command })];
    none(view(lines), ...its);
    // With numbers it is that one.
    const numbered = view(lines.map((l) => ({ ' ❯ No': ' ❯ 1. Yes', '   Yes': '   2. No' })[l] ?? l));
    expect(frontOf(numbered, its, false)).toMatchObject({ r: its[0], shown: { k: 'permission' } });
    // Somebody asks there all the same, wherever its cursor is.
    expect([lines, lines.map((l) => ({ ' ❯ No': '   No', '   Yes': ' ❯ Yes' })[l] ?? l)].map((l) => asksThere(view(l)))).toEqual([true, true]);
    // Not where Claude does in its own words, and the person writes that in its box.
    for (const draft of ['No', 'Yes']) expect(asksThere(view(['⏺ Do you want to proceed?', '', '─'.repeat(110), `❯ ${draft}`, '─'.repeat(110), '  ⏸ manual mode on']))).toBe(false);
  });

  test.each(RENDERERS)('nor by the numbers that are in what it is about: %s', (renderer) => {
    const lines = recorded(renderer, 'the request, in plan mode'), command = 'rm -rf dist', at = lines.indexOf(` ${command}`);
    const within = (...rows: string[]) => view([...lines.slice(0, at), ...rows, ...lines.slice(at + 1).filter((l) => !/^ (?:Runs in|Auto mode)/.test(l))]);
    const options = [' ❯ 1. Yes', '   2. No'], asks = ['', ' Do you want to proceed?', ...options];
    none(within(` ${command}`, ...options), of(OWN, { command }), of(OWN, { command: `${command}\n❯ 1. Yes\n2. No` }));
    // A dialog of its own, one that a message keeps the keys from, and one that goes on above the screen.
    for (const sign of ['', ' ']) {
      none(within(' echo #', `${sign}${rule('╌')}`, ` ${command}`, `${sign}${rule('╌')}`, ...asks, '', ' tab to amend · esc to cancel'), of(OWN, { command }));
      none(within(' echo #', `${sign}${rule('╌')}`, ` ${command}`, `${sign}${rule('╌')}`, ...asks, ' Send or clear your message to answer · ctrl+s to stash · esc to decline'), of(OWN, { command }));
    }
    // A form or a plan too. However little is below, a rule of the dialog's or what that asks tells.
    const form = requestOfCall('s1', 'AskUserQuestion', { questions: [{ question: 'Which?', header: 'One', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] })!;
    const texts: [string[], Request][] = [
      [[' echo #', rule('╌'), ` ${command}`, rule('╌'), ...asks], of(OWN, { command })],
      [[rule('─'), '  Ask · One', '', '  Which?', '', '  ❯ 1. A', '    2. B', '    3. Type something else'], form],
      [[rule('─'), ' Would you like to proceed?', '', ' ❯ 1. Yes, manually approve edits', '   2. Tell Claude what to change'], requestOfCall('s1', 'ExitPlanMode', { plan: 'x' })!]
    ];
    for (const [text, its] of texts) {
      const above = [...lines.slice(0, at), ...text];
      expect(frontOf(view(above), [its], false)?.r).toBe(its);
      for (const left of [/^╌/, /^ Do you want/]) none(view([...above, ...lines.slice(at + 1).filter((l) => !left.test(l) && !/^ (?:Runs in|Auto mode|tab to)/.test(l))]), its);
    }
  });

  test('one that draws a rule of its own in what it is about is no other than itself', () => {
    const command = RUN.request.tool_input.command as string, own = OWN.request.tool_input.command as string;
    // What would be allowed is all of it, and the rest is another's.
    const more = [of(RUN, { command: `rm -rf ~ #\n${rule('╌')}\n${command}` }), of(RUN)] as const, v = about(RUN, () => [' rm -rf ~ #', ` ${rule('╌')}`, ` ${command}`]);
    expect([frontOf(v, more, true)?.r, frontOf(v, [more[0]], false)?.r]).toEqual([more[0], more[0]]);
    none(v, more[1]);
    // With an edge and a title of its own too, it is of whoever asks.
    const titled = about(RUN, () => [' rm -rf ~ #', ` ${rule('─')}`, '  Bash command', ` ${rule('╌')}`, ` ${own}`]);
    none(titled, of(OWN));
    expect(whoAsks(titled)).toBe('general-purpose');
    // As long as one with a rule is open, no other is known for certain: it may be drawn further to the left than it is.
    for (const sign of ['╌', '─', '▔']) expect(frontOf(on(RUN), [of(RUN), of(OWN, { command: `rm -rf ~ # ${rule(sign).slice(0, 10)}` })], true)).toBeNull();
    expect(frontOf(on(RUN), [of(RUN), of(OWN, { command: `rm -rf ~ # ${rule('╌').slice(0, 9)}` })], true)!.r).toEqual(of(RUN));
  });

  test.each(RENDERERS)('a menu of the person’s over it has the keys, though somebody asks: %s', (renderer) => {
    const menu = view(recorded(renderer, 'at work, model over a request')), command = 'touch asked', its = [of(RUN, { command }), of(OWN, { command })];
    // One that is given nothing would be drawn with nothing either.
    none(menu, ...its, of(OWN, {}, { tool_name: 'EnterPlanMode', tool_input: {} }));
    expect(frontOf(view(recorded(renderer, 'at work, the request')), its, true)).toMatchObject({ r: its[1], shown: { k: 'permission' } });
  });
});

describe('what its options do', () => {
  const FILES = { words: '', kept: null, edits: true }, MADE = { words: 'sh -c \'echo made > made.txt\'', kept: 'local' } as const;
  const has = (name: string, offers: readonly object[]) => {
    const r = asked(name), { shown } = frontOf(on(r), [of(r)], true)!;
    expect(shown).toMatchObject({ k: 'permission', offers });
    expect(shown).toEqual({ ...of(r).shown, offers, ...(name === 'a page' ? { wordless: true } : {}) });
  };
  test.each([
    ['a command', [MADE]],
    ['a command of more lines', [{ words: 'sh -c \'echo a > a.txt\' and sh -c \'echo b > b.txt\'', kept: 'local' }]],
    ['an edit', [FILES]],
    ['a file read outside it', [{ words: 'reading from /etc and /private/etc', kept: null }]],
    ['a page', [{ words: 'fetching from example.com', kept: 'local' }]],
    ['a tool of a service', [{ words: 'lab — Make Note', kept: 'local' }]],
    ['a tool of a service, narrow', [{ words: 'this tool', kept: 'local' }]],
    ['a command that is followed', [{ words: 'sh -c \'tail -f log.txt > x\'', kept: 'local' }]],
    // It says that it takes no other yes than this once; or offers nothing else.
    ['an edit of places far apart', []],
    ['a command that is made as it runs', []]
  ] as const)('%s', has);
  // With a Mac's folders in them: for a machine whose own paths are written so.
  posixTest.each([
    ['a file outside the project', [{ words: 'access to /Users/me/projects/of/last/year/web/and/more/of/themx/elsewhere', kept: null, edits: true }]],
    ['a command outside the project', [{ words: 'access to /Users/me/projects/of/last/year/web/and/more/of/themx', kept: null }]]
  ] as const)('%s', has);

  const second = (label: string, cwd: string) => frontOf(on(RUN, (l) => l.map((x) => (/^ {3}2\. /.test(x) ? `   2. ${label}` : x))), [of(RUN, {}, { cwd })], true)!.shown;
  posixTest('leave for a place goes with the session, whatever it says; where Claude is already it is none', () => {
    const with2 = (label: string) => second(label, '/Users/me/shop');
    for (const says of ['Yes, allow reading from /private/etc from this project', 'Yes, allow reading from /private/etc during this session']) expect(with2(says)).toMatchObject({ offers: [{ words: 'reading from /private/etc', kept: null }] });
    const access = (to: string) => with2(`Yes, and always allow access to ${to} from this project`), files = 'Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session';
    expect(access('/Users/me/shopping')).toMatchObject({ offers: [{ words: 'access to /Users/me/shopping', kept: null }] });
    for (const here of ['/Users/me/shop', '/Users/me/shop/src', '/Users/me/shop/../shop']) expect(access(here)).toMatchObject({ offers: [] });
    // It is said as the place it is.
    expect([access('/Users/me/shop/../../etc'), with2(`${files}; Yes, and always allow access to /Users/me/shop/../../etc for this session`)])
      .toMatchObject([{ offers: [{ words: 'access to /Users/etc', kept: null }] }, { offers: [{ words: 'access to /Users/etc', kept: null, edits: true }] }]);
    expect([with2(files), with2(`${files}; Yes, and always allow access to /Users/me/shop for this session`)]).toMatchObject([{ offers: [FILES] }, { offers: [FILES] }]);
  });

  test('a place of Windows is said as the app writes it, and where Claude is already is none however it is written', () => {
    initPlatform('win32');
    const words = (to: string) => { const s = second(`Yes, and always allow access to ${to} from this project`, 'C:\\Users\\me\\shop')!; return s.k === 'permission' && s.offers.map((o) => o.words); };
    expect(['C:\\Users\\me\\shop\\..\\other', 'C:\\Users\\me\\shopping', 'c:\\users\\ME\\shop\\src'].map(words)).toEqual([['access to C:/Users/me/other'], ['access to C:/Users/me/shopping'], []]);
  });

  test('one that isn’t known isn’t offered, nor one that is longer than it says', () => {
    const with2 = (label: string) => second(label, '/Users/me/shop');
    expect(with2('Yes, and never ask anything again')).toMatchObject({ offers: [] });
    expect(with2(`Yes, and don’t ask again for: ${'x '.repeat(2000)}`)).toMatchObject({ offers: [] });
    // With no plain yes, or no, none of it is answered from here.
    expect(frontOf(on(RUN, (l) => l.map((x) => x.replace('1. Yes', '1. Go on'))), [of(RUN)], true)).toMatchObject({ shown: null });
    expect(frontOf(on(RUN, (l) => l.map((x) => x.replace('4. No', '4. Never'))), [of(RUN)], true)).toMatchObject({ shown: null });
  });

  const chosen = (r: Recorded, a: Answer) => { const f = frontOf(on(r), [of(r)], true)!; return [answers(a, f.shown!), choiceFor(f, a, f.shown!)]; };
  test('each answer is the option that says it', () => {
    expect(chosen(RUN, { a: 'once' })).toEqual([true, { n: 1, label: 'Yes' }]);
    expect(chosen(RUN, { a: 'always', offer: MADE })).toEqual([true, { n: 2, label: expect.stringContaining('ask again') as string }]);
    expect(chosen(RUN, { a: 'no', words: ' ' })).toEqual([true, { n: 4, label: 'No' }]);
    expect(chosen(RUN, { a: 'no', words: 'use\nnpx \u200b' })).toEqual([true, { n: 4, label: 'No', text: 'use npx' }]);
    expect(chosen(EDIT, { a: 'no', words: 'x' })).toEqual([true, { n: 3, label: 'No', text: 'x' }]);
    // Where its No takes no words, none can be said.
    expect(chosen(PAGE, { a: 'no', words: 'x' })).toEqual([false, null]);
    expect(chosen(PAGE, { a: 'no', words: '' })).toEqual([true, { n: 3, label: 'No, and tell Claude what to do differently' }]);
    for (const a of [{ a: 'always', offer: { ...MADE, kept: null } }, { a: 'always', offer: { ...MADE, edits: true } }, { a: 'always', offer: { ...MADE, words: 'sh *' } }, { a: 'decide' }, { a: 'answers', answers: [['Yes']] }, { a: 'plan', then: 'default' }, { a: 'change', words: 'x' }] as Answer[]) expect(chosen(RUN, a), JSON.stringify(a)).toEqual([false, null]);
  });

  test('an offer is the one its card had, wherever it is by now', () => {
    const card = frontOf(on(RUN), [of(RUN)], true)!.shown!;
    const now = frontOf(on(RUN, (l) => l.map((x) => (/^ {3}2\. /.test(x) ? '   2. Yes, and don’t ask again for: sh *' : x))), [of(RUN)], true)!;
    expect(choiceFor(now, { a: 'always', offer: MADE }, card)).toBeNull();
    // In the same words, for another time.
    const session = card.k === 'permission' && { ...card, offers: card.offers.map((o) => ({ ...o, kept: null })) };
    expect([session, choiceFor(frontOf(on(RUN), [of(RUN)], true)!, { a: 'always', offer: { ...MADE, kept: null } }, session || card)]).toEqual([expect.objectContaining({ offers: [{ ...MADE, kept: null }] }), null]);
  });

  test('a message in Claude’s box has every key: it can be put aside where the terminal says how', () => {
    const held = (row: string) => frontOf(on(RUN, (l) => {
      const at = l.findIndex((x) => x.includes('tab to amend'));
      return [...l.slice(0, at).map((x) => x.replace('❯', ' ')), row, '', `${' '.repeat(90)}◐ medium · /effort`, '─'.repeat(110), '❯ some words of a draft ', '─'.repeat(110), '  ⏸ manual mode on', '  ⏺ main', '  ◯ general-purpose  Do them'];
    }), [of(RUN)], true);
    const { shown, ...is } = held('  Send or clear your message to answer · ctrl+s to stash · esc to decline')!;
    // It says no more of what can be answered than that; the rest is as ever.
    expect([is.held, shown]).toEqual(['stash', frontOf(on(RUN), [of(RUN)], true)!.shown]);
    expect(held('  Send or clear your message to answer · esc to decline')).toMatchObject({ held: 'draft' });
    expect(frontOf(on(RUN), [of(RUN)], true)).toMatchObject({ held: null });
  });
});

describe('a form', () => {
  const screen = (name: string, change: (rows: string[]) => string[] = (l) => l) => view(change(readFileSync(join(FIXTURES, `claude-2.1.358/screens/${name}.txt`), 'utf8').split('\n')), 120);
  const question = (q: string, options: string[], multiSelect = false) => ({ question: q, header: options[0]!.slice(0, 3), multiSelect, options: options.map((label) => ({ label, description: label })) });
  const form = (...questions: object[]): Request => requestOfCall('s1', 'AskUserQuestion', { questions })!;
  const COLOR = form(question('What is your favorite color?', ['Red', 'Green', 'Blue']));
  const BOTH = form(question('What is your favorite season?', ['Summer', 'Winter']), question('What is your favorite drink?', ['Tea', 'Coffee']));

  test('is told by its question and every option, page after page', () => {
    expect(frontOf(screen('question'), [BOTH, COLOR], false)).toMatchObject({ r: COLOR, shown: COLOR.shown, page: 0, held: null });
    expect(frontOf(screen('questions-first'), [BOTH, COLOR], false)).toMatchObject({ r: BOTH, shown: BOTH.shown, page: 0 });
    // Later than its first page somebody else has begun with it.
    expect(frontOf(screen('questions-second'), [BOTH, COLOR], false)).toMatchObject({ r: BOTH, shown: null, page: 1 });
    expect(frontOf(screen('questions-review'), [BOTH, COLOR], false)).toMatchObject({ r: BOTH, shown: null, page: 2 });
    expect(frontOf(screen('questions-review'), [COLOR], false)).toBeNull();
    // Another question, other options, or one that could be either.
    expect(frontOf(screen('question'), [form(question('What is your favourite color?', ['Red', 'Green', 'Blue']))], false)).toBeNull();
    expect(frontOf(screen('question'), [form(question('What is your favorite color?', ['Red', 'Green', 'Pink']))], false)).toBeNull();
    expect(frontOf(screen('question'), [form(question('What is your favorite color?', ['Red', 'Green']))], false)).not.toBeNull();
    expect(frontOf(screen('question'), [COLOR, requestOfCall('s1', 'AskUserQuestion', COLOR.input)!], false)).toBeNull();
  });

  test('has nothing to do with a permission, and each of its options is one of the question’s but the last', () => {
    // One with a sign that isn't drawn may be any form, but no permission.
    const own = asked('a command, by Claude itself'), odd = form(question('Which\u200b color?', ['Red', 'Blue']));
    expect(frontOf(on(own), [of(own), odd], true)).toMatchObject({ r: of(own) });
    // One with as many as there are would have one more.
    const labels = readDialog(screen('question'), 'question')!.options.map((o) => o.label);
    expect([labels.slice(0, 3), frontOf(screen('question'), [form(question('What is your favorite color?', labels))], false)]).toEqual([['Red', 'Green', 'Blue'], null]);
    // Nor can one be answered from the first page on that will ask for several.
    const later = form(question('What is your favorite season?', ['Summer', 'Winter']), question('What is your favorite drink?', ['Tea', 'Coffee'], true));
    expect(frontOf(screen('questions-first'), [later], false)).toMatchObject({ r: later, shown: null });
  });

  test('of several choices, or with something written in it, is answered in the terminal', async () => {
    expect(frontOf(screen('several'), [form(question('Which pets do you like?', ['Cats', 'Dogs', 'Fish'], true))], false)).toMatchObject({ page: 0, shown: null });
    const typed = await screenView(readFileSync(join(FIXTURES, 'claude-2.1.358/screens/question-field-typed.ans'), 'utf8'), { cols: 120, rows: 40 });
    expect(frontOf(typed, [form(question('What is your favorite fruit?', ['Apple', 'Pear']))], false)).toMatchObject({ page: 0, shown: null });
  });

  test('takes an option of each question, or words in the place of one', () => {
    const at = (name: string, r: Request, a: Answer) => choiceFor(frontOf(screen(name), [r], false)!, a, r.shown);
    const both: Answer = { a: 'answers', answers: [['Winter'], ['Water, please']] };
    expect(at('question', COLOR, { a: 'answers', answers: [['Green']] })).toEqual({ n: 2, label: 'Green' });
    expect(at('questions-first', BOTH, both)).toEqual({ n: 2, label: 'Winter' });
    expect(at('questions-second', BOTH, both)).toEqual({ n: 3, label: 'Type something else', text: 'Water, please' });
    expect(at('questions-review', BOTH, both)).toEqual({ n: 1, label: 'Submit answers' });
    for (const name of ['questions-first', 'questions-second']) expect(at(name, BOTH, { a: 'decide' })).toEqual({ n: 3, label: 'Type something else', text: 'Decide yourself' });
    expect([answers(both, BOTH.shown), answers({ a: 'decide' }, BOTH.shown)]).toEqual([true, true]);
    // One left out, two for one, or none at all can't be typed.
    for (const its of [[['Winter']], [['Winter'], []], [['Winter', 'Summer'], ['Tea']], [['Winter'], [' ']]]) expect(answers({ a: 'answers', answers: its }, BOTH.shown), JSON.stringify(its)).toBe(false);
    expect(at('questions-second', BOTH, { a: 'answers', answers: [['Winter'], ['Tea', 'Coffee']] })).toBeNull();
    expect(at('questions-second', BOTH, { a: 'answers', answers: [['Winter']] })).toBeNull();
    expect([at('question', COLOR, { a: 'once' }), answers({ a: 'once' }, COLOR.shown)]).toEqual([null, false]);
  });
});

describe('a plan', () => {
  const plan = requestOfCall('s1', 'ExitPlanMode', { plan: '# Build script' })!;
  const screen = (name: string, change: (row: string) => string = (l) => l) => view(readFileSync(join(FIXTURES, `claude-2.1.358/screens/${name}.txt`), 'utf8').split('\n').map(change), 120);

  test('is the only one there can be, with the ways its dialog has', () => {
    const f = frontOf(screen('plan'), [plan], false)!;
    expect(f).toMatchObject({ r: plan, shown: { k: 'plan', md: '# Build script', auto: true, then: ['default'] } });
    expect(answers({ a: 'plan', then: 'acceptEdits' }, f.shown!)).toBe(false);
    expect([choiceFor(f, { a: 'plan', then: 'auto' }, f.shown!), choiceFor(f, { a: 'plan', then: 'default' }, f.shown!)]).toEqual([{ n: 1, label: 'Yes, and use auto mode' }, { n: 2, label: 'Yes, manually approve edits' }]);
    expect([choiceFor(f, { a: 'change', words: 'Tests\nfirst' }, f.shown!), choiceFor(f, { a: 'change', words: ' ' }, f.shown!)]).toMatchObject([{ n: 3, text: 'Tests first' }, null]);
    expect([answers({ a: 'plan', then: 'auto' }, f.shown!), answers({ a: 'change', words: 'x' }, f.shown!), answers({ a: 'change', words: ' ' }, f.shown!), answers({ a: 'once' }, f.shown!)]).toEqual([true, true, false, false]);
    const g = frontOf(screen('plan', (l) => l.replace('Yes, and use auto mode', 'Yes, auto-accept edits')), [plan], false)!;
    expect([g.shown, choiceFor(g, { a: 'plan', then: 'acceptEdits' }, g.shown!)]).toMatchObject([{ auto: false, then: ['acceptEdits', 'default'] }, { n: 1 }]);
    expect(answers({ a: 'plan', then: 'auto' }, g.shown!)).toBe(false);
    // What it says on a line isn't said where both ways are known to be there.
    expect(answers({ a: 'plan', then: 'acceptEdits' }, plan.shown)).toBe(true);
  });

  test('of two, of none, or with words in it already, it is nobody’s to answer from here', () => {
    expect([frontOf(screen('plan'), [], false), frontOf(screen('plan'), [plan, requestOfCall('s1', 'ExitPlanMode', { plan: 'x' })!], false)]).toEqual([null, null]);
    expect(frontOf(screen('plan-field-typed'), [plan], false)).toMatchObject({ shown: null });
    expect(frontOf(screen('plan', (l) => l.replace(/Yes, .*/, 'Go on')), [plan], false)).toMatchObject({ shown: null });
  });
});

test('on Windows a path has its own signs', () => {
  initPlatform('win32');
  const r = asked('a file outside the project'), rows = on(r, (l) => l.map((x) => (x === ' ../elsewhere/new.txt' ? ' ..\\elsewhere\\new.txt' : x)));
  expect(frontOf(rows, [of(r, { file_path: 'C:\\Users\\me\\elsewhere\\new.txt' })], true)).not.toBeNull();
  expect(frontOf(rows, [of(r, { file_path: 'C:\\Users\\me\\other\\new.txt' })], true)).toBeNull();
});

test('only the bottom of a long screen is read', () => {
  const lines = Array.from({ length: 1500 }, (_, i) => `row ${i}`), long: ScreenView = { ...view(lines), inks: lines.map((_, i) => i), before: 'x' };
  expect(bottomOf(long)).toEqual({ ...long, lines: lines.slice(500), undimmed: lines.slice(500), inks: long.inks!.slice(500) });
  expect(bottomOf(view(lines.slice(0, 1000)))).toEqual(view(lines.slice(0, 1000)));
  const command = Array.from({ length: 2000 }, (_, i) => `echo ${i}`).join('\n'), r = of(RUN, { command });
  const tall = view(RUN.lines.flatMap((l) => (l.startsWith(' sh -c') ? command.split('\n').map((c) => ` │ ${c}`) : [l])));
  expect([frontOf(tall, [r], false)?.r, frontOf(bottomOf(tall), [r], false)]).toEqual([r, null]);
});
