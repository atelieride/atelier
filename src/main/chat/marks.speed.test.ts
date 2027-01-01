// What the marks beside a long conversation cost: 1,500 prompts and 143 MB. The budgets are for a Mac at rest
// (ATELIER_CHAT_BUDGET=1 asks for them as they are); a computer busy with other tests has three times as long, and one
// slower than that as much longer as it is.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ChatMarks } from '@shared/chat/marks';
import { bigTranscript } from '../../../tests/support/big-transcript';
import { atRest } from '../../../tests/support/timing';
import { ChatReads } from './reads';

const ROOM = process.env.ATELIER_CHAT_BUDGET === '1' ? 1 : 3;
const within = (ms: number, budget: number): void => { expect(atRest(ms, budget * ROOM)).toBeLessThan(budget * ROOM); };
/** Whether another try is worth it: what counts is the best of five, or the first that is under its budget. */
const over = (...its: [ms: number, budget: number][]): boolean => ROOM === 1 || its.some(([ms, budget]) => ms >= budget * ROOM);
let dir: string, path: string, prompts: string[];
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'chat-marks-speed-'));
  path = join(dir, 'big.jsonl');
  prompts = bigTranscript(path, { turns: 1500, bytes: 143e6 });
}, 60_000);
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

test('all the prompts in 100 ms; which of them changed files a round at a time, none of which keeps anything waiting for more than 40', async () => {
  let [first, round, all, passed] = [Infinity, Infinity, Infinity, Infinity], rounds = 0;
  for (let i = 0; i < 5 && over([first, 100], [passed, 4], [round, 40]); i++) {
    const r = new ChatReads(Date.now), took = async (next?: string): Promise<[ChatMarks, number]> => { const start = performance.now(), m = await r.answer('t1', { ask: 'marks', ...(next === undefined ? {} : { next }) }); return [m, performance.now() - start]; };
    await r.answer('t1', { ask: 'open', path, root: '/Users/me/shop', home: '/Users/me' });
    let [m, ms] = await took();
    first = Math.min(first, ms);
    expect(m.marks!.map((x) => x.words)).toEqual(prompts.map((p) => (p.length > 80 ? `${p.slice(0, 79)}…` : p)));
    // On its way to a window it goes through main's thread.
    const start = performance.now();
    structuredClone(m);
    passed = Math.min(passed, performance.now() - start);
    const start2 = performance.now(), found = new Set(m.marks!.flatMap((x) => (x.changed ? [x.id] : [])));
    let longest = 0;
    for (rounds = 0; m.next !== null; rounds++) { [m, ms] = await took(m.next); longest = Math.max(longest, ms); for (const id of m.changed) found.add(id); }
    expect(found.size).toBe(1500);
    [round, all] = [Math.min(round, longest), Math.min(all, performance.now() - start2)];
  }
  if (ROOM === 1) console.log(`${first.toFixed(1)} ms, through main ${passed.toFixed(1)}; ${rounds} rounds, ${round.toFixed(1)} the longest, ${all.toFixed(0)} in all`);
  within(first, 100);
  within(passed, 4);
  within(round, 40);
}, 60_000);
