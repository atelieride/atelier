import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Answered } from '@shared/chat/asks';
import { expectMode, useMachinePlatform } from '../../../tests/support/platform';
import { AnsweredBook } from './answered';

useMachinePlatform();

const home = () => mkdtempSync(join(tmpdir(), 'chat-answered-'));
const file = (h: string) => join(h, 'chat', 'answers.json');
const one = (n: number, at = n): Answered => ({ call: `toolu_${n}`, a: 'once', from: 'chat', at });
/** So many of a session's, the last at `at`. */
const many = (n: number, at: number) => Array.from({ length: n }, (_, i) => one(i, at - n + i + 1));

describe('which answer each call had', () => {
  it('is kept by session, with where it came from and when; there again after Atelier restarts', async () => {
    const h = home(), book = new AnsweredBook(h), voice: Answered = { call: 'toolu_3', from: 'voice', at: 3 };
    expect([book.of('s1'), existsSync(join(h, 'chat'))]).toEqual([[], false]);
    book.add('s1', one(1));
    book.add('s2', { call: 'toolu_2', a: 'acceptEdits', from: 'chat', at: 2 });
    book.add('s1', voice);
    await book.saved();
    // All there is of them: what they were about, and what was said, is nowhere.
    expect(JSON.parse(readFileSync(file(h), 'utf8'))).toEqual({ v: 1, terminals: { s1: [one(1), voice], s2: [{ call: 'toolu_2', a: 'acceptEdits', from: 'chat', at: 2 }] } });
    expectMode(file(h), 0o600);
    expectMode(join(h, 'chat'), 0o700);
    expect(readdirSync(join(h, 'chat'))).toEqual(['answers.json']);
    expect([new AnsweredBook(h).of('s1'), new AnsweredBook(h).of('s3')]).toEqual([[one(1), voice], []]);
  });

  it('is the same list until one is added: whoever has it knows that nothing is new', () => {
    const book = new AnsweredBook(home()), none = book.of('s1');
    expect(book.of('s2')).toBe(none);
    book.add('s2', one(1));
    expect(book.of('s1')).toBe(none);
    book.add('s1', one(1));
    const first = book.of('s1');
    expect([first === none, book.of('s1') === first]).toEqual([false, true]);
    book.add('s1', one(2));
    expect([first, book.of('s1')]).toEqual([[one(1)], [one(1), one(2)]]);
  });

  it('is kept for the last ones: so many of a session, and of all of them those of the sessions answered last', async () => {
    const h = home();
    mkdirSync(join(h, 'chat'));
    writeFileSync(file(h), JSON.stringify({ v: 1, terminals: { long: many(500, 5000), old: many(500, 1000), empty: [], ...Object.fromEntries(Array.from({ length: 2 }, (_, i) => [`s${i}`, many(500, 2000 + i)])) } }));
    const book = new AnsweredBook(h);
    book.add('long', one(9, 6000));
    expect([book.of('long').length, book.of('long').at(0), book.of('long').at(-1)]).toEqual([500, one(1, 4502), one(9, 6000)]);
    expect([book.ids().length, book.of('old').length]).toEqual([5, 500]);
    book.add('new', one(1, 7000));
    // The one before the first of those that went is there whole.
    expect([book.ids().sort(), book.of('s0').length]).toEqual([['long', 'new', 's0', 's1'], 500]);
    await book.saved();
    expect(new AnsweredBook(h).ids()).toHaveLength(4);
  });

  it('is left out alone when it can’t be read', () => {
    const h = home();
    mkdirSync(join(h, 'chat'));
    writeFileSync(file(h), JSON.stringify({ v: 1, terminals: { s1: [one(1), { ...one(2), a: 'perhaps' }, { ...one(3), said: 'some words' }, 'x', { ...one(4), from: 'terminal' }, one(5)], s2: 'x' } }));
    const book = new AnsweredBook(h);
    expect([book.of('s1'), book.of('s2')]).toEqual([[one(1), one(5)], []]);
  });
});
