// The prompts typed into Claude sessions by their senders (every paired phone, and the voice; the chat's wait in a list of
// its own, main/chat/pending.ts), with no terminal attached (the terminal keeps the computer's size). A prompt goes at once into Claude's empty prompt while Claude
// waits for one. While Claude works it waits here instead, after the ones that came before it, and what waits for a
// session goes as one prompt (the texts a blank line apart, as Claude Code sends what waits in its own queue; a slash
// or shell command alone) as soon as a fresh read of the screen shows Claude idle. A plain Enter goes only into an
// idle Claude, never into a turn: a permission request can be drawn at any moment of a turn, and one drawn between the
// last read and the Enter would take that Enter as its "Yes", for a call nobody saw. The voice's message may instead
// be pasted while Claude works, when atelierd can guard the Enter (it refuses while a tool call or a dialog may be on
// screen): the text then sits typed in the prompt, heads its session's queue, and goes by the guarded Enter while the
// hooks say Claude runs, by a checked plain Enter once they say idle, and never if the prompt no longer holds exactly
// its text. A prompt waits on while the phone that sent it is away; it is dropped once its sender may type no more (a
// phone unpaired, iPhone access turned off), the terminal holds another Claude session than the one it was sent to
// (`/clear`, a resume), or text typed on the computer has kept it out for staleMs. A prompt with images (their files'
// paths, kept by images.ts) pastes each path alone first, each once Claude Code shows the one before as its
// `[Image #N]`, then its text after a space; it always goes alone. A sleeping session is woken for the prompt, which
// waits here until its Claude is back; one that doesn't wake is tried again with the next prompt, or once it is awake.
import { commandOf, folds, undirected } from '@shared/chat/text';
import type { TerminalInfo } from '@shared/protocol';
import { promptPaste } from '@shared/scheduled-prompts';
import { waitKind } from '@shared/session-view';
import { isClaudeProcess } from '@shared/shells';
import { claudeWorking, promptHolds, promptState, readDialog } from '../remote/dialog';
import type { PhoneImage } from '../remote/images';
import { MAX_SAY_BYTES } from '../remote/messages';
import type { ScreenView } from '../remote/prompt';
import { waitOf } from '../remote/rows';
import {
  ANSWER_FIRST, GONE, NOT_CLAUDE, NOT_REACHED, NO_PROMPT, TYPED, typedRecentlyMs, reasonOf,
  type ConversationHost, type ConversationTiming, type Refusal, type SessionTerminals
} from './host';
/** An image's path pasted that never showed as its marker (Claude Code couldn't read it, or took too long). */
export const IMAGE_NOT_REACHED: Refusal = { code: 'failed', message: 'The image didn\'t reach Claude\'s prompt.' };
const MEANWHILE: Refusal = { code: 'busy', message: 'Claude asked something meanwhile. Check the terminal.' };
/**
 * A turn Claude started by itself while a prompt was being typed (a background task's notice, a scheduled prompt):
 * nothing more goes, what went stays in the prompt.
 */
const STARTED: Refusal = { code: 'busy', message: 'Claude started working meanwhile. Check the terminal.' };
/** Claude working on screen: the prompt waits for the turn's end. Never sent to a phone. */
export const WORKING: Refusal = { code: 'busy', message: 'Claude is working.' };
/** A text typed on the computer, or no prompt on screen: the computer keeps the prompt out. */
const HELD = new Set([TYPED, NO_PROMPT]);
const FULL: Refusal = { code: 'busy', message: 'Too much is waiting for Claude already. Send it once Claude is done.' };
/** Images waiting for one session at most, in all its prompts: each holds the terminal for its paste. */
export const MAX_WAITING_IMAGES = 10;
/** Between two prompts that go together. */
const SEPARATOR = '\n\n';
/** Control characters but newline and tab: a prompt types none of them. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
/** A control-U: Claude Code's key for clearing its prompt, whether Claude works or not. */
const CLEAR_PROMPT = '\x15';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const bytes = (s: string) => Buffer.byteLength(s, 'utf8');

/** Terminal `id` when the state lists it as a Claude session; else why not. */
export function sessionOf(host: ConversationHost, id: string): TerminalInfo | Refusal {
  const t = host.listed(id) ? host.terminal(id) : undefined;
  if (!t) return { code: 'not-found', message: GONE };
  if (!host.claude(id)) return { code: 'invalid', message: NOT_CLAUDE };
  return t;
}

/**
 * Whether a phone answered the wait session `t` is in, when one answer ends it: a permission (by its row or in its
 * dialog) or a plan approval. After "Yes" no hook comes until the tool has run, so the session waits under the same
 * ask all that time while Claude works: with no dialog on screen, that wait is over. Never a question: its next page
 * keeps the ask, and a frame with no dialog between pages would hide that page. One answered on the computer can't
 * be told from one still to answer.
 */
export function answered(host: ConversationHost, t: TerminalInfo): boolean {
  const wait = waitOf(t.session);
  if (wait !== 'permission' && wait !== 'plan') return false;
  const ask = host.asks.keyOf(t);
  return ask !== null && host.answers.isAnswered(t.id, ask);
}

/** Session `t` waits for an answer no phone gave (a dialog still on screen is checked apart). */
export function waits(host: ConversationHost, t: TerminalInfo): boolean {
  return waitKind(t.session) !== null && !answered(host, t);
}

/**
 * Which Enter may submit what is typed in session `t`'s prompt, by what its hooks say Claude does (text in the prompt
 * hides the screen's "esc to interrupt"): 'plain' only while they say Claude waits for a prompt (idle, done, error);
 * 'guarded' (atelierd's Enter, refused while a tool call or a dialog may be on screen) while a turn runs, which
 * includes a permission or plan request one of ours answered with an answer that lets the turn go on (after a Yes no
 * hook comes until the tool has run, so the hooks keep waiting under that request while Claude works). A request
 * answered with a plain No stopped Claude at its prompt: 'plain'. Anything else (a wait nobody answered, no state):
 * 'wait'.
 */
export function enterBy(host: ConversationHost, t: TerminalInfo): 'plain' | 'guarded' | 'wait' {
  const state = t.session?.state;
  if (state === 'idle' || state === 'done' || state === 'error') return 'plain';
  if (state === 'running') return 'guarded';
  // What is left is a wait (or no state): only a request one of ours answered lets an Enter go.
  if (!answered(host, t)) return 'wait';
  const ask = host.asks.keyOf(t);
  return ask !== null && !host.answers.goesOn(t.id, ask) ? 'plain' : 'guarded';
}

/** Terminal `id` as listed now, a Claude session waiting for nothing a phone didn't answer; else why not. */
export function free(host: ConversationHost, id: string): TerminalInfo | Refusal {
  const t = sessionOf(host, id);
  if ('code' in t) return t;
  return waits(host, t) ? ANSWER_FIRST : t;
}

export interface OutboxTiming {
  /**
   * A waiting prompt is tried this long after it came, or after its session's hooks changed what Claude does (ms);
   * each try that can't send it doubles the wait before the next, up to slowMs. A turn's end comes with its Stop hook,
   * an interrupt's only on screen.
   */
  retryMs: number;
  slowMs: number;
  /** How long the computer may keep waiting prompts out (text typed there, no prompt on screen) before they're dropped. */
  staleMs: number;
}

/**
 * How a message that waited typed in Claude's prompt ended: 'sent' by a plain Enter of ours, 'sent-guarded' by
 * atelierd's guarded Enter while Claude worked (Claude reads it once its turn reaches it); 'dropped': its sender may
 * type no more, or stopped it, its text cleared from the prompt when it could be; 'dropped-edited': the prompt no
 * longer held exactly its text; 'dropped-stale': its session is gone or another one.
 */
export type Settled = 'sent' | 'sent-guarded' | 'dropped' | 'dropped-edited' | 'dropped-stale';

/** Who typed a prompt: a paired phone, or the voice. Prompts of every sender wait in one order per terminal. */
export type Sender = { kind: 'phone'; device: string } | { kind: 'voice' };
const sameSender = (a: Sender, b: Sender) => a.kind === b.kind && (a.kind !== 'phone' || (b.kind === 'phone' && a.device === b.device));

/** What a sender's prompt became: typed and sent, waiting for Claude to be idle, or why not. */
export type Said = 'sent' | 'queued' | Refusal;

/**
 * A prompt waiting for an idle Claude (its text, and the images pasted before it), and the sender;
 * `dropped` once it may go no more.
 */
interface Waiting {
  sender: Sender; text: string; images: readonly PhoneImage[]; dropped?: true;
  /** Pasted into Claude's prompt already, waiting for its Enter: only that Enter is left to do. */
  typed?: true;
  /** Ended by the caller itself (discardTyped): `settled` isn't told. */
  quiet?: true;
  /** Its sender stopped it: no Enter goes while its text is being cleared. */
  leaving?: true;
}

/** The prompts waiting for one session, oldest first. */
interface Queue {
  items: Waiting[];
  /** The Claude session they were sent to (null while Claude starts): another one there drops them. */
  session: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** When the timer fires (ms). */
  due: number;
  /** The wait before the next try. */
  gap: number;
  /** A try is under way. */
  busy: boolean;
  /** Its session is being woken ('asked'): tried once it is back; 'failed': it didn't come back, nothing asks again by itself. */
  waking: 'asked' | 'failed' | null;
  /** What the session's hooks said Claude does, as of the last look. */
  seen: string;
  /** Since when the computer keeps them out, null while it doesn't. */
  heldSince: number | null;
}

const doing = (t: TerminalInfo | undefined) => (t?.asleep ? 'asleep' : t?.session?.state ?? 'none');
/**
 * A slash command or a shell command (Claude Code reads a prompt by its first character), or a prompt with images
 * (each pasted before its own text): it goes alone.
 */
const alone = (p: Waiting) => p.images.length > 0 || /^[/!]/.test(p.text.trimStart());
/**
 * A message's words as they are pasted: one space after them, which Claude Code leaves out of what it takes. Without it
 * the Enter may not send them: a final backslash breaks the line, and a last word that offers suggestions (`:+1`)
 * gives the Enter to the first of them.
 */
const ready = (text: string): string => `${text.trimEnd()} `;
const paste = (text: string): string => promptPaste(text).join('');

/** The prompts that go together next: the first, and those after it up to one that goes alone. */
function batchOf(items: readonly Waiting[]): Waiting[] {
  const out: Waiting[] = [];
  for (const p of items) {
    if (out.length && alone(p)) break;
    out.push(p);
    if (alone(p)) break;
  }
  return out;
}

export class PromptOutbox {
  private readonly queues = new Map<string, Queue>();
  private disposed = false;

  constructor(private readonly o: {
    host: ConversationHost;
    terms: SessionTerminals;
    timing: ConversationTiming;
    outbox: OutboxTiming;
    /** Whether `sender` may still type: a phone paired with iPhone access on; the voice always. */
    allowed(sender: Sender): boolean;
    /** How many prompts wait for a session changed. */
    changed(): void;
    /** A message that waited typed in Claude's prompt ended: sent, edited on the computer, or its session is gone. */
    settled?(sender: Sender, id: string, outcome: Settled): void;
  }) {}

  /** How many prompts wait for terminal `id`. */
  waiting(id: string): number {
    return this.queues.get(id)?.items.length ?? 0;
  }

  /**
   * A prompt whose sender keeps it itself: typed now or not at all, by whoever holds the terminal (see control.ts), its
   * images before the text or, of a slash command (`command`), after it. Why it wasn't sent; null: it was.
   */
  type(id: string, text: string, images: readonly Pick<PhoneImage, 'path'>[], type: (key: string) => void, command = false): Promise<Refusal | null> {
    return this.typePrompt(id, text, images, type, () => false, command);
  }

  /** Whether a message waits typed in terminal `id`'s prompt, for its Enter. */
  typed(id: string): boolean {
    return this.queues.get(id)?.items.some((p) => p.typed && !p.dropped) ?? false;
  }

  /**
   * `sender`'s prompt for terminal `id` (a Claude session the state lists), with the files of the images it
   * carries: typed now while Claude waits for a prompt; kept for later while Claude works, while another typing or
   * answer is on its way into the terminal, or after prompts already waiting there; else refused as typing it found
   * the session. With `midTurn` (the voice's, with no images, when atelierd guards Enters) a working Claude gets the
   * text pasted at once and its Enter through the guard: sent, or typed and waiting for that Enter (`queued`).
   */
  async say(sender: Sender, id: string, text: string, images: readonly PhoneImage[] = [], o: { midTurn?: boolean } = {}): Promise<Said> {
    const its = undirected(text.replace(CONTROL, ''));
    // Its first sign would run it in the shell, which nobody there can see that they ask for: after a blank it is a word.
    const body = its.startsWith('!') ? ` ${its}` : its;
    if (this.disposed || (!body.trim() && images.length === 0)) return NOT_REACHED;
    // After the prompts already waiting, in order.
    if (this.queues.has(id)) return this.enqueue(sender, id, body, images, false);
    // No Claude to read or type into: it goes once the session is awake.
    if (this.o.host.terminal(id)?.asleep) {
      const said = this.enqueue(sender, id, body, images, false);
      const q = this.queues.get(id);
      if (q) this.rouse(id, q);
      return said;
    }
    // Another typing or an answer on its way into the terminal: this one goes once Claude is idle after it.
    if (this.o.host.answers.hold(id)) return this.enqueue(sender, id, body, images, false);
    let typed = false;
    let r: Refusal | null | 'typed';
    const midTurn = o.midTurn === true && sender.kind === 'voice' && images.length === 0 && this.o.terms.canGuardSubmit?.() === true;
    const off = () => !this.o.allowed(sender);
    const type = (key: string) => { typed = true; this.o.terms.answerKey(id, key); };
    try {
      r = await this.typePrompt(id, body, images, type, off);
      if (r === WORKING && midTurn) r = await this.typeMidTurn(id, body, type, off);
    } catch (e) {
      this.o.host.log(`conversations: a prompt in terminal ${id} stopped (${reasonOf(e)})`);
      const t = sessionOf(this.o.host, id);
      // A read that fails before the paste: no prompt seen; after it, the text may be there, but no Enter goes.
      r = 'code' in t ? t : typed ? NOT_REACHED : NO_PROMPT;
    } finally {
      this.o.host.answers.release(id);
    }
    // The text is in the prompt: its Enter comes with the next tries, before whatever came while this one held the terminal.
    if (r === 'typed') return this.enqueue(sender, id, body, images, true, true);
    // Before whatever came while this one held the terminal.
    if (r === WORKING) return this.enqueue(sender, id, body, images, true);
    return r ?? 'sent';
  }

  /**
   * The terminals changed: a session gone, no Claude in front any more, or another Claude session there drops what
   * waits for it; new hooks retry soon.
   */
  terminalsChanged(list: readonly TerminalInfo[]): void {
    const byId = new Map(list.map((t) => [t.id, t]));
    for (const [id, q] of [...this.queues]) {
      const t = byId.get(id);
      const why = this.gone(id, q, t);
      if (why) { this.end(id, q, why); continue; }
      if (doing(t) === q.seen) continue;
      q.seen = doing(t);
      // Awake again, whoever woke it; asleep again later, it is woken for them as the first time.
      if (q.waking === 'failed') q.waking = null;
      q.gap = this.o.outbox.retryMs;
      this.schedule(id, q);
    }
  }

  /** Phone `device` unpaired: what it sent goes no more (a try under way gets no Enter). */
  forget(device: string): void {
    for (const [id, q] of [...this.queues]) {
      for (const p of q.items) if (p.sender.kind === 'phone' && p.sender.device === device) p.dropped = true;
      this.prune(id, q);
    }
  }

  /**
   * iPhone access off, or a new identity (`phone`): nothing a sender of that kind has waiting goes any more (a try
   * under way gets no Enter).
   */
  clear(kind: Sender['kind']): void {
    for (const [id, q] of [...this.queues]) {
      for (const p of q.items) {
        if (p.sender.kind !== kind) continue;
        // Text already in Claude's prompt is cleared from it first, so a stop leaves none behind.
        if (p.typed && !p.dropped) { p.leaving = true; void this.leave(id, q, p); } else p.dropped = true;
      }
      this.prune(id, q);
    }
  }

  /**
   * Clears typed `p`'s text from the prompt (a busy terminal is tried again shortly), then ends it whatever came of it:
   * whether the text was cleared. `p` is marked `leaving` by the caller first, so no Enter of it goes meanwhile.
   */
  private async leave(id: string, q: Queue, p: Waiting): Promise<boolean> {
    let cleared = false;
    try {
      for (let i = 0; i < 20 && this.queues.get(id) === q && !p.dropped; i++) {
        const r = await this.clearTyped(id, q, p);
        if (r !== 'busy') { cleared = r === 'cleared'; break; }
        await sleep(this.o.timing.keyMs);
      }
    } catch (e) {
      this.o.host.log(`conversations: clearing the prompt of terminal ${id} stopped (${reasonOf(e)})`);
    }
    p.dropped = true;
    if (this.queues.get(id) === q) this.prune(id, q);
    return cleared;
  }

  /**
   * What `sender` has waiting for terminal `id` goes no more. Whether there was any. A message already typed in the
   * prompt stays: its text can only be cleared from the prompt (`discardTyped`).
   */
  drop(sender: Sender, id: string): boolean {
    const q = this.queues.get(id);
    if (!q) return false;
    let found = false;
    for (const p of q.items) if (!p.dropped && !p.typed && sameSender(p.sender, sender)) { p.dropped = true; found = true; }
    if (found) this.prune(id, q);
    return found;
  }

  /**
   * The message typed in terminal `id`'s prompt goes no more, whatever comes: no Enter of it goes from now on, and its
   * text is cleared from the prompt when a fresh read shows the prompt holding exactly that text and no dialog (a held
   * terminal is tried again shortly). Whether it was cleared: a prompt the person changed, a dialog, or a read that
   * caught a redraw leave the text where it is, for the person to see.
   */
  async discardTyped(id: string): Promise<boolean> {
    const q = this.queues.get(id);
    const head = q?.items[0];
    if (!q || !head?.typed || head.dropped) return false;
    head.leaving = true;
    head.quiet = true;
    return await this.leave(id, q, head);
  }

  /** Types control-U into the prompt holding exactly `head`'s text, holding the terminal: whether it did, or why not. */
  private async clearTyped(id: string, q: Queue, head: Waiting): Promise<'cleared' | 'busy' | 'kept'> {
    if (this.o.host.answers.hold(id)) return 'busy';
    try {
      const view = await this.o.terms.screenView(id);
      if (this.queues.get(id) !== q || q.items[0] !== head) return 'kept';
      // The session as it is now, with the screen just read: a request the hooks say waits comes first, as for an Enter.
      const t = sessionOf(this.o.host, id);
      if ('code' in t || waits(this.o.host, t)) return 'kept';
      if (readDialog(view, null) || !promptHolds(view, ready(head.text))) return 'kept';
      this.o.terms.answerKey(id, CLEAR_PROMPT);
      return 'cleared';
    } catch (e) {
      this.o.host.log(`conversations: clearing the prompt of terminal ${id} stopped (${reasonOf(e)})`);
      return 'kept';
    } finally {
      this.o.host.answers.release(id);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const [id, q] of [...this.queues]) this.end(id, q, null);
  }

  private enqueue(sender: Sender, id: string, text: string, images: readonly PhoneImage[], first: boolean, typed = false): Said {
    if (this.disposed) return NOT_REACHED;
    const t = this.o.host.terminal(id);
    const q = this.queues.get(id) ?? {
      items: [], session: t?.session?.sessionId ?? null, timer: null, due: 0, gap: this.o.outbox.retryMs, busy: false, waking: null, seen: doing(t), heldSince: null
    };
    // The same text and images from the same sender, sent again (a tap twice, a resend with no answer): it waits once.
    // An image sent again is a new file under a new reference: the same image by its bytes' digest.
    const sums = (list: readonly PhoneImage[]) => list.map((i) => i.sum).join(' ');
    const same = (p: Waiting) => sameSender(p.sender, sender) && p.text === text && sums(p.images) === sums(images) && !p.dropped;
    if (first) q.items = q.items.filter((p) => !same(p));
    else if (q.items.some(same)) return 'queued';
    // What waits goes in prompts within the size one may take, and pastes MAX_WAITING_IMAGES images at most.
    const size = q.items.reduce((n, p) => n + bytes(p.text) + bytes(SEPARATOR), bytes(text));
    // Text already in Claude's prompt is never refused: it would be lost with the person told it failed.
    if (!typed && size > MAX_SAY_BYTES) return FULL;
    if (!typed && images.length > 0 && q.items.reduce((n, p) => n + p.images.length, images.length) > MAX_WAITING_IMAGES) return FULL;
    if (first) q.items.unshift(typed ? { sender, text, images, typed: true } : { sender, text, images });
    else q.items.push({ sender, text, images });
    this.queues.set(id, q);
    // A session that didn't wake for the ones before is asked once more.
    if (q.waking === 'failed') q.waking = null;
    this.schedule(id, q);
    this.o.changed();
    return 'queued';
  }

  /** Why what waits for terminal `id` goes no more, by the terminal as listed; null while it may still go. */
  private gone(id: string, q: Queue, t: TerminalInfo | undefined): string | null {
    if (!t) return 'its terminal is gone';
    // Between `/clear`'s end and its next session, Claude is still in front with no session.
    if (!this.o.host.claude(id) && !isClaudeProcess(t.foreground)) return 'Claude left the terminal';
    const session = t.session?.sessionId ?? null;
    if (session !== null && q.session !== null && session !== q.session) return 'another Claude session is there';
    if (session !== null) q.session = session;
    return null;
  }

  /** Drops what may go no more: a queue left empty ends, unless a try under way ends it. */
  private prune(id: string, q: Queue): void {
    const before = q.items.length;
    // A message being cleared from the prompt stays until `leave` ends it, whoever may type.
    const kept = (p: Waiting) => !p.dropped && (p.leaving === true || this.o.allowed(p.sender));
    for (const p of q.items) if (p.typed && !p.quiet && !kept(p)) this.settle(p, id, 'dropped');
    q.items = q.items.filter(kept);
    if (!q.items.length && !q.busy) this.end(id, q, null);
    else if (q.items.length !== before) this.o.changed();
  }

  /** The next try `q.gap` from now, unless one comes sooner. */
  private schedule(id: string, q: Queue): void {
    if (this.disposed || this.queues.get(id) !== q) return;
    const gap = Math.max(1, q.gap);
    const at = Date.now() + gap;
    if (q.timer) {
      if (q.due <= at) return;
      clearTimeout(q.timer);
    }
    q.due = at;
    q.timer = setTimeout(() => { q.timer = null; void this.attempt(id, q); }, gap);
    q.timer.unref?.();
  }

  private end(id: string, q: Queue, why: string | null): void {
    if (q.timer) clearTimeout(q.timer);
    q.timer = null;
    if (this.queues.get(id) !== q) return;
    this.queues.delete(id);
    if (why) for (const p of q.items) if (p.typed && !p.dropped) this.settle(p, id, 'dropped-stale');
    if (why && q.items.length) this.o.host.log(`conversations: ${q.items.length} prompt(s) waiting for terminal ${id} dropped (${why})`);
    this.o.changed();
  }

  /**
   * Types the next prompts waiting for terminal `id` (batchOf) as one prompt, when the screen shows Claude idle with
   * its prompt empty: looked at first without holding the terminal (a phone's Stop or answer meanwhile isn't refused
   * for it), then read again and typed while holding it. Sent, or pasted with no Enter after it (it stays in Claude's
   * prompt), they wait no more; otherwise they are tried again later.
   */
  private async attempt(id: string, q: Queue): Promise<void> {
    // A try under way schedules the next one when it ends.
    if (this.disposed || q.busy || this.queues.get(id) !== q) return;
    const why = this.gone(id, q, this.o.host.terminal(id));
    if (why) { this.end(id, q, why); return; }
    this.prune(id, q);
    if (this.queues.get(id) !== q) return;
    // Fallen asleep with these waiting, or not back yet: its last screen shows, but nobody reads its prompt.
    if (this.o.host.terminal(id)?.asleep) { this.rouse(id, q); return; }
    const head = q.items[0];
    if (head?.typed) { await this.attemptTyped(id, q, head); return; }
    const taken = batchOf(q.items);
    const off = () => taken.some((p) => p.dropped || !this.o.allowed(p.sender));
    q.busy = true;
    let typed = false;
    let r: Refusal | null;
    try {
      r = await this.look(id, Date.now(), off);
      if (r === null) {
        if (this.o.host.answers.hold(id)) r = WORKING;
        else {
          try {
            // A prompt with images goes alone (batchOf): its images are the batch's.
            r = await this.typePrompt(id, taken.map((p) => p.text).join(SEPARATOR), taken.flatMap((p) => p.images), (key) => { typed = true; this.o.terms.answerKey(id, key); }, off);
          } finally {
            this.o.host.answers.release(id);
          }
        }
      }
    } catch (e) {
      this.o.host.log(`conversations: prompts waiting for terminal ${id} stopped (${reasonOf(e)})`);
      r = NOT_REACHED;
    } finally {
      q.busy = false;
    }
    if (r === null || typed) {
      q.items = q.items.filter((p) => !taken.includes(p));
      if (r) this.o.host.log(`conversations: prompts waiting for terminal ${id} stayed in Claude's prompt (${r.message})`);
      this.o.changed();
    }
    if (r?.code === 'not-found') { this.end(id, q, 'its terminal is gone'); return; }
    // Kept out by the computer too long: someone there is at it.
    const now = Date.now();
    q.heldSince = r && !typed && HELD.has(r) ? q.heldSince ?? now : null;
    if (q.heldSince !== null && now - q.heldSince >= this.o.outbox.staleMs) { this.end(id, q, 'text typed on the computer kept it out'); return; }
    this.prune(id, q);
    if (this.queues.get(id) !== q) return;
    // Sent with more waiting: Claude works on it now.
    q.seen = doing(this.o.host.terminal(id));
    q.gap = Math.min(q.gap * 2, this.o.outbox.slowMs);
    this.schedule(id, q);
  }

  /** Wakes the sleeping session of terminal `id`: its prompts are tried once Claude is back, and wait on when it isn't. */
  private rouse(id: string, q: Queue): void {
    if (q.waking) return;
    q.waking = 'asked';
    const wake = this.o.terms.wakeSession?.(id) ?? Promise.reject(new Error('it can\'t be woken'));
    wake.then(() => {
      q.waking = null;
      q.gap = this.o.outbox.retryMs;
      this.schedule(id, q);
    }, (e: unknown) => {
      q.waking = 'failed';
      this.o.host.log(`conversations: ${q.items.length} prompt(s) wait for terminal ${id}, still asleep (${reasonOf(e)})`);
    });
  }

  /** Tells `settled` how `p`, typed in terminal `id`'s prompt, ended. */
  private settle(p: Waiting, id: string, outcome: Settled): void {
    try { this.o.settled?.(p.sender, id, outcome); } catch (e) { this.o.host.log(`conversations: settled failed (${reasonOf(e)})`); }
  }

  /**
   * One try at the Enter of `head`, the message typed in terminal `id`'s prompt: it ends the entry when the Enter went,
   * the prompt no longer holds its text, or the terminal is gone; otherwise it is tried again later. The queue's other
   * prompts wait behind it, and the computer is not blamed for the time it takes.
   */
  private async attemptTyped(id: string, q: Queue, head: Waiting): Promise<void> {
    q.busy = true;
    let r: 'sent' | 'sent-guarded' | 'edited' | 'gone' | 'wait';
    try {
      if (this.o.host.answers.hold(id)) r = 'wait';
      else {
        try { r = await this.submitTyped(id, head); } finally { this.o.host.answers.release(id); }
      }
    } catch (e) {
      this.o.host.log(`conversations: the message typed in terminal ${id} stopped (${reasonOf(e)})`);
      r = 'wait';
    } finally {
      q.busy = false;
    }
    if (r !== 'wait') {
      q.items = q.items.filter((p) => p !== head);
      if (!head.dropped) this.settle(head, id, r === 'sent' || r === 'sent-guarded' ? r : r === 'edited' ? 'dropped-edited' : 'dropped-stale');
      this.o.changed();
    }
    if (r === 'gone') { this.end(id, q, 'its terminal is gone'); return; }
    q.heldSince = null;
    this.prune(id, q);
    if (this.queues.get(id) !== q) return;
    q.seen = doing(this.o.host.terminal(id));
    q.gap = Math.min(q.gap * 2, this.o.outbox.slowMs);
    this.schedule(id, q);
  }

  /**
   * Presses the Enter of `head`, typed in terminal `id`'s prompt, by what the session's hooks say Claude does
   * (`enterBy`: the screen can't tell, text in the prompt hides Claude's "esc to interrupt"). A turn running: only
   * atelierd's guarded Enter, asked with the wait counter read before the screen, and only when no dialog shows and
   * the prompt holds the text. Claude waiting for a prompt: a plain Enter on the same conditions (the guard is no use
   * then: an interrupt can leave atelierd believing a tool is still in flight). Without the guard, a running turn
   * means waiting, and so does any other state.
   */
  private async submitTyped(id: string, head: Waiting): Promise<'sent' | 'sent-guarded' | 'edited' | 'gone' | 'wait'> {
    const first = sessionOf(this.o.host, id);
    if ('code' in first) return first.code === 'not-found' ? 'gone' : 'wait';
    if (head.dropped || head.leaving || !this.o.allowed(head.sender) || waits(this.o.host, first)) return 'wait';
    const by = enterBy(this.o.host, first);
    if (by === 'wait') return 'wait';
    const guard = this.o.terms.guardedSubmit?.bind(this.o.terms);
    if (by === 'guarded' && (!guard || this.o.terms.canGuardSubmit?.() !== true)) return 'wait';
    const seq = first.waitSeq ?? 0;
    const view = await this.o.terms.screenView(id);
    const now = sessionOf(this.o.host, id);
    if ('code' in now) return now.code === 'not-found' ? 'gone' : 'wait';
    if (this.disposed || head.dropped || head.leaving || !this.o.allowed(head.sender) || waits(this.o.host, now)) return 'wait';
    if (readDialog(view, null) || Date.now() - this.o.terms.lastWindowInput(id) < typedRecentlyMs()) return 'wait';
    // The hooks moved on while the screen was read: the next try goes by what they say now.
    if (enterBy(this.o.host, now) !== by) return 'wait';
    if (!promptHolds(view, ready(head.text))) return promptState(view) === 'none' ? 'wait' : 'edited';
    if (by === 'plain') { this.o.terms.answerKey(id, '\r'); return 'sent'; }
    const r = await guard!(id, seq);
    return r === 'sent' ? 'sent-guarded' : r === 'gone' ? 'gone' : 'wait';
  }

  /**
   * Pastes `text` into the prompt of terminal `id` while Claude works, and asks atelierd to press its Enter: the wait
   * counter is read before the first screen, the screen must show Claude working with an empty prompt, and a second
   * fresh read after the paste must show no dialog and the prompt holding the text, as close to the Enter as reads
   * go. Null when the Enter went; 'typed' once the text is in the prompt with its Enter not given (the guard refused
   * or couldn't answer, a dialog appeared, the person typed): its next tries decide, nothing is pasted again; else the
   * refusal when nothing was pasted (WORKING when Claude isn't working after all).
   */
  private async typeMidTurn(id: string, text: string, type: (key: string) => void, off: () => boolean): Promise<Refusal | null | 'typed'> {
    const guard = this.o.terms.guardedSubmit?.bind(this.o.terms);
    if (!guard) return WORKING;
    const seq = this.o.host.terminal(id)?.waitSeq ?? 0;
    const started = Date.now();
    const before = await this.o.terms.screenView(id);
    const t = sessionOf(this.o.host, id);
    if ('code' in t) return t;
    if (this.disposed || off()) return NOT_REACHED;
    if (waits(this.o.host, t) || readDialog(before, null)) return ANSWER_FIRST;
    if (this.o.terms.lastWindowInput(id) >= started || Date.now() - this.o.terms.lastWindowInput(id) < typedRecentlyMs()) return TYPED;
    if (promptState(before) !== 'empty') return promptState(before) === 'typed' ? TYPED : NO_PROMPT;
    // Claude isn't working after all: nothing was pasted, the queue takes it (idle, it goes at the next try).
    if (!claudeWorking(before)) return WORKING;
    const its = ready(text);
    type(paste(its));
    try {
      const clock = this.o.timing.now ?? Date.now;
      const until = clock() + this.o.timing.enterCapMs;
      await sleep(this.o.timing.enterMs);
      for (;;) {
        const shown = await this.o.terms.screenView(id);
        const now = sessionOf(this.o.host, id);
        if ('code' in now || this.disposed || off()) return 'typed';
        if (waits(this.o.host, now) || readDialog(shown, null)) return 'typed';
        if (promptHolds(shown, its)) break;
        if (clock() + this.o.timing.keyMs > until) return 'typed';
        await sleep(this.o.timing.keyMs);
      }
      const view = await this.o.terms.screenView(id);
      const now = sessionOf(this.o.host, id);
      if ('code' in now || this.disposed || off()) return 'typed';
      if (waits(this.o.host, now) || readDialog(view, null) || !promptHolds(view, its)) return 'typed';
      // Hooks that no longer say a turn runs: the next tries decide (an idle prompt gets the checked plain Enter, never
      // the guarded one).
      if (enterBy(this.o.host, now) !== 'guarded') return 'typed';
      const r = await guard(id, seq);
      if (r === 'sent') return null;
      return r === 'gone' ? { code: 'not-found', message: GONE } : 'typed';
    } catch (e) {
      // The paste is in the prompt: its Enter comes from the next tries, which check the prompt first.
      this.o.host.log(`conversations: a message typed in terminal ${id} stopped (${reasonOf(e)})`);
      return 'typed';
    }
  }

  /**
   * Why a prompt can't go into terminal `id` now, by the session and a fresh read of its screen; null when it can:
   * refused while the session waits, a dialog or a menu shows, the prompt isn't on screen or holds text, or a window
   * typed in the terminal since `started` or just before; WORKING while the screen shows Claude working, whatever the
   * hooks say. Idle, Claude asks nothing before a model's answer.
   */
  private async look(id: string, started: number, off: () => boolean): Promise<Refusal | null> {
    /** A window typed in the terminal since `started`, or just before. */
    const typedThere = () => { const at = this.o.terms.lastWindowInput(id); return at >= started || Date.now() - at < typedRecentlyMs(); };
    const before = free(this.o.host, id);
    if ('code' in before) return before;
    if (typedThere()) return TYPED;
    const view = await this.o.terms.screenView(id);
    // The session as it is now, with the screen just read.
    const now = free(this.o.host, id);
    if ('code' in now) return now;
    if (this.disposed || off()) return NOT_REACHED;
    if (typedThere()) return TYPED;
    if (readDialog(view, null)) return ANSWER_FIRST;
    const state = promptState(view);
    if (state === 'none') return NO_PROMPT;
    if (state === 'typed') return TYPED;
    if (claudeWorking(view)) return WORKING;
    return null;
  }

  /**
   * Types a prompt into Claude's empty prompt, once `look` finds nothing against it: each image's path alone as one
   * bracketed paste (Claude Code shows it as its `[Image #N]`), the next once a read shows the prompt holding one more
   * marker and nothing else; then the text as one bracketed paste (as Atelier's scheduled prompts do; after a space
   * when images came first, which Claude Code puts right after the last marker), and Enter once a read shows the
   * prompt holding the images and that text and nothing else. `command`: the text is a slash command, only at the
   * beginning of a prompt: the images come after it, and where it is long enough to be folded the rest of it after its
   * name, or all of it would be words. A marker waits imageCapMs at most, the text enterCapMs, all of it typingCapMs
   * (the terminal is held all that time). Nothing more is typed once the session waits or a dialog shows, Claude starts
   * a turn by itself (what was typed stays in the prompt), a window types, the session is gone or `off()` says the
   * prompt goes no more, or the prompt never shows what was pasted.
   */
  private async typePrompt(id: string, text: string, images: readonly Pick<PhoneImage, 'path'>[], type: (key: string) => void, off: () => boolean, command = false): Promise<Refusal | null> {
    const started = Date.now();
    const not = await this.look(id, started, off);
    if (not) return not;
    const from = { started, doing: doing(this.o.host.terminal(id)) };
    const clock = this.o.timing.now ?? Date.now;
    const by = clock() + this.o.timing.typingCapMs;
    /** What the prompt holds so far. */
    let pasted = '', shown = 0;
    const image = ({ path }: Pick<PhoneImage, 'path'>) => {
      type(paste(path));
      shown++;
      return this.shows(id, from, off, (v) => promptHolds(v, pasted, shown), { capMs: this.o.timing.imageCapMs, by, late: IMAGE_NOT_REACHED });
    };
    const words = (some: string) => {
      const its = ready(shown > 0 && !command ? ` ${some}` : some);
      pasted += its;
      // One input: atelierd takes a megabyte in one, and a prompt is far smaller.
      type(paste(its));
      return this.shows(id, from, off, (v) => promptHolds(v, pasted, shown), { capMs: this.o.timing.enterCapMs, by, late: NOT_REACHED });
    };
    const long = command && folds(ready(text)) ? commandOf(text) : null, its = (long ? [`/${long.name}`, long.args] : text === '' ? [] : [text]).map((some) => () => words(some));
    const pictures = images.map((x) => () => image(x)), all = command ? [...its, ...pictures] : [...pictures, ...its];
    for (const put of all) {
      const r = await put();
      if (r) return r;
    }
    type('\r');
    return null;
  }

  /**
   * After a paste into terminal `id`'s prompt, typed since `from.started` with the session's hooks saying `from.doing`:
   * reads its screen until `holds` says the prompt shows what was pasted (null), for `capMs` after the paste and until
   * `by` at most (then `late`); else why nothing more may be typed (see typePrompt). A turn Claude started meanwhile
   * shows on screen as "esc to interrupt" only while its prompt is empty (text there takes the hint's place), so its
   * hooks tell too: running now, not when the typing began (an interrupt leaves them running, then the screen alone
   * tells).
   */
  private async shows(id: string, from: { started: number; doing: string }, off: () => boolean, holds: (view: ScreenView) => boolean, wait: { capMs: number; by: number; late: Refusal }): Promise<Refusal | null> {
    const { started } = from;
    const clock = this.o.timing.now ?? Date.now;
    const pasted = clock();
    const until = Math.min(pasted + wait.capMs, wait.by);
    await sleep(this.o.timing.enterMs);
    for (;;) {
      const shown = await this.o.terms.screenView(id);
      const t = sessionOf(this.o.host, id);
      if ('code' in t) return t;
      if (this.disposed || off()) return NOT_REACHED;
      if (waits(this.o.host, t) || readDialog(shown, null)) return MEANWHILE;
      if (claudeWorking(shown) || (from.doing !== 'running' && doing(t) === 'running')) return STARTED;
      // What a window typed may be in the prompt with the text: Enter would send it too.
      if (this.o.terms.lastWindowInput(id) >= started) return TYPED;
      if (holds(shown)) return null;
      if (clock() + this.o.timing.keyMs > until) return wait.late;
      await sleep(this.o.timing.keyMs);
    }
  }
}
