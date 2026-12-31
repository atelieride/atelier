// Keys typed into a Claude session on behalf of a sender (a paired phone, the voice): an interrupt, and the choice of
// an option in a dialog. Each key goes right after a fresh read of the screen that still shows the session ready for
// it. The caller holds the terminal (see control.ts) for as long as these run.
import { chooseKeys, claudeWorking, fieldHolds, promptState, readDialog, type ScreenDialog } from '../remote/dialog';
import { waitOf } from '../remote/rows';
import {
  ANSWER_FIRST, TYPED, typedRecentlyMs,
  type ConversationHost, type ConversationTiming, type Refusal, type SessionTerminals
} from './host';
import { enterBy, sessionOf, waits } from './outbox';

export const IN_TERMINAL = 'Answer in the terminal';
export const CHANGED = 'The request changed';
export const NOT_THROUGH = 'The answer didn\'t go through. Open the terminal.';
export const NOT_WORKING: Refusal = { code: 'invalid', message: 'Claude isn\'t working.' };
export const ESC = '\u001b';
/** Down and up, as `chooseKeys` puts them before a Tab. */
// eslint-disable-next-line no-control-regex
const ARROW = /\u001b\[[AB]/g;
const DOWN = '\u001b[B';
/** Text compared as typed in a field: a wrap adds a space, or none inside a word. */
const flat = (s: string) => s.replace(/\s+/g, '');

export interface TypingContext {
  host: ConversationHost;
  terms: SessionTerminals;
  timing: ConversationTiming;
  /** False once the sender is gone: no key goes. */
  alive: () => boolean;
}

/** A window typed in terminal `id` within `ms` (TYPED_RECENTLY_MS): its own Esc or text may still be on its way. */
export function typedLately(c: Pick<TypingContext, 'terms'>, id: string, ms = typedRecentlyMs()): boolean {
  return Date.now() - c.terms.lastWindowInput(id) < ms;
}

/**
 * Esc while Claude works and nothing asks: it interrupts Claude, as in the terminal. A dialog, or a wait nobody
 * answered, comes first (Esc would decline the request, or close the menu); then text typed in the prompt (Esc would
 * reach that draft), unless `o.typed` says it is the sender's own message and the hooks say a turn runs (a request
 * one of ours approved included: Claude runs the tool under it); with an empty
 * prompt the screen must offer Esc to interrupt, whatever the hooks say (a late Stop hook leaves an idle prompt, where
 * Esc arms the rewind); then a window typing just now (a second Esc after its own would clear its draft or open the
 * rewind menu), within `o.quietMs` where the caller says how long that is.
 */
export async function typeStop(c: TypingContext, id: string, type: (key: string) => void, o: { typed?: boolean; quietMs?: number } = {}): Promise<Refusal | null> {
  const view = await c.terms.screenView(id);
  const t = sessionOf(c.host, id);
  if ('code' in t) return t;
  // The sender gone: no key, and nothing is answered.
  if (!c.alive()) return NOT_WORKING;
  if (waits(c.host, t) || readDialog(view, null)) return ANSWER_FIRST;
  if (promptState(view) === 'typed') {
    // Text in the prompt takes the screen's "esc to interrupt" hint away. A sender that knows the text is its own
    // (`typed`: the voice's message waiting for its Enter) lets the hooks tell: while they say Claude runs a turn,
    // Esc interrupts it and keeps the text (Claude Code 2.1.334), a request of ours approved included (`enterBy`).
    // Any other text may be a draft Esc would reach.
    if (!o.typed || enterBy(c.host, t) !== 'guarded') return TYPED;
  } else if (!claudeWorking(view)) return NOT_WORKING;
  if (typedLately(c, id, o.quietMs)) return TYPED;
  type(ESC);
  return null;
}

/**
 * Types the keys that choose option `choice.n` of the dialog the session's wait `sessionAsk` shows on `page`, each right
 * after a fresh read showing the dialog ready for it: the digit; for a field, the digit, the text once the cursor is in
 * the empty field, Enter once the field holds that text and nothing else; for an amended "No", each arrow once the
 * cursor shows where the last one left it, Tab once it is on the option, then the text and Enter as for a field. A
 * window typing in the terminal meanwhile or just before, or the sender gone, stops it too. Null once the last key
 * went; else why not (before any key: the request changed, or it is answered in the terminal; after one: it didn't go
 * through, and no key follows).
 */
export async function typeChoice(
  c: TypingContext, id: string, choice: { n: number; label: string; text?: string }, sessionAsk: string, page: string, type: (key: string) => void
): Promise<Refusal | null> {
  const started = Date.now();
  /**
   * The dialog on screen now, read for the session's wait: null when the session left, waits for another request,
   * the sender is gone, or a window typed in the terminal since the choice began (its keys may be in the dialog).
   */
  const read = async (): Promise<ScreenDialog | null> => {
    const view = await c.terms.screenView(id);
    const t = sessionOf(c.host, id);
    if (!c.alive() || 'code' in t || c.host.asks.keyOf(t) !== sessionAsk || c.terms.lastWindowInput(id) >= started) return null;
    return readDialog(view, waitOf(t.session));
  };
  // A key a window typed just before may not be drawn yet: the dialog read may be the one it answered.
  return typeOption({ read, type, late: () => typedLately(c, id), keyMs: c.timing.keyMs }, choice, page);
}

/** Where an option is chosen. */
export interface Chooser {
  /** The dialog as it is now; null: it isn't there any more, or nothing may be typed in it. */
  read(): Promise<ScreenDialog | null>;
  type(key: string): void;
  /** Whether what was read may be over all the same. */
  late(): boolean;
  /** How long a key is waited for; `again`: how many times more, while nothing shows what it does. */
  keyMs: number;
  again?: number;
}

/** `typeChoice` for any dialog that can be read. */
export async function typeOption({ read, type, late, keyMs, again = 0 }: Chooser, { n, label, text }: { n: number; label: string; text?: string }, page: string): Promise<Refusal | null> {
  const notThrough: Refusal = { code: 'failed', message: NOT_THROUGH };
  /** Whether what the last key does is there by now. */
  const came = async (is: (d: ScreenDialog | null) => boolean): Promise<boolean> => {
    for (let left = again; ; left--) {
      await new Promise<void>((r) => setTimeout(r, keyMs));
      if (is(await read())) return true;
      if (left <= 0) return false;
    }
  };

  const shown = await read();
  if (!shown || shown.page !== page || late()) return { code: 'busy', message: CHANGED };
  const k = chooseKeys(shown, { n, label, ...(text !== undefined ? { text } : {}) });
  if (!k.ok) return { code: k.code, message: k.message };
  if (k.text === undefined) { type(k.keys); return null; }

  /** The same dialog as the sender's (its kind and its rows), its cursor on option `at`. */
  const on = (d: ScreenDialog | null, at: number): d is ScreenDialog =>
    !!d && d.kind === shown.kind && d.rows.length === shown.rows.length && d.rows.every((r, i) => r === shown.rows[i]) && d.focused === at;
  if (k.keys.endsWith('\t')) {
    const moves = k.keys.slice(0, -1);
    const arrows = moves.match(ARROW) ?? [];
    // Arrows only before the Tab, as chooseKeys makes them: anything else is not typed.
    if (arrows.join('') !== moves) return { code: 'invalid', message: IN_TERMINAL };
    // One arrow at a time, each once a read shows the cursor where the last one left it on the same page: every
    // label as the sender saw it, so no field opened (an option's label changes when it becomes one).
    let at = shown.focused ?? n;
    for (const arrow of arrows) {
      type(arrow);
      at += arrow === DOWN ? 1 : -1;
      if (!await came((d) => on(d, at) && d.page === page)) return notThrough;
    }
    type('\t');
  } else type(k.keys);
  // The cursor in the field, and nothing in it yet: the text would go after what is there.
  if (!await came((d) => on(d, n) && d.inField && d.fieldText === '')) return notThrough;
  const typed = k.text;
  type(typed);
  // The text in the field and nothing else: Enter sends all it holds.
  if (!await came((d) => on(d, n) && fieldHolds(d, n, typed) && flat(d.fieldText ?? '') === flat(typed))) return notThrough;
  type('\r');
  return null;
}
