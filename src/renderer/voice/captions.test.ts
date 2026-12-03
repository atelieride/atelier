import { expect, test } from 'vitest';
import { finishedSentences } from './Captions';

test('a screen reader hears the text up to the last finished sentence, not the clause still being added', () => {
  expect(finishedSentences('')).toBe('');
  expect(finishedSentences('Ho trovato la causa')).toBe('');
  expect(finishedSentences('Ho trovato la causa. Sto scrivendo il fix')).toBe('Ho trovato la causa.');
  expect(finishedSentences('Ho trovato la causa. Sto scrivendo il fix.')).toBe('Ho trovato la causa. Sto scrivendo il fix.');
  expect(finishedSentences('Fatto! Ok?  ')).toBe('Fatto! Ok?');
});

test('a dot inside a word or a number does not finish a sentence', () => {
  expect(finishedSentences('Il file è CLAUDE.md e la versione 3.2')).toBe('');
});
