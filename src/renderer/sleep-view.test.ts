import { expect, test } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { asleepLine, asleepNote, asleepSince, atRest } from './sleep-view';

const NOW = new Date(2026, 11, 27, 15, 0).getTime();
const MIN = 60_000, DAY = 86_400_000;
const term = (asleep: TerminalInfo['asleep'], lastMessageAt: number | null = NOW - 4 * DAY): Pick<TerminalInfo, 'session' | 'asleep'> =>
  ({ asleep, session: { sessionId: 's', state: 'done', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, lastMessageAt } });

test('the row: asleep, and when its last message was; the tooltip says since when', () => {
  expect(asleepLine(term({ since: NOW - 3 * DAY }), NOW)).toEqual({ text: 'Asleep · 4d ago', tip: 'Asleep since Thu 15:00\nLast message Dec 23, 15:00' });
  // No message time known (an older registry): when it fell asleep.
  expect(asleepLine(term({ since: NOW - 5 * MIN }, null), NOW)).toEqual({ text: 'Asleep · 5m ago', tip: 'Asleep since 14:55' });
});

test('cut in the middle of a turn: said, and what to do about it; waking: only that', () => {
  expect(asleepLine(term({ since: NOW - 2 * MIN, cut: true }), NOW)).toMatchObject({ text: 'Interrupted · 2m ago' });
  expect(asleepLine(term({ since: NOW - 2 * MIN, cut: true, waking: true }), NOW)).toEqual({ text: 'Waking…', tip: null });
  expect(asleepLine(term(undefined), NOW)).toBeNull();
});

test('a wake that came to nothing: said, with where the reason is; a Claude that asks something first: the row says to look', () => {
  expect(asleepLine(term({ since: NOW - 2 * MIN, failed: true }), NOW)).toEqual({ text: "Didn't wake", tip: 'Its screen says why. Wake it to try again.' });
  expect(asleepLine(term({ since: NOW - 2 * MIN, failed: true, cut: true }), NOW)).toMatchObject({ text: "Didn't wake" });
  expect(asleepLine(term({ since: 1, waking: true, asking: true }), NOW)).toEqual({ text: 'Asks something first', tip: 'Claude waits for an answer before it goes on with the conversation' });
  expect(asleepNote({ since: 1, failed: true }, NOW)).toBe("Didn't wake");
});

test('its terminal shows the last screen, until its Claude asks something: then it is a live one', () => {
  expect(atRest({ since: 1 })).toEqual({ since: 1 });
  expect(atRest({ since: 1, waking: true })).toEqual({ since: 1, waking: true });
  expect(atRest({ since: 1, waking: true, asking: true })).toBeUndefined();
  expect(atRest(undefined)).toBeUndefined();
});

test('which time the label follows, so it re-renders when it changes', () => {
  expect(asleepSince(term({ since: 7 }, 3))).toBe(3);
  expect(asleepSince(term({ since: 7, cut: true }, 3))).toBe(7);
  expect(asleepSince(term({ since: 7, waking: true }, 3))).toBeNull();
  expect(asleepSince(term({ since: 7, failed: true }, 3))).toBeNull();
  expect(asleepSince(term(undefined, 3))).toBeNull();
});

test('over the terminal: the hour today, the day within a week, the date before', () => {
  expect(asleepNote({ since: NOW - 60 * MIN }, NOW)).toBe('Asleep since 14:00');
  expect(asleepNote({ since: NOW - 5 * DAY }, NOW)).toBe('Asleep since Tue 15:00');
  expect(asleepNote({ since: NOW - 6 * DAY - 16 * 60 * MIN }, NOW)).toBe('Asleep since Dec 20, 23:00');
  expect(asleepNote({ since: NOW - 60 * MIN, cut: true }, NOW)).toBe('Interrupted 14:00');
  expect(asleepNote({ since: 1, waking: true }, NOW)).toBe('Waking…');
});
