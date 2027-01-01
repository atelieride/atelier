import { describe, expect, test } from 'vitest';
import type { Among } from '@shared/chat/find';
import type { ChatItem, ChatNote, ChatPrompt, ChatTurn, Decision, Hunk, ToolWhat } from '@shared/chat/types';
import type { Density } from '@shared/chat/work';
import { pasted } from '../../../../tests/support/pasted';
import { looked } from './match';
import { hitsIn, partsOf, promptParts } from './parts';
import { wayTo } from './way';

type Tool = Extract<ChatItem, { k: 'tool' }>;
const at = { at: 1 };
const text = (id: string, md: string): ChatItem => ({ ...at, id, k: 'text', md });
const tool = (id: string, what: ToolWhat, o: Partial<Tool> = {}): ChatItem => ({ ...at, id, k: 'tool', tool: 'X', title: null, what, status: 'ok', ms: 5, why: null, decision: null, ...o });
const note = (id: string, n: ChatNote): ChatItem => ({ ...at, id, k: 'note', note: n });
const out = (t: string) => ({ text: t, lines: t.split('\n').length, cut: false });
const run = (command: string, printed = 'a total'): ToolWhat => ({ t: 'run', command, out: out(printed), exit: null, tests: null, background: false });
const read = (path: string): ToolWhat => ({ t: 'read', path, from: null, to: null, media: null });
const web = (query: string, title: string): ToolWhat => ({ t: 'web', url: null, query, links: [{ title, url: 'https://example.com/a' }], out: null });
const edit = (path: string, hunks: Hunk[]): ToolWhat => ({ t: 'edit', path, made: false, added: 1, removed: 1, hunks, cut: false, plan: false });
const lines = (n: number, last: string): Hunk[] => [{ oldStart: 1, newStart: 1, lines: Array.from({ length: n }, (_, i) => (i === n - 1 ? `+${last}` : ` line ${i}`)) }];
const turn = (id: string, items: ChatItem[], o: Partial<ChatTurn> = {}): ChatTurn => ({ id, at: 1, prompt: { text: 'Go on', command: null, images: [] }, items, end: { at: 1, how: 'done', ms: 5 }, ...o });

/** The way to the `n`th time a row of the turn says "total"; what opens, and what closes with a dash before it. */
function way(t: ChatTurn, item: string | null, n: number, { density = 'normal', turns = [t], among = 'all', called }: { density?: Density; turns?: ChatTurn[]; among?: Among; called?: string[] } = {}) {
  const i = t.items.find((x) => x.id === item) ?? null, hits = hitsIn(i ? partsOf(i) : promptParts(t.id, t.prompt!), looked('total')!, among);
  const w = wayTo(hits[n]!, { turns, turn: t, item: i, density, alive: true, ...(called ? { called: new Set(called) } : {}) });
  return { at: w.at, open: w.open.map(([id, open]) => (open ? id : `-${id}`)), ...(w.calls === null ? {} : { calls: w.calls }) };
}

describe('what a part of a row is behind', () => {
  test('a line of its own: its words are there, what it did is under it', () => {
    const t = turn('t', [tool('x', run('npx tsc total'))]);
    expect([way(t, 'x', 0), way(t, 'x', 1)]).toEqual([{ at: 'x|name', open: [] }, { at: 'x|out', open: ['x'] }]);
  });

  test('steps that share a line: that one first, then the step’s own', () => {
    const t = turn('t', [tool('a', read('/shop/a.ts')), tool('b', read('/shop/total.ts')), tool('c', web('total', 'The total'))]);
    expect([way(t, 'b', 0), way(t, 'c', 0), way(t, 'c', 1)]).toEqual([
      { at: 'b|name', open: ['work:a'] }, { at: 'c|name', open: ['work:a'] }, { at: 'c|link:0', open: ['work:a', 'c'] }
    ]);
    // Alone, its line has the name of the one it would share.
    const one = turn('t', [tool('c', web('total', 'The total'))]);
    expect([way(one, 'c', 0), way(one, 'c', 1)]).toEqual([{ at: 'c|name', open: [] }, { at: 'c|link:0', open: ['work:c'] }]);
    // Where each step has a line, there is no other.
    expect(way(t, 'c', 1, { density: 'all' })).toEqual({ at: 'c|link:0', open: ['c'] });
  });

  test('the edits of one file: under one line, that has its name once', () => {
    const t = turn('t', [tool('a', edit('/shop/total.ts', lines(3, 'x'))), tool('b', edit('/shop/total.ts', lines(5, 'total')))]);
    expect([way(t, 'a', 0), way(t, 'b', 0), way(t, 'b', 1)]).toEqual([{ at: 'a|name', open: [] }, { at: 'a|name', open: [] }, { at: 'b|4', open: ['file:a'] }]);
    expect(way(t, 'b', 0, { density: 'all' })).toEqual({ at: 'b|name', open: [] });
    const failed = turn('t', [tool('a', edit('/shop/total.ts', lines(3, 'total')), { status: 'error', why: 'Not found' })]);
    expect(way(failed, 'a', 1)).toEqual({ at: 'a|2', open: ['a'] });
  });

  test('the rest of a long change', () => {
    const t = turn('t', [tool('a', edit('/shop/x.ts', lines(61, 'total'))), tool('b', edit('/shop/y.ts', lines(90, 'total'))), tool('c', edit('/shop/z.ts', lines(90, 'x').map((h) => ({ ...h, lines: ['+total', ...h.lines] }))))]);
    // So few lines more than the first ones are there from the beginning.
    expect([way(t, 'a', 0), way(t, 'b', 0), way(t, 'c', 0)]).toEqual([{ at: 'a|60', open: ['file:a'] }, { at: 'b|89', open: ['file:b', 'b:all'] }, { at: 'c|0', open: ['file:c'] }]);
  });

  test('a question, what was chosen, the other choices', () => {
    const q = (question: string) => ({ question, header: null, several: false, options: [{ label: 'The total', description: null, preview: null }, { label: 'Each total', description: null, preview: null }] });
    const t = turn('t', [{ ...at, id: 'x', k: 'question', questions: [q('One?'), q('Which total?')], answers: [['No'], ['The total']], status: 'ok', words: 'The total only' }]);
    expect([0, 1, 2, 3, 4, 5].map((n) => way(t, 'x', n))).toEqual([
      { at: 'x:0|o0', open: ['x:0'] }, { at: 'x:0|o1', open: ['x:0'] }, { at: 'x:1|q', open: [] }, { at: 'x:1|a0', open: [] }, { at: 'x:1|o1', open: ['x:1'] }, { at: 'x|words', open: [] }
    ]);
  });

  test('what was refused, its reason, what it would have done', () => {
    const decision: Decision = { by: 'you', yes: null, words: 'the total is right' };
    const t = turn('t', [tool('x', run('cat total\ncat total', ''), { status: 'error', why: 'No', decision })]);
    expect([way(t, 'x', 0), way(t, 'x', 1), way(t, 'x', 2)]).toEqual([{ at: 'x|said', open: [] }, { at: 'x|why', open: [] }, { at: 'x|given', open: ['said:x'] }]);
  });

  test('why it went wrong is under its line only while that is closed', () => {
    const t = turn('t', [tool('x', { t: 'web', url: 'https://example.com/a', query: null, links: [], out: null }, { status: 'error', why: 'No total' })]);
    expect(way(t, 'x', 0)).toEqual({ at: 'x|first', open: ['-x'] });
  });

  test('a list of things to do, a command with what it answered, a long prompt that was scheduled', () => {
    const t = turn('t', [
      { ...at, id: 'x', k: 'todos', items: [{ text: 'a', status: 'pending' }, { text: 'the total', status: 'pending' }] },
      note('c', { t: 'command', name: '/total', args: '', out: out('a\ntotal'), failed: false }), note('h', { t: 'scheduled', text: 'One\nmore total' })
    ]);
    expect([way(t, 'x', 0), way(t, 'c', 0), way(t, 'c', 1), way(t, 'h', 0)]).toEqual([{ at: 'x|todo:1', open: ['x'] }, { at: 'c|name', open: [] }, { at: 'c|out', open: ['c'] }, { at: 'h/0', open: ['h'] }]);
  });

  test('turns gone back from', () => {
    const [a, b, c] = [turn('a', [text('ax', 'total')], { left: true }), turn('b', [tool('bx', run('ls'))], { left: true }), turn('c', [])];
    expect([way(a!, 'ax', 0, { turns: [a!, b!, c!] }), way(b!, 'bx', 0, { turns: [a!, b!, c!] })]).toEqual([{ at: 'ax/0', open: ['left:b'] }, { at: 'bx|out', open: ['left:b', 'bx'] }]);
    // What was going on there isn't any more: it shares no line.
    const on = turn('l', [tool('x', read('/shop/a.ts')), tool('y', read('/shop/total.ts'), { status: 'running' })]), l = { ...on, left: true as const };
    expect([way(l, 'y', 0, { turns: [l, c!] }).open, way(on, 'y', 0).open]).toEqual([['left:l'], ['work:x']]);
  });
});

describe('in a text', () => {
  const code = (n: number) => `\`\`\`ts\n${'x\n'.repeat(n)}total\n\`\`\``;
  test('its words are there; a section that folds opens, one in the other too, and the rest of a long code', () => {
    const t = turn('t', [text('x', `total\n\n<details><summary>The total</summary>\n\none total\n\n- a\n- <details><summary>b</summary>\n\n  ${code(3).replaceAll('\n', '\n  ')}\n\n  </details>\n\n</details>`), text('y', `a\n\n${code(29)}\n\n${code(30)}`)]);
    expect([0, 1, 2].map((n) => way(t, 'x', n))).toEqual([{ at: 'x/0', open: [] }, { at: 'x/1', open: [] }, { at: 'x/1.0', open: ['x/1'] }]);
    const deep = way(t, 'x', 3);
    expect(deep.open).toEqual(['x/1', ...(deep.at.startsWith('x/1.1.1.') ? [deep.at.slice(0, deep.at.lastIndexOf('.'))] : [])]);
    expect([way(t, 'y', 0), way(t, 'y', 1)]).toEqual([{ at: 'y/1', open: [] }, { at: 'y/2', open: ['y/2:all'] }]);
  });

  test('what is quoted, what is noted, what stands at the foot', () => {
    const quoted = (before: string) => `${before}\n${code(30).replace(/^/gm, '> ')}`;
    for (const [what, md] of [['a quote', quoted('> a\n>')], ['a notice', quoted('> [!NOTE]\n> a\n>')], ['a note', `a[^1]\n\n[^1]: a\n\n    ${code(30).replaceAll('\n', '\n    ')}`]] as const) {
      const { at, open } = way(turn('t', [text('x', md)]), 'x', 0);
      expect(at, what).toMatch(/^x\/\d\.1$/);
      expect(open, what).toEqual([`${at}:all`]);
    }
  });

  test('of an agent’s report, of a plan, of what was thought', () => {
    const long = code(40);
    const t = turn('t', [
      { ...at, id: 'x', k: 'agent', what: 'Look', kind: 'Explore', status: 'ok', steps: 3, ms: 5, report: `a\n\n${long}`, why: null, decision: null },
      { ...at, id: 'p', k: 'plan', md: '# The total', status: 'ok', words: null }, { ...at, id: 'h', k: 'thinking', ms: 9, text: 'the total' }
    ]);
    expect([way(t, 'x', 0), way(t, 'p', 0), way(t, 'h', 0)]).toEqual([{ at: 'x:report/1', open: ['x', 'x:report/1:all'] }, { at: 'p/0', open: ['p'] }, { at: 'h/0', open: ['work:h'] }]);
    // What it was asked is on its line.
    const asked = turn('t', [{ ...at, id: 'x', k: 'agent', what: 'Look for the total', kind: 'Explore', status: 'ok', steps: 3, ms: 5, report: 'a', why: null, decision: null }]);
    expect(way(asked, 'x', 0)).toEqual({ at: 'x|lead', open: [] });
  });

  test('of a message to an agent, and of what it answered', () => {
    const t = turn('t', [tool('m', { t: 'message', to: 'Ada', about: null, text: 'a\n\ntotal', report: `a\n\n${code(40)}` })]);
    expect([way(t, 'm', 0), way(t, 'm', 1)].map((w) => [w.at, w.open.at(-1)])).toEqual([['m/1', 'm'], ['m:report/1', 'm:report/1:all']]);
  });
});

describe('in a prompt', () => {
  const asked = (prompt: Partial<ChatPrompt>) => turn('t', [], { prompt: { command: null, images: [], text: '', ...prompt } });
  test('its words; the rest of a long one', () => {
    const t = asked({ text: `The total.\n${'x\n'.repeat(30)}The total.` });
    expect([way(t, null, 0), way(t, null, 1)]).toEqual([{ at: 'prompt:t', open: [] }, { at: 'prompt:t', open: ['prompt:t'] }]);
    expect(way(asked({ text: 'The total.' }), null, 0).open).toEqual([]);
  });
  test('a long text pasted in it stands there as one word: past the part that is shown, that opens first', () => {
    const paste = `${'line\n'.repeat(40)}total`;
    expect([0, 1].map((n) => way(asked(pasted(`See «${paste}» for the total`)), null, n))).toEqual([{ at: 'prompt:t', open: [] }, { at: 'paste:t:1', open: [] }]);
    expect([0, 1].map((n) => way(asked(pasted(`${'word '.repeat(400)}«${paste}» for the total`)), null, n))).toEqual([{ at: 'prompt:t', open: ['prompt:t'] }, { at: 'paste:t:1', open: ['prompt:t'] }]);
    // The word that stands for it counts for all it is long.
    expect(way(asked(pasted(`${`«${paste}» `.repeat(4)}${'word '.repeat(225)}total`)), null, 0)).toEqual({ at: 'prompt:t', open: ['prompt:t'] });
    // Not one that comes after it.
    expect(way(asked(pasted(`${'word '.repeat(230)}total «${paste}» «${paste}» «${paste}»${' word'.repeat(20)}`)), null, 0)).toEqual({ at: 'prompt:t', open: [] });
  });
});

describe('at the density that shows the least', () => {
  test('a step without a line is called up, and opened there', () => {
    const t = turn('t', [tool('a', read('/shop/total.ts')), text('m', 'x'), tool('r', run('ls')), { ...at, id: 'o', k: 'todos', items: [{ text: 'total', status: 'pending' }] }]);
    const calm = (item: string, called?: string[]) => way(t, item, 0, { density: 'calm', ...(called ? { called } : {}) });
    expect([calm('a'), calm('r'), calm('o'), calm('a', ['a'])]).toEqual([
      { at: 'a|name', open: [], calls: 'a' }, { at: 'r|out', open: ['r'], calls: 'r' }, { at: 'o|todo:0', open: ['o'], calls: 'o' }, { at: 'a|name', open: [] }
    ]);
    expect(way(t, 'r', 0)).toEqual({ at: 'r|out', open: ['r'] });
  });
  test('one with a line all the same: only what was said of it is', () => {
    const t = turn('t', [tool('a', edit('/shop/total.ts', lines(3, 'x')), { decision: { by: 'you', yes: 'once', words: 'mind the total' } })]);
    expect([way(t, 'a', 0, { density: 'calm' }), way(t, 'a', 1, { density: 'calm' }), way(t, 'a', 0)]).toEqual([{ at: 'a|why', open: [], calls: 'a' }, { at: 'a|name', open: [] }, { at: 'a|why', open: [] }]);
    expect(way(t, 'a', 0, { density: 'calm', called: ['a'] })).toEqual({ at: 'a|why', open: [] });
    // Why something was refused is there with it.
    const no = turn('t', [tool('n', run('ls', ''), { status: 'error', why: 'No', decision: { by: 'you', yes: null, words: 'the total is right' } })]);
    expect(way(no, 'n', 0, { density: 'calm' })).toEqual({ at: 'n|why', open: [] });
  });
});
