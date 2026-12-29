// How long the reader takes on a long conversation: 1,500 turns and 143 MB. The budgets are for a Mac at rest
// (ATELIER_CHAT_BUDGET=1 asks for them as they are); a computer busy with other tests has three times as long.
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { bigTranscript } from '../../../tests/support/big-transcript';
import { ChatFile } from './file';

const ROOM = process.env.ATELIER_CHAT_BUDGET === '1' ? 1 : 3;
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
  for (let i = 0; i < 5; i++) {
    const f = new ChatFile({ file, root: '/Users/me/shop', home: '/Users/me' });
    const start = performance.now(), last = await f.tail(40), there = performance.now(), before = await f.before(last.turns[0]!.id, 20), end = performance.now();
    expect(last.turns.map((t) => t.prompt?.text)).toEqual(prompts.slice(-40));
    expect(before!.turns.map((t) => t.prompt?.text)).toEqual(prompts.slice(-60, -40));
    [tail, older] = [Math.min(tail, there - start), Math.min(older, end - there)];
  }
  expect(tail).toBeLessThan(60 * ROOM);
  expect(older).toBeLessThan(30 * ROOM);
});
