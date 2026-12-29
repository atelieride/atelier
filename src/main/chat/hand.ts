// The chat's hand on a terminal. What it puts in Claude's box and the keys it types go one thing at a time, under the lock
// phones and the voice type with, and with the session's permission checks held: no request opens under a key.
import type { FromBridge, Order } from '@shared/chat/bridge';
import type { LiveState } from '@shared/chat/live';
import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import type { AnswerBook } from '../session-control/answers';
import { ESC } from '../session-control/typing';
import type { Answer, Orders } from './orders';

export interface HandDeps {
  orders: Pick<Orders, 'ask' | 'free' | 'listen'>;
  /** Who types in a terminal, one at a time. */
  lock: Pick<AnswerBook, 'hold' | 'release'>;
  /** What a terminal's bridge told so far. */
  live(id: string): LiveState;
  /** The session a terminal has now. */
  session(id: string): string | null;
  /** Types in a terminal, as a person would. */
  key(id: string, data: string): void;
  screen(id: string): Promise<{ lines: readonly string[] }>;
  schedules(): readonly ScheduledPrompt[];
}

/**
 * Why nothing can be typed in a terminal now. 'menu': something of Claude Code's is open that isn't a request. 'schedule':
 * a scheduled prompt has it. 'silent': the bridge doesn't answer. 'gone': it isn't there, or the session isn't.
 */
export type Shut = 'request' | 'menu' | 'schedule' | 'silent' | 'gone';
export interface Not<W extends string = Shut> { ok: false; why: W }
export const not = <W extends string>(why: W): Not<W> => ({ ok: false, why });

/** How long somebody else's typing is waited for. */
const LOCK_MS = 5000, LOOK_MS = 20;
/** A scheduled prompt has the terminal from this long before it is typed, until this long after its Enter. */
const SOON_MS = 1000, TAKEN_MS = 300;

export const pause = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/** Whether a scheduled prompt has a terminal: atelierd types it, which knows no lock. `atRest`: Claude doesn't work. */
export function isDue(all: readonly ScheduledPrompt[], id: string, now: number, atRest: boolean): boolean {
  return all.some((p) => p.terminalId === id && (
    p.status === 'armed' ? (p.armedUntil ?? 0) - now <= SOON_MS
      : p.status === 'sent' ? now - (p.doneAt ?? 0) < TAKEN_MS
        : p.status === 'pending' && p.fired === true && atRest));
}

/** All that a bridge says from when it was made, until its `end`. */
export class Ear {
  #heard: FromBridge[] = [];
  #more = () => {};
  readonly end: () => void;

  constructor(listen: (hear: (m: FromBridge) => void) => () => void) {
    this.end = listen((m) => { this.#heard.push(m); this.#more(); });
  }

  /** The first not given yet that `is`, said already or within `ms`; null: none. What came before it isn't given any more. */
  first(is: (m: FromBridge) => boolean, ms: number): Promise<FromBridge | null> {
    return new Promise((resolve) => {
      const done = (m: FromBridge | null) => { clearTimeout(late); this.#more = () => {}; resolve(m); };
      const late = setTimeout(() => done(null), ms);
      const look = this.#more = () => {
        const at = this.#heard.findIndex(is);
        if (at >= 0) done(this.#heard.splice(0, at + 1).at(-1)!);
      };
      look();
    });
  }
}

/** A terminal while the chat has it. */
export class Held {
  /** `session`: the one it was taken for. */
  constructor(private readonly d: HandDeps, readonly id: string, private readonly session: string | null) {}

  live(): LiveState { return this.d.live(this.id); }
  screen(): Promise<{ lines: readonly string[] }> { return this.d.screen(this.id); }
  ask(order: Order): Promise<Answer> { return this.d.orders.ask(this.id, order); }
  listen(): Ear { return new Ear((hear) => this.d.orders.listen(this.id, hear)); }

  /** Permission checks wait, for five seconds from now at most; null: they do. */
  async hold(): Promise<Not | null> {
    const held = await this.ask({ t: 'hold' });
    return held.ok ? null : not(this.because(held));
  }

  /** Why nothing may be typed there, as far as it was told: a request is, a moment before it is drawn. */
  shut(): Shut | null {
    const { status, waiting } = this.live();
    if (this.session === null || this.d.session(this.id) !== this.session) return 'gone';
    if (isDue(this.d.schedules(), this.id, Date.now(), status === 'idle')) return 'schedule';
    return status !== 'waiting' ? null : waiting === 'dialog open' ? 'menu' : 'request';
  }

  /** Types there, unless nothing may be: then why, and nothing is typed. */
  type(data: string): Shut | null {
    const shut = this.shut();
    if (shut === null) this.d.key(this.id, data);
    return shut;
  }

  /** Esc, whatever is open: no answer that lets anything happen. False: the session isn't there, or nobody could tell what came of it. */
  escape(): boolean {
    if (this.shut() === 'gone' || this.live().bridge !== 'on') return false;
    this.d.key(this.id, ESC);
    return true;
  }

  /** Why the bridge didn't do something. A menu opened while Claude works isn't told: only that the box can't be had. */
  because({ why }: Answer): Shut {
    if (why === 'dialog' || why === 'no_composer') return this.shut() ?? 'menu';
    return why === 'gone' ? 'gone' : 'silent';
  }

  /** What is in Claude's box; or why nothing may be typed there. */
  async look(): Promise<{ ok: true; text: string } | Not> {
    const before = this.shut();
    if (before) return not(before);
    const box = await this.ask({ t: 'read' }), now = this.shut();
    return !box.ok ? not(this.because(box)) : now ? not(now) : { ok: true, text: box.text ?? '' };
  }
}

export class Hand {
  /** What each terminal does last of all that was asked. */
  readonly #last = new Map<string, Promise<void>>();

  constructor(private readonly d: HandDeps) {}

  /** `run` has the terminal to itself, after all that was asked before it. */
  with<T>(id: string, run: (h: Held) => Promise<T>): Promise<T | Not<Shut | 'busy'>> {
    const h = new Held(this.d, id, this.d.session(id));
    const mine = (this.#last.get(id) ?? Promise.resolve()).then(() => this.#take(h, run));
    const over = mine.then(() => {}, () => {}).then(() => { if (this.#last.get(id) === over) this.#last.delete(id); });
    this.#last.set(id, over);
    return mine;
  }

  async #take<T>(h: Held, run: (h: Held) => Promise<T>): Promise<T | Not<Shut | 'busy'>> {
    for (const end = Date.now() + LOCK_MS; this.d.lock.hold(h.id) !== null; await pause(LOOK_MS)) if (Date.now() >= end) return not('busy');
    try {
      return await h.hold() ?? await run(h);
    } finally {
      this.d.orders.free(h.id);
      this.d.lock.release(h.id);
    }
  }
}
