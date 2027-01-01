// A search in the conversation on the page: how many times it says what is looked for, and which of them was gone to last.
// The last turns are the window's own to look in, and they change as Claude works; main tells of all that came before.
// Outside React: the box draws it, the marks on the page follow it.
import type { ChatApi } from '@shared/api';
import { MOST_CUT, type Among, type ChatSearch } from '@shared/chat/find';
import type { ChatItem, ChatTurn } from '@shared/chat/types';
import { onPage, type ChatFeed } from '../feed';
import { Hits, type HitRow, type Side, type Spot } from './hits';
import { looked, type Looked } from './match';
import { hitsIn, isCut, keepsEnd, partsOf, promptParts, withWhole, worth, type Hit, type Shown } from './parts';

/** Somewhere in the conversation: a part of a row, up to a character of it. */
export interface Place {
  /** The turn by its own name, whichever part of it is on the page; `item`: null for its prompt. */
  turn: string;
  item: string | null;
  part: string;
  to: number;
  /** The rows of that turn before this one. */
  before: ReadonlySet<string>;
}

/** One of the times it is said, on the page. */
export interface There {
  turn: ChatTurn;
  /** With all that can be asked for of it; null: the prompt. */
  item: ChatItem | null;
  hit: Hit;
  /** Which of those its part has: 0 is the first; -1 the last, of an output the page may have only the end of. */
  n: number;
  /** All of the row, when what the page has of it doesn't say this one. */
  whole: ChatItem | null;
}

export interface FindNow {
  /** null: nothing is looked for. */
  looked: Looked | null;
  among: Among;
  /** So many so far. `more`: there are others that nobody counts. `done`: no others are to come. */
  count: number;
  more: boolean;
  done: boolean;
  /** The number of the one gone to, 1 for the first of the conversation; 0: none was. */
  at: number;
  there: There | null;
}

/** The page, for the one who looks. */
export interface FindPage {
  /** Where the person is: the last part in sight, or up to a character of one; null: the page is at its end. */
  place(): Pick<Place, 'turn' | 'item' | 'part'> & { to?: number } | null;
  /** Puts one in sight, whatever it is behind. */
  show(one: There): void;
}

/** A row on the page, and each time it says it. `part`: those of what the page has of it, when that isn't all. */
interface RowThere { of: object; turn: ChatTurn; item: ChatItem | null; hits: Hit[]; whole: ChatItem | null; part: Hit[] }

/** One search: the next one has nothing of it. */
interface Search {
  looked: Looked | null;
  among: Among;
  /** The conversation it is in, and the window's own turns of it: from the first one there was when it began. */
  key: string | null;
  own: readonly ChatTurn[];
  hits: Hits;
  /** How many times each row and each prompt says it. */
  counts: WeakMap<object, number>;
  /** The same of all of each row the window has a part of; null: not known yet. */
  wholes: Map<string, number | null>;
  /** The window's own turns were looked in, with all that main told of them; when that was begun the last time. */
  counted: boolean;
  last: number;
  more: boolean;
  done: boolean;
  /** Where main says the turn is that it starts from. */
  placed: number | undefined;
  /** A step that waits for the one it goes to: up, down, or to the nearest one from the start (0). */
  wish: 0 | 1 | -1 | null;
  one: (Spot & { at: number }) | null;
  there: There | null;
  row: RowThere | null;
}
const begun = (o: Partial<Search>): Search => ({
  looked: null, among: 'all', key: null, own: [], hits: new Hits(), counts: new WeakMap(), wholes: new Map(), counted: false, last: 0, more: false, done: true, placed: undefined, wish: null, one: null, there: null, row: null, ...o
});

/** While Claude writes, what changes is looked in no sooner than this after the last time. */
const AGAIN_MS = 500;
/** Where the window's own rows are among all the others: after them. */
const OWN = 2 ** 50, TURN = 2 ** 20;

const nameOf = (t: ChatTurn): string => t.of ?? t.id;
const hasPrompt = (t: ChatTurn): boolean => t.prompt !== null && (t.part === undefined || t.part === 'first');
/** Its prompt went back to the field before anything came of it: nothing of it is drawn. */
const isNothing = (t: ChatTurn): boolean => t.left === true && t.items.length === 0;

export class Finder {
  private now: FindNow = { looked: null, among: 'all', count: 0, more: false, done: true, at: 0, there: null };
  private s = begun({});
  /** Where a search starts from; null: the end of the conversation. */
  private from: Place | null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stop: () => void = () => {};
  private readonly listeners = new Set<() => void>();
  private readonly off: () => void;

  /** `bits`: does some work without holding the window up. */
  constructor(
    private readonly id: string, private readonly feed: Pick<ChatFeed, 'get' | 'subscribe' | 'reach' | 'nameOf'>, private readonly api: Pick<ChatApi, 'find' | 'whole'>,
    private readonly page: FindPage, private readonly bits: <T>(work: Generator<void, T>, got: (is: T) => void) => () => void
  ) {
    this.off = feed.subscribe(() => this.changed());
    const at = page.place();
    this.from = at && this.placeAt(at.turn, at.item, at.part, at.to);
  }

  readonly get = (): FindNow => this.now;
  readonly subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };

  close(): void {
    this.off();
    this.rest();
    this.s = begun({});
  }

  /** `go`: to the nearest one. False: the page stays where it is, until a step. */
  look(words: string, among: Among, go = true): void {
    const l = looked(words), was = this.s;
    if (among !== was.among || l?.words !== was.looked?.words) this.begin(l, among, go);
  }

  /** To the one above (-1) or below. */
  step(by: 1 | -1): void {
    this.s.wish = by;
    this.tell();
  }

  private begin(looked: Looked | null, among: Among, go: boolean): void {
    const { key, state, turns, older, apart } = this.feed.get();
    this.rest();
    const s = this.s = begun({ looked, among, key, own: turns, wish: go ? 0 : null });
    if (!looked) { s.counted = true; this.tell(); return; }
    const cut = turns.flatMap((t) => t.items).filter(isCut).map((i) => i.id), { from } = this;
    for (const id of cut) s.wholes.set(id, null);
    if (key === null) s.done = state !== 'loading';
    else if (older || apart || cut.length > 0) {
      s.done = false;
      void this.ask(s, key, {
        id: crypto.randomUUID(), words: looked.words, among, ...(turns[0] ? { before: turns[0].id } : {}), cut: cut.slice(-MOST_CUT),
        ...(from && this.ownAt(from) === null ? { place: from.turn } : {})
      });
    }
    this.count();
  }

  private async ask(s: Search, key: string, search: ChatSearch): Promise<void> {
    while (!s.done) {
      const told = await this.api.find(this.id, key, search).catch(() => null);
      if (s !== this.s) return;
      // The conversation isn't there any more: what was found is all there is.
      const { rows, done, more = false, place } = told ?? { rows: [], done: true }, own = rows.filter((r) => r.item !== null && s.wholes.has(r.item));
      Object.assign(s, { done, more, placed: place });
      s.hits.tell(rows.filter((r) => !own.includes(r)));
      // Of one that was gone to meanwhile, it is known what the page has.
      for (const r of own) if (s.wholes.get(r.item!) === null) s.wholes.set(r.item!, r.count);
      // Until they are counted anew, one that is waited for would seem not to be there.
      if (own.length > 0) { s.counted = false; this.count(); }
      this.tell();
    }
  }

  /** Looks in the window's own turns, as they are now. */
  private count(): void {
    const { s } = this;
    this.rest();
    s.last = Date.now();
    this.stop = this.bits(this.counting(s, s.looked!), (rows) => { s.counted = true; s.hits.near = rows; this.tell(); });
  }

  private *counting(s: Search, l: Looked): Generator<void, HitRow[]> {
    const rows: HitRow[] = [], may = worth(l);
    const times = (of: object, parts: () => Iterable<Shown>): number => {
      const count = s.counts.get(of) ?? hitsIn(parts(), l, s.among).length;
      s.counts.set(of, count);
      return count;
    };
    for (const [n, t] of s.own.entries()) {
      if (isNothing(t)) continue;
      const add = (item: string | null, k: number, count: number) => { if (count > 0) rows.push({ turn: nameOf(t), item, at: OWN + n * TURN + k, count }); };
      if (hasPrompt(t)) add(null, 0, times(t.prompt!, () => promptParts(t.id, t.prompt!)));
      for (const [k, i] of t.items.entries()) {
        if (isCut(i) && !s.wholes.has(i.id)) void this.countAll(s, i);
        add(i.id, k + 1, s.wholes.get(i.id) ?? times(i, () => partsOf(i, may)));
        yield;
      }
    }
    return rows;
  }

  /** Main was asked about the rows there were when the search began: all of one that came since is looked in here. */
  private async countAll(s: Search, i: ChatItem): Promise<void> {
    s.wholes.set(i.id, null);
    const whole = await this.all(i);
    if (s !== this.s || !whole) return;
    s.wholes.set(i.id, hitsIn(partsOf(withWhole(i, whole)), s.looked!, s.among).length);
    this.count();
  }

  private all(i: ChatItem): Promise<ChatItem | null> { return this.api.whole(this.id, this.s.key!, i.id).catch(() => null); }

  /** The conversation went on, or there is another one in its place. */
  private changed(): void {
    const { s } = this, { key, turns, state } = this.feed.get(), own = key === s.key ? goneOn(s.own, turns) : null;
    if (!own || (key === null && s.done !== (state !== 'loading'))) {
      this.from = null;
      // One that was on its way is where somebody wanted to go; in the place of another one the page stays.
      this.begin(s.looked, s.among, s.key === null && s.wish !== null);
    } else if (own !== s.own) {
      s.own = own;
      if (s.looked) this.timer ??= setTimeout(() => this.count(), Math.max(0, s.last + AGAIN_MS - Date.now()));
    }
  }

  private rest(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.stop();
  }

  private tell(): void {
    const { s } = this;
    if (!s.counted) return;
    this.go(s);
    const now: FindNow = { looked: s.looked, among: s.among, count: s.hits.count, more: s.more, done: s.done, at: s.one ? s.hits.number(s.one) : 0, there: s.there };
    if ((Object.keys(now) as (keyof FindNow)[]).every((k) => now[k] === this.now[k])) return;
    this.now = now;
    for (const cb of [...this.listeners]) cb();
  }

  /** On to the one that is waited for, once it is known. */
  private go(s: Search): void {
    const by = s.wish, to = by === null ? null : this.next(s, by);
    if (to || s.done) s.wish = null;
    if (to) void this.goTo(s, to, by!);
  }

  private next(s: Search, by: 0 | 1 | -1): Spot | null {
    const { hits, done, one } = s, around = by !== 0 && done ? hits.end(by === 1 ? -1 : 1) : null;
    if (by !== 0 && one) return hits.beside(one, by, one.at) ?? around;
    const [side, at] = this.side(s), first = hits.end(-1);
    // Main tells the last ones first: until it tells one above, there may be others nearer below.
    if (by === 1) return (done || (first && hits.of(first)!.at < at) ? hits.nearest(side, 1) : null) ?? around;
    return hits.nearest(side, -1) ?? (by === 0 && done ? hits.nearest(side, 1) : around);
  }

  /** On which side of the start each row is, and where that is among them. */
  private side(s: Search): [Side, number] {
    const { from } = this;
    if (!from) return [() => -1, Infinity];
    const own = this.ownAt(from), at = own ?? s.placed ?? (s.done ? Infinity : -Infinity);
    return [(r) => {
      const item = r.item && this.feed.nameOf(r.item);
      if (r.turn === from.turn && item === from.item) return { upTo: this.upTo(s, from, r.count) };
      if (own === null && r.turn === from.turn) return item === null || from.before.has(item) ? -1 : 1;
      return r.at < at ? -1 : 1;
    }, at];
  }

  /** Where one of the window's own rows is among them all; null: it isn't one. */
  private ownAt({ turn, item }: Pick<Place, 'turn' | 'item'>): number | null {
    for (const [n, t] of this.s.own.entries()) {
      const k = nameOf(t) !== turn ? -1 : item === null ? (hasPrompt(t) ? 0 : -1) : t.items.findIndex((i) => i.id === item) + 1 || -1;
      if (k >= 0) return OWN + n * TURN + k;
    }
    return null;
  }

  /** How many of the row the search starts in come before that place. */
  private upTo(s: Search, { turn, item, part, to }: Place, count: number): number {
    const t = this.turnOf(turn, item), i = t?.items.find((x) => x.id === item);
    let n = 0;
    for (const p of i ? partsOf(i) : t?.prompt ? promptParts(t.id, t.prompt) : []) {
      const hits = hitsIn([p], s.looked!, s.among);
      if (p.at === part) return n + hits.filter((h) => h.from < to).length;
      n += hits.length;
    }
    return count;
  }

  /** The turn on the page, or the part of it, that has a row (null: its prompt). */
  private turnOf(turn: string, item: string | null): ChatTurn | undefined {
    return onPage(this.feed.get()).find((t) => nameOf(t) === turn && (item === null ? hasPrompt(t) : t.items.some((i) => i.id === item)));
  }

  private placeAt(turn: string, item: string | null, part: string, to = Infinity): Place {
    const ids = onPage(this.feed.get()).filter((t) => nameOf(t) === turn).flatMap((t) => t.items.map((i) => i.id));
    return { turn, item, part, to, before: new Set(item === null ? [] : ids.slice(0, ids.indexOf(item))) };
  }

  /** Its number is told at once: the page may have to come from far. */
  private async goTo(s: Search, spot: Spot, by: 0 | 1 | -1): Promise<void> {
    const { at, count } = s.hits.of(spot)!, one = s.one = { ...spot, at };
    const row = await this.feed.reach(spot.turn, spot.item ?? undefined) ? await this.rowOn(s, spot) : undefined;
    // The page went somewhere else, or nobody has that turn.
    if (s !== this.s || s.one !== one || row === undefined) return;
    const has = row?.hits.length ?? 0;
    if (row?.item && s.wholes.has(row.item.id)) s.wholes.set(row.item.id, has);
    s.hits.recount(spot, has);
    if (!row || has === 0) { s.wish = by || -1; this.tell(); return; }
    // Come to from below, it is as far from the last one as it was.
    one.n = by === 1 ? Math.min(spot.n, has - 1) : Math.max(0, spot.n + has - count);
    const hit = row.hits[one.n]!;
    s.there = { turn: row.turn, item: row.item, hit, ...inIts(row, hit) };
    if (by !== 0) this.from = this.placeAt(spot.turn, row.item?.id ?? null, hit.at, hit.to);
    this.tell();
    this.page.show(s.there);
  }

  /** A row as the page has it, with all that can be asked for of it; null: it isn't there. */
  private async rowOn(s: Search, { turn, item }: Spot): Promise<RowThere | null> {
    const name = item && this.feed.nameOf(item), t = this.turnOf(turn, name), i = t?.items.find((x) => x.id === name) ?? null;
    if (!t) return null;
    const of = i ?? t.prompt!, l = s.looked!;
    if (s.row?.of === of) return s.row = { ...s.row, turn: t };
    const whole = i && isCut(i) ? await this.all(i) : null, all = i && whole ? withWhole(i, whole) : i;
    const hits = hitsIn(all ? partsOf(all) : promptParts(t.id, t.prompt!), l, s.among);
    return s.row = { of, turn: t, item: all, hits, whole, part: whole ? hitsIn(partsOf(i!), l, s.among) : hits };
  }
}

/** Which of those its part has, and all of the row when the page doesn't have that one. */
function inIts({ hits, part, whole }: RowThere, hit: Hit): Pick<There, 'n' | 'whole'> {
  const all = hits.filter((h) => h.at === hit.at), has = part.filter((h) => h.at === hit.at).length, n = all.indexOf(hit);
  const end = whole !== null && keepsEnd(whole) && hit.at.endsWith('|out');
  return { n: end ? n - all.length : n, whole: (end ? all.length - n : n + 1) > has ? whole : null };
}

/** The turns a search looks in, as they are now: from the same one on, though the page let go of some. null: they are others. */
function goneOn(own: readonly ChatTurn[], now: readonly ChatTurn[]): readonly ChatTurn[] | null {
  if (own.length === 0) return now.length === 0 ? own : now;
  const from = now.findIndex((t) => t.id === own[0]!.id), at = from >= 0 ? 0 : own.findIndex((t) => t.id === now[0]?.id);
  if (at < 0) return null;
  const next = [...own.slice(0, at), ...now.slice(Math.max(0, from))];
  return next.length === own.length && next.every((t, n) => t === own[n]) ? own : next;
}
