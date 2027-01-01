import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PastConversations, type PastDeps } from './past';

const A = '0b9f8a7c-1111-4222-8333-444455556666', B = '1c9f8a7c-1111-4222-8333-444455556666', SHOP = '/Users/me/shop';

describe('the past conversations windows read', () => {
  let on: boolean, asked: unknown[][], answer: (o: Awaited<ReturnType<PastDeps['find']>>) => void, past: PastConversations;
  const found = (id: string) => ({ cwd: `${SHOP}/api`, path: `/h/${id}.jsonl`, mtimeMs: 5, branch: 'main', at: 4, active: true });
  beforeEach(() => {
    on = true;
    asked = [];
    past = new PastConversations({ on: () => on, find: (...a) => { asked.push(a); return new Promise((r) => { answer = r; }); } });
  });
  const reads = async (wcId: number, id: string, account?: string) => { const asks = past.find(wcId, SHOP, id, account); answer(found(id)); return (await asks)?.id; };

  it('has a name no terminal has, its window’s only, and is read as a terminal’s conversation is', async () => {
    const asks = past.find(1, SHOP, A, 'work'), name = `past:1:${A}`;
    answer(found(A));
    expect([await asks, asked]).toEqual([{ id: name, cwd: `${SHOP}/api`, branch: 'main', at: 4, active: true }, [[SHOP, A, 'work']]]);
    expect(past.of(name)).toEqual({ id: name, projectRoot: SHOP, cwd: `${SHOP}/api`, path: `/h/${A}.jsonl`, session: { sessionId: A, cwd: `${SHOP}/api`, updatedAt: 5 } });
    expect([past.is(1, SHOP, name), past.is(2, SHOP, name), past.is(1, '/Users/me/docs', name), past.is(1, SHOP, A), past.of(A)]).toEqual([true, false, false, false, undefined]);
    // Asked for again it is the same one, wherever its transcript is by now.
    const again = past.find(1, SHOP, A);
    answer({ ...found(A), path: '/h/moved.jsonl', active: undefined });
    expect([await again, past.of(name)!.path, past.all().length]).toEqual([{ id: name, cwd: `${SHOP}/api`, branch: 'main', at: 4 }, '/h/moved.jsonl', 1]);
  });

  it('one for each window: another takes its place, and goes with the window', async () => {
    const one = (await reads(1, A))!, two = (await reads(2, A))!, other = (await reads(1, B))!;
    expect(new Set([one, two, other]).size).toBe(3);
    expect(past.all().map((p) => p.id)).toEqual([other, two].sort((a, b) => Number(a === two) - Number(b === two)));
    expect([past.is(1, SHOP, one), past.of(one)]).toEqual([false, undefined]);
    past.gone(1);
    expect(past.all().map((p) => p.id)).toEqual([two]);
    past.clear();
    expect(past.all()).toEqual([]);
  });

  it('there is none where the project has no such conversation, nor with the chat off', async () => {
    const none = past.find(1, SHOP, A);
    answer(null);
    expect([await none, past.all()]).toEqual([null, []]);
    on = false;
    expect([await past.find(1, SHOP, A), asked.length]).toEqual([null, 1]);
  });

  it('nobody is at work on it, unless it was written in the last minute: another program may have it open', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 100_000 });
    try {
      const name = (await reads(1, A))!;
      expect(past.rests(name)).toBe(40_000);
      const asks = past.find(1, SHOP, A);
      answer({ ...found(A), mtimeMs: 41_000 });
      await asks;
      expect([past.rests(name), past.rests('t1')]).toEqual([null, null]);
      vi.setSystemTime(101_001);
      expect(past.rests(name)).toBe(41_001);
    } finally { vi.useRealTimers(); }
  });

  it('an answer that comes when it isn’t wanted any more changes nothing', async () => {
    // Another was asked for meanwhile.
    const first = past.find(1, SHOP, A), late = answer, second = past.find(1, SHOP, B);
    answer(found(B));
    const name = (await second)!.id;
    late(found(A));
    expect([await first, past.all().map((p) => p.id)]).toEqual([null, [name]]);
    // Its window went, or the chat was turned off.
    const gone = past.find(2, SHOP, A);
    past.gone(2);
    answer(found(A));
    expect([await gone, past.all().length]).toEqual([null, 1]);
    const off = past.find(3, SHOP, A);
    past.clear();
    answer(found(A));
    expect([await off, past.all()]).toEqual([null, []]);
  });
});
