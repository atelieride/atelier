import { describe, expect, test } from 'vitest';
import type { Asked } from '@shared/chat/types';
import { answerOf, NOT_PICKED, picked, wrote } from './picks';

const q = (several = false): Asked => ({ question: 'Where does it show?', header: null, several, options: ['Cart', 'Checkout', 'Receipt'].map((label) => ({ label, description: null, preview: null })) });
const one = q(), many = q(true);

describe('one choice', () => {
  test('it is the last one that was picked, however many times', () => {
    expect(answerOf(one, NOT_PICKED)).toEqual([]);
    const second = picked(one, NOT_PICKED, 1);
    expect(answerOf(one, second)).toEqual(['Checkout']);
    expect(answerOf(one, picked(one, second, 1))).toEqual(['Checkout']);
    expect(answerOf(one, picked(one, second, 2))).toEqual(['Receipt']);
  });

  test('words in its place take it away; with another picked they stay, and are not the answer', () => {
    const words = wrote(one, picked(one, NOT_PICKED, 0), ' In the email ');
    expect([words.at, answerOf(one, words)]).toEqual([[], ['In the email']]);
    const again = picked(one, words, 2);
    expect([again.words, answerOf(one, again)]).toEqual([' In the email ', ['Receipt']]);
    // Meant again, as they are.
    expect(answerOf(one, wrote(one, again, again.words))).toEqual(['In the email']);
  });

  test('words that are taken out again are no answer, nor blanks', () => {
    const words = wrote(one, NOT_PICKED, 'In the email');
    expect([answerOf(one, wrote(one, words, '')), answerOf(one, wrote(one, words, ' \n'))]).toEqual([[], []]);
    // Nothing is written yet: what is picked is still the answer.
    expect(answerOf(one, wrote(one, picked(one, NOT_PICKED, 0), ' '))).toEqual(['Cart']);
  });
});

describe('several', () => {
  test('each is there or not, in the order they are offered', () => {
    const two = picked(many, picked(many, NOT_PICKED, 2), 0);
    expect(answerOf(many, two)).toEqual(['Cart', 'Receipt']);
    expect(answerOf(many, picked(many, two, 2))).toEqual(['Cart']);
    expect(answerOf(many, picked(many, picked(many, two, 2), 0))).toEqual([]);
  });

  test('words are one more of them', () => {
    const words = wrote(many, picked(many, NOT_PICKED, 1), 'In the email');
    expect(answerOf(many, words)).toEqual(['Checkout', 'In the email']);
    expect(answerOf(many, picked(many, words, 0))).toEqual(['Cart', 'Checkout', 'In the email']);
    expect(answerOf(many, wrote(many, words, ''))).toEqual(['Checkout']);
  });
});

test('an option there isn’t is nothing', () => {
  expect([picked(one, NOT_PICKED, 3), picked(many, NOT_PICKED, -1)]).toEqual([NOT_PICKED, NOT_PICKED]);
  expect(answerOf(one, { at: [7], words: '', meant: false })).toEqual([]);
});
