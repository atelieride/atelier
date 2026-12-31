// The usage limit that stopped Claude: which one it is, when it resets, and whether Claude goes on by itself then. Pure.
import { isLimitPaused } from '@shared/limit-pause';
import type { SessionInfo, Usage } from '@shared/session';
import { tchat as tc } from '../../i18n/chat';
import { dayOf } from '../../schedule-view';
import { resetAt } from '../../selectors';

export interface Pause {
  /** 'waits': Claude Code goes on by itself at the reset. 'late': the reset is past, and it is about to. 'enter': it waits for an Enter in its terminal. 'off': it doesn't go on. */
  is: 'waits' | 'late' | 'enter' | 'off';
  /** When Claude was stopped: it tells one of these from another. */
  since: number;
  /** Which limit, in a word. */
  name: string;
  /** Of its reset: "at 18:40", "tomorrow at 09:00". */
  when: string;
  /** When something of this is another by itself. */
  until: number | null;
}

/** A reset is told by the second, and not by everybody at once. */
const SAME_MS = 60_000;

/** The one that resets then. */
function nameOf(usage: Usage | null, resetsAt: number): string {
  const its = (['fiveHour', 'sevenDay'] as const).filter((k) => usage?.[k] && Math.abs(usage[k].resetsAt * 1000 - resetsAt) < SAME_MS).sort((a, b) => usage![b]!.pct - usage![a]!.pct);
  return its[0] ? tc.limit.of[its[0]] : tc.limit.any;
}

/** `usage`: its account's. `off`: the person has just turned the wait off. null: no limit is known to hold it. */
export function pauseOf(s: SessionInfo | null, usage: Usage | null, now: number, off = false): Pause | null {
  const p = s?.limitPause, at = p?.resetsAt ?? null, waits = isLimitPaused(s);
  if (!p || at === null || s?.errorReason !== 'rate_limit') return null;
  const is = p.over === 'stale' ? 'enter' : off || p.over === 'cancelled' || p.over === 'disabled' ? 'off' : waits ? (at > now ? 'waits' : 'late') : null;
  if (is === null || (is === 'off' && at <= now)) return null;
  return { is, since: p.since, name: nameOf(usage, at), when: resetAt(at, now), until: at > now ? Math.min(at, dayOf(now, 1)) : null };
}
