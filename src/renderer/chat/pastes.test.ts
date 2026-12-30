import { describe, expect, test } from 'vitest';
import { marked, pasted } from '../../../tests/support/pasted';
import { broken, carried, fold, isLong, markOf, marksIn, nextNumber, outside, placed, standingIn, whole, type Paste } from './pastes';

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
    expect(fold(lines(3), LOG, was)).toEqual({ put: lines(3), pastes: was });
    // The same one again is the same.
    expect(fold(log.text, '', was)).toEqual({ put: LOG, pastes: was });
    // But as the person's own words it is another.
    const its = fold(log.text, LOG, was, true);
    expect([its, fold(log.text, '', its.pastes, true).put]).toEqual([{ put: '[Pasted text #2 +42 lines]', pastes: [log, { n: 2, text: log.text, own: true }] }, '[Pasted text #2 +42 lines]']);
  });

  test('one that Claude Code would fold is remembered though it stands there as it is, to be read and changed', () => {
    const some = { n: 0, text: lines(5), open: true as const };
    expect(fold(lines(5), LOG, [log])).toEqual({ put: lines(5), pastes: [log, some] });
    expect(fold(lines(5), LOG, [log, some]).pastes).toEqual([log, some]);
    // Without the line it ends with, which goes at the first key.
    expect(fold(`  ${lines(5)}\n\n`, '', [])).toEqual({ put: `  ${lines(5)}\n\n`, pastes: [{ ...some, text: `  ${lines(5)}` }] });
    expect([lines(4), 'x'.repeat(801), lines(3), `${lines(3)}\n`, 'x'.repeat(800), ''].map((text) => fold(text, '', []).pastes.length)).toEqual([1, 1, 0, 0, 0, 0]);
    expect(fold(lines(5), '', [], true)).toEqual({ put: lines(5), pastes: [] });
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

  test('in the message each is whole, in its place, as it was pasted, and known from what is written', () => {
    const goes = (text: string, ...pastes: Paste[]) => marked(whole(text, pastes));
    expect(goes(`Why does this fail?\n${LOG}\nand ${JSON}`, log, json)).toBe(`Why does this fail?\n«${log.text}»\nand «${json.text}»`);
    // What is written in a paste stays as it is written.
    const odd: Paste = { n: 1, text: `$& $1 ${JSON}\n${lines(40)}` };
    expect(goes(`${markOf(odd)} ${JSON}`, odd, json)).toBe(`«${odd.text}» «${json.text}»`);
    expect(goes('no pastes, [Pasted text #9 +3 lines]', log)).toBe('no pastes, [Pasted text #9 +3 lines]');
    // The person's own words are no paste, however they stand there.
    expect(goes(`${LOG} so`, { ...log, own: true })).toBe(`${log.text} so`);
  });

  test('one that stands there as it is was pasted as long as nobody changes it', () => {
    const open = (text: string): Paste => ({ n: 0, text, open: true }), five = open(lines(5)), goes = (text: string, ...pastes: Paste[]) => marked(whole(text, pastes));
    expect(goes(`See ${five.text}, and ${LOG}`, log, five)).toBe(`See «${five.text}», and «${log.text}»`);
    expect(goes(`See ${five.text.replace('3', 'three')}`, five)).toBe(`See ${five.text.replace('3', 'three')}`);
    // Once: there again, it is there as words.
    expect(goes(`${five.text} ${five.text}`, five)).toBe(`«${five.text}» ${five.text}`);
    // A part of another one, pasted for itself.
    const part = open(lines(5).slice(7));
    expect(goes(`${five.text}\nor ${part.text}`, part, five)).toBe(`«${five.text}»\nor «${part.text}»`);
    // A word like a mark, written by a person, is none of its.
    expect(marksIn('[Pasted text #0] [Pasted text #0 +5 lines]', [five, open('x'.repeat(900))])).toEqual([]);
  });

  test('a message stands in a field again as it was pasted there: the long ones folded', () => {
    const { text, pasted: spans } = pasted(`Why?\n«${log.text}»\nand «${json.text}», not «${lines(5)}» [Pasted text #1 +2 lines]`), its = placed(text, spans);
    // With numbers that no word there has.
    expect(its.text).toBe(`Why?\n[Pasted text #2 +42 lines]\nand [Pasted text #3], not ${lines(5)} [Pasted text #1 +2 lines]`);
    expect(its.pastes).toEqual([{ n: 2, text: log.text }, { n: 3, text: json.text }, { n: 0, text: lines(5), open: true }]);
    expect(whole(its.text, its.pastes)).toEqual({ text, pasted: spans });
    expect([placed('Fix it'), placed(log.text)]).toEqual([{ text: 'Fix it', pastes: [] }, { text: log.text, pastes: [] }]);
    // What only looks like one in what was pasted counts for nothing.
    expect(placed(`${lines(40)} ${LOG}`, [{ from: 0, to: lines(40).length + 1 + LOG.length }]).text).toBe('[Pasted text #1 +40 lines]');
  });

  test('a text comes from another field with its pastes: each is what it was there, by a number nobody has here', () => {
    const other: Paste = { n: 1, text: lines(50) }, own: Paste = { ...log, own: true }, some: Paste = { n: 0, text: lines(5), open: true };
    const comes = (text: string, its: Paste[], into: string, pastes: Paste[]) => { const c = carried({ text, pastes: its }, into, pastes); return [c.put, marked(whole(c.put, c.pastes)), c.pastes.length]; };
    expect(comes(`See ${LOG}`, [log], '', [])).toEqual([`See ${LOG}`, `See «${log.text}»`, 1]);
    expect(comes(`See ${markOf(other)}, ${markOf(other)}`, [other], LOG, [log])).toEqual(['See [Pasted text #2 +50 lines], [Pasted text #2 +50 lines]', `See «${other.text}», «${other.text}»`, 2]);
    // The same one is the same, unless one of them is the person's own words.
    expect([comes(LOG, [log], '', [{ ...log, n: 4 }]), comes(LOG, [own], '', [log])]).toEqual([['[Pasted text #4 +42 lines]', `«${log.text}»`, 1], ['[Pasted text #2 +42 lines]', log.text, 2]]);
    // Nor does it take the number of what only looks like one, there or here, and make a paste of that.
    expect(comes(`${markOf(other)} is no [Pasted text #2 +50 lines]`, [other], '', [log])[0]).toBe('[Pasted text #3 +50 lines] is no [Pasted text #2 +50 lines]');
    expect(comes(LOG, [log], `is no ${LOG}`, [])[0]).toBe('[Pasted text #2 +42 lines]');
    expect(comes(`${some.text} and ${LOG}`, [some, log], '', [{ ...some }, json])).toEqual([`${some.text} and ${LOG}`, `«${some.text}» and «${log.text}»`, 3]);
  });

  test('those that stand in a text, in whichever way', () => {
    const some: Paste = { n: 0, text: lines(5), open: true };
    expect([standingIn(`${LOG} ${some.text} ${LOG}`, [json, some, log]), standingIn(some.text.slice(1), [some, log])]).toEqual([[log, some], []]);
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
