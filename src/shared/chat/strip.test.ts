import { expect, test } from 'vitest';
import { stripOf } from './strip';
import type { ChatTurn, TurnDid } from './types';

const turn = (did: Partial<TurnDid> | undefined, o: Partial<ChatTurn> = {}): ChatTurn => ({ id: 't', at: 0, prompt: null, items: [], end: { at: 9000, ms: 9000, how: 'done' }, ...(did ? { did: { files: [], tests: null, ...did } } : {}), ...o });
const file = (name: string, added: number | null, removed: number | null, unsure?: true) => ({ path: `/p/${name}`, added, removed, ...(unsure ? { unsure } : {}) });

test('the files surely changed, their lines, the tests and the time; doubts are counted apart', () => {
  expect(stripOf(turn({ files: [file('a', 3, 1), file('b', 2, 0), file('c', 5, 5, true)], tests: { ok: true, passed: 26 } }))).toEqual({ files: 2, added: 5, removed: 1, unsure: 1, tests: { ok: true, passed: 26 }, ms: 9000 });
});

test('of a file whose lines nobody counted, the others are still told; with none counted, none is', () => {
  expect(stripOf(turn({ files: [file('a', 3, 1), file('b', null, null)] }))).toMatchObject({ files: 2, added: 3, removed: 1 });
  expect(stripOf(turn({ files: [file('b', null, null)] }))).toMatchObject({ files: 1, added: null, removed: null });
});

test('no file surely changed, or a turn not over: no strip', () => {
  expect([stripOf(turn(undefined)), stripOf(turn({ tests: { ok: false, failed: 2 } })), stripOf(turn({ files: [file('c', 5, 5, true)] })), stripOf(turn({ files: [file('a', 1, 0)] }, { end: null }))]).toEqual([null, null, null, null]);
});
