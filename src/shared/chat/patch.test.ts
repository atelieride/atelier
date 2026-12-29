import { describe, expect, test } from 'vitest';
import { applied } from './patch';
import type { ChatItem, ChatTurn } from './types';

const text = (id: string, md: string): ChatItem => ({ k: 'text', id, at: 1, md });
const turn = (id: string, items: ChatItem[]): ChatTurn => ({ id, at: 1, prompt: { text: id, command: null, images: [] }, items, end: null });
const { items: _, ...head } = turn('b', []);

describe('applied: turns with what changed in them', () => {
  test('a known row takes the place of the one before, a new one goes at the end, a new turn after the others', () => {
    const turns = [turn('a', [text('1', 'x')]), turn('b', [text('2', 'x'), text('3', 'x')])];
    const now = applied(turns, [{ turn: { ...head, end: { at: 2, ms: 1, how: 'done' } }, items: [text('4', 'y'), text('2', 'y')] }, { begins: true, turn: { ...head, id: 'c' }, items: [] }]);
    expect(now.map((t) => [t.id, t.items.map((i) => i.id), t.end?.how])).toEqual([['a', ['1'], undefined], ['b', ['2', '3', '4'], 'done'], ['c', [], undefined]]);
    expect(now[1]!.items[0]).toEqual(text('2', 'y'));
  });

  test('a turn that isn\'t there and isn\'t new is of a page never asked for; one told twice is still one', () => {
    const turns = [turn('b', [text('2', 'x')])];
    expect(applied(turns, [{ turn: { ...head, id: 'a' }, items: [text('1', 'y')] }])).toEqual(turns);
    const c = { begins: true as const, turn: { ...head, id: 'c' }, items: [text('5', 'y')] };
    expect(applied(turns, [c, c]).map((t) => [t.id, t.items.length])).toEqual([['b', 1], ['c', 1]]);
  });

  test('whatever didn\'t change stays the very same object', () => {
    const turns = [turn('a', [text('1', 'x')]), turn('b', [text('2', 'x'), text('3', 'x')])];
    const now = applied(turns, [{ turn: head, items: [text('3', 'y')] }]);
    expect(now[0]).toBe(turns[0]);
    expect(now[1]!.items[0]).toBe(turns[1]!.items[0]);
    expect(turns[1]!.items[1]).toEqual(text('3', 'x'));
    // Only its end came: the rows are the same ones.
    expect(applied(turns, [{ turn: { ...head, end: { at: 2, ms: 1, how: 'done' } }, items: [] }])[1]!.items).toBe(turns[1]!.items);
    expect(applied(turns, [])).toBe(turns);
    expect(applied(turns, [{ turn: { ...head, id: 'before' }, items: [text('0', 'y')] }])).toBe(turns);
  });
});
