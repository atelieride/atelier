import { atHand } from '@shared/chat/live';
import { describe, expect, test } from 'vitest';
import { begins, calls, hear, on, part, row, type Told } from '../../../tests/support/chat-live';
import { took } from '../../../tests/support/in-time';
import { changeSoFar, endOf, tailOf, writtenOf } from './written';

/** A call of which so much was told. */
const of = (tool: string, input: Record<string, unknown>, ...parts: Record<string, string>[]) => {
  const told = parts.flatMap((p) => Object.entries(p).map(([field, s]): Told => part(0, field, s)));
  return writtenOf(atHand(hear(on, 1000, begins(), { t: 'step', n: 1 }, calls(0, tool), ...told, calls(0, tool, input))).at(-1)!);
};

describe('what there is to see of a call while it is written', () => {
  test('a file’s text, in the language of its name once that is known', () => {
    expect(of('Write', {}, { content: 'const a' })).toEqual({ t: 'text', text: 'const a', lang: null });
    expect(of('Write', { file_path: '/shop/a.ts' }, { file_path: '/shop/a.ts', content: 'const a' }, { content: ' = 1;' })).toEqual({ t: 'text', text: 'const a = 1;', lang: 'typescript' });
    expect(of('NotebookEdit', { notebook_path: '/shop/a.ipynb' }, { new_source: 'print(1)' })).toMatchObject({ t: 'text', text: 'print(1)' });
    expect(of('Write', { file_path: '/home/.claude/plans/a-b-c.md' }, { content: '# Plan\n' })).toEqual({ t: 'text', text: '# Plan\n', lang: 'markdown' });
  });

  test('a command, a prompt, a message', () => {
    expect(of('Bash', {}, { command: 'npm te' })).toEqual({ t: 'text', text: 'npm te', lang: 'shellscript' });
    // What comes behind it is about it, and it stays.
    expect(of('Bash', { command: 'npm test' }, { command: 'npm test', description: 'Run the' })).toMatchObject({ text: 'npm test' });
    expect(of('PowerShell', {}, { command: 'Get-Item' })).toMatchObject({ text: 'Get-Item' });
    expect(of('REPL', {}, { code: 'await x()' })).toEqual({ t: 'text', text: 'await x()', lang: 'javascript' });
    expect(of('Agent', {}, { description: 'Look around', subagent_type: 'Explore', prompt: 'Find every' })).toEqual({ t: 'text', text: 'Find every', lang: null });
    expect(of('SendMessage', { to: 'reviewer' }, { to: 'reviewer', message: 'And the' })).toMatchObject({ text: 'And the' });
  });

  test('of a tool nobody knows, a text that is long enough to be one', () => {
    const long = 'The tiers are in a file of their own, so they can change without the total. '.repeat(2);
    expect(of('mcp__docs__create', { title: 'Tiers' }, { title: 'Tiers', id: 'a1' })).toBeNull();
    expect(of('mcp__docs__create', { title: 'Tiers' }, { title: 'Tiers', body: long })).toEqual({ t: 'text', text: long, lang: null });
    expect(of('mcp__docs__create', {}, { body: '# Tiers\n' })).toMatchObject({ text: '# Tiers\n' });
    // Of two, the one that came last.
    expect(of('mcp__docs__create', {}, { body: long, html: `<p>${long}` })).toMatchObject({ text: `<p>${long}` });
  });

  test('nothing yet: no text, or nothing in it that shows', () => {
    expect([of('Write', {}), of('Write', { file_path: '/a.ts' }, { file_path: '/a.ts' }), of('Write', {}, { content: ' \n\n' }), of('Bash', {}, { command: '' }), of('Read', { file_path: '/a.ts' }, { file_path: '/a.ts' })]).toEqual([null, null, null, null, null]);
  });

  test('a change: what is there now, then what takes its place', () => {
    expect(of('Edit', { file_path: '/a.ts' }, { file_path: '/a.ts', old_string: 'one\ntw' })).toEqual({ t: 'change', old: 'one\ntw', now: null, lang: 'typescript' });
    expect(of('Edit', { file_path: '/a.ts' }, { old_string: 'one\ntwo', new_string: 'o' })).toEqual({ t: 'change', old: 'one\ntwo', now: 'o', lang: 'typescript' });
    // Lines put in where there were none.
    expect(of('Edit', { file_path: '/a.ts' }, { new_string: 'one' })).toEqual({ t: 'change', old: '', now: 'one', lang: 'typescript' });
    expect(of('Edit', { file_path: '/a.ts' }, { file_path: '/a.ts' })).toBeNull();
  });

  test('finished, it is still there until the transcript has it', () => {
    const s = hear(on, 1000, begins(), { t: 'step', n: 1 }, calls(0, 'Write'), part(0, 'content', 'one\n'), row(0));
    expect(writtenOf(s.blocks[0]!)).toMatchObject({ text: 'one\n' });
  });
});

describe('the end of a text', () => {
  test('its last lines, and which they are', () => {
    expect(tailOf('a\nb\nc\nd', 3)).toEqual({ lines: ['b', 'c', 'd'], from: 2 });
    expect(tailOf('a\nb', 3)).toEqual({ lines: ['a', 'b'], from: 1 });
    // A line begins with its first letter, not where the one before it ends.
    expect(tailOf('a\nb\n', 3)).toEqual({ lines: ['a', 'b'], from: 1 });
    expect(tailOf('a\n\n', 3)).toEqual({ lines: ['a', ''], from: 1 });
    expect(tailOf('a\r\nb\r\nc\r', 2)).toEqual({ lines: ['b', 'c'], from: 2 });
  });

  test('of a line longer than there is room for, enough of its end, that begins in the same place while more of it comes', () => {
    const line = (n: number) => 'abcdefghij'.repeat(n / 10);
    expect(endOf(line(8000))).toBe(line(8000));
    const ends = [8010, 9000, 11_990, 12_000, 13_000].map((n) => endOf(line(n)).length);
    expect(ends).toEqual([4010, 5000, 7990, 4000, 5000]);
    expect(line(9000).endsWith(endOf(line(9000)))).toBe(true);
  });

  test('a long one costs nothing', () => {
    const text = 'const x = 1;\n'.repeat(100_000);
    expect(tailOf(text, 6)).toMatchObject({ from: 99_995 });
    expect(took(() => { for (let i = 0; i < 20; i++) tailOf(text + i, 6); }, 600)).toBeLessThan(600);
  });
});

describe('a change as far as it is written', () => {
  const says = (old: string, now: string | null) => changeSoFar(old, now).map((l) => l.sign + l.text);

  test('what is there now, until what takes its place begins', () => {
    expect(says('one\ntwo', null)).toEqual([' one', ' two']);
  });

  test('lines that stay, new ones, and those that went once the change is past them', () => {
    const old = 'open {\n  sum\n  done\n}';
    expect(says(old, 'op')).toEqual([' op']);
    expect(says(old, 'open {\n')).toEqual([' open {']);
    // It may still be the one that is there.
    expect(says(old, 'open {\n  s')).toEqual([' open {', '   s']);
    expect(says(old, 'open {\n  tiers(sum)')).toEqual([' open {', '+  tiers(sum)']);
    expect(says(old, 'open {\n  tiers(sum)\n  done\n')).toEqual([' open {', '-  sum', '+  tiers(sum)', '   done']);
    expect(says(old, 'open {\n  first\n  sum\n')).toEqual([' open {', '+  first', '   sum']);
    expect(says(old, 'open {\n  done\n}')).toEqual([' open {', '-  sum', '   done', ' }']);
    expect(says('', 'one\ntwo')).toEqual(['+one', '+two']);
  });

  test('a line that is everywhere doesn’t say where the change is', () => {
    expect(says('a {\n  x\n}\nb {\n  y\n}', 'a {\n  z\n}\n')).toEqual([' a {', '+  z', '+}']);
    expect(says('a {\n  x\n}\nb {\n  y\n}', 'a {\n  z\n}\nb {\n')).toEqual([' a {', '-  x', '-}', '+  z', '+}', ' b {']);
  });

  test('a long one is quick, whatever is in it', () => {
    const lines = Array.from({ length: 4000 }, (_, i) => `line ${i % 7}${i}`), old = lines.join('\n'), now = lines.map((l, i) => (i % 3 ? l : `${l}!`)).join('\n');
    expect(took(() => { expect(changeSoFar(old, now).length).toBeGreaterThan(4000); }, 1500)).toBeLessThan(1500);
  });

  test('also one whose lines are all alike', () => {
    const old = 'x,0,0\n'.repeat(20_000), now = `y,1\n${'x,0,0\n'.repeat(20_000)}`;
    expect(took(() => { expect(changeSoFar(old, now)).toHaveLength(20_001); }, 200)).toBeLessThan(200);
  });
});
