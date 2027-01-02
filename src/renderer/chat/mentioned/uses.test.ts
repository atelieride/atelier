import { afterEach, describe, expect, test } from 'vitest';
import type { ChatItem, ToolWhat } from '@shared/chat/types';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { SAMPLES } from '../../../../tests/support/chat-words';
import { pasted } from '../../../../tests/support/pasted';
import { partsOf, promptParts } from '../find/parts';
import { promptUses, stepFiles, usesIn, type Use } from './uses';

const row = { id: 'x', at: 1 };
const where = (u: Use) => (u.target.t === 'file' ? `${u.target.path}${u.line === null ? '' : `:${u.line}`}` : u.target.url);
const uses = (md: string) => usesIn('x', md).map((u) => [u.at, where(u), ...(u.label === null ? [] : [u.label])]);

afterEach(resetPlatformForTests);

describe('what a text of Claude’s names', () => {
  test('links, to pages and to files', () => {
    expect(uses('Read [the rule](https://example.com/rule) and [the tiers](src/cart/tiers.ts#L4).')).toEqual([['x/0', 'https://example.com/rule', 'the rule'], ['x/0', 'src/cart/tiers.ts:4', 'the tiers']]);
    expect(uses('https://example.com/a and [x](mailto:me@example.com)')).toEqual([['x/0', 'https://example.com/a']]);
    expect(usesIn('x', '[a](a.ts) `b.ts`').map((u) => u.target.t === 'file' && u.target.sure)).toEqual([true, false]);
  });
  test('a folder is no file: one written as such is nothing, and a link to a name without an ending may be one', () => {
    const sure = (md: string) => usesIn('x', md).map((u) => u.target.t === 'file' && [u.target.path, u.target.sure]);
    expect(sure('[src/utils/](src/utils/) [up](..) [here](./) [home](~/Desktop/)')).toEqual([]);
    expect(sure('[the docs](docs) [the rules](.claude/rules) [a file](docs/a.md)')).toEqual([['docs', false], ['.claude/rules', false], ['docs/a.md', true]]);
  });
  test('a file named in code', () => {
    expect(uses('In `src/a.ts:12`, not `npm test` nor `total()`.')).toEqual([['x/0', 'src/a.ts:12']]);
    expect(uses('Ran `/usr/local/bin/node server.js`.')).toEqual([]);
    initPlatform('win32');
    expect(uses('Ran `C:\\bin\\node.exe server.js`, see `C:\\shop\\a.ts:3`.')).toEqual([['x/0', 'C:\\shop\\a.ts:3']]);
  });
  test('wherever it is, by the name its part has', () => {
    expect(uses('> - one\n> - **see `a.ts`**\n\n| x | y |\n|---|---|\n| 1 | `b.ts` |\n\n<details><summary>`c.ts`</summary>\n\n`d.ts`\n\n</details>')).toEqual([['x/0.0.1.0', 'a.ts'], ['x/1', 'b.ts'], ['x/2', 'c.ts'], ['x/2.0', 'd.ts']]);
  });
  test('a name in code that is a link already is that link', () => { expect(uses('[`a.ts`](https://example.com/a)')).toEqual([['x/0', 'https://example.com/a', 'a.ts']]); });
  test('a picture of the project is a file; one from elsewhere, and code, are nothing', () => {
    expect(uses('![The cart](out/cart.png)')).toEqual([['x/0', 'out/cart.png', 'The cart']]);
    expect(uses('![x](https://example.com/a.png)\n\n```ts\nimport "src/a.ts"; // https://example.com\n```')).toEqual([]);
  });
});

/** The words of its part that a use stands for. */
const wordsAt = (parts: Iterable<{ at: string; text: string }>, u: Use) => new Map([...parts].map((p) => [p.at, p.text])).get(u.at)?.slice(u.from, u.to);

test('each is where the page has it, in every sample', () => {
  let n = 0;
  for (const [f, md] of Object.entries(SAMPLES)) {
    const parts = [...partsOf({ ...row, k: 'text', md })];
    for (const u of usesIn('x', md)) {
      const words = wordsAt(parts, u);
      n++;
      expect(words, `${f}: ${where(u)}`).toBeTruthy();
      expect(u.around.text.slice(u.around.from, u.around.to), `${f}: ${where(u)}`).toBe(words!.replace(/\0/g, '').replace(/\s+/g, ' ').trim());
      if (u.target.t === 'file' && !u.target.sure) expect(words, f).toContain(u.target.path.split('/').at(-1));
    }
  }
  expect(n).toBeGreaterThan(20);
});

describe('what a person’s message names', () => {
  const prompt = (text: string, o = {}) => ({ text, command: null, images: [], ...o });
  test('addresses and files, where its bubble has them', () => {
    const p = prompt('see https://example.com/a and @src/a.ts:3'), all = promptUses('t', p);
    expect(all.map((u) => [u.at, where(u)])).toEqual([['prompt:t', 'https://example.com/a'], ['prompt:t', 'src/a.ts:3']]);
    expect(all.map((u) => wordsAt(promptParts('t', p), u))).toEqual(['https://example.com/a', '@src/a.ts:3']);
  });
  test('not what a long text pasted in it does, and the words after it are in their place', () => {
    const { text, pasted: spans } = pasted(`look «${'src/log.ts https://example.com/log\n'.repeat(80)}» then src/a.ts`);
    const p = prompt(text, { pasted: spans }), all = promptUses('t', p);
    expect(all.map(where)).toEqual(['src/a.ts']);
    expect(wordsAt(promptParts('t', p), all[0]!)).toBe('src/a.ts');
  });
});

describe('the files a step worked with', () => {
  const tool = (what: ToolWhat, o: Partial<Extract<ChatItem, { k: 'tool' }>> = {}): ChatItem => ({ ...row, k: 'tool', tool: 'X', title: null, what, status: 'ok', ms: 5, why: null, decision: null, ...o });
  const read = (path: string): ToolWhat => ({ t: 'read', path, from: null, to: null, media: null });
  const edit = (path: string, plan = false): ToolWhat => ({ t: 'edit', path, made: false, added: 1, removed: 0, hunks: [], cut: false, plan });
  test('read, edited and written, once it went well', () => {
    expect(stepFiles(tool(read('/p/a.ts')))).toEqual([{ path: '/p/a.ts', sure: true }]);
    expect(stepFiles(tool(edit('/p/a.ts')))).toEqual([{ path: '/p/a.ts', sure: true }]);
    for (const status of ['error', 'running', 'stopped', 'lost'] as const) expect(stepFiles(tool(read('/p/a.ts'), { status })), status).toEqual([]);
    expect(stepFiles(tool(edit('/h/.claude/plans/a.md', true)))).toEqual([]);
    expect(stepFiles(tool(read('')))).toEqual([]);
  });
  test('those an agent tells of', () => {
    const report = 'In `src/a.ts:3` and [b](src/b.ts), see https://example.com';
    expect(stepFiles({ ...row, k: 'agent', what: 'Look', kind: null, status: 'ok', steps: 1, ms: 1, report, why: null, decision: null })).toEqual([{ path: 'src/a.ts', sure: false }, { path: 'src/b.ts', sure: true }]);
    const over = (o: object): ChatItem => ({ ...row, k: 'note', note: { t: 'background', call: null, what: null, agent: true, how: 'ok', exit: null, text: report, ...o } });
    expect(stepFiles(over({})).map((f) => f.path)).toEqual(['src/a.ts', 'src/b.ts']);
    expect(stepFiles(over({ agent: false }))).toEqual([]);
  });
  test('words are no step', () => { expect(stepFiles({ ...row, k: 'text', md: '`a.ts`' })).toEqual([]); });
});
