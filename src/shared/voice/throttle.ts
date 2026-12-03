// When the voice may be told about what a session does: urgent events at once, routine ones in batches, none of the
// routine ones when the person asked for quiet.

import type { VoiceTalk } from './args';
import type { VoiceEvent } from './events';

const PERIOD_MS: Record<VoiceTalk, number> = { quiet: Infinity, normal: 8000, chatty: 5000 };
const STALE_MS = 20_000;
/** What the person must hear however late, said again in fixed words when the brain can't voice it. */
export const MUST_HEAR: ReadonlySet<VoiceEvent['kind']> = new Set(['question', 'permission', 'turn-end', 'error']);

export class EventThrottle {
  private pending: VoiceEvent[] = [];
  private lastRoutine = -Infinity;

  constructor(private talk: VoiceTalk) {}

  /**
   * The talk level changed: it applies from the next event. Asking for quiet also drops the routine events still
   * waiting, which would otherwise go out with the next urgent one.
   */
  setTalk(talk: VoiceTalk): void {
    this.talk = talk;
    if (talk === 'quiet') this.pending = this.pending.filter((e) => e.urgent);
  }

  add(events: VoiceEvent[]): void {
    for (const e of events) if (e.urgent || this.talk !== 'quiet') this.pending.push(e);
  }

  /**
   * What to say now, in the order it happened, or null. Urgent events release at once, with the routine ones before
   * them riding along; routine ones alone wait for the level's period since the last routine release.
   */
  take(now: number): VoiceEvent[] | null {
    if (this.pending.length === 0) return null;
    const urgent = this.pending.some((e) => e.urgent);
    if (!urgent && now - this.lastRoutine < PERIOD_MS[this.talk]) return null;
    const out = this.pending;
    this.pending = [];
    if (out.some((e) => !e.urgent)) this.lastRoutine = now;
    return out;
  }
}

/** True for an event too old to be worth saying (over 20 s), except what the person must hear however late. */
export function stale(e: VoiceEvent, now: number): boolean {
  return !MUST_HEAR.has(e.kind) && now - e.at > STALE_MS;
}
