import type { FromBridge } from '@shared/chat/bridge';
import { NOT_LIVE, type BridgeState, type LiveEvent } from '@shared/chat/live';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { gathered, Lives } from './lives';

const START = Date.parse('2026-11-25T12:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

const now: FromBridge = { t: 'now', status: 'busy', mode: 'default', turn: { id: 'T', line: 'p' }, step: null };
const line = (label: string, s: number, n: number) => ['❯ Go on', `✻ ${label} · retrying in ${s}s · attempt ${n}/10`, '❯ '];

function setup() {
  let why: Exclude<BridgeState, 'on'> = 'away', rows: (() => Promise<string[]>) = () => Promise.resolve([]);
  const told: [string, LiveEvent[]][] = [], looks: number[] = [];
  const lives = new Lives({ without: () => why, screen: () => { looks.push(Date.now() - START); return rows(); }, told: (id, events) => { told.push([id, events]); } });
  return {
    lives, looks, shows: (r: () => Promise<string[]>) => { rows = r; }, because: (w: typeof why) => { why = w; },
    /** What was told since it was last asked. */
    told: () => told.splice(0).flatMap(([, events]) => events),
    retry: (n: number) => lives.said('t1', [{ t: 'retry', n }, { t: 'step', n: n + 1 }])
  };
}

describe('what a session’s bridge told so far', () => {
  test('without one: why, told again only when it is another', () => {
    const c = setup();
    c.because('old');
    expect(c.lives.of('t1')).toEqual({ ...NOT_LIVE, bridge: 'old' });
    c.lives.watch('t1'); c.lives.terminals(new Set(['t1']));
    expect(c.told()).toEqual([]);
    c.because('restart'); c.lives.terminals(new Set(['t1'])); c.lives.terminals(new Set(['t1']));
    expect(c.told()).toEqual([{ at: START, t: 'gone', why: 'restart' }]);
  });

  test('its line is cut: why, as things are now; one that is there isn’t without', () => {
    const c = setup();
    c.lives.said('t1', [now]);
    c.told();
    c.lives.terminals(new Set(['t1']));
    expect([c.told(), c.lives.of('t1').bridge]).toEqual([[], 'on']);
    c.because('restart'); c.lives.gone('t1');
    expect([c.told(), c.lives.of('t1').bridge]).toEqual([[{ at: START, t: 'gone', why: 'restart' }], 'restart']);
    c.lives.terminals(new Set());
    c.because('away');
    expect(c.lives.of('t1')).toEqual(NOT_LIVE);
  });

  test('what says nothing isn’t told', () => {
    const told = vi.fn(), lives = new Lives({ without: () => 'away', screen: () => Promise.resolve([]), told });
    lives.said('t1', [now, { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'tool', tool: 'Bash', id: 'c' }]);
    // Half of a name, of a number.
    lives.said('t1', [{ t: 'text', i: 0, s: '{"time' }]);
    lives.said('t1', [{ t: 'text', i: 0, s: 'out":50' }]);
    expect(told).toHaveBeenCalledTimes(1);
  });
});

describe('the API doesn’t answer', () => {
  test('its screen is looked at a moment later, whatever else comes meanwhile', async () => {
    const c = setup();
    c.shows(() => Promise.resolve(line('529 Overloaded', 8, 3)));
    c.lives.said('t1', [now]); c.retry(3);
    await vi.advanceTimersByTimeAsync(100);
    c.lives.said('t1', [{ t: 'mode', mode: 'plan' }]);
    await vi.advanceTimersByTimeAsync(60);
    expect([c.looks, c.lives.of('t1').retry?.wait]).toEqual([[150], { of: 10, why: 'busy', until: START + 150 + 8000 }]);
    // Known: not looked at again.
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.looks).toEqual([150]);
  });

  test('not when it has answered meanwhile, nor when the terminal is gone', async () => {
    const c = setup(), words: FromBridge[] = [{ t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: 'Here' }];
    c.lives.said('t1', [now]); c.retry(1);
    await vi.advanceTimersByTimeAsync(100);
    c.lives.said('t1', words);
    await vi.advanceTimersByTimeAsync(3000);
    c.lives.said('t1', [{ t: 'retry', n: 1 }, { t: 'step', n: 3 }, ...words]);
    await vi.advanceTimersByTimeAsync(3000);
    c.retry(2);
    c.lives.terminals(new Set());
    await vi.advanceTimersByTimeAsync(3000);
    expect(c.looks).toEqual([]);
  });

  test('nor is it told of one that was over when the screen came', async () => {
    const c = setup();
    let come = (_rows: string[]) => {};
    c.shows(() => new Promise((r) => { come = r; }));
    c.lives.said('t1', [now]); c.retry(1);
    await vi.advanceTimersByTimeAsync(150);
    // The next try has its own look.
    c.retry(1); c.told();
    come(line('API error', 1, 1));
    await vi.advanceTimersByTimeAsync(0);
    expect(c.told()).toEqual([]);
    await vi.advanceTimersByTimeAsync(150);
    c.lives.terminals(new Set());
    come(line('API error', 1, 1));
    await vi.advanceTimersByTimeAsync(0);
    expect([c.told(), c.looks]).toEqual([[], [150, 300]]);
  });

  test('not to be seen: three looks, no more; the line of another try says nothing of this one', async () => {
    const c = setup();
    c.shows(() => (c.looks.length === 2 ? Promise.reject(new Error('no screen')) : Promise.resolve(line('API error', 1, 1))));
    c.lives.said('t1', [now]); c.retry(2);
    await vi.advanceTimersByTimeAsync(100);
    c.lives.said('t1', [{ t: 'mode', mode: 'plan' }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect([c.looks, c.lives.of('t1').retry]).toEqual([[150, 550, 1550], { n: 2, at: START, wait: null }]);
  });
});

test('told together: the same thing said more than once in a row is there once', () => {
  const at = 1, text = (i: number, s: string): LiveEvent => ({ at, t: 'text', i, s }), call = (id: string, n: number): LiveEvent => ({ at: n, t: 'call', i: 0, id, tool: 'Read', item: null });
  expect(gathered([text(0, 'a'), text(0, 'b'), text(1, 'c'), { at, t: 'mode', mode: 'plan' }, text(1, 'd')])).toEqual([text(0, 'ab'), text(1, 'c'), { at, t: 'mode', mode: 'plan' }, text(1, 'd')]);
  expect(gathered([call('a', 1), call('a', 2), call('b', 3), call('a', 4)])).toEqual([call('a', 1), call('b', 3), call('a', 4)]);
  const part = (i: number, field: string, s: string): LiveEvent => ({ at, t: 'part', i, field, s });
  expect(gathered([part(0, 'a', 'x'), part(0, 'a', 'y'), part(0, 'b', 'z'), part(1, 'b', 'u'), text(1, 'v'), part(1, 'b', 'w')])).toEqual([part(0, 'a', 'xy'), part(0, 'b', 'z'), part(1, 'b', 'u'), text(1, 'v'), part(1, 'b', 'w')]);
  // A call goes on being the same one while its texts come.
  const item = (e: LiveEvent, title: string) => ({ ...e, item: { k: 'thinking', id: title, at: 1, ms: 1, text: '' } }) as LiveEvent;
  expect(gathered([call('a', 1), part(0, 'x', 'p'), item(call('a', 2), 'two'), part(0, 'y', 'q'), item(call('a', 3), 'three')])).toEqual([item(call('a', 1), 'three'), part(0, 'x', 'p'), part(0, 'y', 'q')]);
  expect(gathered([call('a', 1), part(1, 'x', 'p'), call('a', 2)])).toEqual([call('a', 1), part(1, 'x', 'p'), call('a', 2)]);
});
