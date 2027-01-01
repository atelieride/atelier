// What each session's bridge told so far, kept whether or not a window looks at its conversation: one that comes in the
// middle of an answer has it from its beginning. And what only Claude Code's screen says: why the API doesn't answer, and
// when it is asked again.
import type { FromBridge } from '@shared/chat/bridge';
import { NOT_LIVE, reduceLive, type BridgeState, type LiveEvent, type LiveState } from '@shared/chat/live';
import { Telling } from './telling';
import { apiWait } from './waits';

export interface LivesDeps {
  /** Why a terminal's session has no bridge there. */
  without(terminalId: string): Exclude<BridgeState, 'on'>;
  /** What its screen shows, row by row. */
  screen(terminalId: string): Promise<readonly string[]>;
  told(terminalId: string, events: LiveEvent[]): void;
}

interface Live { telling: Telling; state: LiveState }

/** Claude Code draws its wait a moment after it says that there is one: when to look, each time after the last. */
const LOOKS = [150, 400, 1000];

export class Lives {
  readonly #all = new Map<string, Live>();

  constructor(private readonly d: LivesDeps) {}

  of(id: string): LiveState { return this.#all.get(id)?.state ?? { ...NOT_LIVE, bridge: this.d.without(id) }; }

  /** The bridge isn't there any more. When it comes back it says how things stand. */
  gone(id: string): void { this.#hear(id, this.#live(id), [{ at: Date.now(), t: 'gone', why: this.d.without(id) }]); }

  said(id: string, messages: readonly FromBridge[]): void {
    const live = this.#live(id), at = Date.now();
    this.#hear(id, live, messages.flatMap((m) => live.telling.push(m, at)));
    if (messages.some((m) => m.t === 'retry')) this.#look(id, live, 0);
  }

  /** These are the terminals there are. Whose Claude was started again some other way may go without for another reason. */
  terminals(ids: ReadonlySet<string>): void {
    for (const [id, live] of this.#all) {
      if (!ids.has(id)) { this.#all.delete(id); continue; }
      const why = live.state.bridge === 'on' ? null : this.d.without(id);
      if (why !== null && why !== live.state.bridge) this.#hear(id, live, [{ at: Date.now(), t: 'gone', why }]);
    }
  }

  /** Its terminal has another conversation: only what is being written now can be of it. */
  another(id: string): void {
    const live = this.#all.get(id), step = live?.state.step ?? null;
    if (live) live.state = { ...live.state, blocks: live.state.blocks.filter((b) => b.step === step) };
  }

  /** To be told when its reason changes too. */
  watch(id: string): void { this.#live(id); }

  clear(): void { this.#all.clear(); }

  #live(id: string): Live {
    let live = this.#all.get(id);
    if (!live) this.#all.set(id, live = { telling: new Telling(), state: this.of(id) });
    return live;
  }

  #hear(id: string, live: Live, events: LiveEvent[]): void {
    if (events.length === 0) return;
    live.state = events.reduce(reduceLive, live.state);
    this.d.told(id, events);
  }

  #look(id: string, live: Live, nth: number): void {
    const { retry } = live.state, after = LOOKS[nth];
    if (retry === null || after === undefined) return;
    const over = () => live.state.retry !== retry || this.#all.get(id) !== live;
    setTimeout(async () => {
      if (over()) return;
      const wait = await this.d.screen(id).then(apiWait, () => null), at = Date.now();
      if (over()) return;
      if (wait?.n === retry.n) this.#hear(id, live, [{ at, t: 'wait', n: wait.n, of: wait.of, until: at + wait.ms, why: wait.why }]); else this.#look(id, live, nth + 1);
    }, after).unref?.();
  }
}

/** The same told in fewer events: what was said more than once in a row of one thing, once. */
export function gathered(events: readonly LiveEvent[]): LiveEvent[] {
  const all: LiveEvent[] = [];
  for (const e of events) {
    const last = all.at(-1), before = e.t === 'call' ? all.findLastIndex((x) => x.t !== 'part' || x.i !== e.i) : -1, call = all[before];
    if (e.t === 'text' && last?.t === 'text' && last.i === e.i) all[all.length - 1] = { ...last, s: last.s + e.s };
    else if (e.t === 'part' && last?.t === 'part' && last.i === e.i && last.field === e.field) all[all.length - 1] = { ...last, s: last.s + e.s };
    else if (e.t === 'call' && call?.t === 'call' && call.id === e.id) all[before] = { ...e, at: call.at };
    else all.push(e);
  }
  return all;
}
