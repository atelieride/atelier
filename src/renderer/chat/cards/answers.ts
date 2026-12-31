// What the person does in the cards of what Claude asks: the words written there, what is picked, and the answer on its way
// to it. Kept outside React: showing the terminal, or another session, loses none of it, and nothing goes twice.
import type { ChatApi, ChosenMode } from '@shared/api';
import type { Answer, AnsweredIn, Ask, Replied, Unwaited } from '@shared/chat/asks';
import { Each } from '../each';
import { alike } from '../feed';
import { acted } from '../peek';
import { NOT_PICKED, type Picked } from './picks';

/** Why an answer did nothing. 'lost': main didn't take it, nor say. */
export type Not = Extract<Replied, { ok: false }> | 'lost';

/** What was done in a request's card so far. */
export interface Own {
  /** As it was then. */
  readonly ask: Ask;
  /** There is room for words, and what is written in it. */
  readonly open: boolean;
  readonly words: string;
  /** Of its questions: the page that is open, and what is picked on each. */
  readonly page: number;
  readonly picks: readonly Picked[];
  /** Its answer is on its way, or was taken. */
  readonly is: 'going' | 'in' | null;
  /** The words that went with it. */
  readonly went: string | null;
  /** The last one did nothing. */
  readonly not: Not | null;
  /** The request is gone: where it was answered, if that is known. */
  readonly in: AnsweredIn | null;
}
/** The wait for a limit's reset, turned off here. `since`: when that limit stopped Claude. `not`: why it is still on. */
export interface Off { readonly since: number; readonly is: 'going' | 'off' | null; readonly not: Extract<Unwaited, { ok: false }>['why'] | 'lost' | null }

export const NOTHING: Omit<Own, 'ask'> = { open: false, words: '', page: 0, picks: [], is: null, went: null, not: null, in: null };

export const pickOf = ({ picks }: Own, page: number): Picked => picks[page] ?? NOT_PICKED;

/** An answer that was taken, and the request is there all the same: after this long it can be answered again. */
const TAKEN_MS = 5000;

/** What was done in this one's card. It may say something else by now: what was written is still there, what came of an answer to it is not. */
export function ownOf(all: readonly Own[] | undefined, ask: Ask): Own {
  const its = all?.find((o) => o.ask.n === ask.n);
  if (!its) return { ask, ...NOTHING };
  if (alike(its.ask, ask)) return its;
  return { ...its, ask, page: 0, picks: its.picks.map((p) => (p.words.trim() ? { at: [], words: p.words, meant: true } : NOT_PICKED)), is: its.is === 'going' ? 'going' : null, not: null };
}

/** With all that is written in it in one place. */
const gathered = (o: Own): Own => (o.picks.length === 0 ? o : { ...o, words: [o.words, ...o.picks.map((p) => p.words)].filter((w) => w.trim() !== '').join('\n'), picks: [] });

/** A denial of it takes no words: those written for one before that was known went with no answer. */
const takesNone = (a: Ask): boolean => a.k === 'permission' && a.wordless === true;

/** Of the requests that are gone, what the person hears of: words that went nowhere, an answer that came second. */
export function leftOf(all: readonly Own[] | undefined, asks: readonly Ask[], was: { n: number; in: AnsweredIn } | null): Own[] {
  return (all ?? []).filter((o) => !asks.some((a) => a.n === o.ask.n)).map(gathered).flatMap((o) => {
    const its = was?.n === o.ask.n ? was.in : o.in, second = o.not !== null && o.not !== 'lost' && o.not.why === 'gone';
    return second || (o.words.trim() !== '' && (takesNone(o.ask) ? o.is !== 'going' : o.is === null && its !== 'chat' && o.words !== o.went)) ? [its === o.in ? o : { ...o, in: its }] : [];
  });
}

export class Answers {
  /** By terminal. */
  readonly all = new Each<readonly Own[]>();
  /** The mode a plan was just approved into, and when. */
  readonly modes = new Each<{ readonly to: ChosenMode; readonly at: number }>();

  readonly limits = new Each<Off>();

  /** `acted`: something was done in that session's chat that may open a panel of Claude Code's. */
  constructor(private readonly api: () => Pick<ChatApi, 'answer' | 'unwait'>, private readonly acted: (id: string) => void) {}

  set(id: string, ask: Ask, to: Partial<Omit<Own, 'ask' | 'is' | 'went' | 'not' | 'in'>>): void { this.put(id, { ...ownOf(this.all.get(id), ask), ...to }); }

  /** What is picked on one of its pages is this. */
  pick(id: string, ask: Ask, page: number, p: Picked): void {
    const { picks } = ownOf(this.all.get(id), ask);
    this.set(id, ask, { picks: Array.from({ length: Math.max(picks.length, page + 1) }, (_, n) => (n === page ? p : picks[n] ?? NOT_PICKED)) });
  }

  /** That request is answered, if it wasn't yet. */
  async give(id: string, ask: Ask, answer: Answer): Promise<void> {
    const own = ownOf(this.all.get(id), ask);
    if (own.is !== null) return;
    this.put(id, { ...own, is: 'going', not: null });
    const went = gathered(own).words || null;
    const came = await this.api().answer(id, ask.n, answer).catch(() => null);
    this.change(id, ask.n, (o) => (came?.ok ? { ...o, is: 'in', went } : { ...o, is: null, not: came ?? 'lost' }));
    if (!came?.ok) return;
    this.acted(id);
    if (answer.a === 'plan') this.modes.set(id, { to: answer.then, at: Date.now() });
    setTimeout(() => this.change(id, ask.n, (o) => (o.is === 'in' ? { ...o, is: null } : o)), TAKEN_MS);
  }

  /** Claude doesn't go on by itself when the limit that stopped it then resets. */
  async waitNot(id: string, since: number): Promise<void> {
    const was = this.limits.get(id);
    if (was?.since === since && was.is !== null) return;
    this.limits.set(id, { since, is: 'going', not: null });
    const came = await this.api().unwait(id).catch(() => null);
    if (this.limits.get(id)?.since === since) this.limits.set(id, { since, is: came?.ok ? 'off' : null, not: came?.ok ? null : came?.why ?? 'lost' });
  }

  /** These are open now: of the others only what the person hears of is kept, and where they were answered. */
  settle(id: string, asks: readonly Ask[], was: { n: number; in: AnsweredIn } | null): void {
    const all = this.all.get(id);
    if (!all) return;
    const now = all.flatMap((o) => {
      if (asks.some((a) => a.n === o.ask.n)) return [o];
      const its = was?.n === o.ask.n && was.in !== o.in ? { ...o, in: was.in } : o;
      return its.is === 'going' ? [its] : leftOf([its], [], null);
    });
    if (now.length < all.length || now.some((o, i) => o !== all[i])) this.keep(id, now);
  }

  /** The person is done with it. */
  drop(id: string, n: number): void { this.keep(id, (this.all.get(id) ?? []).filter((o) => o.ask.n !== n)); }

  private put(id: string, own: Own): void {
    const all = this.all.get(id) ?? [], known = all.some((o) => o.ask.n === own.ask.n);
    this.keep(id, known ? all.map((o) => (o.ask.n === own.ask.n ? own : o)) : [...all, own]);
  }
  private change(id: string, n: number, to: (o: Own) => Own): void {
    const o = this.all.get(id)?.find((x) => x.ask.n === n), next = o && to(o);
    if (next && next !== o) this.put(id, next);
  }
  private keep(id: string, all: readonly Own[]): void { this.all.set(id, all.length > 0 ? all : undefined); }
}

export const answers = new Answers(() => window.atelier.chat, acted);
