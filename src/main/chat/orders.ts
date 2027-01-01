// What Atelier asks of a session's bridge (plugin/register.js): each order has a number, and the answer with that number is
// its own. One that doesn't come is an answer too: nobody waits for ever, and nobody has to catch anything.
import type { Did, FromBridge, Hello, Order, ToBridge } from '@shared/chat/bridge';

/** `why`: the bridge's (`Did`); 'silent': it didn't say in time; 'gone': it isn't there, or is one that only tells. */
export type Answer = Omit<Did, 't' | 'n'>;

const ANSWER_MS = 1000;
/** The bridge's messages have no larger number. */
const NUMBERS = 1_000_000;
const GONE: Answer = { ok: false, why: 'gone' };

export class Orders {
  #n = 0;
  /** By terminal, for those whose bridge takes orders: who waits for which answer. */
  readonly #asked = new Map<string, Map<number, (a: Answer) => void>>();
  readonly #ears = new Map<string, Set<(m: FromBridge) => void>>();
  /** Those in Code Mode. */
  readonly #code = new Set<string>();

  constructor(private readonly say: (terminalId: string, m: ToBridge) => boolean) {}

  /** A terminal's bridge is there, or isn't any more. */
  bridge(id: string, hello: Hello | null): void {
    const asked = this.#asked.get(id);
    this.#asked.delete(id);
    for (const answered of [...asked?.values() ?? []]) answered(GONE);
    if (hello?.can.includes('write')) this.#asked.set(id, new Map());
    if (hello?.code) this.#code.add(id); else this.#code.delete(id);
  }

  /** Whether it takes orders: the copy of an older Atelier may only tell. */
  takes(id: string): boolean { return this.#asked.has(id); }

  /** Whether what its Claude calls may come from code it writes. */
  inCode(id: string): boolean { return this.#code.has(id); }

  ask(id: string, order: Order, ms = ANSWER_MS): Promise<Answer> {
    const asked = this.#asked.get(id);
    if (!asked) return Promise.resolve(GONE);
    return new Promise((resolve) => {
      const n = this.#n = (this.#n + 1) % NUMBERS;
      const answered = (a: Answer) => { clearTimeout(late); asked.delete(n); resolve(a); };
      const late = setTimeout(() => answered({ ok: false, why: 'silent' }), ms);
      asked.set(n, answered);
      if (!this.say(id, { ...order, n })) answered(GONE);
    });
  }

  /** The checks held go on; `late`: as if they had been held for too long. */
  free(id: string, late = false): void { if (this.takes(id)) this.say(id, { t: 'free', ...(late && { late }) }); }

  /** What a terminal's bridge said. */
  said(id: string, messages: readonly FromBridge[]): void {
    for (const m of messages) {
      if (m.t === 'did') { const { t: _, n, ...answer } = m; this.#asked.get(id)?.get(n)?.(answer); }
      for (const ear of this.#ears.get(id) ?? []) ear(m);
    }
  }

  /** `ear` hears all that a terminal's bridge says, until the function given back is called. */
  listen(id: string, ear: (m: FromBridge) => void): () => void {
    const ears = this.#ears.get(id) ?? new Set();
    this.#ears.set(id, ears.add(ear));
    return () => { ears.delete(ear); if (ears.size === 0 && this.#ears.get(id) === ears) this.#ears.delete(id); };
  }
}
