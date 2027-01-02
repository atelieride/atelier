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
  /** The turns on the page while it is far from the end; null: those, up to the last. */
  apart: ChatTurn[] | null;
  /** There are more before the first one on the page. `fetching`: they are on their way. `coming`: so are the ones after those apart. */
  older: boolean;
  fetching: boolean;
  coming: boolean;
}

/** The turns on the page. */
export const onPage = ({ turns, apart }: Pick<ChatState, 'turns' | 'apart'>): ChatTurn[] => apart ?? turns;

/** Where a view was left, scrolled up: the row that was at its top, of which turn, and how far from it. */
export interface ChatPlace { turn: string; row: string; top: number }
/** Turns kept before that one; after it too, far from the end. */
const BEFORE = 10;

type Reads = Pick<ChatApi, 'open' | 'close' | 'older' | 'newer' | 'around'>;
/** An end of the page. */
type End = 'older' | 'newer';

export class ChatFeed {
  private now: ChatState = { state: 'loading', key: null, turns: [], live: NOT_LIVE, pending: [], asks: [], was: null, apart: null, older: false, fetching: false, coming: false };
  /** The last turns as the transcript has them. */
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
  /** Main has it open for this window, and what it had to say of that is here. */
  private opened: Promise<void> = Promise.resolve();
  /** The last question of each kind: only its answer counts. */
  private view = 0;
  private page = 0;
  private turn = 0;
  /** The turns before the first one, or after the last, were asked for and didn't come: not asked for again from there. */
  private stuck = { older: false, newer: false };
  /** Turns that are here and not on the page yet: they are put there a few at a time. */
  private waiting: Record<End, ChatTurn[]> = { older: [], newer: [] };
  private readonly listeners = new Set<() => void>();

  /** `read`: reads a text's formatting, which is kept for when it is drawn. */
  constructor(private readonly id: string, private readonly api: Reads, private readonly frame: Pace, private readonly read: (md: string) => void) {}

  readonly get = (): ChatState => this.now;
  readonly subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  };

  /** On screen: what it had is there at once, and then as it is now; left in the middle, from its first turn on, or around that place. */
  show(): void {
    const mine = ++this.view;
    this.shown = true;
    this.early = [];
    this.opened = this.api.open(this.id, this.place && !this.now.apart ? this.now.turns[0]?.id : undefined).then(
      (view) => { if (mine === this.view) this.came(view); },
      () => { if (mine === this.view) this.failed(); }
    );
  }

  /** Off it: nothing more comes, and what only scrolling up had loaded is let go. */
  hide(): void {
    this.view++;
    this.turn++;
    this.shown = false;
    this.early = null;
    this.pieces = [];
    this.wakeAt(null);
    this.forgetPage();
    this.api.close(this.id);
    const { turns, apart, older } = this.now, at = this.placed(apart ?? turns), from = at < 0 ? 0 : Math.max(0, at - BEFORE);
    if (at < 0 || (!apart && turns.length - from > MOST)) this.place = null;
    const first = Math.max(0, this.place && !apart ? from : turns.length - LAST);
    this.rows = this.rows.slice(first);
    this.set({
      ...(first > 0 ? { turns: turns.slice(first) } : {}),
      apart: apart && this.place ? apart.slice(from, at + BEFORE + 1) : null,
      older: older || (apart && this.place ? from : first) > 0 || (apart !== null && !this.place)
    });
  }

  /** Asks main something more about the conversation, once it is open there. null: it isn't on screen, or there is none. */
  async ask<T>(question: (key: string) => Promise<T>): Promise<T | null> {
    for (let is: Promise<void> | null = null; is !== this.opened;) await (is = this.opened);
    const { key } = this.now;
    return this.shown && key !== null ? question(key) : null;
  }

  /** What main tells about it. */
  heard(e: ChatEvent): void {
    if (!this.shown) return;
    if (this.early) this.early.push(e); else this.take(e);
  }

  /** The turns before the first one on the page, unless they are coming already. */
  older(): void {
    const { key, older, fetching } = this.now, first = onPage(this.now)[0];
    if (!this.shown || this.early || !older || fetching || this.stuck.older || key === null || !first) return;
    const mine = this.page;
    this.set({ fetching: true });
    const done = (p: ChatPage | null) => {
      if (mine !== this.page) return;
      this.stuck.older = !p?.turns.length;
      if (!p) { this.set({ fetching: false }); return; }
      this.waiting.older = this.named(p.turns);
      this.next('older', p.older);
    };
    this.api.older(this.id, key, first.id).then(done, () => done(null));
  }

  /** The turns after the last one on the page, when that isn't the conversation's. */
  newer(): void {
    const { key, apart, coming } = this.now, last = apart?.at(-1);
    if (!this.shown || this.early || !last || coming || this.stuck.newer || key === null) return;
    const mine = this.page;
    this.set({ coming: true });
    const done = (p: ChatPage | null) => {
      // The last ones may have come up to it by themselves meanwhile.
      if (mine !== this.page || !this.now.apart) return;
      this.stuck.newer = !p?.turns.length;
      this.waiting.newer = this.named(p?.turns ?? []);
      this.next('newer');
    };
    this.api.newer(this.id, key, last.id).then(done, () => done(null));
  }

  /**
   * Of the turns waiting at that end the nearest are read in the next frame and put on the page in the one after, and so on
   * until none waits. `more`: there are more past them all.
   */
  private next(end: End, more = true): void {
    const mine = this.page, then = (go: () => void) => this.frame(() => { if (mine === this.page) go(); });
    then(() => {
      for (const t of this.nearest(end)) for (const i of t.items) if (i.k === 'text') this.read(i.md);
      then(() => {
        const part = this.nearest(end), all = this.waiting[end], { apart } = this.now;
        const left = this.waiting[end] = end === 'older' ? all.slice(0, all.length - part.length) : all.slice(part.length), still = left.length > 0;
        if (end === 'newer') {
          // The last ones may have come up to the end of the page by themselves meanwhile.
          if (!apart) { this.waiting.newer = []; return; }
          this.draw(this.rows, { coming: still, apart: [...apart, ...part] });
        } else {
          const change = { fetching: still, older: still || more };
          if (apart) this.draw(this.rows, { ...change, apart: [...part, ...apart] }); else this.draw([...part, ...this.rows], change);
        }
        if (still) this.next(end, more);
      });
    });
  }

  private nearest(end: End): ChatTurn[] {
    const all = this.waiting[end];
    return end === 'newer' ? all.slice(0, fitting(all, AT_ONCE)) : all.slice(all.length - fitting(all.toReversed(), AT_ONCE));
  }

  /** What a page opens with: the last of these turns, all that can be drawn at once, and those from number `least` on in any case. The others wait. */
  private ending(turns: ChatTurn[], least = turns.length): { rows: ChatTurn[]; fetching: boolean } {
    const from = Math.min(least, turns.length - fitting(turns.toReversed(), AT_FIRST));
    this.waiting.older = turns.slice(0, from);
    return { rows: turns.slice(from), fetching: from > 0 };
  }

  /** What a row is called on the page: one drawn before the transcript had it keeps the name it was drawn with. */
  nameOf(row: string): string { return this.names.get(row) ?? row; }

  /**
   * Puts a turn on the page, wherever in the conversation it is: one far from what is there comes with a few around it, in
   * place of the others. `row`: the part of it that has that row, when it is too long for a page. False: there is no such
   * turn, or the page went somewhere else meanwhile.
   */
  async reach(turn: string, row?: string): Promise<boolean> {
    const { key, turns, apart } = this.now, name = row === undefined ? undefined : this.nameOf(row), mine = ++this.turn;
    const at = (all: readonly ChatTurn[]) => all.findIndex((t) => (name === undefined ? t.id === turn : (t.of ?? t.id) === turn && t.items.some((i) => i.id === name)));
    const near = at(turns);
    if (apart ? at(apart) >= 0 : near >= 0) return true;
    if (near >= 0) { this.last(near); return true; }
    if (!this.shown || this.early || key === null) return false;
    const page = await this.api.around(this.id, key, turn, row).catch(() => null);
    if (mine !== this.turn || key !== this.now.key || !page?.turns.length) return false;
    this.elsewhere();
    // The last ones wait for the page to come back to them: as few as it opens with.
    this.draw(this.rows, { apart: this.named(page.turns), older: page.older, fetching: false, coming: false });
    if (this.now.apart && this.rows.length > LAST) this.draw(this.rows.slice(-LAST));
    return onPage(this.now).some((t) => (t.of ?? t.id) === turn);
  }

  /** The page is at the end again, with all from the turn of number `from` on. */
  last(from?: number): void {
    this.turn++;
    if (!this.now.apart) return;
    this.elsewhere();
    const { rows, fetching } = this.ending(this.rows, from);
    this.draw(rows, { apart: null, older: true, fetching, coming: false });
    if (fetching) this.next('older');
  }

  private came(view: ChatView | null): void {
    const early = this.early ?? [];
    this.early = null;
    if (!view) { this.place = null; this.pieces = []; this.draw([], { state: 'none', key: null, pending: [], asks: [], was: null, apart: null, older: false }, NOT_LIVE); return; }
    this.replace(view);
    for (const e of early) this.take(e);
    if (this.now.apart && this.place) void this.again(turnOf(this.place.turn), view.key);
  }

  /** What is on the page far from the end, around a turn, as it is now: nobody told of it meanwhile. */
  private async again(turn: string, key: string): Promise<void> {
    const mine = this.page, page = await this.api.around(this.id, key, turn).catch(() => null), { apart } = this.now;
    if (mine !== this.page || !apart || !page) return;
    const now = new Map(this.named(page.turns).map((t) => [t.id, t]));
    this.draw(this.rows, { apart: asBefore(apart, apart.map((t) => now.get(t.id) ?? t)) });
  }

  private failed(): void {
    this.early = null;
    this.set({ state: 'unreadable' });
  }

  private take(e: ChatEvent): void {
    if (e.e === 'mentioned') return;
    if ((e.e === 'view' ? e.view.seq : e.seq) <= this.seq) return;
    if (e.e === 'view') { this.replace(e.view, true); return; }
    if (e.key !== this.now.key) return;
    this.seq = e.seq;
    switch (e.e) {
      case 'live': {
        if (this.pieces.length === 0) this.frame(() => this.draw());
        this.pieces.push(...e.events);
        return;
      }
      // What waited to be drawn came before it.
      case 'grown': {
        const patches = e.patches.map((p) => ({ ...p, items: renamed(p.items, this.names) })), { apart } = this.now;
        const changed = (turns: ChatTurn[]) => applied(turns, patches.map(({ begins: _at, ...p }) => p));
        this.waiting = { older: changed(this.waiting.older), newer: changed(this.waiting.newer) };
        this.draw(applied(this.rows, patches), {
          ...(e.pending ? { pending: asWas(this.now.pending, e.pending, 'key') } : {}),
          ...(apart ? { apart: changed(apart) } : {})
        });
        return;
      }
      case 'pending': this.draw(this.rows, { pending: asWas(this.now.pending, e.pending, 'key') }); return;
      case 'asks': this.draw(this.rows, { asks: asWas(this.now.asks, e.asks, 'n'), was: e.was ?? null }); return;
      case 'unreadable': this.set({ state: 'unreadable' });
    }
  }

  /** `told`: anew, by itself, with the last turns only: those that somebody has scrolled up to stay before them. */
  private replace(view: ChatView, told = false): void {
    this.seq = view.seq;
    this.pieces = [];
    this.forgetPage();
    const same = view.key === this.now.key, apart = same ? this.now.apart : null;
    if (!same) this.names.clear();
    const last = this.named(view.turns), above = told && same && !apart ? this.rows.findIndex((t) => t.id === last[0]?.id) : -1;
    const turns = above > 0 ? [...this.rows.slice(0, above), ...last] : last;
    if (!same || this.placed(apart ?? turns) < 0) this.place = null;
    const had = same ? turns.findIndex((t) => t.id === this.rows[0]?.id) : -1;
    // Far from the end none of these is on the page.
    const { rows, fetching } = apart ? { rows: turns, fetching: false } : this.ending(turns, had < 0 ? undefined : had);
    this.draw(same ? asBefore(this.rows, rows) : rows, {
      state: view.unreadable ? 'unreadable' : 'ready', key: view.key, pending: asWas(this.now.pending, view.pending, 'key'),
      asks: asWas(this.now.asks, view.asks, 'n'), was: null, apart, fetching, older: apart || above > 0 ? this.now.older : fetching || view.older
    }, view.live);
    if (fetching) this.next('older', view.older);
  }

  private named(turns: ChatTurn[]): ChatTurn[] {
    return this.names.size === 0 ? turns : turns.map((t) => { const items = renamed(t.items, this.names); return items === t.items ? t : { ...t, items }; });
  }

  /** The last turns as the transcript has them now, and after them what is being written. */
  private draw(rows = this.rows, change: Partial<ChatState> = {}, from = this.now.live): void {
    const { apart = this.now.apart } = change, all = apart && joined(apart, rows);
    if (all) { change = { ...change, apart: null, coming: false, older: all === rows ? this.now.apart !== null || this.now.older : change.older ?? this.now.older }; rows = all; }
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
    this.elsewhere();
    this.set({ fetching: false, coming: false });
  }

  /** What is on its way is for a page that isn't there any more. */
  private elsewhere(): void {
    this.page++;
    this.stuck = { older: false, newer: false };
    this.waiting = { older: [], newer: [] };
  }

  private set(change: Partial<ChatState>): void {
    if ((Object.keys(change) as (keyof ChatState)[]).every((k) => change[k] === this.now[k])) return;
    this.now = { ...this.now, ...change };
    for (const cb of [...this.listeners]) cb();
  }
}

/** How much is drawn at once, in characters: as a page opens (some 60 ms), and while somebody scrolls (some 5). A row that isn't a text counts as a line. */
const AT_FIRST = 60_000, AT_ONCE = 3000, ROW = 50;
const lengthOf = ({ prompt, items }: ChatTurn): number => items.reduce((sum, i) => sum + (i.k === 'text' ? i.md.length : ROW), prompt?.text.length ?? 0);
/** How many of these turns, from the first on, to draw for that much: one at least, however long, and the one with which it is reached. */
function fitting(turns: readonly ChatTurn[], room: number): number {
  let n = 0;
  for (let long = 0; n < turns.length && long < room; n++) long += lengthOf(turns[n]!);
  return n;
}

/** How many a window keeps of those that left the screen: going back to one, what it had is there at once. */
const KEPT = 8;

/** A window's conversations: one for each terminal whose chat was shown. */
export class ChatFeeds {
  /** The last one asked for at the end. */
  private readonly feeds = new Map<string, ChatFeed>();

  constructor(private readonly api: Reads, on: (cb: (e: ChatEvent) => void) => void, private readonly frame: Pace, private readonly read: (md: string) => void) {
    on((e) => this.feeds.get(e.terminalId)?.heard(e));
  }

  of(terminalId: string): ChatFeed {
    const feed = this.feeds.get(terminalId) ?? new ChatFeed(terminalId, this.api, this.frame, this.read);
    this.feeds.delete(terminalId);
    this.feeds.set(terminalId, feed);
    const left = [...this.feeds].filter(([id, f]) => !f.shown && id !== terminalId);
    for (const [id] of left.slice(0, -KEPT)) this.feeds.delete(id);
    return feed;
  }
  /** What is known of it here, if anything. */
  now(terminalId: string): ChatState | null { return this.feeds.get(terminalId)?.get() ?? null; }
}

/** Turns from the middle of a conversation and its last ones, once they have met; null: there is something between them. */
function joined(apart: ChatTurn[], last: ChatTurn[]): ChatTurn[] | null {
  const at = (id: string | undefined) => last.findIndex((t) => t.id === id);
  if (at(apart.at(-1)?.id) < 0) return null;
  const n = apart.findIndex((t) => at(t.id) >= 0);
  return n === 0 ? last : [...apart.slice(0, n), ...last];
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
