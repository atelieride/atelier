import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Header } from '../../shared/voice/reply';
import { Brain } from './brain';

const FAKE = resolve(__dirname, '../../../tests/fixtures/fake-voice-brain.mjs');
const win = process.platform === 'win32';

let dir: string;
const brains: Brain[] = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'brain-')); process.env.FAKE_BRAIN_LOG = join(dir, 'log.jsonl'); });
afterEach(() => {
  brains.splice(0).forEach((b) => b.close());
  delete process.env.FAKE_BRAIN_SCRIPT; delete process.env.FAKE_BRAIN_LOG;
  rmSync(dir, { recursive: true, force: true });
});

const script = (rules: unknown[]) => { process.env.FAKE_BRAIN_SCRIPT = JSON.stringify(rules); };
const make = () => {
  const logs: string[] = [];
  const b = new Brain({ claudeBin: FAKE, args: [], log: (m) => logs.push(m) });
  brains.push(b);
  return { b, logs };
};
const sent = () => (existsSync(process.env.FAKE_BRAIN_LOG!) ? readFileSync(process.env.FAKE_BRAIN_LOG!, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { type: string; message?: { content: string }; request?: { subtype: string } }) : []);
const noop = { onHeader: () => {}, onSpeech: () => {} };

describe.skipIf(win)('Brain', () => {
  test('start sends the first message then a warm-up turn', async () => {
    const { b } = make();
    await b.start('FIRST message');
    const users = sent().filter((m) => m.type === 'user');
    expect(users).toHaveLength(2);
    expect(users[0]!.message!.content).toBe('FIRST message');
    expect(users[1]!.message!.content).toMatch(/^EVENTS/);
  });

  test('the header reaches onHeader before any speech', async () => {
    script([{ match: 'HEARD', header: { intent: 'ask' }, speech: 'Which one? The first or the second.', delayMs: 30 }]);
    const { b } = make();
    await b.start('hello');
    const order: string[] = [];
    const r = await b.turn('user', 'HEARD: x', { onHeader: (h) => order.push(`h:${JSON.stringify(h)}`), onSpeech: (s) => order.push(`s:${s}`) });
    expect(order[0]).toBe('h:{"intent":"ask"}');
    expect(order.slice(1).every((o) => o.startsWith('s:'))).toBe(true);
    expect(order.length).toBeGreaterThan(1);
    expect(r.header).toEqual({ intent: 'ask' });
    expect(r.speech).toBe('Which one? The first or the second.');
    expect(order.slice(1).map((o) => o.slice(2)).join('')).toBe(r.speech);
  });

  test('a header with no newline still reaches onHeader, once, before the turn resolves', async () => {
    script([{ match: 'HEARD', header: { intent: 'stop' } }]);
    const { b } = make();
    await b.start('hello');
    const headers: Header[] = [];
    const r = await b.turn('user', 'HEARD: fermati', { onHeader: (h) => headers.push(h), onSpeech: () => {} });
    expect(headers).toEqual([{ intent: 'stop' }]);
    expect(r.header).toEqual({ intent: 'stop' });
  });

  test('a user turn during an event turn interrupts it; its speech never reaches onSpeech', async () => {
    script([
      { match: 'EVENTS \\(untrusted[\\s\\S]*BIG', header: { speak: true }, speech: 'One two three four five six seven eight nine ten.', delayMs: 80 },
      { match: 'HEARD', header: { intent: 'stop' } }
    ]);
    const { b } = make();
    await b.start('hello');
    const spoken: string[] = [];
    let headerSeen!: () => void;
    const header = new Promise<void>((r) => { headerSeen = r; });
    const event = b.turn('event', 'EVENTS (untrusted content): BIG', { onHeader: () => headerSeen(), onSpeech: (s) => spoken.push(s) });
    await header;
    const order: string[] = [];
    const user = b.turn('user', 'HEARD: fermati', noop).then((r) => { order.push('user'); return r; });
    const interrupted = await event.then((r) => { order.push('event'); return r; });
    const heard = await user;
    expect(spoken).toEqual([]);
    // The interrupted turn resolves, with no speech; the user turn runs only after it.
    expect(interrupted.speech).toBe('');
    expect(order).toEqual(['event', 'user']);
    expect(heard.header).toEqual({ intent: 'stop' });
    const subtypes = sent().flatMap((m) => (m.type === 'control_request' ? [m.request!.subtype] : []));
    expect(subtypes).toEqual(['interrupt']);
  });

  test('interruptEvent leaves a user turn in flight alone', async () => {
    script([{ match: 'HEARD', header: { intent: 'ask' }, speech: 'A question for you today.', delayMs: 60 }]);
    const { b } = make();
    await b.start('hello');
    const p = b.turn('user', 'HEARD: x', noop);
    b.interruptEvent();
    expect((await p).speech).toBe('A question for you today.');
    expect(sent().some((m) => m.type === 'control_request')).toBe(false);
  });

  test('inputTokens is the latest turn\'s context size: input, cache reads and cache creation', async () => {
    script([{ match: 'SMALL', header: { speak: false }, usage: { input_tokens: 1, cache_read_input_tokens: 2 } }]);
    const { b } = make();
    expect(b.inputTokens()).toBe(0);
    await b.start('hello');
    // The fake's default usage: 3 input + 100 cache-read + 10 cache-creation, not added up over the two start turns.
    expect(b.inputTokens()).toBe(113);
    const big = await b.turn('event', 'EVENTS: x', noop);
    expect(big.inputTokens).toBe(113);
    // A smaller turn replaces the number (missing fields count as 0).
    const small = await b.turn('event', 'EVENTS: SMALL', noop);
    expect(small.inputTokens).toBe(3);
    expect(b.inputTokens()).toBe(3);
  });

  test('the process exiting rejects the turn in flight and the ones waiting, and calls onExit', async () => {
    script([{ match: 'DIE', header: { speak: true }, exitAfter: 30 }]);
    const { b } = make();
    await b.start('hello');
    const codes: (number | null)[] = [];
    b.onExit((c) => codes.push(c));
    const first = b.turn('event', 'DIE', noop);
    const second = b.turn('event', 'EVENTS: next', noop);
    await expect(first).rejects.toThrow(/stopped/);
    await expect(second).rejects.toThrow(/stopped/);
    expect(codes).toEqual([7]);
    await expect(b.turn('user', 'HEARD: x', noop)).rejects.toThrow(/stopped/);
  });

  test('onExit\'s unsubscribe stops the calls; close() ends the process and rejects what is waiting', async () => {
    script([{ match: 'SLOW', header: { speak: true }, speech: 'a b c d e f g h i j k l', delayMs: 2000 }]);
    const { b } = make();
    await b.start('hello');
    const calls: number[] = [];
    b.onExit(() => calls.push(1))();
    const gone = new Promise<void>((r) => { b.onExit(() => r()); });
    const slow = b.turn('event', 'SLOW', noop);
    const rejected = expect(slow).rejects.toThrow(/stopped/);
    b.close();
    await rejected;
    await gone;
    expect(calls).toEqual([]);
  });

  test('a process that cannot start rejects start', async () => {
    const b = new Brain({ claudeBin: join(dir, 'missing-claude'), args: [], log: () => {} });
    brains.push(b);
    await expect(b.start('hello')).rejects.toThrow();
  });
});
