import { expect, test } from 'vitest';
import type { ChatPrompt } from '@shared/chat/types';
import { oneLine, promptWords, shortened } from './prompt';

const image = (n: number | null) => ({ id: `i${n}`, mime: 'image/png', n });
const prompt = (text: string, ...images: (number | null)[]): ChatPrompt => ({ text, command: null, images: images.map(image) });

test('the labels its pictures left at the ends of a prompt go: they are drawn above it', () => {
  expect(promptWords(prompt('[Image #1] Make it like this', 1))).toBe('Make it like this');
  expect(promptWords(prompt('Make it like this [Image #1] [Image #2]\n', 1, 2))).toBe('Make it like this');
  expect(promptWords(prompt('[Image #3]', 3))).toBe('');
});

test('one in the middle stays, and so does the label of a picture that isn\'t there', () => {
  expect(promptWords(prompt('Between [Image #1] and [Image #2] the first', 1, 2))).toBe('Between [Image #1] and [Image #2] the first');
  expect(promptWords(prompt('[Image #4] what is this?', 1))).toBe('[Image #4] what is this?');
  expect(promptWords(prompt('  Two\n\n  lines '))).toBe('  Two\n\n  lines ');
});

test('a long prompt is cut at a line, a word when it is all one line', () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
  expect(shortened(lines(14))).toBeNull();
  // A button for a couple of lines would take their room.
  expect(shortened(lines(16))).toBeNull();
  expect(shortened(lines(17))).toBe(lines(14));
  expect(shortened('x'.repeat(1200))).toBeNull();
  expect(shortened('sentence '.repeat(400).trim())).toBe('sentence '.repeat(133).trim());
  expect(shortened('x'.repeat(5000))).toBe('x'.repeat(1200));
  // Never half of a character.
  expect(shortened(`${'x'.repeat(1199)}${'😀'.repeat(300)}`)).toBe('x'.repeat(1199));
});

test('in one line: its first words, a picture when it has none', () => {
  expect(oneLine(prompt('\n  Add the discount\nand a test'))).toBe('Add the discount and a test');
  expect(oneLine(prompt('[Image #1]', 1))).toBe('Picture 1');
  expect(oneLine(prompt('x'.repeat(900)))).toHaveLength(300);
});
