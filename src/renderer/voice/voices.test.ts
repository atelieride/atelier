import { expect, test } from 'vitest';
import { groupVoices, pickVoice } from './voices';

const V = (id: string, name: string, ...langs: string[]) => ({ id, name, langs });

test('the account\'s voice stays when it is in the list', () => {
  expect(pickVoice([V('a', 'Zoe', 'it'), V('b', 'Violetta', 'it')], 'it', 'a')).toBe('a');
});

test('Violetta by default when the account has it, whatever the case of its name', () => {
  expect(pickVoice([V('a', 'Anna', 'it'), V('b', 'VIOLETTA - warm', 'it')], 'it', 'gone')).toBe('b');
});

test('else the first voice for the language, else the first', () => {
  expect(pickVoice([V('a', 'Adam', 'en'), V('b', 'Bianca', 'it'), V('c', 'Carla', 'it')], 'it', 'gone')).toBe('b');
  expect(pickVoice([V('a', 'Adam', 'en-US'), V('b', 'Bella', 'en')], 'en', 'gone')).toBe('a');
  expect(pickVoice([V('a', 'Adam', 'en')], 'it', 'gone')).toBe('a');
  expect(pickVoice([], 'it', 'gone')).toBeNull();
});

test('voices are grouped: the language\'s first, the others after, each by name', () => {
  const g = groupVoices([V('c', 'Carla', 'it'), V('a', 'Adam', 'en'), V('b', 'bianca', 'it-IT'), V('n', 'Nolang')], 'it');
  expect(g.mine.map((v) => v.id)).toEqual(['b', 'c']);
  expect(g.others.map((v) => v.id)).toEqual(['a', 'n']);
});
