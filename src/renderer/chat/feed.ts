// A conversation as this window holds it: the turns it asked main for, and what main told of them since; after them, what
// Claude is writing now. What didn't change stays the same object, so the view draws again only what did.
import type { ChatApi } from '@shared/api';
import type { AnsweredIn, Ask } from '@shared/chat/asks';
import { changesAt, NOT_LIVE, reduceLive, renamed, settle, withLive, type LiveEvent, type LiveState } from '@shared/chat/live';
import { LAST, MOST } from '@shared/chat/page';
import { applied } from '@shared/chat/patch';
import type { Pending } from '@shared/chat/pending';
import type { ChatEvent, ChatPage, ChatTurn, ChatView } from '@shared/chat/types';
import { turnOf } from './blocks';
import type { Pace } from './pace';

export interface ChatState {
  /** `none`: the terminal has no conversation. `unreadable`: its transcript can't be read, or not any more: `turns` is what there was. */
  state: 'loading' | 'ready' | 'none' | 'unreadable';
  /** The conversation the turns are of. */
  key: string | null;
  /** The last one with what is being written. */
  turns: ChatTurn[];
  /** What its session's bridge told, as main has it. */
  live: LiveState;
  /** The messages for Claude that aren't in it yet. */
  pending: readonly Pending[];
  /** What Claude asks, in the order its terminal does. */
  asks: readonly Ask[];
  /** The request that went with the last change of those, and where it was answered. */
  was: { n: number; in: AnsweredIn } | null;
  /** There are more before the first one. `fetching`: they are on their way. */
  older: boolean;
  fetching: boolean;
}

/** Where a view was left, scrolled up: the row that was at its top, of which turn, and how far from it. */
export interface ChatPlace { turn: string; row: string; top: number }
/** Turns kept before that one. */
const BEFORE = 10;

export class ChatFeed {
  private now: ChatState = { state: 'loading', key: null, turns: [], live: NOT_LIVE, pending: [], asks: [], was: null, older: false, fetching: false };
  /** The turns as the transcript has them. */
  private rows: ChatTurn[] = [];
  /** Their rows that were drawn before the transcript had them keep the names they were drawn with, by the transcript's own. */
  private readonly names = new Map<string, string>();
  /** Pieces of what is being written, not drawn yet. */
  private pieces: LiveEvent[] = [];
  /** When what is drawn changes by itself, and the timer for it. */
  private due: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** It is on screen: main tells what happens to it. */
  shown = false;
  /** Where it was left; null: at its end. */
  place: ChatPlace | null = null;
  /** What came before the view it was asked for with; null: the view is here. */
  private early: ChatEvent[] | null = null;
  /** What main told up to this number is in `now`. */
  private seq = 0;
  /** The last question of each kind: only its answer counts. */
  private view = 0;
  private page = 0;
  /** The turns before the first one were asked for and didn't come: not asked for again until there is another view. */
  private stuck = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly id: string, private readonly api: Pick<ChatApi, 'open' | 'close' | 'older'>, private readonly frame: Pace) {}

  readonly get = (): ChatState => this.now;
  readonly subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  };

  /** On screen: what it had is there at once, and then as it is now; left in the middle, from its first turn on. */
  show(): void {
    const mine = ++this.view;
    this.shown = true;
    this.early = [];
    this.api.open(this.id, this.place ? this.now.turns[0]?.id : undefined).then(
      (view) => { if (mine === this.view) this.came(view); },
      () => { if (mine === this.view) this.failed(); }
    );
  }

  /** Off it: nothing more comes, and what only scrolling up had loaded is let go. */
  hide(): void {
    this.view++;
    this.shown = false;
    this.early = null;
    this.pieces = [];
    this.wakeAt(null);
    this.forgetPage();
    this.api.close(this.id);
    const { turns } = this.now, at = this.placed(turns), from = at < 0 ? 0 : Math.max(0, at - BEFORE);
    if (at < 0 || turns.length - from > MOST) this.place = null;
    const first = this.place ? from : turns.length - LAST;
    if (first <= 0) return;
    this.rows = this.rows.slice(first);
    this.set({ turns: turns.slice(first), older: true });
  }

  /** What main tells about it. */
  heard(e: ChatEvent): void {
    if (!this.shown) return;
    if (this.early) this.early.push(e); else this.take(e);
  }

  /** The turns before the first one, unless they are coming already. */
  older(): void {
    const { key, turns: [first], older, fetching } = this.now;
    if (!this.shown || this.early || !older || fetching || this.stuck || key === null || !first) return;
    const mine = ++this.page;
    this.set({ fetching: true });
    const done = (p: ChatPage | null) => {
      if (mine !== this.page) return;
      this.stuck = !p?.turns.length;
      if (p) this.draw([...this.named(p.turns), ...this.rows], { fetching: false, older: p.older }); else this.set({ fetching: false });
    };
    this.api.older(this.id, key, first.id).then(done, () => done(null));
  }

  private came(view: ChatView | null): void {
    const early = this.early ?? [];
    this.early = null;
    if (!view) { this.place = null; this.pieces = []; this.draw([], { state: 'none', key: null, pending: [], asks: [], was: null, older: false }, NOT_LIVE); return; }
    this.replace(view);
    for (const e of early) this.take(e);
  }

  private failed(): void {
    this.early = null;
    this.set({ state: 'unreadable' });
  }

  private take(e: ChatEvent): void {
    if ((e.e === 'view' ? e.view.seq : e.seq) <= this.seq) return;
    if (e.e === 'view') { this.replace(e.view); return; }
    if (e.key !== this.now.key) return;
    this.seq = e.seq;
    switch (e.e) {
      case 'live': {
        if (this.pieces.length === 0) this.frame(() => this.draw());
        this.pieces.push(...e.events);
        return;
      }
      // What waited to be drawn came before it.
      case 'grown':
        this.draw(applied(this.rows, e.patches.map((p) => ({ ...p, items: renamed(p.items, this.names) }))), e.pending ? { pending: asWas(this.now.pending, e.pending, 'key') } : {});
        return;
      case 'pending': this.draw(this.rows, { pending: asWas(this.now.pending, e.pending, 'key') }); return;
      case 'asks': this.draw(this.rows, { asks: asWas(this.now.asks, e.asks, 'n'), was: e.was ?? null }); return;
      case 'unreadable': this.set({ state: 'unreadable' });
    }
  }

  private replace(view: ChatView): void {
    this.seq = view.seq;
    this.stuck = false;
    this.pieces = [];
    this.forgetPage();
    const same = view.key === this.now.key;
    if (!same) this.names.clear();
    if (!same || this.placed(view.turns) < 0) this.place = null;
    const turns = this.named(view.turns);
    this.draw(same ? asBefore(this.rows, turns) : turns, { state: view.unreadable ? 'unreadable' : 'ready', key: view.key, pending: asWas(this.now.pending, view.pending, 'key'), asks: asWas(this.now.asks, view.asks, 'n'), was: null, older: view.older }, view.live);
  }

  private named(turns: ChatTurn[]): ChatTurn[] {
    return this.names.size === 0 ? turns : turns.map((t) => { const items = renamed(t.items, this.names); return items === t.items ? t : { ...t, items }; });
  }

  /** The turns as the transcript has them now, and after them what is being written. */
  private draw(rows = this.rows, change: Partial<ChatState> = {}, from = this.now.live): void {
    const now = Date.now(), live = this.pieces.reduce(reduceLive, from), settled = settle(rows, live, now, this.rows);
    const same = settled.turns === this.rows && live.blocks === this.now.live.blocks && live.undone === this.now.live.undone && (this.due === null || now < this.due);
    const turns = same ? this.now.turns : withLive(settled.turns, settled.live, now);
    this.pieces = [];
    this.rows = settled.turns;
    for (const [row, name] of settled.names) this.names.set(row, name);
    if (!same) this.wakeAt(changesAt(settled.turns, settled.live, now));
    this.set({ ...change, live, turns });
  }

  /** Draws again then, should nothing be told before; a timer may be a little early. */
  private wakeAt(due: number | null): void {
    if (this.timer) clearTimeout(this.timer);
    this.due = due;
    this.timer = due === null ? null : setTimeout(() => { this.due = 0; this.draw(); }, due - Date.now());
  }

  /** Which of the turns the place is in; -1: none, or there is no place. */
  private placed(turns: readonly ChatTurn[]): number {
    const turn = this.place && turnOf(this.place.turn);
    return turn === null ? -1 : turns.findIndex((t) => t.id === turn);
  }

  private forgetPage(): void {
    this.page++;
    if (this.now.fetching) this.set({ fetching: false });
  }

  private set(change: Partial<ChatState>): void {
    if ((Object.keys(change) as (keyof ChatState)[]).every((k) => change[k] === this.now[k])) return;
    this.now = { ...this.now, ...change };
    for (const cb of [...this.listeners]) cb();
  }
}

/** How many a window keeps of those that left the screen: going back to one, what it had is there at once. */
const KEPT = 8;

/** A window's conversations: one for each terminal whose chat was shown. */
export class ChatFeeds {
  /** The last one asked for at the end. */
  private readonly feeds = new Map<string, ChatFeed>();

  constructor(private readonly api: Pick<ChatApi, 'open' | 'close' | 'older'>, on: (cb: (e: ChatEvent) => void) => void, private readonly frame: Pace) {
    on((e) => this.feeds.get(e.terminalId)?.heard(e));
  }

  of(terminalId: string): ChatFeed {
    const feed = this.feeds.get(terminalId) ?? new ChatFeed(terminalId, this.api, this.frame);
    this.feeds.delete(terminalId);
    this.feeds.set(terminalId, feed);
    const left = [...this.feeds].filter(([id, f]) => !f.shown && id !== terminalId);
    for (const [id] of left.slice(0, -KEPT)) this.feeds.delete(id);
    return feed;
  }
  /** What is known of it here, if anything. */
  now(terminalId: string): ChatState | null { return this.feeds.get(terminalId)?.get() ?? null; }
}

/** The turns as they are now; those, and the rows, that are what they were stay the objects they were. */
function asBefore(was: ChatTurn[], now: ChatTurn[]): ChatTurn[] {
  const old = new Map(was.map((t) => [t.id, t]));
  const turns = now.map((t) => {
    const before = old.get(t.id);
    if (!before) return t;
    const rows = new Map(before.items.map((i) => [i.id, i]));
    const items = t.items.map((i) => { const b = rows.get(i.id); return b && alike(b, i) ? b : i; });
    const { items: _was, ...head } = before, { items: _now, ...next } = t;
    const same = items.length === before.items.length && items.every((i, n) => i === before.items[n]);
    if (same && alike(head, next)) return before;
    return { ...t, items: same ? before.items : items };
  });
  return turns.length === was.length && turns.every((t, i) => t === was[i]) ? was : turns;
}

/** What there is now, each known by its `name`: one that is as it was stays the object it was. */
function asWas<T>(was: readonly T[], now: readonly T[], name: keyof T): readonly T[] {
  const all = now.map((p) => was.find((x) => x[name] === p[name] && alike(x, p)) ?? p);
  return all.length === was.length && all.every((p, i) => p === was[i]) ? was : all;
}

/** Plain data, equal all the way down. */
export function alike(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const keys = Object.keys(a), others = Object.keys(b);
  return keys.length === others.length && keys.every((k) => k in b && alike(a[k as keyof typeof a], b[k as keyof typeof b]));
}
