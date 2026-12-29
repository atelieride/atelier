import { expect, test } from 'vitest';
import type { ChatTurn } from '@shared/chat/types';
import { blocksOf } from './blocks';

const turn = (id: string, left = false): ChatTurn => ({ id, at: 0, prompt: { text: id, command: null, images: [] }, items: [], end: null, ...(left ? { left: true as const } : {}) });
const tell = (turns: ChatTurn[]) => blocksOf(turns).map((b) => (b.b === 'turn' ? b.turn.id : `${b.id} (${b.turns.map((t) => t.id).join(' ')})`));

test('each turn is a block, those left behind one for all that stand together', () => {
  expect(tell([turn('a'), turn('b', true), turn('c', true), turn('d'), turn('e', true), turn('f')])).toEqual(['a', 'left:c (b c)', 'd', 'left:e (e)', 'f']);
  expect(tell([])).toEqual([]);
});

test('older ones that join a block don\'t change its name', () => {
  expect(tell([turn('b', true), turn('c', true), turn('d')])[0]).toBe('left:c (b c)');
  expect(tell([turn('a', true), turn('b', true), turn('c', true), turn('d')])[0]).toBe('left:c (a b c)');
});
