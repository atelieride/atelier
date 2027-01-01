// The marks beside a conversation, one for each prompt: how many fit, which of them is being read, and which is next. Pure.
import type { ChatMark } from '@shared/chat/marks';
import type { ChatTurn } from '@shared/chat/types';
import { clockTime } from '../work-view';

/** How far from each other they are: as far as there is room for, never too near to be pointed at. */
const PITCHES = [20, 16, 12, 10, 8];
/** Less than this is no room for them. */
const LEAST = 40;

/** `each`: how many prompts one stands for, a power of two, counted from the first: as others come, those there stay what they are. */
export interface Fit { each: number; pitch: number }

/** null: there is nothing to go through, or nowhere to show it. */
export function fits(count: number, height: number): Fit | null {
  if (count < 2 || height < LEAST) return null;
  for (let each = 1; ; each *= 2) {
    const pitch = PITCHES.find((p) => Math.ceil(count / each) * p <= height);
    if (pitch !== undefined) return { each, pitch };
  }
}

/** One of them: the first prompt it stands for, and how many. */
export interface Tick { from: number; count: number; is: 'changed' | 'waits' | null }

/** `waits`: Claude waits for the person, after the last prompt. */
export function ticksOf(marks: readonly ChatMark[], each: number, waits: boolean): Tick[] {
  return Array.from({ length: Math.ceil(marks.length / each) }, (_, i) => {
    const from = i * each, its = marks.slice(from, from + each);
    return { from, count: its.length, is: waits && from + each >= marks.length ? 'waits' : its.some((m) => m.changed) ? 'changed' : null };
  });
}

export function whenOf(at: number, now: number): string {
  const [day, today] = [new Date(at), new Date(now)], year = day.getFullYear() === today.getFullYear();
  if (day.toDateString() === today.toDateString()) return clockTime(at);
  return `${day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(year ? {} : { year: 'numeric' }) }).replace(',', '')}, ${clockTime(at)}`;
}

/** Which of the marks each turn of the page belongs to, by the turn's name there. */
export function placesOf(turns: readonly ChatTurn[], marks: readonly ChatMark[]): Map<string, number> {
  const at = new Map(marks.map((m, i) => [m.id, i])), places = new Map<string, number>();
  const first = turns.map((t) => at.get(t.of ?? t.id)).find((i) => i !== undefined);
  let now = (first ?? 0) - 1;
  for (const t of turns) {
    now = at.get(t.of ?? t.id) ?? now;
    if (now >= 0) places.set(t.id, now);
  }
  return places;
}

/** A turn that begins this far from the top, or over it, is being read. */
export const READ = 40;

/** The last of `count` things, one under the other, that begins where it is being read; the first one when none does. */
export function atOf(count: number, top: (i: number) => number): number {
  let from = 0, to = count - 1;
  while (from < to) { const i = Math.ceil((from + to) / 2); if (top(i) <= READ) from = i; else to = i - 1; }
  return to < 0 ? -1 : from;
}

/** As much of its beginning can be out of sight, and it still is at its beginning. */
export const HAIR = 4;

/**
 * The prompt to go to from where the page is. `starts`: where those on it begin, from its top. Up: the beginning of the one
 * being read, when that is out of sight, and then the one before it; down: the one after it. `start` and `end`: there is
 * none. `headed`: the page is at that one, or on its way there. `within`: none begins on the page, all of it is of that one.
 */
export function nextOf(marks: readonly ChatMark[], starts: readonly { id: string; top: number }[], by: 1 | -1, headed: string | null, within?: string): string {
  const none = by < 0 ? 'start' : 'end', beside = (id: string | undefined) => { const i = marks.findIndex((m) => m.id === id); return (i < 0 && id !== 'start' ? undefined : marks[i + by]?.id) ?? none; };
  if (headed !== null) return beside(headed);
  if (starts.length === 0 && within !== undefined) return by < 0 ? within : beside(within);
  const on = by < 0 ? starts.findLast((s) => s.top < -HAIR) : starts.find((s) => s.top > READ);
  return on?.id ?? beside((by < 0 ? starts[0] : starts.at(-1))?.id);
}
