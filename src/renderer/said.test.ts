import { expect, test, vi } from 'vitest';
import type { Resumable, TerminalInfo } from '@shared/protocol';
import type { SaidHit } from '@shared/said';
import { askSaid, saidSoFar, saidWhere, stillSaid } from './said';

const hit = (sessionId: string, snippet: string): SaidHit => ({ sessionId, title: sessionId, cwd: '/p', branch: null, who: 'you', at: 1, snippet, ranges: [[0, 1]], more: 0 });

test('typing on narrows what is shown at once, marked anew; what doesn’t show the longer query waits for the answer', () => {
  const hits = [hit('a', 'the clock skew here'), hit('b', 'a clock on the wall')];
  expect(stillSaid(hits, 'clock sk').map((h) => [h.sessionId, h.ranges])).toEqual([['a', [[4, 12]]]]);
  expect(stillSaid(hits, 'cl')).toEqual([]);
});

test('shown while typing: the answer to this query, else what is left of the last one', () => {
  const hits = [hit('a', 'the clock skew here')];
  expect(saidSoFar(null, { query: 'clock', hits, done: true })).toEqual({ hits: [], searching: false });
  expect(saidSoFar('clock', null)).toEqual({ hits: [], searching: true });
  expect(saidSoFar('clock', { query: 'clock', hits, done: false })).toEqual({ hits, searching: true });
  expect(saidSoFar('clock sk', { query: 'clock', hits, done: true })).toMatchObject({ hits: [{ sessionId: 'a' }], searching: true });
  // Nothing had it: a longer one finds nothing either, said at once. Not a shorter or another one, nor before all was read.
  expect(saidSoFar('clocks', { query: 'clock', hits: [], done: true })).toEqual({ hits: [], searching: false });
  for (const [q, done] of [['clo', true], ['skew', true], ['clocks', false]] as const) expect(saidSoFar(q, { query: 'clock', hits: [], done })).toEqual({ hits: [], searching: true });
});

test('asked again until every conversation was read; an answer nobody waits for is not told', async () => {
  const said = vi.fn().mockResolvedValueOnce({ hits: [], done: false }).mockResolvedValueOnce({ hits: [hit('a', 'x')], done: true });
  vi.stubGlobal('window', { atelier: { claude: { said } } });
  const told: number[] = [];
  await askSaid('clock', () => true, (a) => told.push(a.hits.length));
  expect([told, said.mock.calls]).toEqual([[0, 1], [['clock'], ['clock']]]);
  said.mockResolvedValue({ hits: [], done: false });
  await askSaid('clock', () => false, () => told.push(-1));
  said.mockRejectedValue(new Error('no window'));
  await askSaid('clock', () => true, (a) => told.push(a.done ? 9 : -1));
  expect(told).toEqual([0, 1, 9]);
  vi.unstubAllGlobals();
});

test('where a hit leads: its open terminal, its place under Resume, else its conversation', () => {
  const terminals = [{ id: 't1', session: { sessionId: 'open' } }, { id: 't2', session: null }] as unknown as TerminalInfo[];
  const resumables = [{ id: 'r1', sessionId: 'waits' }, { id: 'r2', sessionId: 'open' }] as unknown as Resumable[];
  expect(['open', 'waits', 'past'].map((s) => saidWhere({ sessionId: s }, terminals, resumables))).toEqual([{ kind: 'open', id: 't1' }, { kind: 'resumable', id: 'r1' }, { kind: 'history' }]);
});
