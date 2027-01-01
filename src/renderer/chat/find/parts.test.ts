import { describe, expect, test, vi } from 'vitest';
import type { ChatItem, ChatNote, ChatPrompt, Output, ToolWhat } from '@shared/chat/types';
import type { Among } from '@shared/chat/find';
import { took } from '../../../../tests/support/in-time';
import { pasted } from '../../../../tests/support/pasted';
import { looked } from './match';
import { ansiLines } from '@shared/chat/ansi';
import { hitsIn, isCut, partsOf, printed, promptParts, withWhole, worth } from './parts';

const row = { id: 'x', at: 1 };
const text = (md: string): ChatItem => ({ ...row, k: 'text', md });
const tool = (what: ToolWhat, o: Partial<Extract<ChatItem, { k: 'tool' }>> = {}): ChatItem => ({ ...row, k: 'tool', tool: 'X', title: null, what, status: 'ok', ms: 5, why: null, decision: null, ...o });
const agent = (o: Partial<Extract<ChatItem, { k: 'agent' }>> = {}): ChatItem => ({ ...row, k: 'agent', what: 'Look at the cart', kind: 'Explore', status: 'ok', steps: 3, ms: 5, report: null, why: null, decision: null, ...o });
const note = (n: ChatNote): ChatItem => ({ ...row, k: 'note', note: n });
const out = (t: string, cut = false): Output => ({ text: t, lines: t.split('\n').length, cut });
const run = (command: string, printed: string | null = null, o: Partial<Extract<ToolWhat, { t: 'run' }>> = {}): ToolWhat => ({ t: 'run', command, out: printed === null ? null : out(printed), exit: null, tests: null, background: false, ...o });
const edit = (path: string, lines: string[], o: Partial<Extract<ToolWhat, { t: 'edit' }>> = {}): ToolWhat => ({ t: 'edit', path, made: false, added: 1, removed: 1, hunks: lines.length > 0 ? [{ oldStart: 3, newStart: 3, lines }] : [], cut: false, plan: false, ...o });

/** Where `words` are found: each place and the words there. */
function find(i: ChatItem, words: string, among: Among = 'all'): string[] {
  const at = new Map([...partsOf(i)].map((p) => [p.at, p]));
  return hitsIn(partsOf(i), looked(words)!, among).map((h) => `${h.at.slice(1)} ${at.get(h.at)!.text.slice(h.from, h.to)}`);
}

describe('what Claude says', () => {
  test('its words, whatever marks are among them, each part by its name', () => {
    expect(find(text('The **to**tal.\n\n- a *total*\n- `total()`\n  - [to](https://example.com/total)tal'), 'total')).toEqual(['/0 total', '/1.0.0 total', '/1.1.0 total', '/1.1.1.0.0 total']);
    expect(find(text('one\ntotal<br>two'), 'one total two')).toEqual(['/0 one\ntotal\ntwo']);
  });

  test('two paragraphs, two cells and two items are never one', () => {
    expect(find(text('the\n\ntotal\n\n| the | total |\n|---|---|\n| the | total |\n\n- the\n- total'), 'the total')).toEqual([]);
    expect(find(text('| a | total |\n|---|---|\n| the total | b |'), 'total')).toEqual(['/0 total', '/0 total']);
  });

  test('code as it is drawn: a change without its signs, a terminal without its codes', () => {
    expect(find(text('```ts\nconst total = 1;\n```'), 'const total')).toEqual(['/0 const total']);
    expect(find(text('```diff\n+total = 1\n-total = 2\n```'), '+total')).toEqual([]);
    expect(find(text('```diff\n+total = 1\n-total = 2\n```'), 'total')).toEqual(['/0 total', '/0 total']);
    expect(find(text('```ansi\n\u001b[1mto\u001b[0mtal\n```'), 'total')).toEqual(['/0 total']);
    // The language it is in is no word of it.
    expect(find(text('```total\nx\n```'), 'total')).toEqual([]);
  });

  test('a section that folds, by its title and by what is in it; a box without its name', () => {
    const md = '<details><summary>The total</summary>\n\nmore of the total\n\n</details>\n\n> [!NOTE]\n> a total';
    expect(find(text(md), 'total')).toEqual(['/0 total', '/0.0 total', '/1.0 total']);
    expect(find(text(md), 'note')).toEqual([]);
  });

  test('a note’s number is between its words, a picture stands apart', () => {
    expect(find(text('the[^1] total\n\n[^1]: its total'), 'the total')).toEqual(['/0 the total']);
    expect(find(text('the ![total](a.png) total'), 'total')).toEqual(['/0 total']);
    expect(find(text('the ![x](a.png) total'), 'the total')).toEqual([]);
  });

  test('thinking', () => { expect(find({ ...row, k: 'thinking', ms: 5000, text: 'the *total* first' }, 'total')).toEqual(['/0 total']); });
});

describe('a step: what it was about, never the words Atelier says it with', () => {
  test('a file, by its name or by the end of its path', () => {
    const read = tool({ t: 'read', path: '/Users/me/shop/src/cart/total.ts', from: 3, to: 9, media: null });
    expect(find(read, 'total.ts')).toEqual(['|name total.ts']);
    expect(find(read, 'cart/total')).toEqual(['|name total']);
    expect(find(read, 'src/cart/total.ts')).toEqual(['|name total.ts']);
    for (const words of ['read', 'lines', 'src', 'src/cart', 'shop']) expect(find(read, words), words).toEqual([]);
    expect(find(tool({ t: 'read', path: 'C:\\shop\\src\\total.ts', from: null, to: null, media: null }), 'src/total')).toEqual(['|name total']);
  });

  test('a search and where it was; a folder', () => {
    const search = tool({ t: 'search', words: 'applyTotal', where: '/Users/me/shop/total', found: 2, unit: 'file' });
    expect(find(search, 'total')).toEqual(['|name Total', '|tail total']);
    expect(find(search, 'shop/total')).toEqual(['|tail total']);
    expect(find(search, 'searched')).toEqual([]);
    expect(find(tool({ t: 'search', words: '', where: '/Users/me/shop/total', found: 2, unit: 'file' }), 'total')).toEqual(['|name total']);
  });

  test('a command: once, though its line has it too; past the line, in what opens', () => {
    const long = `npx vitest run total\nnpx tsc total`;
    expect(find(tool(run(long, 'the total\n2 total')), 'total')).toEqual(['|name total', '|given total', '|out total', '|out total']);
    expect(find(tool(run(`echo ${'x '.repeat(80)} total`)), 'total')).toEqual(['|given total']);
    // Its line has Claude's own words for it: the command is what opens.
    expect(find(tool(run('npx vitest run total'), { title: 'Check the total' }), 'total')).toEqual(['|lead total', '|given total']);
    expect(find(tool(run('sleep 9', null, { background: true }), { title: 'Wait' }), 'background')).toEqual([]);
  });

  test('what it printed, as it is left on the screen', () => {
    expect(find(tool(run('x', '\u001b[32mto\u001b[0mtal\r\n50%\r100% total\n\n')), 'total')).toEqual(['|out total', '|out total']);
    expect(find(tool(run('x', '10%\r20%')), '10%')).toEqual([]);
    expect(find(tool(run('x', 'the\ntotal')), 'the total')).toEqual(['|out the\ntotal']);
  });

  test('what went wrong: the line of what it printed that says so, once; or what only its line has', () => {
    expect(find(tool(run('x', 'ok\nError: no total', { exit: 1 }), { status: 'error', why: 'Error: no total' }), 'no total')).toEqual(['|out no total']);
    expect(find(tool(run('x', null), { status: 'error', why: 'It took too long: no total' }), 'no total')).toEqual(['|first no total']);
    expect(find(tool({ t: 'read', path: '/a/b.ts', from: null, to: null, media: null }, { status: 'error', why: 'No total here' }), 'total')).toEqual(['|first total']);
    // As long as it went well nothing says it.
    expect(find(tool(run('x', null), { why: 'no total' }), 'total')).toEqual([]);
  });

  test('a change: its file, and its lines one by one', () => {
    const change = tool(edit('/Users/me/shop/total.ts', [' the', '-the total', '+the', '+total', '\\ No newline at end of file']));
    expect(find(change, 'total')).toEqual(['|name total', '|1 total', '|3 total']);
    expect(find(change, 'the total')).toEqual(['|1 the total']);
    expect(find(change, 'newline')).toEqual([]);
    expect(find(tool(edit('/Users/me/plans/total.md', [], { plan: true })), 'total')).toEqual([]);
  });

  test('a page, with all of its address once; what a search of the web found', () => {
    const page = (o: object) => tool({ t: 'web', url: 'https://www.example.com/total/?by=total#total', query: null, links: [], out: null, ...o });
    expect(find(page({ out: out('the total') }), 'total')).toEqual(['|name total', '|url total', '|url total', '|out total']);
    // Nothing opens under it: its line is all there is.
    expect(find(page({}), 'total')).toEqual(['|name total']);
    expect(find(tool({ t: 'web', url: null, query: 'how to total', links: [{ title: 'A total', url: 'https://www.total.example/x' }], out: out('total') }), 'total')).toEqual(['|name total', '|link:0 total', '|host:0 total', '|out total']);
  });

  test('a service, a tool nobody knows, code, a skill, words for an agent, a task that was stopped', () => {
    expect(find(tool({ t: 'mcp', service: 'Totals', tool: 'Search', input: 'query: the total\nmore: total', out: out('total') }), 'total')).toEqual(['|lead Total', '|name total', '|given total', '|out total']);
    expect(find(tool({ t: 'other', input: 'title: the total', out: null }, { tool: 'Totaler' }), 'total')).toEqual(['|lead Total', '|name total']);
    expect(find(tool({ t: 'other', input: 'title: the total', out: null }, { tool: 'ToolSearch' }), 'tools')).toEqual([]);
    expect(find(tool({ t: 'code', code: 'total()', out: out('total') }), 'total')).toEqual(['|given total', '|out total']);
    expect(find(tool({ t: 'skill', name: 'shop:total', args: 'a total' }), 'total')).toEqual(['|name total', '|given total']);
    expect(find(tool({ t: 'message', to: 'total', about: 'the total', text: 'a **to**tal', report: 'total' }), 'total')).toEqual(['|name total', '|tail total', '/0 total', ':report/0 total']);
    expect(find(tool({ t: 'stop', what: 'npm run total' }), 'total')).toEqual(['|name total']);
    expect(find(tool({ t: 'stop', what: null }), 'task')).toEqual([]);
  });

  test('an agent: what it was for, what it answered, why it didn’t', () => {
    expect(find(agent({ what: 'The total', report: 'the **to**tal' }), 'total')).toEqual(['|lead total', ':report/0 total']);
    expect(find(agent({ status: 'error', why: 'no total' }), 'total')).toEqual(['|first total']);
  });

  test('who let it go on, by their words; what was refused, in the place of the step', () => {
    const yes = { by: 'you', yes: 'once', words: 'mind the total' } as const, no = { by: 'you', yes: null, words: 'not the total' } as const;
    expect(find(tool(run('npm run total'), { decision: yes }), 'total')).toEqual(['|why total', '|name total']);
    expect(find(tool(run('npm run total'), { decision: no, status: 'error', why: 'rejected' }), 'total')).toEqual(['|said total', '|why total']);
    expect(find(tool(run('npm run x\nnpm run total'), { decision: no, status: 'error' }), 'total')).toEqual(['|why total', '|given total']);
    expect(find(tool(edit('/Users/me/shop/total.ts', ['+total']), { decision: { ...no, words: null }, status: 'error' }), 'total')).toEqual(['|said total', '|0 total']);
    expect(find(tool(edit('/Users/me/shop/total.ts', []), { decision: { ...no, words: null }, status: 'error' }), 'shop/total')).toEqual(['|said total']);
    for (const words of ['change', 'denied', 'rejected']) expect(find(tool(edit('/a/b.ts', []), { decision: no, status: 'error', why: 'rejected' }), words), words).toEqual([]);
    expect(find(tool({ t: 'web', url: null, query: 'a total', links: [], out: null }, { decision: no, status: 'error' }), 'web')).toEqual([]);
    expect(find(agent({ what: 'The total', decision: { by: 'rule', yes: null, words: 'no total' }, status: 'error', why: 'x' }), 'total')).toEqual(['|said total', '|why total']);
  });
});

describe('questions, plans, lists', () => {
  const question = (answers: string[][] | null): ChatItem => ({
    ...row, k: 'question', status: 'ok', words: 'and the total', answers,
    questions: [{ question: 'Which total?', header: 'Total', several: false, options: [{ label: 'By total', description: 'the total first', preview: 'total = 1' }, { label: 'None', description: null, preview: null }] }]
  });

  test('a question, what was chosen, the choices, what was added', () => {
    expect(find(question(null), 'total')).toEqual([':0|q total', ':0|o0 total', ':0|o0 total', ':0|o0 total', '|words total']);
    // What was chosen is one of the choices: found where it is seen first.
    expect(find(question([['By total']]), 'total')).toEqual([':0|q total', ':0|a0 total', ':0|o0 total', ':0|o0 total', '|words total']);
    expect(find(question([['Another total']]), 'total', 'mine')).toEqual([':0|a0 total', '|words total']);
    expect(find(question([['By total']]), 'total', 'claude')).toEqual([':0|q total', ':0|a0 total', ':0|o0 total', ':0|o0 total']);
  });

  test('a plan, and what was said of it', () => {
    const plan: ChatItem = { ...row, k: 'plan', md: '# The total\n\nfirst the total', status: 'error', words: 'no total' };
    expect(find(plan, 'total')).toEqual(['/0 total', '/1 total', '|words total']);
    expect(find(plan, 'total', 'mine')).toEqual(['|words total']);
    expect(find(plan, 'plan')).toEqual([]);
  });

  test('things to do', () => {
    expect(find({ ...row, k: 'todos', items: [{ text: 'the total', status: 'completed' }, { text: 'total', status: 'in_progress' }] }, 'total', 'work')).toEqual(['|todo:0 total', '|todo:1 total']);
  });
});

describe('notes', () => {
  test('a command and a shell line are the person’s, what they print isn’t', () => {
    const command = note({ t: 'command', name: '/total', args: 'the total', out: out('total\ntotal'), failed: false });
    expect(find(command, 'total')).toEqual(['|name total', '|name total', '|out total', '|out total']);
    expect(find(command, 'total', 'mine')).toEqual(['|name total', '|name total']);
    // Few words are beside it, and only there.
    expect(find(note({ t: 'command', name: '/x', args: '', out: out('the total'), failed: false }), 'total', 'work')).toEqual(['|tail total']);
    expect(find(note({ t: 'shell', command: 'npm run total', out: out('total') }), 'total')).toEqual(['|name total', '|out total']);
    expect(find(note({ t: 'shell', command: 'x', out: null }), 'ran')).toEqual([]);
  });

  test('work behind, messages, hooks: their words once, Atelier’s never', () => {
    const task = (o: object) => note({ t: 'background', call: null, what: 'Watch the total', agent: false, how: 'ok', exit: null, text: null, ...o });
    expect(find(task({ text: 'the total is done' }), 'total')).toEqual(['|name total', '|tail total']);
    expect(find(task({ text: 'the total is done' }), 'done')).toEqual(['|tail done']);
    expect(find(task({ what: null }), 'task')).toEqual([]);
    expect(find(task({ agent: true, text: 'the **to**tal' }), 'total', 'work')).toEqual(['|name total', '/0 total']);
    expect(find(note({ t: 'message', from: 'total', text: 'the total' }), 'total')).toEqual(['|name total', '|tail total']);
    expect(find(note({ t: 'message', from: null, text: `the total\n\n${'x '.repeat(90)}total` }), 'total')).toEqual(['/0 total', '/1 total']);
    expect(find(note({ t: 'message', from: null, text: 'x' }), 'session')).toEqual([]);
    expect(find(note({ t: 'scheduled', text: 'the total' }), 'total')).toEqual(['|tail total']);
    expect(find(note({ t: 'hook', hook: 'total.sh', did: 'refused', text: 'no total', prompt: 'the total' }), 'total')).toEqual(['|lead total', '/0 total']);
    expect(find(note({ t: 'hook', hook: 'x', did: 'refused', text: 'no', prompt: null }), 'hook')).toEqual([]);
    expect(find(note({ t: 'info', text: 'the total', warns: false }), 'total')).toEqual(['|lead total']);
    expect(find(note({ t: 'error', text: 'no total', why: 'other' }), 'total')).toEqual(['|lead total']);
    expect(find(note({ t: 'clear' }), 'conversation')).toEqual([]);
    expect(find(note({ t: 'compact', auto: true, before: 9000, after: 1000, ms: 1, words: 'keep the total' }), 'total')).toEqual(['|words total']);
    expect(find(note({ t: 'compact', auto: true, before: 9000, after: 1000, ms: 1, words: null }), 'compacted')).toEqual([]);
  });
});

describe('a prompt', () => {
  const found = (p: Partial<ChatPrompt>, words: string) => {
    const all = [...promptParts('t1', { text: '', command: null, images: [], ...p })];
    return hitsIn(all, looked(words)!, 'mine').map((h) => `${h.at} ${all.find((x) => x.at === h.at)!.text.slice(h.from, h.to)}`);
  };

  test('its words, a command’s name among them', () => {
    expect(found({ text: '/review the total', command: { name: '/review', args: 'the total' } }, 'review the')).toEqual(['prompt:t1 review the']);
  });

  test('what was pasted in it: there, or in what stands for it when it is long', () => {
    expect(found(pasted('See «this total» there'), 'total')).toEqual(['prompt:t1 total']);
    const long = Array.from({ length: 50 }, (_, n) => `line ${n} total`).join('\n');
    const all = found(pasted(`See the total «${long}» there`), 'total');
    expect(all[0]).toBe('prompt:t1 total');
    expect(all.slice(1)).toEqual(Array.from({ length: 50 }, () => 'paste:t1:1 total'));
    // The word that stands for it is Atelier's.
    expect(found(pasted(`See «${long}» there`), 'pasted text')).toEqual([]);
    expect(found(pasted(`See «${long}» there`), 'see there')).toEqual([]);
  });

  test('without the labels its pictures left at its ends', () => {
    const images = [{ id: 'i', mime: 'image/png', n: 1 }];
    expect(found({ text: '[Image #1] the image', images }, 'image')).toEqual(['prompt:t1 image']);
    expect(found({ text: '[Image #1]', images }, 'image')).toEqual([]);
  });
});

test('what was printed is as it is drawn, the quick way too', () => {
  const bits = ['total', '→', '│', '●', '❯', '✗', '…', 'ß', 'Ж', 'ώ', '◼', '◽', '✅', ' ', '\n', '\n\n', '\t', '\t\t', '\r\n', '\r', '\u001b[31m', '\u001b[0m', '\u001b[1;38:5:12m', '\u001b[2K', '\u001b[A', '\b', '✓', '日本', 'é', 'e\u0301', '\u0007', '\u009b', '🧪'];
  let x = 5;
  const next = () => (x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let n = 0; n < 4000; n++) {
    // The ones that move come late: most of the texts have none.
    const of = n % 2 ? bits.filter((b) => !/[\r\b\x07\x9b]|\x1b\[(?:2K|A)/.test(b) || b === '\r\n') : bits, s = Array.from({ length: 1 + Math.floor(next() * 9) }, () => of[Math.floor(next() * of.length)]!).join('');
    expect(printed(s), JSON.stringify(s)).toBe(ansiLines(s).map((l) => l.map((p) => p.text).join('')).join('\n'));
  }
});

test('a tab after any letter or sign is as wide as it is drawn', () => {
  for (let c = 0xa0; c < 0x2800; c++) {
    const s = `a${String.fromCharCode(c)}\tb`;
    if (printed(s) !== ansiLines(s).map((l) => l.map((p) => p.text).join('')).join('\n')) expect.fail(`U+${c.toString(16)}`);
  }
});

test('what has thousands of tabs or breaks in a row, or of brackets with no end, is looked at in no time', () => {
  for (const s of [`a${'\t'.repeat(20_000)}b`, `a${'\n'.repeat(30_000)}b`]) expect(took(() => printed(s), 60), JSON.stringify(s.slice(0, 4))).toBeLessThan(60);
  expect([printed(`a${'\n'.repeat(3000)}b\n\n`).length, printed('a\tb\t\t')]).toEqual([3002, 'a       b']);
  const may = worth(looked('the total')!);
  for (const md of ['[^'.repeat(15_000), ']('.repeat(15_000), ']['.repeat(15_000), '<details '.repeat(4000)]) expect(took(() => may(md), 100), md.slice(0, 4)).toBeLessThan(100);
});

test('who is asked for: Claude, the person, or what was done', () => {
  expect([find(text('total'), 'total', 'claude'), find(text('total'), 'total', 'mine'), find(text('total'), 'total', 'work')].map((x) => x.length)).toEqual([1, 0, 0]);
  expect(find(tool(run('total', 'total')), 'total', 'work')).toHaveLength(2);
  expect(find(tool(run('total', 'total')), 'total', 'claude')).toEqual([]);
  expect(find(note({ t: 'info', text: 'the total', warns: false }), 'total', 'work')).toEqual([]);
});

test('no more than wanted', () => {
  const l = looked('a')!;
  expect(hitsIn(partsOf(tool(run('a a a', 'a '.repeat(100)))), l, 'all', 10)).toHaveLength(10);
});

test('a text that can’t say it isn’t read', () => {
  const l = looked('the total')!, may = worth(l);
  const never = vi.fn(may);
  for (const md of ['the **to**tal', 'the [to](https://example.com/a_(b))tal', 'the <kbd>to</kbd>tal', 'the to[^1]tal', 'the &#116;otal', 'the\n> total', '<https://example.com/the/total>', '[](https://example.com/the-total)', 'handlers[the](total)', 'THE TÓTAL', 'the [to][x]tal'])
    expect(may(md), md).toBe(true);
  for (const md of ['', 'the cart', 'total, the', 'the t[otal](https://example.com)x'.replace('otal', 'oral')]) expect(may(md), md).toBe(false);
  expect([...partsOf(text('the cart'), never)]).toEqual([]);
  expect(never).toHaveBeenCalledOnce();
  // Signs alone, one by one: there may be marks between them.
  const signs = worth(looked('= >')!);
  for (const md of ['=>', '=**>**', '> x\n\n=', '=&gt;']) expect(signs(md), md).toBe(true);
  for (const md of ['x', '=', '- >']) expect(signs(md), md).toBe(false);
});

describe('a row that has only a part of what was printed, or changed', () => {
  test('is told apart, and takes the rest from the whole of it', () => {
    const part = tool(run('x', null, { out: out('last total', true) })), all = tool(run('x', 'first total\nlast total'));
    expect([isCut(part), isCut(all), isCut(text('x')), isCut(note({ t: 'shell', command: 'x', out: out('y', true) }))]).toEqual([true, false, false, true]);
    expect(find(withWhole(part, all), 'total')).toHaveLength(2);
    expect(withWhole(all, part)).toBe(all);
    expect(find(withWhole(note({ t: 'shell', command: 'x', out: out('y', true) }), note({ t: 'shell', command: 'x', out: out('total\ny') })), 'total')).toHaveLength(1);
  });

  test('a change too; what it was given stays as the row has it: nothing on the page shows the rest', () => {
    const part = tool(edit('/a/b.ts', ['+one'], { cut: true })), all = tool(edit('/a/b.ts', ['+one', '+total']));
    expect(isCut(part)).toBe(true);
    expect(find(withWhole(part, all), 'total')).toEqual(['|1 total']);
    const asked = tool({ t: 'mcp', service: 's', tool: 't', input: 'a…', out: out('x', true) }), whole = tool({ t: 'mcp', service: 's', tool: 't', input: 'a total', out: out('total\nx') });
    expect(find(withWhole(asked, whole), 'total')).toEqual(['|out total']);
  });
});
