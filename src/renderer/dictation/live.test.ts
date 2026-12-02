import { expect, test } from 'vitest';
import { firmPiece, pendingTail } from './live';

test('a firm piece: trimmed, one space before it unless it starts the dictation, punctuation or a fresh line', () => {
  expect(firmPiece('', 'Ciao.')).toBe('Ciao.');
  expect(firmPiece('Ciao.', 'Come va?')).toBe(' Come va?');
  expect(firmPiece('Ciao', ', come va?')).toBe(', come va?');
  expect(firmPiece('riga\r', 'altra')).toBe('altra');
  expect(firmPiece('x', '  spazi  ')).toBe(' spazi');
});

test('a firm piece: every punctuation that closes a phrase sticks to what came before', () => {
  for (const p of ['.', ',', ';', ':', '!', '?', '…']) expect(firmPiece('parola', `${p} poi`)).toBe(`${p} poi`);
  expect(firmPiece('parola ', 'poi')).toBe('poi');
  expect(firmPiece('parola\t', 'poi')).toBe('poi');
});

test('a firm piece that is only spaces is nothing', () => {
  expect(firmPiece('Ciao.', '   ')).toBe('');
  expect(firmPiece('', '')).toBe('');
});

test('pending words: short text whole, on one line', () => {
  expect(pendingTail('poi controlla')).toBe('poi controlla');
  expect(pendingTail('  poi\ncontrolla  i test ')).toBe('poi controlla i test');
  expect(pendingTail('x'.repeat(80))).toBe('x'.repeat(80));
});

test('pending words: long text keeps its end, cut at a word start, with a leading …', () => {
  const words = Array.from({ length: 40 }, (_, i) => `parola${i}`).join(' ');
  const tail = pendingTail(words);
  expect(tail.startsWith('…')).toBe(true);
  expect(tail.endsWith('parola39')).toBe(true);
  expect(tail.length).toBeLessThanOrEqual(81);
  // The first word shown is a whole word of the text.
  const first = tail.slice(1).split(' ')[0]!;
  expect(words.split(' ')).toContain(first);
  expect(pendingTail('alfa beta gamma delta', 12)).toBe('…gamma delta');
  // Cut right before a word: that word stays.
  expect(pendingTail('alfa beta gamma', 10)).toBe('…beta gamma');
});

test('pending words: one word longer than the room keeps its end, never half an emoji', () => {
  expect(pendingTail('a'.repeat(100), 10)).toBe('…' + 'a'.repeat(10));
  const tail = pendingTail('🙂'.repeat(20), 9);
  expect(tail.startsWith('…')).toBe(true);
  // No lone surrogate at the cut.
  expect(tail.slice(1)).toBe('🙂'.repeat(4));
});
