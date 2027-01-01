// What a search has found, row by row in the conversation's order, and the way from one of them to the next. Pure.
import type { FoundRow } from '@shared/chat/find';

/** A row that says it, so many times. `at`: its place among those main told of. */
export type HitRow = FoundRow;
/** One of the times a row says it, the nth from its first. */
export interface Spot { turn: string; item: string | null; n: number }

/** Where a row is, seen from somewhere: before (-1) or after it (1); around it, with so many of its own up to there. */
export type Side = (row: HitRow) => -1 | 1 | { upTo: number };

const nameOf = ({ turn, item }: Pick<HitRow, 'turn' | 'item'>): string => `${turn}\n${item ?? ''}`;

export class Hits {
  /** Main's, the last one first, as it tells them. */
  private far: HitRow[] = [];
  private readonly known = new Map<string, HitRow>();
  /** The window's own, in their order: they come after all of main's. */
  near: readonly HitRow[] = [];

  /** Rows main has just told of; one it had told of before is as it says now. */
  tell(rows: readonly HitRow[]): void {
    let sorted = true;
    for (const r of rows) {
      const name = nameOf(r), was = this.known.get(name);
      if (was) this.far.splice(this.far.indexOf(was), 1);
      this.known.set(name, r);
      sorted &&= !this.far.length || this.far.at(-1)!.at > r.at;
      this.far.push(r);
    }
    if (!sorted) this.far.sort((a, b) => b.at - a.at);
  }

  /** What is known of a row that says it. */
  of(row: Pick<HitRow, 'turn' | 'item'>): HitRow | undefined {
    return this.known.get(nameOf(row)) ?? this.near.find((r) => r.turn === row.turn && r.item === row.item);
  }

  /** On the page a row says it so many times, whatever was counted. */
  recount(row: Pick<HitRow, 'turn' | 'item'>, count: number): void {
    const was = this.of(row);
    if (!was || was.count === count) return;
    const now = { ...was, count }, name = nameOf(row), as = (all: readonly HitRow[]) => all.flatMap((r) => (r !== was ? [r] : count > 0 ? [now] : []));
    if (!this.known.has(name)) { this.near = as(this.near); return; }
    this.far = as(this.far);
    if (count > 0) this.known.set(name, now); else this.known.delete(name);
  }

  get count(): number {
    let n = 0;
    for (const r of this.far) n += r.count;
    for (const r of this.near) n += r.count;
    return n;
  }

  /** The first of the conversation is 1; 0: it isn't there. */
  number({ turn, item, n }: Spot): number {
    let before = 0;
    for (const r of this.inOrder(1)) {
      if (r.turn === turn && r.item === item) return n < r.count ? before + n + 1 : 0;
      before += r.count;
    }
    return 0;
  }

  /** The first of all (-1), or the last. */
  end(by: 1 | -1): Spot | null {
    for (const r of this.inOrder(by === 1 ? -1 : 1)) return { turn: r.turn, item: r.item, n: by === 1 ? r.count - 1 : 0 };
    return null;
  }

  /** The one before (-1) or after it; null: none is known. `at`: where its row is, or was before it was gone. */
  beside({ turn, item, n }: Spot, by: 1 | -1, at: number): Spot | null {
    for (const r of this.inOrder(by)) {
      if (r.turn === turn && r.item === item) { if (n + by >= 0 && n + by < r.count) return { turn, item, n: n + by }; }
      else if ((r.at - at) * by > 0) return { turn: r.turn, item: r.item, n: by === 1 ? 0 : r.count - 1 };
    }
    return null;
  }

  /** The nearest one up from somewhere (-1), what is just there included, or down from it. */
  nearest(side: Side, by: 1 | -1): Spot | null {
    for (const r of this.inOrder(by)) {
      const is = side(r), last = by === 1 ? 0 : r.count - 1;
      const n = typeof is === 'number' ? (is === by ? last : -1) : by === 1 ? is.upTo : is.upTo - 1;
      if (n >= 0 && n < r.count) return { turn: r.turn, item: r.item, n };
    }
    return null;
  }

  /** All the rows, from the first of the conversation or from its last (-1). */
  private *inOrder(by: 1 | -1): Generator<HitRow> {
    if (by === 1) { for (let i = this.far.length - 1; i >= 0; i--) yield this.far[i]!; yield* this.near; return; }
    for (let i = this.near.length - 1; i >= 0; i--) yield this.near[i]!;
    yield* this.far;
  }
}
