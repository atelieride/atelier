// When the person left the computer, or just Atelier, and came back: away while no Atelier window has the focus, the
// screen is locked, the computer sleeps, or nobody has touched it for a while. Pure: index.ts feeds it Electron's
// events and an idle reading a minute.

import type { Away } from '@shared/recap/types';

export interface PresenceOptions {
  now(): number;
  /** Shorter absences are no absence. */
  minMs: number;
  /** A return shorter than this is a look in passing: the absence goes on from where it started. */
  glanceMs: number;
  onBack(away: Away): void;
}

export class Presence {
  private focused: boolean;
  private locked = false;
  private asleep = false;
  private idle = false;
  /** The absence under way: when it started, and when its last stretch did, after a look in passing. Null while here. */
  private left: { from: number; again: number } | null;
  /** The last absence over, however short; `asked`: Recap was opened since. */
  private last: (Away & { asked?: true }) | null = null;
  private long: Away | null = null;

  constructor(private readonly o: PresenceOptions, focused = false) {
    this.focused = focused;
    this.left = focused ? null : { from: o.now(), again: o.now() };
  }

  /** The last absence that counted; null: none yet. */
  get away(): Away | null { return this.long; }

  /** The same, for Recap as it opens: what it shows is seen, and the next absence is one of its own. */
  asked(): Away | null {
    if (this.last) this.last.asked = true;
    return this.long;
  }

  focus(on: boolean): void { this.focused = on; this.settle(); }

  /** The screen locked, and unlocked by somebody. */
  lock(on: boolean): void { this.locked = on; if (!on) this.idle = false; this.settle(); }

  /** The computer asleep, and awake: it may have woken by itself, so nobody is there until the next idle reading says so. */
  sleep(on: boolean): void { this.asleep = on; if (!on) this.idle = true; this.settle(); }

  /** How long nobody has touched the computer. */
  idleFor(ms: number): void {
    this.idle = ms >= this.o.minMs;
    this.settle(this.o.now() - ms);
  }

  /** `since`: when an absence that starts now really started. */
  private settle(since = this.o.now()): void {
    const now = this.o.now();
    const away = !this.focused || this.locked || this.asleep || this.idle;
    if (away && !this.left) {
      const again = Math.min(now, Math.max(this.last?.to ?? 0, this.idle ? since : now));
      const glance = this.last && !this.last.asked && now - this.last.to < this.o.glanceMs;
      this.left = { from: glance ? this.last!.from : again, again };
    } else if (!away && this.left) {
      const { from, again } = this.left;
      this.left = null;
      this.last = { from, to: now };
      // Going back and forth with another app is no absence, however long it goes on.
      if (now - again >= this.o.minMs) { this.long = { from, to: now }; this.o.onBack(this.long); }
    }
  }
}
