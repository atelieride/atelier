// Which click, and which key, was meant for the card that is there: nothing that was on its way to what was there before
// answers it, and no key answers twice. Pure: `at` is a time of the page's.

/** For how long a card takes nothing, from when it is on screen: what was on its way was for what was there before. */
export const DEAF_MS = 500;
/** Who holds a press for this long has seen what is there by now. */
export const LONG_MS = 2000;

/** A click, or a key, as it ends; `detail`: which one of a row of clicks it is, 0 for a key. */
export interface Ending { timeStamp: number; detail: number }

export class Hearing {
  #seen = Infinity;
  #moved = -Infinity;
  #began = -Infinity;
  /** The second press of this row of clicks has been. */
  #second = false;

  /** It is on screen, as it is now. */
  seen(at: number): void { this.#seen = at; }
  /** It says something else, or is out of sight. */
  changes(): void { this.#seen = Infinity; this.#second = false; }
  /** What is under the pointer is another button. */
  moves(at: number): void { this.#moved = at; }
  begins(at: number): void { this.#began = at; }

  /** `began`: when it did, where that wasn't told. */
  takes({ timeStamp, detail }: Ending, began?: number): boolean {
    const at = began ?? (timeStamp - this.#began < LONG_MS ? this.#began : timeStamp);
    if (at - this.#seen < DEAF_MS || (detail > 0 && at - this.#moved < DEAF_MS)) return false;
    // The second press of a double one is for what was there at the first. How far apart they may be is the system's to say.
    const heard = detail < 2 || this.#second;
    this.#second = detail > 1;
    return heard;
  }
}

interface Key { code: string; key: string; target: unknown; repeat: boolean }

/** A key answers as it is let go: held down, nothing of it reaches what comes after the card. */
export class Keys {
  /** The one that is down, as it was when it went down; `mixed`: another one was. */
  #held: { code: string; key: string; on: unknown; mixed: boolean } | null = null;

  down({ code, key, target: on, repeat }: Key): void {
    if (!repeat) this.#held = { code, key, on, mixed: this.#held !== null && this.#held.code !== code };
  }

  /** What it was, if it went down there and nothing else did meanwhile; null: that says nothing. */
  up({ code, target }: Pick<Key, 'code' | 'target'>): string | null {
    const its = this.#held;
    if (its?.code !== code) return null;
    this.#held = null;
    return its.on === target && !its.mixed ? its.key : null;
  }

  /** What is down isn't meant for the card any more. */
  gone(): void { this.#held = null; }
}
