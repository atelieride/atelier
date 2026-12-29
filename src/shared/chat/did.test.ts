import { expect, test } from 'vitest';
import type { Attribution } from '../attribution';
import { changesOf } from './did';

test("the files a session's commands changed, when they did, and whether it is sure; its edits are in its transcript", () => {
  const a = (path: string, o: Partial<Attribution>): Attribution => ({ path: `/Users/me/shop/${path}`, terminalId: 't1', sessionId: 's1', color: '#fff', title: 'One', at: 100, ...o });
  const list = [
    a('edited.ts', {}), a('sed.ts', { via: 'bash', changedAt: 90 }), a('late.ts', { via: 'tool', tool: 'mcp__x__write' }), a('other.ts', { via: 'bash', sessionId: 's2' }),
    a('one-of.ts', { via: 'bash', unclear: ['t1', 't2'] }), a('server.log', { via: 'bash', maybe: true }), a('told.ts', { via: 'bash', resolved: true })
  ];
  expect(changesOf(list, 's1').map((c) => ({ ...c, path: c.path.split('/').at(-1) }))).toEqual([
    { path: 'sed.ts', at: 90 }, { path: 'late.ts', at: 100 }, { path: 'one-of.ts', at: 100, unsure: true }, { path: 'server.log', at: 100, unsure: true }, { path: 'told.ts', at: 100 }
  ]);
  expect(changesOf(list, undefined)).toEqual([]);
});
