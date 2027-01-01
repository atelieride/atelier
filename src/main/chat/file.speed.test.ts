// How long the reader takes on a long conversation: 1,500 turns and 143 MB. The budgets are for a Mac at rest
// (ATELIER_CHAT_BUDGET=1 asks for them as they are); a computer busy with other tests has three times as long, and one
// slower than that as much longer as it is.
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { bigTranscript } from '../../../tests/support/big-transcript';
import { atRest } from '../../../tests/support/timing';
import { contentsOf } from './contents';
import { ChatFile } from './file';
import { Search } from './find';

const ROOM = process.env.ATELIER_CHAT_BUDGET === '1' ? 1 : 3;
const within = (ms: number, budget: number): void => { expect(atRest(ms, budget * ROOM)).toBeLessThan(budget * ROOM); };
/** Whether another try is worth it: what counts is the best of five, or the first that is under its budget. */
const over = (...its: [ms: number, budget: number][]): boolean => ROOM === 1 || its.some(([ms, budget]) => ms >= budget * ROOM);
let dir: string, file: string, prompts: string[];
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'chat-speed-'));
  file = join(dir, 'big.jsonl');
  prompts = bigTranscript(file, { turns: 1500, bytes: 143e6 });
}, 60_000);
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

test('its last 40 turns in 60 ms, the 20 before them in 30', async () => {
  expect(statSync(file).size / 1e6).toBeGreaterThan(130);
  // The best of a few tries: what it costs, not what else the computer was doing.
  let [tail, older] = [Infinity, Infinity];
  for (let i = 0; i < 5 && over([tail, 60], [older, 30]); i++) {
    const f = new ChatFile({ file, root: '/Users/me/shop', home: '/Users/me' });
    const start = performance.now(), last = await f.tail(40), there = performance.now(), before = await f.before(last.turns[0]!.id, 20), end = performance.now();
    expect(last.turns.map((t) => t.prompt?.text)).toEqual(prompts.slice(-40));
    expect(before!.turns.map((t) => t.prompt?.text)).toEqual(prompts.slice(-60, -40));
    [tail, older] = [Math.min(tail, there - start), Math.min(older, end - there)];
  }
  within(tail, 60);
  within(older, 30);
});

test('a turn far from the end with those around it, in 100 ms the first time, then in 30; those after it as fast', async () => {
  const who = { root: '/Users/me/shop', home: '/Users/me' }, fh = await open(file);
  const { turns } = await contentsOf(fh, statSync(file).size, { ...who, chunk: 262_144, placesOf: async () => new Map() }).finally(() => fh.close());
  expect(turns).toHaveLength(1500);
  let [first, then, after] = [Infinity, Infinity, Infinity];
  for (let i = 0; i < 5 && over([first, 100], [then, 30], [after, 30]); i++) {
    const f = new ChatFile({ file, ...who }), times: number[] = [];
    await f.tail(40);
    let last = '';
    for (const n of [300, 900]) {
      const { id } = turns[n]!, start = performance.now(), page = await f.around((await f.seek(id, null, 20))!, null, 20);
      times.push(performance.now() - start);
      expect(page!.turns.map((t) => t.prompt?.text)).toEqual(prompts.slice(n - 10, n + 10));
      last = page!.turns.at(-1)!.id;
    }
    const start = performance.now(), next = await f.after(last, 20);
    after = Math.min(after, performance.now() - start);
    expect(next!.turns.map((t) => t.prompt?.text)).toEqual(prompts.slice(910, 930));
    [first, then] = [Math.min(first, times[0]!), Math.min(then, times[1]!)];
  }
  if (ROOM === 1) console.log(`${first.toFixed(1)} ms, ${then.toFixed(1)}, ${after.toFixed(1)}`);
  within(first, 100);
  within(then, 30);
  within(after, 30);
});

test('words said at its very beginning, or nowhere, are looked for in 400 ms; the last ones are there in 40, and nobody waits longer for an answer', async () => {
  const f = new ChatFile({ file, root: '/Users/me/shop', home: '/Users/me' }), before = (await f.tail(40)).turns[0]!.id;
  /** How long until there is something to see, or nothing is, and the longest that anything else asked meanwhile would wait. */
  const search = async (words: string, budget = 400) => {
    let [first, longest, count] = [Infinity, Infinity, 0];
    for (let i = 0; i < 5 && over([first, budget], [longest, 40]); i++) {
      const s = new Search([f], { words, among: 'all', before, cut: [] }), start = performance.now();
      let [there, long, done] = [0, 0, false];
      for (count = 0; !done;) {
        const from = performance.now(), found = await s.more(), now = performance.now();
        for (const r of found.rows) count += r.count;
        [there, long, done] = [there || (found.rows.length > 0 || found.done ? now - start : 0), Math.max(long, now - from), found.done];
      }
      [first, longest] = [Math.min(first, there), Math.min(longest, long)];
    }
    if (ROOM === 1) console.log(`${words.slice(0, 20)}: ${first.toFixed(0)} ms, ${longest.toFixed(0)} at the most`);
    within(longest, 40);
    within(first, budget);
    return count;
  };
  const beginning = await search(prompts[0]!), nowhere = [await search('elephant'), await search('price never drifts away'), await search('content')];
  expect([beginning, ...nowhere]).toEqual([1, 0, 0, 0]);
  expect(await search('never drifts', 40)).toBeGreaterThan(1000);
}, 60_000);
