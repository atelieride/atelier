import { expect, test } from 'vitest';
import { took } from '../../../tests/support/in-time';
import { firstWords, marksOf, markedOf } from './marks';
import type { ChatPrompt, ChatTurn } from './types';

const prompt = (text: string, o: Partial<ChatPrompt> = {}): ChatPrompt => ({ text, command: null, images: [], ...o });
const picture = (n: number | null) => ({ id: `p:${n}`, mime: 'image/png', n });
const END = { at: 20, ms: 10, how: 'done' as const };
const turn = (id: string, o: Partial<ChatTurn> = {}): ChatTurn => ({ id, at: 10, prompt: prompt(`Asks ${id}`), items: [], end: END, ...o });
const file = (path: string, unsure?: true) => ({ path, added: 1, removed: 0, ...(unsure ? { unsure } : {}) });
const marks = (...turns: ChatTurn[]) => marksOf(turns.map(markedOf));

test('the first words of a prompt: one line, as much as tells it from the others, never half a character', () => {
  expect(firstWords(prompt('  Move the\n\n  check  '))).toBe('Move the check');
  expect(firstWords(prompt('a'.repeat(80)))).toBe('a'.repeat(80));
  expect(firstWords(prompt('a'.repeat(81)))).toBe(`${'a'.repeat(79)}…`);
  expect(firstWords(prompt(`${'a'.repeat(78)}😀 and more`))).toBe(`${'a'.repeat(78)}…`);
  expect(firstWords(prompt('/review the cart', { command: { name: '/review', args: 'the cart' } }))).toBe('/review the cart');
  // One as long as a book, or a page of nothing: no more of it is looked at than there is to show.
  const book = prompt('word '.repeat(2_000_000)), nothing = prompt(`One${' '.repeat(2_000_000)}[Image #1]`, { images: [picture(1)] });
  expect([firstWords(book).length, firstWords(nothing)]).toEqual([80, 'One']);
  expect(took(() => { firstWords(book); firstWords(nothing); }, 10)).toBeLessThan(10);
});

test('without the labels of its pictures at its ends; one that is a picture alone has none', () => {
  expect(firstWords(prompt('[Image #1] [Image #2] Like these', { images: [picture(1), picture(2)] }))).toBe('Like these');
  expect(firstWords(prompt('As in [Image #1] but larger [Image #2]', { images: [picture(1), picture(2)] }))).toBe('As in [Image #1] but larger');
  // Somebody wrote that one.
  expect(firstWords(prompt('[Image #7] is what?', { images: [picture(1)] }))).toBe('[Image #7] is what?');
  expect(firstWords(prompt('[Image #1]', { images: [picture(1)] }))).toBe('');
});

test('the person’s own words before what was pasted among them; a paste alone is known by its own', () => {
  const log = 'line one\nline two\nline three\nline four';
  expect(firstWords(prompt(`Why does it fail?\n${log}`, { pasted: [{ from: 18, to: 18 + log.length }] }))).toBe('Why does it fail? …');
  expect(firstWords(prompt(`${log}\nWhy does it fail?`, { pasted: [{ from: 0, to: log.length }] }))).toBe('… Why does it fail?');
  expect(firstWords(prompt(log, { pasted: [{ from: 0, to: log.length }] }))).toBe('line one line two line three line four');
});

test('one for each prompt, with its words and when; none for what is out of the conversation, or that nobody wrote', () => {
  expect(marks(turn('a'), turn('b', { left: true }), turn('note', { prompt: null }), turn('c', { at: null }))).toEqual([{ id: 'a', at: 10, words: 'Asks a' }, { id: 'c', at: null, words: 'Asks c' }]);
  // Before the first one there is nobody it could be of; nor right after the conversation was cleared.
  const did = { files: [file('/p/a.ts')], tests: null }, clear = { k: 'note' as const, id: 'x', at: 11, note: { t: 'clear' as const } };
  expect(marks(turn('note', { prompt: null, did }), turn('c'))).toEqual([{ id: 'c', at: 10, words: 'Asks c' }]);
  expect(marks(turn('a'), turn('note', { prompt: null, items: [clear], end: null }), turn('other', { prompt: null, did }), turn('c'))).toEqual([{ id: 'a', at: 10, words: 'Asks a' }, { id: 'c', at: 10, words: 'Asks c' }]);
});

test('green for a turn with a strip under it: files changed for sure, once it is over; and for what went on by itself after it', () => {
  const did = { files: [file('/p/a.ts')], tests: null };
  const changed = (...turns: ChatTurn[]) => marks(...turns).map((m) => !!m.changed);
  expect(changed(turn('a', { did }), turn('b'))).toEqual([true, false]);
  expect(changed(turn('a', { did, end: null }), turn('b', { did: { files: [file('/p/a.ts', true)], tests: null } }), turn('c', { did: { files: [], tests: { ok: true } } }))).toEqual([false, false, false]);
  expect(changed(turn('a'), turn('note', { prompt: null, did }), turn('b'))).toEqual([true, false]);
});

test('one that Claude couldn’t answer, unless it went on after it', () => {
  const error = { ...END, how: 'error' as const }, said = { items: [{ k: 'text' as const, id: 'x', at: 11, md: 'Yes.' }] }, noted = { items: [{ k: 'note' as const, id: 'y', at: 11, note: { t: 'info' as const, text: 'Noted.', warns: false } }] };
  const failed = (...turns: ChatTurn[]) => marks(...turns).map((m) => !!m.failed);
  expect(failed(turn('a', { end: error }), turn('b', { end: { ...END, how: 'stopped' } }), turn('c'))).toEqual([true, false, false]);
  // A command says nothing of it.
  expect(failed(turn('a', { end: error }), turn('note', { prompt: null, ...noted }))).toEqual([true]);
  expect(failed(turn('a', { end: error }), turn('note', { prompt: null, ...said }))).toEqual([false]);
  expect(failed(turn('a'), turn('note', { prompt: null, end: error }))).toEqual([true]);
});

test('a turn in parts is one prompt, wherever it is cut', () => {
  const did = { files: [file('/p/a.ts')], tests: null };
  const parts = [turn('a', { part: 'first', end: null }), turn('a2', { part: 'middle', of: 'a', end: null }), turn('a3', { part: 'last', of: 'a', did })].map((t) => ({ ...t, prompt: prompt('Long') }));
  expect(marks(...parts, turn('b'))).toEqual([{ id: 'a', at: 10, words: 'Long', changed: true }, { id: 'b', at: 10, words: 'Asks b' }]);
  expect(marks(parts[2]!)).toEqual([{ id: 'a', at: 10, words: 'Long', changed: true }]);
});
