import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveState } from '@shared/chat/live';
import type { TerminalInfo } from '@shared/protocol';
import { Rests } from './rests';

const START = Date.parse('2026-12-30T09:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

const TURN = { id: 'x', line: 'x', at: 1 };

function setup() {
  const at = { t: undefined as TerminalInfo | undefined, live: { bridge: 'on', status: 'idle', turn: null } as Partial<LiveState> as LiveState };
  const rests = new Rests({ terminal: () => at.t, live: () => at.live });
  const is = (session: object | null, o: object = {}) => { at.t = { id: 't1', session, ...o } as unknown as TerminalInfo; };
  const live = (o: Partial<LiveState>) => { at.live = { ...at.live, ...o }; };
  /** Since when, in milliseconds from the start. */
  const since = () => { const s = rests.since('t1'); return s === null ? null : s - START; };
  return { is, live, since, gone: () => { at.t = undefined; } };
}
const pass = (ms: number) => vi.advanceTimersByTime(ms);

describe('since when nobody is at work on a terminal’s conversation', () => {
  it('its bridge says it, once all that was said is written', () => {
    const c = setup();
    c.is({ state: 'running' });
    c.live({ status: 'busy' });
    expect(c.since()).toBeNull();
    pass(5000);
    c.live({ status: 'idle' });
    expect(c.since()).toBeNull();
    pass(1999);
    expect(c.since()).toBeNull();
    pass(1);
    // The hooks may be late.
    expect(c.since()).toBe(5000);
    pass(9000);
    expect(c.since()).toBe(5000);
    // Whatever is under way there, it isn't at rest.
    for (const o of [{ turn: TURN }, { turn: null, status: 'busy' }, { status: 'waiting' }] satisfies Partial<LiveState>[]) { c.live(o); expect(c.since()).toBeNull(); }
    c.live({ status: 'idle' });
    expect(c.since()).toBeNull();
    pass(2000);
    expect(c.since()).toBe(16_000);
  });

  it('without a bridge what its hooks told does', () => {
    const c = setup();
    c.live({ bridge: 'away', status: 'busy' });
    for (const state of ['running', 'waiting']) { c.is({ state }); c.since(); pass(3000); expect([state, c.since()]).toEqual([state, null]); }
    c.is({ state: 'idle', compacting: true });
    c.since(); pass(3000);
    expect(c.since()).toBeNull();
    for (const state of ['idle', 'done', 'error']) { c.is({ state: 'running' }); c.since(); c.is({ state }); c.since(); pass(2000); expect([state, c.since()]).toEqual([state, Date.now() - START - 2000]); }
  });

  it('nobody is where there is no Claude: at once, whatever its bridge said last', () => {
    const c = setup();
    c.live({ status: 'busy', turn: TURN });
    c.is(null);
    expect(c.since()).toBe(0);
    c.is({ state: 'idle' }, { asleep: { at: 1 } });
    pass(100);
    expect(c.since()).toBe(100);
    // It is back: it may be at work any moment.
    c.is({ state: 'idle' });
    c.live({ status: 'idle', turn: null });
    expect(c.since()).toBeNull();
    c.gone();
    expect(c.since()).toBeNull();
  });
});
