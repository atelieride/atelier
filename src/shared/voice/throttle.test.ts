import { describe, expect, test } from 'vitest';
import { EventThrottle, MUST_HEAR, stale } from './throttle';
import type { VoiceEvent } from './events';

const ev = (kind: VoiceEvent['kind'], at: number, urgent = false): VoiceEvent => ({ at, urgent, kind, line: `${kind}@${at}` });

describe('EventThrottle', () => {
  test('urgent events go at once; nothing pending gives null', () => {
    const t = new EventThrottle('normal');
    expect(t.take(0)).toBeNull();
    t.add([ev('question', 10, true)]);
    expect(t.take(10)!.map((x) => x.kind)).toEqual(['question']);
    expect(t.take(11)).toBeNull();
  });

  test('chatty releases routine events every 5 s', () => {
    const t = new EventThrottle('chatty');
    t.add([ev('tool', 0)]);
    expect(t.take(0)!.length).toBe(1);
    t.add([ev('tool', 1000), ev('reply', 2000)]);
    expect(t.take(4999)).toBeNull();
    expect(t.take(5000)!.map((x) => x.kind)).toEqual(['tool', 'reply']);
  });

  test('normal releases routine events every 8 s', () => {
    const t = new EventThrottle('normal');
    t.add([ev('tool', 0)]);
    t.take(0);
    t.add([ev('tool', 1000)]);
    expect(t.take(7999)).toBeNull();
    expect(t.take(8000)).toHaveLength(1);
  });

  test('quiet speaks urgent events only and drops routine ones', () => {
    const t = new EventThrottle('quiet');
    t.add([ev('tool', 0), ev('reply', 1)]);
    expect(t.take(100000)).toBeNull();
    t.add([ev('turn-end', 2, true)]);
    expect(t.take(100000)!.map((x) => x.kind)).toEqual(['turn-end']);
    expect(t.take(200000)).toBeNull();
  });

  test('switching to quiet drops the routine events still waiting: they never ride along with the next urgent one', () => {
    const t = new EventThrottle('normal');
    t.add([ev('tool', 0)]);
    t.take(0);
    t.add([ev('tool', 100), ev('reply', 200)]);
    t.setTalk('quiet');
    t.add([ev('turn-end', 300, true)]);
    expect(t.take(400)!.map((x) => x.kind)).toEqual(['turn-end']);
  });

  test('quiet drops a prompt line like any routine event', () => {
    const t = new EventThrottle('quiet');
    t.add([ev('prompt', 0)]);
    expect(t.take(100000)).toBeNull();
  });

  test('an urgent release carries the pending routine events in order', () => {
    const t = new EventThrottle('normal');
    t.add([ev('tool', 0)]);
    t.take(0);
    t.add([ev('reply', 100), ev('question', 200, true), ev('tool', 300)]);
    expect(t.take(300)!.map((x) => x.kind)).toEqual(['reply', 'question', 'tool']);
    t.add([ev('tool', 400)]);
    expect(t.take(500)).toBeNull();
  });
});

describe('stale', () => {
  test('older than 20 s is stale, except what must be heard: a question, a permission, a turn end, an error', () => {
    expect(stale(ev('tool', 0), 20000)).toBe(false);
    expect(stale(ev('tool', 0), 20001)).toBe(true);
    expect(stale(ev('turn-start', 0, true), 30000)).toBe(true);
    for (const k of ['question', 'permission', 'turn-end', 'error'] as const) expect(stale(ev(k, 0, true), 10 ** 9)).toBe(false);
    expect([...MUST_HEAR].sort()).toEqual(['error', 'permission', 'question', 'turn-end']);
  });
});
