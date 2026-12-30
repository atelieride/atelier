import { describe, expect, test } from 'vitest';
import { broken, fold, isLong, markOf, marksIn, nextNumber, outside, whole, type Paste } from './pastes';

const lines = (n: number, word = 'line') => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join('\n');
const log: Paste = { n: 1, text: lines(42) }, json: Paste = { n: 2, text: `{"all":"${'x'.repeat(5000)}"}` };
const LOG = '[Pasted text #1 +42 lines]', JSON = '[Pasted text #2]';

describe('a long paste stands in the field as one word', () => {
  test('more than thirty lines, or a line that would fill the field', () => {
    expect([lines(30), `${lines(30)}\n\n`, lines(31), 'x'.repeat(4000), 'x'.repeat(4001)].map(isLong)).toEqual([false, false, true, false, true]);
  });

  test('pasted, a long one is kept apart and its word goes in the text; a short one goes as it is', () => {
    const was = [log];
    expect(fold(lines(31), `${LOG} `, was)).toEqual({ put: '[Pasted text #2 +31 lines]', pastes: [log, { n: 2, text: lines(31) }] });
    expect(fold(lines(30), LOG, was)).toEqual({ put: lines(30), pastes: was });
    // The same one again is the same.
    expect(fold(log.text, '', was)).toEqual({ put: LOG, pastes: was });
  });

  test('its word tells which one it is and how long', () => {
    expect([log, json, { n: 3, text: `${lines(31)}\n` }].map(markOf)).toEqual([LOG, JSON, '[Pasted text #3 +31 lines]']);
  });

  test('where each stands; one that was never pasted, or not that one, is words', () => {
    expect(marksIn(`see ${LOG} and ${JSON}, ${LOG}`, [json, log])).toEqual([
      { from: 4, to: 4 + LOG.length, paste: log },
      { from: 9 + LOG.length, to: 9 + LOG.length + JSON.length, paste: json },
      { from: 11 + LOG.length + JSON.length, to: 11 + 2 * LOG.length + JSON.length, paste: log }
    ]);
    const others = `${LOG} [Pasted text #2 +41 lines] [Pasted text #1] `;
    expect(marksIn(others + JSON, [json])).toEqual([{ from: others.length, to: others.length + JSON.length, paste: json }]);
  });

  test('in the message each is whole, in its place, as it was pasted', () => {
    expect(whole(`Why does this fail?\n${LOG}\nand ${JSON}`, [log, json])).toBe(`Why does this fail?\n${log.text}\nand ${json.text}`);
    // What is written in a paste stays as it is written.
    const odd: Paste = { n: 1, text: `$& $1 ${JSON}\n${lines(40)}` };
    expect(whole(`${markOf(odd)} ${JSON}`, [odd, json])).toBe(`${odd.text} ${json.text}`);
    expect(whole('no pastes, [Pasted text #9 +3 lines]', [log])).toBe('no pastes, [Pasted text #9 +3 lines]');
  });

  test('a new one has a number of its own, also of those only written there', () => {
    expect([nextNumber('', []), nextNumber('', [json, log]), nextNumber('as in [Pasted text #7 +2 lines]', [log])]).toEqual([1, 3, 8]);
  });
});

describe('and is one thing under the hands', () => {
  const text = `see ${LOG} now`, [mark] = marksIn(text, [log]), from = 4, to = 4 + LOG.length;

  test('the caret is never in it: it goes over it, where it was going', () => {
    const at = (now: number, was: number) => outside(now, was, [mark!]);
    expect([at(from + 1, from), at(to - 1, to), at(from + 9, 0), at(from + 9, text.length)]).toEqual([to, from, to, from]);
    // A click: the nearer side.
    expect([at(from + 3, from + 3), at(to - 3, to - 3)]).toEqual([from, to]);
    expect([at(from, 0), at(to, 0), at(to, text.length), at(from, from), at(2, 9), at(text.length, 0)]).toEqual([from, to, to, from, 2, text.length]);
  });

  test('an edit that cuts it takes it all away, and nothing else', () => {
    const after = (now: string) => { const b = broken(text, now, [mark!]); return b && now.slice(0, b.from) + b.put + now.slice(b.to); };
    // Its last letter; the last word of it; all up to the caret in it; typed in it; typed over its end and what follows.
    expect(after(`see ${LOG.slice(0, -1)} now`)).toBe('see  now');
    expect(after(`see ${LOG.slice(0, -6)} now`)).toBe('see  now');
    expect(after(`${LOG.slice(9)} now`)).toBe(' now');
    expect(after(`see ${LOG.slice(0, 5)}x${LOG.slice(5)} now`)).toBe('see x now');
    // The same sign as the one before it, or behind it.
    expect(after(`see ${LOG.slice(0, 5)}${LOG[4]}${LOG.slice(5)} now`)).toBe(`see ${LOG[4]} now`);
    expect(after(`see ${LOG.slice(0, 5)}then`)).toBe('see then');
    // Whole, moved by what is written around it, or gone as a whole.
    expect([`I see ${LOG} now`, `see ${LOG} now!`, `see ${LOG}`, 'see  now', '', `${LOG} now`].map((now) => broken(text, now, [mark!]))).toEqual([null, null, null, null, null, null]);
  });

  test('of two that are cut together nothing is left', () => {
    const two = `${LOG} and ${JSON} end`, marks = marksIn(two, [log, json]);
    const now = `${LOG.slice(0, 6)}${JSON.slice(8)} end`, b = broken(two, now, marks)!;
    expect(now.slice(0, b.from) + b.put + now.slice(b.to)).toBe(' end');
  });
});
