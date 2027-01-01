// Which Claude sessions sleep, and what wakes them (shared/sleep.ts says what a sleeping one is; atelierd ends and
// starts their processes). A session goes by itself once nobody has written to it, looked at it or typed in it for as
// long as the setting says. Whatever types into a sleeping one wakes it: the text is kept here until its Claude is back
// and shows its prompt (typed-ahead.ts), and when it never comes back it is given to whoever typed it.
import type { TerminalInfo } from '@shared/protocol';
import { canSleepUnasked, keptWhileWaking, sleepRefusal, splitEnter, typedText, unsentDraft, wakingInput } from '@shared/sleep';

/** After atelierd connects, the windows open their tabs again first: nothing sleeps by itself before. */
const SETTLE_MS = 5 * 60_000;
/** A woken session's Claude is back within this long (atelierd gives up on it at 30 s), or nobody waits any more; but for one that waits for an answer first. */
const READY_MS = 45_000;
/** What is typed this soon after a wake came to nothing was meant for that one: kept with the rest, no new wake. */
const STILL_TYPING_MS = 3000;
/** Who typed this little ago is in the middle of something: a question that comes up just then isn't what they answer. */
const MID_WORD_MS = 1000;

export interface SleepHubDeps {
  /** atelierd can do it (capability 'sleep'). */
  available(): boolean;
  list(): readonly TerminalInfo[];
  /** Settings › Sleep idle sessions, in hours (0: never by itself). */
  hours(): number;
  /** The terminals on the screen of a window or of a phone. */
  shown(): ReadonlySet<string>;
  /** When someone last typed in a terminal (ms), 0 for never. */
  lastTyped(id: string): number;
  /** Something of the session's still runs besides Claude: background work, a server listening. */
  working(t: TerminalInfo): boolean;
  /** A prompt is scheduled for it. */
  scheduled(id: string): boolean;
  /** The terminals whose scheduled prompt goes in a moment, and since when it is that close. */
  due(now: number): readonly { id: string; since: number }[];
  /** atelierd's requests; sleep fails with a SleepRefusal word. */
  sleep(id: string): Promise<void>;
  wake(id: string): Promise<void>;
  /** Input for a terminal, straight to atelierd. */
  write(id: string, data: string): void;
  /**
   * Types `typed` into the prompt of a Claude just back, taking out of it what went; `asks` says when a dialog there
   * comes and goes.
   */
  type(id: string, typed: string[], asks: (on: boolean) => void): Promise<void>;
  /** A wake came to nothing, or what was typed for it never got into the prompt. */
  failed(id: string, f: WakeFailure): void;
}

export interface WakeFailure {
  /** Why, in atelierd's words; 'not-typed': it is awake, only the text didn't go; null: its screen says it. */
  reason: string | null;
  /** What was typed meanwhile, "" for nothing. */
  text: string;
}

interface Waiter { resolve(): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }
/** A session on its way back. */
interface Waking {
  /** atelierd's answer to the request. */
  request: Promise<void>;
  /** atelierd has it: its lists speak of this wake from then on. */
  asked: boolean;
  /** Typed meanwhile, in order, for its prompt. */
  held: string[];
  /** When something was last typed for it. */
  typedAt: number;
  /** Its Claude is back, and what was held is on its way into the prompt. */
  typing: boolean;
  /** A dialog is there first: what is typed answers it. */
  asks: boolean;
}

export class SleepHub {
  private connectedAt = Infinity;
  /** When each terminal was last seen on a screen. */
  private readonly seenAt = new Map<string, number>();
  private readonly wakes = new Map<string, Waking>();
  private readonly waiters = new Map<string, Waiter[]>();
  /** The last wake that came to nothing, and what was typed for it: the next one's prompt gets it. */
  private readonly failures = new Map<string, { at: number; held: string[] }>();
  /** Asked to sleep, atelierd's answer still to come: what is typed meanwhile. */
  private readonly falling = new Map<string, string[]>();
  /** Asleep by atelierd's answer, before its list says so. */
  private readonly slept = new Set<string>();
  /** What to wake once atelierd is back from a restart asked in Atelier: its lists before it goes don't count. */
  private after: { ids: string[]; gone: boolean } | null = null;

  constructor(private readonly o: SleepHubDeps, private readonly t: { settleMs?: number } = {}) {}

  connected(now: number): void { this.connectedAt = now; }

  disconnected(): void {
    this.connectedAt = Infinity;
    this.slept.clear();
    for (const [id, w] of [...this.wakes]) this.lost(id, w, 'atelierd is gone');
    if (this.after) this.after.gone = true;
    for (const id of [...this.waiters.keys()]) this.settle(id, new Error('atelierd is gone'));
  }

  /** A restart of atelierd asked in Atelier: the sessions awake on a screen now are woken when it is back. */
  restarting(): void {
    const shown = this.o.shown();
    this.after = { ids: this.o.list().filter((t) => t.session && !t.asleep && shown.has(t.id)).map((t) => t.id), gone: false };
  }

  /** atelierd sent its list. */
  listed(): void {
    const byId = new Map(this.o.list().map((t) => [t.id, t]));
    this.slept.clear();
    for (const map of [this.seenAt, this.failures]) for (const id of [...map.keys()]) if (!byId.has(id)) map.delete(id);
    for (const [id, w] of [...this.wakes]) if (w.asked && !w.typing) this.follow(id, w, byId.get(id));
    for (const id of [...this.waiters.keys()]) {
      const t = byId.get(id);
      if (this.wakes.get(id)?.typing === false || t?.asleep?.waking) continue;
      this.settle(id, t?.asleep ? new Error('asleep') : t?.session ? null : new Error('not-claude'));
    }
    const after = this.after;
    if (!after?.gone) return;
    this.after = null;
    for (const id of after.ids) if (byId.get(id)?.asleep) void this.wake(id).catch(() => {});
  }

  /** Where a wake stands, by atelierd's list. */
  private follow(id: string, w: Waking, t: TerminalInfo | undefined): void {
    if (t?.asleep?.waking) return;
    if (!t) { this.wakes.delete(id); return; }
    if (t.asleep || !t.session) { this.lost(id, w, null); return; }
    this.seenAt.set(id, Date.now());
    if (w.held.length === 0) this.wakes.delete(id); else void this.typeHeld(id, w);
  }

  private async typeHeld(id: string, w: Waking): Promise<void> {
    w.typing = true;
    await this.o.type(id, w.held, (on) => { w.asks = on; });
    if (this.wakes.get(id) !== w) return;
    this.wakes.delete(id);
    const text = typedText(w.held);
    if (text && this.find(id)) this.o.failed(id, { reason: 'not-typed', text });
  }

  /** A wake that came to nothing: whoever waits or typed is told, and the text waits for the next one. */
  private lost(id: string, w: Waking, reason: string | null): void {
    if (this.wakes.get(id) !== w) return;
    this.wakes.delete(id);
    this.failures.set(id, { at: Date.now(), held: unsentDraft(w.held) });
    this.settle(id, new Error(reason ?? 'Claude did not come back'));
    if (this.find(id)) this.o.failed(id, { reason, text: typedText(unsentDraft(w.held)) });
  }

  /** The terminals on a screen changed, or are about to: the ones on it now were seen now. */
  seen(now: number): void {
    for (const id of this.o.shown()) this.seenAt.set(id, now);
  }

  /** Each minute: the sessions quiet for long enough sleep, the ones a scheduled prompt is about to need wake. */
  async tick(now: number): Promise<void> {
    if (!this.o.available()) return;
    const shown = this.o.shown();
    this.seen(now);
    // One try for each prompt: a session that didn't come back for it isn't started again every minute.
    for (const { id, since } of this.o.due(now)) if ((this.failures.get(id)?.at ?? -Infinity) < since) void this.wake(id).catch(() => {});
    const hours = this.o.hours();
    if (hours <= 0 || now - this.connectedAt < (this.t.settleMs ?? SETTLE_MS)) return;
    for (const t of this.o.list()) {
      if (this.refusal(t)) continue;
      // A conversation just resumed counts from its start here, however old its last message.
      const lastSeenAt = Math.max(this.seenAt.get(t.id) ?? 0, this.o.lastTyped(t.id), t.createdAt);
      // Refused by atelierd (text left in its prompt): asked again next time.
      if (canSleepUnasked(t.session!, { lastSeenAt, shown: shown.has(t.id), now }, hours)) await this.fall(t.id).catch(() => {});
    }
  }

  /** Asked by hand: now, on screen or not. Fails with a SleepRefusal word. */
  async sleep(id: string): Promise<void> {
    const t = this.find(id);
    const why = t ? this.refusal(t) : 'not-claude';
    if (why) throw new Error(why);
    await this.fall(id);
  }

  /** atelierd's request. What is typed before its answer would be lost there: it wakes the session, or goes on as typed. */
  private async fall(id: string): Promise<void> {
    const typed: string[] = [];
    this.falling.set(id, typed);
    try {
      await this.o.sleep(id);
    } catch (e) {
      this.falling.delete(id);
      for (const data of typed) this.o.write(id, data);
      throw e;
    }
    this.falling.delete(id);
    this.slept.add(id);
    for (const data of typed) this.input(id, data);
  }

  /** Every session of the project that can sleep and is on no screen, however recent: how many went. */
  async sleepIdle(projectRoot: string): Promise<number> {
    const shown = this.o.shown();
    let n = 0;
    for (const t of this.o.list()) {
      if (t.projectRoot !== projectRoot || shown.has(t.id) || this.refusal(t)) continue;
      if (await this.fall(t.id).then(() => true, () => false)) n++;
    }
    return n;
  }

  /** Wakes a sleeping session: resolves once atelierd started it (at once when it is awake). A failure is told by `failed` too. */
  wake(id: string): Promise<void> {
    const was = this.wakes.get(id);
    if (was) return was.request;
    const a = this.find(id)?.asleep;
    if (a ? a.waking : !this.slept.has(id)) return Promise.resolve();
    const w = this.waking(id);
    w.request = this.o.wake(id).then(() => { w.asked = true; }, (e: unknown) => {
      this.lost(id, w, e instanceof Error ? e.message : String(e));
      throw e;
    });
    return w.request;
  }

  private waking(id: string, asked = false): Waking {
    const w: Waking = { request: Promise.resolve(), asked, held: this.failures.get(id)?.held ?? [], typedAt: -Infinity, typing: false, asks: false };
    this.failures.delete(id);
    this.wakes.set(id, w);
    return w;
  }

  /** Wakes it if it sleeps, and resolves once its Claude is back. */
  async ready(id: string): Promise<void> {
    if (!this.find(id)?.asleep && !this.slept.has(id)) return;
    const back = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.find(id)?.asleep?.asking) timer.refresh(); else reject(new Error('Claude did not come back'));
      }, READY_MS);
      this.waiters.set(id, [...(this.waiters.get(id) ?? []), { resolve, reject, timer }]);
    });
    // A refusal reaches `back` too.
    this.wake(id).catch(() => {});
    await back;
  }

  /** Input for a terminal: true when it was for a session asleep or on its way back, and is dealt with here. */
  input(id: string, data: string): boolean {
    const falling = this.falling.get(id);
    if (falling) { falling.push(data); return true; }
    const a = this.find(id)?.asleep;
    let w = this.wakes.get(id);
    if (!w && !a && !this.slept.has(id)) return false;
    // Something asks first there, its Claude or its shell: the keys are for it.
    if ((w?.asks || a?.asking) && !(w && Date.now() - w.typedAt < MID_WORD_MS)) return false;
    // Not one atelierd can wake now: typed there it would go nowhere either.
    if (!this.o.available()) return true;
    // Atelier started while it was waking.
    if (!w && a?.waking) w = this.waking(id, true);
    if (w) {
      for (const d of splitEnter(w.held, data)) if (keptWhileWaking(d, w.held.length > 0)) { w.held.push(d); w.typedAt = Date.now(); }
      return true;
    }
    const kind = wakingInput(data);
    const failure = this.failures.get(id);
    if (kind === 'text' && failure && Date.now() - failure.at < STILL_TYPING_MS) {
      failure.held.push(...unsentDraft(splitEnter(failure.held, data)));
      this.o.failed(id, { reason: null, text: typedText(failure.held) });
      return true;
    }
    if (kind === 'none') return true;
    void this.wake(id).catch(() => {});
    if (kind === 'text') { const now = this.wakes.get(id)!; now.held.push(...splitEnter(now.held, data)); now.typedAt = Date.now(); }
    return true;
  }

  private find(id: string): TerminalInfo | undefined { return this.o.list().find((t) => t.id === id); }

  /** Why it can't sleep, as far as the app knows; atelierd knows of text left in its prompt. */
  private refusal(t: TerminalInfo) {
    if (t.asleep || this.slept.has(t.id)) return 'asleep';
    // What was typed to wake it is still on its way into its prompt.
    if (this.wakes.has(t.id)) return 'draft';
    return sleepRefusal(t.session, { draft: false, scheduled: this.o.scheduled(t.id) }) ?? (this.o.working(t) ? 'background' : null);
  }

  private settle(id: string, error: Error | null): void {
    const list = this.waiters.get(id);
    if (!list) return;
    this.waiters.delete(id);
    for (const w of list) { clearTimeout(w.timer); if (error) w.reject(error); else w.resolve(); }
  }
}
