// The way through a conversation from prompt to prompt: the page glides to one that is near, for whoever looks to see where
// it goes, and is at once at one that is far. Where it was sent last is known until something else moves it: of the prompts
// on the last page, that can't all come to its top, one goes on to the next all the same.
import type { KeyboardEvent } from 'react';
import { onPage, type ChatFeed } from './feed';
import { BY_HAND } from './follow';
import type { Prompts } from './marks';
import { startOf, toStart, turnsOf } from './place';
import { HAIR, nextOf, placesOf } from './ticks';

/** Farther than this many screens, there is nothing to be seen on the way; nearer than this many pixels, there is no way. */
export const FAR = 3;
const NEAR = 24;
/** What is left of a way that another took the place of comes this soon after that one began. */
const LEFT_MS = 50;
/** A page that hasn't moved for this long isn't on its way: the browser doesn't always say that it has stopped. */
const STILL_MS = 100;

/** The keys that go from prompt to prompt: up and down, with Option or Alt alone. */
export function stepOf(e: Pick<KeyboardEvent, 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>): 1 | -1 | null {
  if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return null;
  return e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : null;
}

export interface Moves {
  page(): HTMLElement | null;
  /** Puts the page where `to` says, and holds it there while what is around takes its real height. */
  put(to: (page: HTMLElement) => void): void;
  toEnd(): void;
  /** The page is about to be set going. */
  goes(): void;
  smooth(): boolean;
}

/** Where the page was sent: to the beginning of this prompt's turn, that is `top` from its top with the page scrolled by `by`; null: it is on its way. */
interface Headed { id: string; there: { turn: HTMLElement; top: number; by: number } | null }

const topOf = (page: HTMLElement, turn: HTMLElement): number => turn.getBoundingClientRect().top - page.getBoundingClientRect().top;
const turnIn = (page: HTMLElement, id: string) => [...turnsOf(page)].find((t) => t.dataset.turn === id);

export class Way {
  private at: Headed | null = null;
  private going = new AbortController();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly feed: Pick<ChatFeed, 'get' | 'reach'>, private readonly prompts: Pick<Prompts, 'get' | 'all'>, private readonly moves: Moves) {}

  readonly subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };

  /**
   * The prompt the page was sent to, while it is there, or as good as there, or on its way. A page that hasn't moved is there
   * still: what is over the turn has just taken its real height, and it is put right before that is painted.
   */
  headed(): string | null {
    const el = this.moves.page(), there = this.at?.there, near = (a: number, b: number) => Math.abs(a - b) <= HAIR;
    return this.at && el && (!there || (there.turn.isConnected && (near(el.scrollTop, there.by) || near(topOf(el, there.turn), there.top)))) ? this.at.id : null;
  }

  /** Something else moves the page. */
  over(): void { this.going.abort(); this.head(null); }

  /** The prompt before or after, from where the page is or is going. `start` and `end`: there is none, as far as is known. */
  next(step: 1 | -1): string {
    const el = this.moves.page(), { marks } = this.prompts.get(), turns = onPage(this.feed.get()), is = new Set(marks.map((m) => m.id));
    const starts = el ? [...turnsOf(el)].flatMap((t) => (is.has(t.dataset.turn!) ? [{ id: t.dataset.turn!, top: topOf(el, t) }] : [])) : [];
    const within = turns[0] && placesOf(turns, marks).get(turns[0].id);
    return nextOf(marks, starts, step, this.headed(), within === undefined ? undefined : marks[within]!.id);
  }

  async by(step: 1 | -1): Promise<void> {
    const none = step < 0 ? 'start' : 'end', { older, apart } = this.feed.get();
    let to = this.next(step);
    if (to === none && (step < 0 ? older : apart !== null) && !this.prompts.get().whole) { await this.prompts.all(); to = this.next(step); }
    if (to !== none) { await this.to(to); return; }
    if (step > 0) { this.moves.toEnd(); return; }
    // What there is before the first one, if anything.
    const el = this.moves.page();
    if (!el || el.scrollTop < 1 || this.headed() === to) return;
    this.set(el, { id: to, there: null }, 0, () => { this.over(); this.moves.goes(); el.scrollTop = 0; });
  }

  async to(id: string): Promise<void> {
    const el = this.moves.page(), turn = el && turnIn(el, id);
    if (!el) return;
    const there = (signal: AbortSignal) => this.moves.put((page) => {
      if (signal.aborted) return;
      toStart(page, id);
      const its = turnIn(page, id);
      this.head(its ? { id, there: { turn: its, top: topOf(page, its), by: page.scrollTop } } : null);
    });
    if (turn) { this.set(el, { id, there: null }, startOf(el, turn), there); return; }
    const signal = this.anew({ id, there: null }), came = await this.feed.reach(id);
    if (signal.aborted) return;
    if (!came) { this.head(null); return; }
    this.yields(el, signal);
    this.puts(el, signal, there);
  }

  private anew(at: Headed): AbortSignal {
    this.going.abort();
    this.going = new AbortController();
    this.head(at);
    return this.going.signal;
  }

  /** Moved by hand from here on, the page goes nowhere by itself. */
  private yields(el: HTMLElement, signal: AbortSignal): void {
    const byHand = (e: Event) => {
      const { key, altKey } = e as unknown as KeyboardEvent;
      if (e.type === 'keydown' && (key === 'Alt' || altKey)) return;
      if (this.at?.there) this.going.abort(); else this.over();
    };
    for (const e of BY_HAND) el.addEventListener(e, byHand, { signal, passive: true });
  }

  /** The page goes to `top`, where it is put right by `there`: turns take their real height as they come in sight, where one was isn't always where it is. */
  private set(el: HTMLElement, at: Headed, top: number, there: (signal: AbortSignal) => void): void {
    const signal = this.anew(at), to = Math.max(0, Math.min(top, el.scrollHeight - el.clientHeight)), far = Math.abs(to - el.scrollTop), began = performance.now();
    this.yields(el, signal);
    if (!this.moves.smooth() || far < NEAR || far > FAR * el.clientHeight) { this.puts(el, signal, there); return; }
    const going = new AbortController(), on = { signal: AbortSignal.any([signal, going.signal]), passive: true };
    let still: ReturnType<typeof setTimeout> | undefined;
    const stops = () => { going.abort(); this.puts(el, signal, there); };
    const moves = () => { clearTimeout(still); still = setTimeout(stops, STILL_MS); };
    on.signal.addEventListener('abort', () => clearTimeout(still));
    el.addEventListener('scroll', moves, on);
    el.addEventListener('scrollend', () => { if (performance.now() - began >= LEFT_MS) stops(); }, on);
    moves();
    this.moves.goes();
    el.scrollTo({ top: to, behavior: 'smooth' });
  }

  /** Puts it there at once; and again, if it was on its way somewhere, when the last of that has moved it. */
  private puts(el: HTMLElement, signal: AbortSignal, there: (signal: AbortSignal) => void): void {
    const at = performance.now();
    there(signal);
    el.addEventListener('scrollend', () => { if (performance.now() - at < LEFT_MS) there(signal); }, { signal, once: true, passive: true });
  }

  private head(at: Headed | null): void {
    if (at === null && this.at === null) return;
    this.at = at;
    for (const cb of [...this.listeners]) cb();
  }
}
