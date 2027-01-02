// What a long conversation's list costs: 1,500 prompts and 143 MB, each answer of Claude's with a few files and a page in it.
// The budgets are for a Mac at rest (ATELIER_CHAT_BUDGET=1 asks for them as they are), as those of the marks are.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Mentioned } from '@shared/chat/mentions';
import { bigTranscript } from '../../../tests/support/big-transcript';
import { atRest } from '../../../tests/support/timing';
import { ChatReads } from './reads';

const ROOM = process.env.ATELIER_CHAT_BUDGET === '1' ? 1 : 3;
const within = (ms: number, budget: number): void => { expect(atRest(ms, budget * ROOM)).toBeLessThan(budget * ROOM); };
const over = (...its: [ms: number, budget: number][]): boolean => ROOM === 1 || its.some(([ms, budget]) => ms >= budget * ROOM);
let dir: string, path: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'chat-mentions-speed-'));
  path = join(dir, 'big.jsonl');
  bigTranscript(path, { turns: 1500, bytes: 143e6, names: true });
}, 60_000);
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

test('the last ones in 100 ms, the rest a bit at a time, none of which keeps anything waiting for more than 40', async () => {
  let [first, round, passed, all] = [Infinity, Infinity, Infinity, Infinity], rounds = 0;
  for (let i = 0; i < 5 && over([first, 100], [passed, 4], [round, 40]); i++) {
    const r = new ChatReads(Date.now), took = async (next?: string): Promise<[Omit<Mentioned, 'key'>, number]> => { const start = performance.now(), m = await r.answer('t1', { ask: 'mentioned', ...(next === undefined ? {} : { next }) }); return [m, performance.now() - start]; };
    await r.answer('t1', { ask: 'open', path, root: '/Users/me/shop', home: '/Users/me' });
    let [m, ms] = await took(), longest = 0, through = 0;
    const begun = performance.now(), ids = new Set(m.rows.map((x) => x.id)), pass = () => { const start = performance.now(); structuredClone(m); through = Math.max(through, performance.now() - start); };
    first = Math.min(first, ms);
    expect(m.rows.length).toBeGreaterThan(0);
    pass();
    for (rounds = 0; !m.done; rounds++) { [m, ms] = await took(m.next); longest = Math.max(longest, ms); pass(); for (const x of m.rows) ids.add(x.id); }
    expect(ids.size).toBeGreaterThan(100);
    [round, passed, all] = [Math.min(round, longest), Math.min(passed, through), Math.min(all, performance.now() - begun)];
  }
  if (ROOM === 1) console.log(`${first.toFixed(1)} ms, through main ${passed.toFixed(1)}; ${rounds} rounds, ${round.toFixed(1)} the longest, ${all.toFixed(0)} in all`);
  within(first, 100);
  within(passed, 4);
  within(round, 40);
}, 60_000);
