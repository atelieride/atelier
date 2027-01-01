// The chat's hand on a terminal. What it puts in Claude's box and the keys it types go one thing at a time, under the lock
// phones and the voice type with, and with the session's permission checks held: no request opens under a key. Nor does it
// type over a person who is typing in the terminal itself.
import type { FromBridge, Order } from '@shared/chat/bridge';
import type { Shut } from '@shared/chat/pending';
import type { LiveState } from '@shared/chat/live';
import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import type { AnswerBook } from '../session-control/answers';
import { typedRecentlyMs } from '../session-control/host';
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
  /** When a window typed in a terminal last. */
  typed(id: string): number;
}

/**
 * `patient`: it goes by itself, at a moment nobody chose: once nobody has typed in the terminal for a while, and not when
 * something `urgent` comes. That doesn't wait for long for anybody.
 */
export interface How { patient?: true; urgent?: true }

export type { Shut };
export interface Not<W extends string = Shut> { ok: false; why: W }
export const not = <W extends string>(why: W): Not<W> => ({ ok: false, why });

/** How long somebody else's typing is waited for; by what is urgent. */
const LOCK_MS = 5000;
export const URGENT_MS = 500, LOOK_MS = 20;
/** What a window typed is in Claude's box this long after; somebody who goes on typing is waited for so long. */
const THERE_MS = 50, STILL_MS = 500;
/** What was typed there has been got to once Claude Code answers twice, this long apart; each within so long, or it is stuck. */
const TWICE_MS = 100, STUCK_MS = 3000;
/** A scheduled prompt has the terminal from this long before it is typed, until this long after its Enter. */
const SOON_MS = 1000, TAKEN_MS = 300;

/**
 * Signs nobody sees, that show whether what is typed gets to Claude's box: the first; and the second, with the `i` before
 * it that leaves vim's other modes, where a letter is no word. Typed as keys of their numbers they are no draft to who
 * follows the keys: atelierd types a scheduled prompt only where none is.
 */
export const SIGNS = [{ sign: '\u200b', keys: '\u001b[8203u' }, { sign: '\u2060', keys: '\u001b[105u\u001b[8288u' }] as const;
/** What is in the box but for those: they may get there when nobody waits for them any more. */
export const unsigned = (text: string): string => text.replace(/\u200b|i?\u2060/g, '');
/** And one that is a draft to them, gone at once. */
const MARK = '\u200b\u007f';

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
  /** Something urgent waits for it: what is `patient` is to end. */
  cut = false;
  /** Whether nobody else types there and its bridge answers. What is urgent goes on without: only its keys do, and what is in the box is left alone. */
  alone = true;
  /** What a person had typed in the box, as long as it is out of it. */
  aside = '';
  /** Whether the session may be in a mode nobody chose: what waited is asked then, even what that one would allow. */
  midway = false;
  #since = Infinity;

  /** `session`: the one it was taken for. */
  constructor(private readonly d: HandDeps, readonly id: string, private readonly session: string | null) {}

  /** The chat has it from now on. */
  begins(alone: boolean): void {
    this.alone = alone;
    this.#since = Date.now();
  }
  /** Whether a window typed there since: what is in the box may be a person's too. */
  get mixed(): boolean { return this.d.typed(this.id) >= this.#since; }
  /** Why nothing more is to be put in the box: something urgent waits for the terminal, or a person types there too. */
  over(): 'busy' | 'changed' | null { return this.cut ? 'busy' : this.mixed ? 'changed' : null; }
  /** Once what a window typed there is in the box. */
  async still(): Promise<void> {
    for (const end = Date.now() + STILL_MS; Date.now() < end;) {
      const ago = Date.now() - this.d.typed(this.id);
      if (ago >= THERE_MS) return;
      await pause(THERE_MS - ago);
    }
  }

  /** Once Claude Code has got to all that was typed there, or is seen to be stuck: false. */
  async caughtUp(): Promise<boolean> {
    for (const last of [false, true]) {
      if ((await this.d.orders.ask(this.id, { t: 'read' }, STUCK_MS)).why === 'silent') return false;
      if (!last) await pause(TWICE_MS);
    }
    return true;
  }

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

  /** What is in the box counts as a draft again after an Enter: a scheduled prompt that is due waits for it then. Not with a key on what Claude asks. */
  marks(): void { if (this.shut() !== 'gone' && this.live().status !== 'waiting') this.d.key(this.id, MARK); }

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
    await this.still();
    const box = await this.ask({ t: 'read' }), now = this.shut();
    return !box.ok ? not(this.because(box)) : now ? not(now) : { ok: true, text: unsigned(box.text ?? '') };
  }
}

export class Hand {
  /** What each terminal does last of all that was asked. */
  readonly #last = new Map<string, Promise<void>>();
  /** What goes there by itself, begun or not. */
  readonly #patient = new Set<Held>();
  /** Who has each now. */
  readonly #now = new Map<string, Held>();

  constructor(private readonly d: HandDeps) {}

  /** The draft of a person's that is out of that terminal's box right now, if any: only the chat has it. */
  aside(id: string): string { return this.#now.get(id)?.aside ?? ''; }

  /** `run` has the terminal to itself, after all that was asked before it. */
  with<T>(id: string, run: (h: Held) => Promise<T>, how: How = {}): Promise<T | Not<Shut | 'busy'>> {
    const h = new Held(this.d, id, this.d.session(id));
    if (how.urgent) for (const p of this.#patient) if (p.id === id) p.cut = true;
    if (how.patient) this.#patient.add(h);
    const mine = (this.#last.get(id) ?? Promise.resolve()).then(() => this.#take(h, run, how));
    const over = mine.then(() => {}, () => {}).then(() => { this.#patient.delete(h); if (this.#last.get(id) === over) this.#last.delete(id); });
    this.#last.set(id, over);
    return mine;
  }

  async #take<T>(h: Held, run: (h: Held) => Promise<T>, { patient, urgent }: How): Promise<T | Not<Shut | 'busy'>> {
    let mine = false;
    for (const end = Date.now() + (urgent ? URGENT_MS : LOCK_MS); ; await pause(LOOK_MS)) {
      if (h.cut) return not('busy');
      mine = !(patient && Date.now() - this.d.typed(h.id) < typedRecentlyMs()) && this.d.lock.hold(h.id) === null;
      if (mine || Date.now() >= end) break;
    }
    if (!mine && !urgent) return not('busy');
    h.begins(mine);
    this.#now.set(h.id, h);
    try {
      const cant = await h.hold();
      if (cant && !(urgent && cant.why === 'silent')) return cant;
      if (cant) h.alone = false;
      return await run(h);
    } finally {
      this.#now.delete(h.id);
      this.d.orders.free(h.id, h.midway);
      if (mine) this.d.lock.release(h.id);
    }
  }
}
