import { NOT_LIVE, type LiveState } from '@shared/chat/live';
import type { TerminalInfo } from '@shared/protocol';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { begins, calls, hear, on, row, words } from '../../../tests/support/chat-live';
import { Saying } from './saying';

const START = Date.parse('2026-11-25T12:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

const term = (id: string, session: object | null) => ({ id, session: session && { sessionId: `s-${id}`, state: 'running', compacting: false, activity: null, ...session } }) as unknown as TerminalInfo;
const said = (list: readonly TerminalInfo[]) => list.map((t) => t.session?.activity ?? null);

function setup(first: Record<string, LiveState> = {}) {
  let chat = true;
  const live = new Map(Object.entries(first)), sent: string[] = [];
  let list: TerminalInfo[] = [term('t1', { activity: 'Bash: Run the cart tests' })];
  const saying = new Saying({ on: () => chat, live: (id) => live.get(id) ?? NOT_LIVE, changed: () => { sent.push(`${Date.now() - START} ${said(saying.apply(list)).join(' | ')}`); } });
  return {
    saying,
    /** What the windows were sent for the words alone, and when. */
    sent: () => sent.splice(0),
    off: () => { chat = false; },
    /** A list from atelierd: what the windows get. */
    list: (...l: TerminalInfo[]) => { list = l; return saying.apply(list); },
    tells: (id: string, s: LiveState) => { live.set(id, s); saying.told(id); }
  };
}
const began = hear(on, START, begins(), { t: 'step', n: 1 });
const writes = hear(began, START + 100, ...words(0, 'The sum'));

describe('what a session is at, in the windows’ lists', () => {
  test('the chat’s own words while Claude works, everything else as it is', () => {
    const c = setup({ t1: writes });
    const waits = term('t2', { state: 'waiting', activity: 'waiting: Bash npm test' }), rests = term('t3', { state: 'done' }), packs = term('t4', { compacting: true, activity: 'edit total.ts' }), shell = term('t5', null);
    const given = [term('t1', { activity: 'edit total.ts' }), waits, rests, packs, shell], out = c.list(...given);
    expect(said(out)).toEqual(['Writing the answer', 'waiting: Bash npm test', null, 'edit total.ts', null]);
    expect(out.slice(1).every((t, i) => t === given[i + 1])).toBe(true);
    // What atelierd said is left as it was, for whoever else reads it.
    expect(given[0]!.session!.activity).toBe('edit total.ts');
  });

  test('without a bridge, from what the hooks told', () => {
    const c = setup();
    expect(said(c.list(term('t1', { activity: 'edit total.ts' }), term('t2', {})))).toEqual(['Editing total.ts', 'Thinking']);
  });

  test('with the chat off, nothing changes', () => {
    const c = setup({ t1: writes }), given = [term('t1', { activity: 'edit total.ts' })];
    c.off();
    expect(c.list(...given)).toEqual(given);
    c.tells('t1', hear(writes, START + 200, { t: 'block', i: 1, kind: 'thinking' }));
    vi.advanceTimersByTime(60_000);
    expect(c.sent()).toEqual([]);
  });

  test('told at once when they change; one after the other, a few times a second at most', () => {
    const c = setup({ t1: began });
    expect(said(c.list(term('t1', {})))).toEqual(['Thinking']);
    vi.advanceTimersByTime(1000);
    c.tells('t1', writes);
    // More of the same says nothing new.
    vi.advanceTimersByTime(400);
    c.tells('t1', hear(writes, START + 1400, { t: 'text', i: 0, s: ' is' }));
    vi.advanceTimersByTime(5000);
    expect(c.sent()).toEqual(['1000 Writing the answer']);
    c.tells('t1', hear(writes, START + 6400, { t: 'block', i: 1, kind: 'thinking' }));
    vi.advanceTimersByTime(50);
    c.tells('t1', hear(writes, START + 6450, calls(1, 'Bash')));
    vi.advanceTimersByTime(50);
    c.tells('t1', hear(writes, START + 6500, calls(1, 'Bash', { command: 'npm test', description: 'Run the cart tests' }), row(1)));
    vi.advanceTimersByTime(60_000);
    expect(c.sent()).toEqual(['6400 Thinking', '6650 Running the cart tests']);
  });

  test('back to what they were before anybody was told', () => {
    const c = setup({ t1: writes });
    c.list(term('t1', {}));
    c.tells('t1', hear(writes, START + 100, { t: 'block', i: 1, kind: 'thinking' }));
    vi.advanceTimersByTime(100);
    c.tells('t1', writes);
    vi.advanceTimersByTime(5000);
    expect(c.sent()).toEqual(['250 Writing the answer']);
  });

  test('words that only last a while', () => {
    const ran = hear(began, START + 100, calls(0, 'Bash', { command: 'npm test', description: 'Run the cart tests' }), row(0), { t: 'done', id: 'c0' }, { t: 'step', n: 2 });
    const c = setup({ t1: ran });
    vi.advanceTimersByTime(200);
    expect(said(c.list(term('t1', {})))).toEqual(['Running the cart tests']);
    vi.advanceTimersByTime(60_000);
    expect(c.sent()).toEqual(['1120 Thinking', '20130 The API is slow to answer']);
  });

  test('of several sessions, the first whose words end', () => {
    const until = (at: number) => hear(on, at, begins(), { t: 'step', n: 1 });
    const c = setup({ t1: until(START), t2: until(START + 3000), t3: until(START + 1000) });
    vi.advanceTimersByTime(3500);
    c.list(term('t1', {}), term('t2', {}), term('t3', {}));
    vi.advanceTimersByTime(60_000);
    const slow = 'The API is slow to answer';
    expect(c.sent()).toEqual([`20010 ${slow} | Thinking | Thinking`, `21010 ${slow} | Thinking | ${slow}`, `23010 ${slow} | ${slow} | ${slow}`]);
  });

  test('the same words, that from now on only last a while', () => {
    const turn = hear(on, START, begins()), c = setup({ t1: turn });
    expect(said(c.list(term('t1', {})))).toEqual(['Thinking']);
    vi.advanceTimersByTime(1000);
    c.tells('t1', hear(turn, START + 1000, { t: 'step', n: 1 }));
    vi.advanceTimersByTime(60_000);
    expect(c.sent()).toEqual(['21000 The API is slow to answer']);
  });

  test('between a turn and atelierd’s word of its end: the last ones', () => {
    const c = setup({ t1: writes }), at = () => term('t1', { activity: 'Bash: Run the cart tests' });
    c.list(at());
    c.tells('t1', hear(writes, START + 100, { t: 'end' }));
    vi.advanceTimersByTime(5000);
    expect([c.sent(), said(c.list(at()))]).toEqual([[], ['Writing the answer']]);
    // Of another turn, they say nothing.
    c.list(term('t1', { state: 'done' }));
    expect(said(c.list(at()))).toEqual(['Thinking']);
  });

  test('a session that isn’t at work is told by the next list', () => {
    const c = setup();
    c.list(term('t1', { state: 'done' }));
    c.tells('t1', writes);
    c.tells('t9', writes);
    vi.advanceTimersByTime(5000);
    expect(c.sent()).toEqual([]);
  });

  test('one line, without what can’t be seen, and no keys', () => {
    const run = (command: string) => hear(began, START, calls(0, 'Bash', { command }), row(0));
    const c = setup({ t1: run('curl -H "Authorization: Bearer sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG" https://example.com'), t2: run(`echo ${'long '.repeat(60)}`), t3: run('echo a\u202E\u0007b  c') });
    const [first, second, third] = said(c.list(term('t1', {}), term('t2', {}), term('t3', {})));
    expect(first).toMatch(/^Running curl -H "Authorization: /);
    expect(first).not.toMatch(/abcdefghij/);
    expect(second!.length).toBeLessThanOrEqual(120);
    expect(third).toBe('Running echo a b c');
  });
});
