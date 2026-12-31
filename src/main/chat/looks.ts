// When a terminal's screen is looked at. Nothing tells main that one changed, and reading one takes the longer the more
// lines there are above it: it is read a few times after something happened that may have changed it, and seldom else.

/** What comes of a key, or is told of, is drawn a while after: when to look, each time after the last. */
const SOON = [100, 200, 300, 400, 600];
/** With no news. */
const SELDOM_MS = 3000;
/** One that took so long is followed by none for so many times as long; and with no news, for so many. */
const REST = 4, LONG_REST = 20;
const TICK_MS = 50;

export interface LooksDeps {
  /** All that may have changed a terminal's screen, in one text; null: nobody has to look. */
  news(id: string): string | null;
  look(id: string): Promise<void>;
}

/** `free`: when it can be looked at again. */
interface Watched { news: string; nth: number; due: number; free: number; busy: boolean; tick: ReturnType<typeof setInterval> }

export class Looks {
  readonly #all = new Map<string, Watched>();

  constructor(private readonly d: LooksDeps) {}

  /** Something may have happened there. From then on it is known when it does, until there is nothing to look for. */
  heard(id: string): void {
    const news = this.d.news(id);
    if (news === null) { this.stop(id); return; }
    const w = this.#all.get(id), due = Date.now() + SOON[0]!;
    if (!w) this.#all.set(id, { news, nth: 0, due, free: 0, busy: false, tick: setInterval(() => this.#tick(id), TICK_MS) });
    else if (w.news !== news) Object.assign(w, { news, nth: 0, due: Math.min(w.due, due) });
  }

  stop(id: string): void {
    clearInterval(this.#all.get(id)?.tick);
    this.#all.delete(id);
  }

  clear(): void { for (const id of [...this.#all.keys()]) this.stop(id); }

  #tick(id: string): void {
    this.heard(id);
    const w = this.#all.get(id), from = Date.now();
    if (!w || w.busy || from < Math.max(w.due, w.free)) return;
    w.busy = true;
    const { news } = w;
    void this.d.look(id).catch(() => {}).then(() => {
      const now = Date.now(), took = now - from;
      w.busy = false;
      w.free = now + took * REST;
      // What happened while it was read may not be in it.
      if (w.news !== news) return;
      const soon = SOON[++w.nth];
      w.due = now + (soon ?? Math.max(SELDOM_MS, took * LONG_REST));
    });
  }
}
