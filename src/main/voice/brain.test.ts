import { mkdtempSync, readFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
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
const make = (o: { turnTimeoutMs?: number; configDir?: string } = {}) => {
  const logs: string[] = [];
  const b = new Brain({ claudeBin: FAKE, args: [], log: (m) => logs.push(m), ...o });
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
    script([{ match: 'HEARD', header: { intent: 'stop' }, noNewline: true }]);
    const { b } = make();
    await b.start('hello');
    const headers: Header[] = [];
    const r = await b.turn('user', 'HEARD: fermati', { onHeader: (h) => headers.push(h), onSpeech: () => {} });
    expect(headers).toEqual([{ intent: 'stop' }]);
    expect(r.header).toEqual({ intent: 'stop' });
    expect(r.speech).toBe('');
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

  const order = () => sent().flatMap((m) => (m.type === 'user' ? [m.message!.content] : [])).slice(2);
  const slowEvent = { match: '^E1$', header: { speak: true }, speech: 'One two three four five six seven eight nine ten.', delayMs: 100 };

  test('a user turn runs right after the turn in flight, ahead of queued events, which keep their order', async () => {
    script([slowEvent]);
    const { b } = make();
    await b.start('hello');
    let headerSeen!: () => void;
    const header = new Promise<void>((r) => { headerSeen = r; });
    const e1 = b.turn('event', 'E1', { onHeader: () => headerSeen(), onSpeech: () => {} });
    const e2 = b.turn('event', 'E2', noop);
    const e3 = b.turn('event', 'E3', noop);
    await header;
    const u1 = b.turn('user', 'U1', noop);
    const u2 = b.turn('user', 'U2', noop);
    await Promise.all([e1, e2, e3, u1, u2]);
    expect(order()).toEqual(['E1', 'U1', 'U2', 'E2', 'E3']);
  });

  test('a callback that throws is logged and the turn goes on', async () => {
    script([{ match: 'HEARD', header: { intent: 'ask' }, speech: 'Which one? The first or the second.', delayMs: 20 }]);
    const { b, logs } = make();
    await b.start('hello');
    const exits: number[] = [];
    b.onExit(() => { throw new Error('exit listener broke'); });
    b.onExit(() => exits.push(1));
    const r = await b.turn('user', 'HEARD: x', { onHeader: () => { throw new Error('header broke'); }, onSpeech: () => { throw new Error('speech broke'); } });
    expect(r.speech).toBe('Which one? The first or the second.');
    expect(logs.some((l) => /header broke/.test(l))).toBe(true);
    expect(logs.some((l) => /speech broke/.test(l))).toBe(true);
    expect((await b.turn('event', 'EVENTS: next', noop)).header).toEqual({ speak: false });
    b.close();
    expect(exits).toEqual([1]);
    expect(logs.some((l) => /exit listener broke/.test(l))).toBe(true);
  });

  test('a turn with no result in time rejects, and the brain closes: onExit fires, queued turns reject', async () => {
    // The process is slow to start (a busy machine): that counts for its first turns, not for the stuck one. The stuck
    // turn's time runs on a fake clock, so the test never races the process.
    script([{ match: 'hello', slowMs: 400, header: { speak: false } }, { match: 'STUCK', hang: true }]);
    const { b } = make({ turnTimeoutMs: 5000 });
    await b.start('hello');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const exits: unknown[] = [];
      b.onExit((c) => exits.push(c));
      const stuck = expect(b.turn('event', 'STUCK', noop)).rejects.toThrow(/did not answer in time/);
      const queued = expect(b.turn('event', 'EVENTS: later', noop)).rejects.toThrow(/stopped/);
      await vi.advanceTimersByTimeAsync(4999);
      expect(exits).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      await stuck;
      await queued;
      expect(exits).toHaveLength(1);
      await expect(b.turn('user', 'HEARD: x', noop)).rejects.toThrow(/stopped/);
    } finally {
      vi.useRealTimers();
    }
  });

  test('turn() before start() rejects at once, and a second start() rejects without spawning', async () => {
    const { b } = make();
    await expect(b.turn('user', 'HEARD: x', noop)).rejects.toThrow(/not started/);
    await b.start('hello');
    await expect(b.start('again')).rejects.toThrow(/already started/);
    expect(sent().filter((m) => m.type === 'env')).toHaveLength(1);
  });

  test('an error result rejects the turn', async () => {
    script([{ match: 'BOOM', error: 'Credit balance is too low' }]);
    const { b } = make();
    await b.start('hello');
    await expect(b.turn('user', 'BOOM', noop)).rejects.toThrow(/Credit balance is too low/);
    // The process is still fine for the next turn.
    expect((await b.turn('event', 'EVENTS: x', noop)).header).toEqual({ speak: false });
  });

  test('a line over 1 MiB kills the process and rejects the turn', async () => {
    script([{ match: 'BIG', huge: true }]);
    const { b, logs } = make();
    await b.start('hello');
    const exits: unknown[] = [];
    b.onExit((c) => exits.push(c));
    await expect(b.turn('user', 'BIG', noop)).rejects.toThrow(/too long/);
    expect(logs.some((l) => /too long/.test(l))).toBe(true);
    expect(exits).toHaveLength(1);
  });

  test('the process starts as the voice entry point, in the temp folder, on the given account', async () => {
    const { b } = make({ configDir: join(dir, 'account') });
    await b.start('hello');
    const env = sent().find((m) => m.type === 'env') as unknown as { entrypoint: string; configDir: string | null; cwd: string };
    expect(env.entrypoint).toBe('atelier-voice');
    expect(env.configDir).toBe(join(dir, 'account'));
    expect(realpathSync(env.cwd)).toBe(realpathSync(tmpdir()));
  });

  test('without a config dir the default account is used: no CLAUDE_CONFIG_DIR', async () => {
    delete process.env.CLAUDE_CONFIG_DIR;
    const { b } = make();
    await b.start('hello');
    expect((sent().find((m) => m.type === 'env') as unknown as { configDir: string | null }).configDir).toBeNull();
  });
});
