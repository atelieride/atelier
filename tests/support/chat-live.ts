// What a session's bridge tells, for the tests of what is made of it.
import { NOT_LIVE, reduceLive, type LiveEvent, type LiveState } from '@shared/chat/live';
import { callRow } from '@shared/chat/tool';

export type Told = LiveEvent extends infer E ? (E extends LiveEvent ? Omit<E, 'at'> : never) : never;
/** What it tells, one thing every 10 ms from `from` on. */
export const hear = (s: LiveState, from: number, ...told: Told[]) => told.reduce((now, e, i) => reduceLive(now, { ...e, at: from + i * 10 } as LiveEvent), s);
/** The bridge is there, Claude isn't at work. */
export const on = reduceLive(NOT_LIVE, { at: 0, t: 'now', status: 'idle', waiting: null, mode: 'default' });
export const begins = (line = 'p1', id = 'a'): Told => ({ t: 'turn', id, line });
export const words = (i: number, ...pieces: string[]): Told[] => [{ t: 'block', i, kind: 'text' }, ...pieces.map((s): Told => ({ t: 'text', i, s }))];
/** A call given so much. */
export const calls = (i: number, tool: string, input: Record<string, unknown> = {}, id = `c${i}`): Told => ({ t: 'call', i, id, tool, item: callRow({ tool, id, input, at: 0 }) });
/** One more piece of a text of the call's. */
export const part = (i: number, field: string, s: string): Told => ({ t: 'part', i, field, s });
/** A block's line is known: it is finished. */
export const row = (i: number, n = 1): Told => ({ t: 'row', n, i, id: `u${n}.${i}` });
