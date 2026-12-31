import { expect, test, vi } from 'vitest';
import { AnswerBook } from './answers';

const BEING = 'This request is being answered';
const ALREADY = 'This request was answered already';

test('an answer begins once per wait, one at a time per terminal; another terminal is apart', () => {
  const b = new AnswerBook();
  expect(b.begin('a', { ask: 'w1' })).toBeNull();
  expect(b.begin('a', { ask: 'w1' })).toBe(BEING);
  expect(b.begin('a', { ask: 'w2' })).toBe(BEING);
  expect(b.begin('b', { ask: 'w1' })).toBeNull();
  // Nothing typed: the wait may be answered again.
  b.end('a', { ask: 'w1' }, false);
  expect(b.begin('a', { ask: 'w1' })).toBeNull();
  b.end('a', { ask: 'w1' }, true);
  expect(b.begin('a', { ask: 'w1' })).toBe(ALREADY);
  // The next wait of that terminal goes.
  expect(b.begin('a', { ask: 'w2' })).toBeNull();
});

test('the row and an option chosen answer the same wait: each refuses the other; another page of the wait is answered too', () => {
  const b = new AnswerBook();
  // An option chosen, then the row: the wait is answered.
  expect(b.begin('a', { ask: 'w1', page: 'p1' })).toBeNull();
  b.end('a', { ask: 'w1', page: 'p1' }, true);
  expect(b.begin('a', { ask: 'w1' })).toBe(ALREADY);
  expect(b.begin('a', { ask: 'w1', page: 'p1' })).toBe(ALREADY);
  // The wait's next page (a question's next one, its review page) takes its own answer.
  expect(b.begin('a', { ask: 'w1', page: 'p2' })).toBeNull();
  b.end('a', { ask: 'w1', page: 'p2' }, true);
  expect(b.begin('a', { ask: 'w1', page: 'p1' })).toBe(ALREADY);
  expect(b.begin('a', { ask: 'w1', page: 'p2' })).toBe(ALREADY);
  // The row first: no page of that wait is chosen after it.
  expect(b.begin('a', { ask: 'w2' })).toBeNull();
  b.end('a', { ask: 'w2' }, true);
  expect(b.begin('a', { ask: 'w2', page: 'p3' })).toBe(ALREADY);
  // A wait that comes after starts with nothing answered.
  expect(b.begin('a', { ask: 'w3', page: 'p1' })).toBeNull();
});

test('typing holds a terminal as an answer does: neither starts while the other is on its way', () => {
  const b = new AnswerBook();
  expect(b.hold('a')).toBeNull();
  expect(b.hold('a')).toBe(BEING);
  expect(b.begin('a', { ask: 'w1' })).toBe(BEING);
  // Another terminal is free.
  expect(b.hold('b')).toBeNull();
  b.release('a');
  expect(b.begin('a', { ask: 'w1' })).toBeNull();
  expect(b.hold('a')).toBe(BEING);
  // A release with no hold of its own (the hold above was refused) leaves the answer on its way.
  b.release('a');
  expect(b.begin('a', { ask: 'w2' })).toBe(BEING);
  b.end('a', { ask: 'w1' }, true);
  // A wait answered doesn't hold the terminal; holding answers no wait.
  expect(b.hold('a')).toBeNull();
  b.release('a');
  expect(b.begin('a', { ask: 'w1' })).toBe(ALREADY);
  expect(b.begin('a', { ask: 'w2' })).toBeNull();
});

test('isAnswered: a wait any answer went to (the row, a page of its dialog), until another wait comes; nothing typed is no answer', () => {
  const b = new AnswerBook();
  expect(b.isAnswered('a', 'w1')).toBe(false);
  expect(b.begin('a', { ask: 'w1', page: 'p1' })).toBeNull();
  // On its way, nothing typed yet.
  expect(b.isAnswered('a', 'w1')).toBe(false);
  b.end('a', { ask: 'w1', page: 'p1' }, true);
  expect(b.isAnswered('a', 'w1')).toBe(true);
  expect(b.isAnswered('a', 'w2')).toBe(false);
  expect(b.isAnswered('b', 'w1')).toBe(false);
  // The row answers the next wait; one whose keys never went isn't answered.
  expect(b.begin('a', { ask: 'w2' })).toBeNull();
  b.end('a', { ask: 'w2' }, true);
  expect(b.isAnswered('a', 'w2')).toBe(true);
  expect(b.isAnswered('a', 'w1')).toBe(false);
  expect(b.begin('b', { ask: 'w3' })).toBeNull();
  b.end('b', { ask: 'w3' }, false);
  expect(b.isAnswered('b', 'w3')).toBe(false);
});

test('an answer records whether it lets Claude\'s turn go on: a Yes or a No with words for Claude do, a plain No does not', async () => {
  const { goesOn } = await import('./answers');
  const b = new AnswerBook();
  // Nothing answered (or another wait): the hooks can't tell, so the turn is taken as going on.
  expect(b.goesOn('a', 'w1')).toBe(true);
  b.begin('a', { ask: 'w1' });
  b.end('a', { ask: 'w1' }, true, false);
  expect(b.goesOn('a', 'w1')).toBe(false);
  expect(b.goesOn('a', 'w2')).toBe(true);
  b.begin('a', { ask: 'w2', page: 'p1' });
  b.end('a', { ask: 'w2', page: 'p1' }, true, true);
  expect(b.goesOn('a', 'w2')).toBe(true);
  // An answer with no key typed records nothing.
  b.begin('a', { ask: 'w3' });
  b.end('a', { ask: 'w3' }, false, false);
  expect(b.goesOn('a', 'w3')).toBe(true);
  // By the option chosen: a plain No stops the turn; any other option, or a No with words for Claude, lets it go on.
  expect(goesOn('Yes')).toBe(true);
  expect(goesOn('Yes, and don\'t ask again for npm test commands')).toBe(true);
  expect(goesOn('No')).toBe(false);
  expect(goesOn('No, and tell Claude what to do differently (esc)')).toBe(false);
  expect(goesOn('No, and tell Claude what to do differently (esc)', 'use yarn')).toBe(true);
  expect(goesOn('Tell Claude what to change', 'use Postgres')).toBe(true);
});

test('an answer from a phone or by voice says who gave it, and when; one given here, or by a key that wasn\'t typed, doesn\'t', () => {
  vi.useFakeTimers({ now: 5000 });
  try {
    const b = new AnswerBook();
    expect(b.last('a')).toBeNull();
    b.end('a', { ask: 'w1', page: 'p1' }, true, true, 'phone');
    expect([b.last('a'), b.last('b')]).toEqual([{ by: 'phone', at: 5000 }, null]);
    vi.setSystemTime(6000);
    // Another page of the same wait, by somebody else.
    b.end('a', { ask: 'w1', page: 'p2' }, true, true, 'voice');
    expect(b.last('a')).toEqual({ by: 'voice', at: 6000 });
    b.end('a', { ask: 'w2' }, false, true, 'phone');
    expect(b.last('a')).toEqual({ by: 'voice', at: 6000 });
    b.end('a', { ask: 'w1', page: 'p3' }, true);
    expect(b.last('a')).toBeNull();
  } finally { vi.useRealTimers(); }
});
