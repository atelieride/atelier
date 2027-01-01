import { describe, expect, test } from 'vitest';
import type { ChatItem, ChatNote, ToolWhat } from './types';
import { isQuiet, rowsOf, type ChatRow, type Density } from './work';

let last = 0;
const row = () => ({ id: `i${++last}`, at: last * 1000 });
const think = (ms: number | null = 2000, text = ''): ChatItem => ({ k: 'thinking', ...row(), ms, text });
type Tool = Extract<ChatItem, { k: 'tool' }>;
const tool = (name: string, what: ToolWhat, o: Partial<Tool> = {}): Tool => ({ k: 'tool', ...row(), tool: name, title: null, what, status: 'ok', ms: 10, why: null, decision: null, ...o });
const read = (path = '/p/a.ts', o: Partial<Tool> = {}) => tool('Read', { t: 'read', path, from: null, to: null, media: null }, o);
const search = (o: Partial<Tool> = {}) => tool('Grep', { t: 'search', words: 'x', where: null, found: 1, unit: 'file' }, o);
const edit = (path = '/p/a.ts', o: Partial<Tool> = {}, plan = false) => tool('Edit', { t: 'edit', path, made: false, added: 1, removed: 1, hunks: [], cut: false, plan }, o);
type Run = Extract<ToolWhat, { t: 'run' }>;
const run = (o: Partial<Tool> = {}, w: Partial<Run> = {}) => tool('Bash', { t: 'run', command: 'ls', out: null, exit: 0, tests: null, background: false, ...w }, o);
const mcp = (what: string, o: Partial<Tool> = {}) => tool(`mcp__docs__${what}`, { t: 'mcp', service: 'Docs', tool: what, input: '', out: null }, o);
const other = (name: string) => tool(name, { t: 'other', input: '', out: null });
const words = (md = 'Words.'): ChatItem => ({ k: 'text', ...row(), md });
const agent = (status: 'ok' | 'error' | 'running' = 'ok'): ChatItem => ({ k: 'agent', ...row(), what: 'Look', kind: null, status, steps: 1, ms: 1, report: null, why: null, decision: null });
const question = (): ChatItem => ({ k: 'question', ...row(), questions: [], status: 'ok', answers: [], words: null });
const plan = (): ChatItem => ({ k: 'plan', ...row(), md: '# Plan', status: 'ok', words: null });
const todos = (): ChatItem => ({ k: 'todos', ...row(), items: [] });
const note = (n: ChatNote): ChatItem => ({ k: 'note', ...row(), note: n });

const name = (i: ChatItem) => (i.k === 'tool' ? `${i.what.t}${i.status === 'ok' ? '' : ` ${i.status}`}` : i.k === 'note' ? i.note.t : i.k);
/** The rows, one a word or two: a list of steps in brackets, a file with how many times it was edited. */
const tell = (rows: ChatRow[]) => rows.map((r) => (r.r === 'item' ? name(r.item) : r.r === 'file' ? `${r.items[0]!.what.path.split('/').at(-1)} ×${r.items.length}` : `[${r.more ? '+ ' : ''}${r.items.map(name).join(', ')}]`));
const rows = (items: ChatItem[], density: Density = 'normal', alive = true) => tell(rowsOf(items, density, alive));

describe('normal', () => {
  test('steps that only look go in one line, next to each other', () => {
    expect(rows([think(), read(), read('/p/b.ts'), search(), tool('WebFetch', { t: 'web', url: 'https://example.com', query: null, links: [], out: null }), tool('Skill', { t: 'skill', name: 'x', args: '' }), mcp('Search'), other('ToolSearch')]))
      .toEqual(['[thinking, read, read, search, web, skill, mcp, other]']);
  });

  test('a file, a command, a sub-agent, an answer: each has its own', () => {
    expect(rows([read(), edit(), run(), run(), agent(), words(), read(), question(), plan(), todos(), mcp('Create page'), other('SomethingNew')]))
      .toEqual(['[read]', 'a.ts ×1', 'run', 'run', 'agent', 'text', '[read]', 'question', 'plan', 'todos', 'mcp', 'other']);
  });

  test('what a service is asked for is told apart from what it is told to do, by its verb', () => {
    expect(['Get task', 'List pages', 'Search', 'Find member by name', 'Fetch'].map((t) => isQuiet(mcp(t)))).toEqual([true, true, true, true, true]);
    expect(['Create task', 'Execute', 'Query', 'Send chat message', 'Getaway plan', 'Update'].map((t) => isQuiet(mcp(t)))).toEqual([false, false, false, false, false, false]);
  });

  test('a file edited again and again is one line, as long as nothing comes in between', () => {
    expect(rows([edit(), think(), edit(), edit('/p/b.ts'), edit(), run(), edit()])).toEqual(['a.ts ×2', 'b.ts ×1', 'a.ts ×1', 'run', 'a.ts ×1']);
    expect(rows([edit(), read(), edit()])).toEqual(['a.ts ×1', '[read]', 'a.ts ×1']);
  });

  test('the plan Claude writes for itself is no file of the project', () => {
    expect(rows([read(), edit('/home/.claude/plans/a.md', {}, true), plan()])).toEqual(['[read, edit]', 'plan']);
  });

  test('what went wrong stands alone, whatever it is', () => {
    expect(rows([read(), read('/p/none', { status: 'error' }), read(), edit('/p/a.ts', { status: 'error' }), edit(), agent('error')]))
      .toEqual(['[read]', 'read error', '[read]', 'edit error', 'a.ts ×1', 'agent']);
    expect(rows([read(), read('/p/b', { status: 'stopped' }), read('/p/c', { status: 'lost' })])).toEqual(['[read]', 'read stopped', 'read lost']);
  });

  test('a step the person had to allow stands alone: the answer goes with it', () => {
    const allowed = { decision: { by: 'you' as const, yes: 'once' as const, words: null } };
    expect(rows([read(), read('/etc/hosts', allowed), read()])).toEqual(['[read]', 'read', '[read]']);
    // A file edited twice, allowed once.
    expect(rows([edit(), edit('/p/a.ts', allowed), edit()])).toEqual(['a.ts ×1', 'a.ts ×2']);
  });

  test('thinking alone has a line only when there is something to read, or a long wait to explain', () => {
    expect(rows([think(2000), run(), think(9999), run()])).toEqual(['run', 'run']);
    expect(rows([think(2000, 'Let me see.'), run(), think(10_000), run(), think(6000), think(6000), run()])).toEqual(['[thinking]', 'run', '[thinking]', 'run', '[thinking, thinking]', 'run']);
    // On its way to a line with others.
    expect(rows([run(), think(2000), read()])).toEqual(['run', '[thinking, read]']);
    expect(rows([think(null)])).toEqual([]);
  });

  test('a long list of steps ends in one line that counts the others', () => {
    const many = Array.from({ length: 40 }, () => run());
    expect(rows(many)).toEqual([...Array.from({ length: 12 }, () => 'run'), `[+ ${Array.from({ length: 28 }, () => 'run').join(', ')}]`]);
    // What isn't a step begins the count again, and is never among the others.
    const mixed = [...many.slice(0, 14), read(), think(), edit(), ...many.slice(0, 3), ...many.slice(0, 12), run({}, { tests: { ok: true } }), run()];
    expect(rows(mixed).slice(12)).toEqual(['[+ run, run, read, thinking]', 'a.ts ×1', ...Array.from({ length: 12 }, () => 'run'), '[+ run, run, run]', 'run', 'run']);
  });

  test('in a long list too, a failure and a step the person answered for stand alone', () => {
    const many = Array.from({ length: 13 }, () => run());
    expect(rows([...many, run({ status: 'error' }), run()]).slice(12)).toEqual(['[+ run]', 'run error', 'run']);
    expect(rows([...many, run({ decision: { by: 'you', yes: 'once', words: null } }), run()]).slice(12)).toEqual(['[+ run]', 'run', 'run']);
  });

  test('a line that steps share is one of the list', () => {
    expect(rows(Array.from({ length: 16 }, (_, i) => (i % 2 ? run() : read()))).slice(10)).toEqual(['[read]', 'run', '[+ read, run, read, run]']);
  });

  test('what goes on in the background is never among the others: it may go on for hours', () => {
    const many = Array.from({ length: 13 }, () => run());
    expect(rows([...many, run({ status: 'running' }, { background: true })]).slice(12)).toEqual(['[+ run]', 'run running']);
  });

  test('1,600 steps in a turn are a few lines', () => {
    expect(rowsOf(Array.from({ length: 1600 }, (_, i) => (i % 2 ? read(`/p/${i}`) : search())), 'normal', true)).toHaveLength(1);
    expect(rowsOf(Array.from({ length: 1600 }, () => run()), 'normal', true)).toHaveLength(13);
  });
});

describe('calm', () => {
  test('answers, changed files, failures and tests: nothing else', () => {
    expect(rows([think(20_000), read(), edit(), run(), run({}, { tests: { ok: true, passed: 3 } }), agent(), agent('error'), run({ status: 'error' }), todos(), question(), plan(), mcp('Create page'), edit('/x/.claude/plans/a.md', {}, true), words()], 'calm'))
      .toEqual(['a.ts ×1', 'run', 'agent', 'run error', 'question', 'plan', 'text']);
  });

  test('edits with only steps nobody sees between them are one line', () => {
    expect(rows([edit(), read(), run(), edit(), words(), edit()], 'calm')).toEqual(['a.ts ×2', 'text', 'a.ts ×1']);
  });

  test('notes: what the person did or has to know stays', () => {
    const notes: ChatNote[] = [
      { t: 'command', name: '/context', args: '', out: null, failed: false }, { t: 'shell', command: 'ls', out: null }, { t: 'clear' }, { t: 'compact', auto: true, before: null, after: null, ms: null, words: null },
      { t: 'background', call: null, what: null, agent: false, how: 'ok', exit: 0, text: null }, { t: 'background', call: null, what: null, agent: false, how: 'going', exit: null, text: null },
      { t: 'message', from: null, text: 'x' }, { t: 'scheduled', text: 'x' }, { t: 'hook', hook: 'Stop', did: 'said', text: 'x', prompt: null }, { t: 'info', text: 'x', warns: false }
    ];
    expect(rows(notes.map(note), 'calm')).toEqual(['command', 'shell', 'clear', 'compact', 'message', 'scheduled']);
    const bad: ChatNote[] = [{ t: 'background', call: null, what: null, agent: false, how: 'failed', exit: 1, text: null }, { t: 'hook', hook: 'Stop', did: 'refused', text: 'x', prompt: null }, { t: 'hook', hook: 'Stop', did: 'failed', text: 'x', prompt: null }, { t: 'info', text: 'x', warns: true }, { t: 'error', text: 'x', why: 'busy' }];
    expect(rows(bad.map(note), 'calm')).toEqual(['background', 'hook', 'hook', 'info', 'error']);
    expect(rows([...notes, ...bad].map(note))).toHaveLength(15);
  });
});

test('a step called up where it has no line gets one, closed, where it comes: no other changes for it', () => {
  const items = [edit(), run(), edit(), read(), read(), todos(), words()], [, command, second, , looked, list] = items;
  const up = (density: Density, ...called: ChatItem[]) => rowsOf(items, density, true, new Set(called.map((i) => i.id)));
  expect(tell(up('calm'))).toEqual(['a.ts ×2', 'text']);
  const now = up('calm', command!, looked!, list!);
  expect(tell(now)).toEqual(['a.ts ×2', 'run', 'read', 'todos', 'text']);
  expect(now.slice(1, 4)).toEqual([command, looked, list].map((item) => ({ r: 'item', id: item!.id, item, open: false })));
  expect([now[0], now[4]]).toEqual(up('calm'));
  // One that has a line already, or shares one: that is where it is.
  expect(up('calm', second!)).toEqual(up('calm'));
  expect(up('normal', command!, looked!, list!)).toEqual(up('normal'));
});

test('everything: each step has its own line, open', () => {
  const items = [think(), read(), read(), edit(), edit(), run(), words()];
  const all = rowsOf(items, 'all', true);
  expect(tell(all)).toEqual(['thinking', 'read', 'read', 'a.ts ×1', 'a.ts ×1', 'run', 'text']);
  expect(all.every((r) => r.r === 'work' || r.open)).toBe(true);
});

test('closed at first, but for a plan: a document to read', () => {
  const open = (items: ChatItem[]) => rowsOf(items, 'normal', true).map((r) => r.r !== 'work' && r.open);
  expect(open([edit(), run(), run({ status: 'error' }), agent(), todos(), plan()])).toEqual([false, false, false, false, false, true]);
});

test('in a session that is over, what never came to an end is lost', () => {
  const items = [read('/p/a', { status: 'running' }), run({ status: 'running' }, { background: true }), agent('running'), question()];
  expect(rows(items)).toEqual(['[read running]', 'run running', 'agent', 'question']);
  expect(rows(items, 'normal', false)).toEqual(['read lost', 'run lost', 'agent', 'question']);
  // The very same objects each time: nothing is drawn again for it.
  const [a, b] = [rowsOf(items, 'normal', false), rowsOf(items, 'normal', false)];
  expect(a.map((r) => (r.r === 'item' ? r.item : null))).toEqual(b.map((r) => (r.r === 'item' ? r.item : null)));
  expect(a.every((r, i) => r.r === 'item' && r.item === (b[i] as typeof r).item)).toBe(true);
});

test('more steps never change what is above the last row, at any density', () => {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const make = [() => think(random(3) ? 2000 : 12_000), read, () => read('/p/b'), search, run, run, run, () => run({ status: 'error' }), edit, edit, () => edit('/p/b.ts'), words, () => agent(), todos, () => other('X')];
  for (let round = 0; round < 60; round++) {
    const items = Array.from({ length: 40 }, () => make[random(make.length)]!());
    for (const density of ['calm', 'normal', 'all'] as const) {
      let was: ChatRow[] = [];
      for (let n = 1; n <= items.length; n++) {
        const now = rowsOf(items.slice(0, n), density, true);
        expect(now.slice(0, Math.max(0, was.length - 1))).toEqual(was.slice(0, -1));
        expect(now.map((r) => r.id).slice(0, was.length)).toEqual(was.map((r) => r.id));
        was = now;
      }
    }
  }
});

test('a line of its own and one it shares have different ids', () => {
  const items = [read(), read()];
  expect(rowsOf(items, 'normal', true)[0]!.id).not.toBe(rowsOf(items, 'all', true)[0]!.id);
});
