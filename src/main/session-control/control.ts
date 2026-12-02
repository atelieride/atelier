// Everything that types into Claude sessions for their senders (the paired phones, the voice), in one place: the
// answers given, the prompts waiting for an idle Claude, the conversations read, the waits sessions are in. A terminal
// takes one typing or answer at a time whoever it comes from: `typing` and `answering` hold it for a run of keys.
import type { ConversationBook } from '../remote/conversations';
import type { WaitBook } from '../remote/rows';
import type { AnswerBook, AnswerTo } from './answers';
import type { ConversationHost, ConversationTiming, Refusal, SessionTerminals } from './host';
import { PromptOutbox, sessionOf, type OutboxTiming, type Sender } from './outbox';
import { IN_TERMINAL, NOT_THROUGH } from './typing';

const codeOf = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : null);
/** An error for the log: its code when it has one (fs errors' messages hold paths), else its message. */
const reasonOf = (e: unknown) => codeOf(e) ?? (e instanceof Error ? e.message : 'error');

/** What holding a terminal for keys needs. */
export interface Typist { host: ConversationHost; terms: Pick<SessionTerminals, 'answerKey'> }

/**
 * Typing into Claude session `id` (an interrupt, a menu closed) while no other typing or answer is on its way into
 * the terminal: `run` reads the screen before each key and types it with `type`. Refused as busy when the terminal is
 * held; else what `run` answers, or, when it throws, the session's refusal if it is gone, else `failed(typed)`
 * (whether a key was typed by then). `what` names the typing in the log.
 */
export async function typing(
  c: Typist, id: string, what: string,
  run: (type: (key: string) => void) => Promise<Refusal | null>, failed: (typed: boolean) => Refusal
): Promise<Refusal | null> {
  const busy = c.host.answers.hold(id);
  if (busy) return { code: 'busy', message: busy };
  let typed = false;
  const type = (key: string) => { typed = true; c.terms.answerKey(id, key); };
  try {
    return await run(type);
  } catch (e) {
    c.host.log(`conversations: ${what} in terminal ${id} stopped (${reasonOf(e)})`);
    const t = sessionOf(c.host, id);
    return 'code' in t ? t : failed(typed);
  } finally {
    // The hold this typing was granted: one refused by the hold never gets here.
    c.host.answers.release(id);
  }
}

/**
 * Answering the wait `to` of terminal `id` (an option chosen in its dialog) while no other typing or answer is on its
 * way into the terminal and that wait (or that page of it) isn't answered: `run` types the keys with `type`. Refused
 * as busy with the reason when it can't begin; else what `run` answers, or, when it throws, a refusal by whether a
 * key was typed. Once a key was typed the answer counts as given, whatever came of it.
 */
export async function answering(
  c: Typist, id: string, to: AnswerTo, run: (type: (key: string) => void) => Promise<Refusal | null>
): Promise<Refusal | null> {
  const busy = c.host.answers.begin(id, to);
  if (busy) return { code: 'busy', message: busy };
  let typed = false;
  const type = (key: string) => { typed = true; c.terms.answerKey(id, key); };
  try {
    return await run(type);
  } catch (e) {
    c.host.log(`conversations: a choice in terminal ${id} stopped (${reasonOf(e)})`);
    return typed ? { code: 'failed', message: NOT_THROUGH } : { code: 'invalid', message: IN_TERMINAL };
  } finally {
    c.host.answers.end(id, to, typed);
  }
}

/** What the session control is made of. */
export interface SessionControlDeps {
  host: ConversationHost;
  terms: SessionTerminals;
  timing: ConversationTiming;
  book: ConversationBook;
  outbox: OutboxTiming;
  /** Whether `sender` may still type: a phone paired with iPhone access on; the voice always. */
  allowed(sender: Sender): boolean;
  /** How many prompts wait for a session changed. */
  changed(): void;
}

export class SessionControl {
  readonly answers: AnswerBook;
  readonly outbox: PromptOutbox;
  readonly book: ConversationBook;
  readonly asks: WaitBook;
  readonly host: ConversationHost;
  readonly timing: ConversationTiming;
  readonly terms: SessionTerminals;

  constructor(d: SessionControlDeps) {
    this.host = d.host;
    this.terms = d.terms;
    this.timing = d.timing;
    this.book = d.book;
    this.answers = d.host.answers;
    this.asks = d.host.asks;
    this.outbox = new PromptOutbox({ host: d.host, terms: d.terms, timing: d.timing, outbox: d.outbox, allowed: d.allowed, changed: d.changed });
  }

  /** See `typing`. */
  typing(id: string, what: string, run: (type: (key: string) => void) => Promise<Refusal | null>, failed: (typed: boolean) => Refusal): Promise<Refusal | null> {
    return typing(this, id, what, run, failed);
  }

  /** See `answering`. */
  answering(id: string, to: AnswerTo, run: (type: (key: string) => void) => Promise<Refusal | null>): Promise<Refusal | null> {
    return answering(this, id, to, run);
  }
}
