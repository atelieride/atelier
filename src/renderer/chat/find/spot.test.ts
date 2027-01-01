import { describe, expect, test } from 'vitest';
import type { ChatItem, ChatTurn } from '@shared/chat/types';
import { pasted } from '../../../../tests/support/pasted';
import type { There } from './finder';
import { itemOf, pasteOf } from './spot';

const text = (id: string): ChatItem => ({ k: 'text', id, at: 1, md: 'x' });
const turn = (items: ChatItem[], prompt = ''): ChatTurn => ({ id: 't', at: 1, prompt: { command: null, images: [], ...pasted(prompt) }, items, end: null });

test('the row a part is of: a name may begin as another’s', () => {
  const t = turn([text('a'), text('a:1'), text('a:12')]);
  expect(['a', 'a/0', 'a|name', 'a:report/1', 'a:1', 'a:1/0', 'a:12|out', 'a:123', 'b/0'].map((at) => itemOf(t, at)?.id)).toEqual(['a', 'a', 'a', 'a', 'a:1', 'a:1', 'a:12', 'a', undefined]);
});

describe('what was pasted in a prompt', () => {
  const there = (prompt: string, at: string, from = 0): There => ({ turn: turn([], prompt), item: null, hit: { at, from, to: from + 1 }, n: 0, whole: null });
  test('which of them; nothing of any other part', () => {
    const [one, two] = ['one\n', 'two\n'].map((l) => l.repeat(60)), prompt = `See «${one}» and «${two}»`;
    const its = pasteOf(there(prompt, 'paste:t:2', 5))!;
    expect([its.n, its.which, its.text.slice(0, 4), its.from, its.before, its.after]).toEqual([2, 1, 'two\n', 0, 0, 0]);
    expect(pasteOf(there(prompt, 'prompt:t'))).toBeNull();
  });
  test('of one too long to be drawn whole, what is on both sides of the place', () => {
    const long = `${'a'.repeat(99)}\n`.repeat(5000), at = (from: number) => { const { text, before, after } = pasteOf(there(`«${long}»`, 'paste:t:1', from))!; return [text.length, before, after]; };
    const all = pasteOf(there(`«${long}»`, 'paste:t:1'))!, whole = all.text.length + all.after;
    expect([at(0), at(250_000), at(whole - 1)]).toEqual([[200_000, 0, whole - 200_000], [200_000, 150_000, whole - 350_000], [200_000, whole - 200_000, 0]]);
    const { text: t, from } = pasteOf(there(`«${long}»`, 'paste:t:1', 250_000))!;
    expect(t).toBe(long.slice(from, from + 200_000));
  });
});
