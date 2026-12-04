import { expect, test } from 'vitest';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { groupVoices, pickVoice } from './voices';

const V = (id: string, name: string, ...langs: string[]) => ({ id, name, langs });

test('the account\'s voice stays when it is in the list', () => {
  expect(pickVoice([V('a', 'Zoe', 'it'), V('b', 'Rossana', 'it')], 'it', 'a')).toBe('a');
});

test('Rossana by default when the account has it, by her id or her name in any case', () => {
  expect(pickVoice([V('a', 'Anna', 'it'), V(DEFAULT_SETTINGS.voiceElevenVoice, 'Italian host', 'it')], 'it', 'gone')).toBe(DEFAULT_SETTINGS.voiceElevenVoice);
  expect(pickVoice([V('a', 'Anna', 'it'), V('r', 'ROSSANA - Warm Italian Conversational', 'it'), V('v', 'Violetta', 'it')], 'it', 'gone')).toBe('r');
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
