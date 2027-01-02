// Which of the names a conversation has are files: each is looked for once, a few at a time, and again only when it may have
// come, or gone. Apart from the chat's own (`markdown/found.ts`): that one forgets, and never looks again for what it found.
export interface Found { path: string; rel: string }

/** What is known of a name. `gone`: it was there; where it was is told still. */
export interface Known { at: Found | null; gone: boolean }

/** As many are asked about together. */
const TOGETHER = 20;

export class Names {
  private readonly all = new Map<string, Known>();
  private readonly asking = new Set<string>();
  /** To be asked about: those not known yet first. */
  private wanted: string[] = [];
  private again: string[] = [];

  /** `came`: something is known that wasn't. */
  constructor(private readonly resolve: (path: string) => Promise<Found | null>, private readonly came: () => void) {}

  get(path: string): Known | undefined { return this.all.get(path); }
  /** Nothing is being looked for that isn't known yet. */
  get quiet(): boolean { return this.wanted.length === 0 && ![...this.asking].some((p) => !this.all.has(p)); }

  /** These are wanted now, in this order: what isn't known of them is asked for. */
  want(paths: readonly string[]): void {
    this.wanted = paths.filter((p) => !this.all.has(p) && !this.asking.has(p));
    this.pump();
  }

  /** These may be otherwise by now. */
  look(paths: readonly string[]): void {
    this.again = [...new Set([...paths, ...this.again])].filter((p) => this.all.has(p));
    this.pump();
  }

  private pump(): void {
    while (this.asking.size < TOGETHER) {
      const path = this.wanted.shift() ?? this.again.shift();
      if (path === undefined) return;
      if (this.asking.has(path)) continue;
      this.asking.add(path);
      void this.resolve(path).catch(() => null).then((found) => {
        this.asking.delete(path);
        const was = this.all.get(path), now: Known = found ? { at: found, gone: false } : { at: was?.at ?? null, gone: !!was?.at };
        this.all.set(path, now);
        this.pump();
        if (!was || was.gone !== now.gone || was.at?.path !== now.at?.path) this.came();
      });
    }
  }
}
