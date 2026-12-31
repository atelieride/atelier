import { describe, expect, test } from 'vitest';
import type { LimitPause, SessionInfo, Usage } from '@shared/session';
import { pauseOf } from './pause';

// Local times: they are read on a clock.
const NOW = new Date(2026, 10, 25, 16, 0).getTime(), HOUR = 3_600_000, MIDNIGHT = new Date(2026, 10, 26).getTime();
const at = (h: number, day = 25) => new Date(2026, 10, day, h, 40).getTime();
const failed = (o: Partial<SessionInfo> = {}) => ({ state: 'error', errorReason: 'rate_limit', ...o }) as SessionInfo;
const paused = (p: Partial<LimitPause> = {}, o: Partial<SessionInfo> = {}) => failed({ limitPause: { since: NOW - 1000, resetsAt: at(18), ...p }, ...o });
const usage = (five: number | null, week: number | null, pct = 100): Usage => ({ fiveHour: five === null ? null : { pct, resetsAt: five / 1000 }, sevenDay: week === null ? null : { pct, resetsAt: week / 1000 }, updatedAt: NOW });
const says = (s: SessionInfo | null, u: Usage | null = null, now = NOW, off = false) => { const p = pauseOf(s, u, now, off); return p && [p.is, p.name, p.when]; };

describe('the limit that stopped Claude', () => {
  test('nothing of it while there is none, or nobody knows yet that it is one', () => {
    expect([says(null), says(failed()), says(paused({}, { state: 'running', errorReason: null })), says(paused({ resetsAt: null })), says(paused({}, { errorReason: 'overloaded' }))]).toEqual([null, null, null, null, null]);
    // What became of the last one, once Claude is at something else or was stopped by another thing.
    for (const over of ['cancelled', 'disabled', 'stale'] as const) expect([says(paused({ over }, { state: 'running', errorReason: null })), says(paused({ over }, { errorReason: 'overloaded' }))]).toEqual([null, null]);
  });

  test('is one of the account’s two, by when it resets', () => {
    expect(says(paused(), usage(at(18), at(9, 28)))).toEqual(['waits', '5-hour', 'at 18:40']);
    expect(says(paused(), usage(at(17), at(18)))).toEqual(['waits', 'weekly', 'at 18:40']);
    // Told a little apart, at the same time.
    expect(says(paused({ resetsAt: at(18) + 400 }), usage(at(18), null))).toEqual(['waits', '5-hour', 'at 18:40']);
    // Of another, or nobody told: which one isn't said.
    expect(says(paused(), usage(at(17), at(9, 28)))).toEqual(['waits', 'usage', 'at 18:40']);
    expect(says(paused())).toEqual(['waits', 'usage', 'at 18:40']);
    // Both at once: the one that is used up.
    expect(says(paused(), { ...usage(at(18), at(18)), fiveHour: { pct: 60, resetsAt: at(18) / 1000 } })).toEqual(['waits', 'weekly', 'at 18:40']);
  });

  test('on another day it says which, and says it another way when that day comes', () => {
    const tomorrow = paused({ resetsAt: at(9, 26) }), until = (now: number) => pauseOf(tomorrow, null, now)!.until;
    expect(says(tomorrow)).toEqual(['waits', 'usage', 'tomorrow at 09:40']);
    expect([until(NOW), until(MIDNIGHT + 1)]).toEqual([MIDNIGHT, at(9, 26)]);
    expect(says(tomorrow, null, MIDNIGHT + 1)).toEqual(['waits', 'usage', 'at 09:40']);
  });

  test('once the reset is past Claude Code goes on in a moment, or waits for an Enter', () => {
    expect(says(paused(), null, at(18))).toEqual(['late', 'usage', 'at 18:40']);
    // Never yesterday's date.
    expect(says(paused({ resetsAt: MIDNIGHT - 60_000 }), null, MIDNIGHT + 60_000)).toEqual(['late', 'usage', 'at 23:59']);
    expect(pauseOf(paused(), null, at(18))!.until).toBe(null);
    expect(says(paused({ over: 'stale' }), null, at(18) + HOUR)).toEqual(['enter', 'usage', 'at 18:40']);
  });

  test('with nobody to go on by itself the limit is there all the same, until it resets', () => {
    for (const over of ['cancelled', 'disabled'] as const) {
      expect(says(paused({ over }))).toEqual(['off', 'usage', 'at 18:40']);
      expect(says(paused({ over }), null, at(18))).toBe(null);
    }
    // Turned off here: Claude Code's hooks tell of it later, or not at all.
    expect(says(paused(), null, NOW, true)).toEqual(['off', 'usage', 'at 18:40']);
    expect(says(paused(), null, at(18), true)).toBe(null);
    // Not a limit after all, or nobody knows what became of it.
    expect([says(paused({ over: 'unconfirmed' })), says(paused({ over: 'expired' }))]).toEqual([null, null]);
  });
});
