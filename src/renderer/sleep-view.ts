// The words of a sleeping session: under its name in the sidebar and the session bar, and over its terminal. Pure.
import type { Asleep } from '@shared/sleep';
import type { TerminalInfo } from '@shared/protocol';
import { relativeTime } from './history';
import { dateTime } from './last-message';
import { clockOf, dayOf } from './schedule-view';
import { t } from './i18n/en';

type Sleeper = Pick<TerminalInfo, 'session' | 'asleep'>;

/** "14:55" today, "Tue 23:40" in the six days before, "Dec 20, 23:00" further back. */
function whenLabel(at: number, now: number): string {
  if (at >= dayOf(now, 0)) return clockOf(at);
  if (at >= dayOf(now, -6)) return `${new Date(at).toLocaleDateString('en-GB', { weekday: 'short' })} ${clockOf(at)}`;
  return dateTime(at, now);
}

/** What a terminal's view shows as asleep: the last screen, unless something there asks first, its Claude or its shell (its own screen, live). */
export const atRest = (a: Asleep | undefined): Asleep | undefined => (a?.asking ? undefined : a);

/** The time its "ago" counts from: the last message, or when it was interrupted; null with no "ago" to show. */
export function asleepSince(x: Sleeper): number | null {
  if (!x.asleep || x.asleep.waking || x.asleep.failed) return null;
  return x.asleep.cut ? x.asleep.since : x.session?.lastMessageAt ?? x.asleep.since;
}

/** Under its name: "Asleep · 4d ago", "Interrupted · 2m ago", "Waking…", "Didn't wake"; null for a session awake. */
export function asleepLine(x: Sleeper, now: number): { text: string; tip: string | null } | null {
  const a = x.asleep;
  if (!a) return null;
  if (a.asking) return { text: t.sleep.asking, tip: t.sleep.askingTip };
  if (a.waking) return { text: t.sleep.waking, tip: null };
  if (a.failed) return { text: t.sleep.notWoken, tip: t.sleep.failedTip };
  const ago = relativeTime(asleepSince(x)!, now);
  if (a.cut) return { text: t.sleep.cutRow(ago), tip: t.sleep.cutTip };
  const last = x.session?.lastMessageAt;
  return { text: t.sleep.row(ago), tip: [t.sleep.since(whenLabel(a.since, now)), ...(last ? [t.lastMessageTip(dateTime(last, now))] : [])].join('\n') };
}

/** Over its last screen: "Asleep since Tue 23:40". */
export function asleepNote(a: Asleep, now: number): string {
  if (a.waking) return t.sleep.waking;
  if (a.failed) return t.sleep.notWoken;
  return a.cut ? t.sleep.cutAt(whenLabel(a.since, now)) : t.sleep.since(whenLabel(a.since, now));
}
