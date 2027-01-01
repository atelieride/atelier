// Sleep: a Claude session with nothing going on ends its processes and keeps its place; waking it resumes the
// conversation in the same terminal. What a session loses with its process decides whether it may: everything here is
// what `claude --resume` would not bring back.
import type { SessionInfo, SessionState } from './session';
import { typesSomething } from './drafts';
import { isLimitPaused, isWaiting } from './session-view';

/** A terminal whose session sleeps (capability 'sleep'). `session` stays as it was when it fell asleep. */
export interface Asleep {
  since: number;
  /** Woken, and its Claude has not reported itself yet: the last screen still shows. */
  waking?: true;
  /**
   * Waking, and something waits for an answer first: its Claude (to trust the folder, to sign in), or the shell's startup
   * files before it. Its screen shows, and it takes the keys.
   */
  asking?: true;
  /** The last wake came to nothing: the last screen is what the shell said of it. */
  failed?: true;
  /** It was working, or asking, when atelierd stopped: that turn is lost, the conversation is not. */
  cut?: true;
}

/** Why a session can't sleep. */
export type SleepRefusal = 'not-claude' | 'asleep' | 'working' | 'waiting' | 'limit' | 'background' | 'loop' | 'scheduled' | 'draft' | 'remote' | 'empty';

/** What a session's own state doesn't say: text left in its prompt, a prompt scheduled for it. */
export interface SleepFacts { draft: boolean; scheduled: boolean }

/** The only ids `claude --resume` is ever given. */
export const isResumableId = (id: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

export function sleepRefusal(s: SessionInfo | null | undefined, f: SleepFacts): SleepRefusal | null {
  if (!s) return 'not-claude';
  if (s.state === 'running' || s.compacting) return 'working';
  if (isWaiting(s)) return 'waiting';
  if (isLimitPaused(s)) return 'limit';
  if ((s.subagents ?? 0) > 0 || (s.background?.items.length ?? 0) > 0) return 'background';
  if ((s.background?.crons.length ?? 0) > 0) return 'loop';
  if (f.scheduled) return 'scheduled';
  if (f.draft) return 'draft';
  if (s.remote) return 'remote';
  if (s.lastMessageAt == null || !isResumableId(s.sessionId)) return 'empty';
  return null;
}

/** When a session was last anyone's concern: `lastSeenAt` covers a look at it and what was typed into it. */
export interface SleepWatch { lastSeenAt: number; shown: boolean; now: number }

/** Whether a session that may sleep does so by itself: quiet for `hours` (0: never) and on no one's screen. */
export function canSleepUnasked(s: SessionInfo, w: SleepWatch, hours: number): boolean {
  return hours > 0 && !w.shown && w.now - Math.max(s.lastMessageAt ?? 0, w.lastSeenAt) >= hours * 3_600_000;
}

/** A saved session with no process any more, as it sleeps: at rest, `cut` when it was in the middle of a turn. */
export function asleepSession(r: { sessionId: string; title: string; state: SessionState | null; lastMessageAt?: number }, now: number): { session: SessionInfo; cut: boolean } {
  const cut = r.state === 'running' || r.state === 'waiting';
  const session: SessionInfo = {
    sessionId: r.sessionId, state: r.state === 'done' ? 'done' : 'idle', title: r.title, activity: null, contextPct: null, unread: false,
    updatedAt: now, lastMessageAt: r.lastMessageAt ?? null
  };
  return { session, cut };
}

/** Ends what Claude asked of a view for as long as it ran, over its last screen: the mouse, bracketed paste, its cursor. */
export const AT_REST = '\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?25l';

const ENTER = /^(?:\x1b?\r|\n)$/;
/** Shift+Enter, as Claude's prompt takes it. */
export const NEW_LINE = '\x1b\r';
export const isEnter = (data: string): boolean => data === '\r' || data === '\n';
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
/** Text among what was typed: escape sequences and control characters left out. */
// eslint-disable-next-line no-control-regex
const NOT_TEXT = /\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|.)?|[\x00-\x1f\x7f-\x9f]/g;

/**
 * What input does to a sleeping session: 'text' (a paste's first bracket too: its pieces come one by one) wakes it and
 * goes into its prompt, 'wake' (Enter alone) only wakes it, 'none' (arrows, Esc, Ctrl+C, mouse and terminal reports)
 * leaves it asleep.
 */
export function wakingInput(data: string): 'text' | 'wake' | 'none' {
  if (ENTER.test(data)) return 'wake';
  return data.includes(PASTE_START) || (typesSomething(data) && data.replace(NOT_TEXT, '') !== '') ? 'text' : 'none';
}

/**
 * Whether input to a session on its way back is kept for its prompt: what types, and a paste's closing bracket (without
 * it every line of the paste would be a prompt of its own). An Enter only after something typed: alone it asked for the
 * wake, and kept it would answer whatever dialog Claude opens with.
 */
export function keptWhileWaking(data: string, typed: boolean): boolean {
  return (typed || !ENTER.test(data)) && (typesSomething(data) || data.includes(PASTE_END));
}

/** One step of what was typed: a paste's bracket, Shift+Enter, any other escape sequence, a character. */
// eslint-disable-next-line no-control-regex
const STEP = /\x1b\[20[01]~|\x1b\r|\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|.)?|[\s\S]/gu;

/** The text that input leaves in an empty prompt: Backspace and Ctrl+U applied, keys that type nothing left out. */
export function typedText(data: readonly string[]): string {
  const out: string[] = [];
  for (const [step] of data.join('').matchAll(STEP)) {
    if (step === '\x7f' || step === '\b') out.pop();
    else if (step === '\x15') out.length = 0;
    else if (step === '\x1b\r' || step === '\r' || step === '\n') out.push('\n');
    // eslint-disable-next-line no-control-regex
    else if (step === '\t' || !/^[\x00-\x1f\x7f-\x9f]/.test(step)) out.push(step);
  }
  return out.join('');
}

/** Typed input as it waits for a later prompt, sending nothing by itself: no last Enter, a new line for one in between. */
export function unsentDraft(data: readonly string[]): string[] {
  let n = data.length;
  while (n > 0 && ENTER.test(data[n - 1]!)) n--;
  return data.slice(0, n).map((d) => (ENTER.test(d) ? NEW_LINE : d));
}

/** Input as it is held after `held`: an Enter that came in one piece with its text apart from it, but not one of a paste's lines. */
export function splitEnter(held: readonly string[], data: string): string[] {
  if (data.length < 2 || !data.endsWith('\r') || data.endsWith(NEW_LINE)) return [data];
  const all = held.join('') + data;
  return all.lastIndexOf(PASTE_START) > all.lastIndexOf(PASTE_END) ? [data] : [data.slice(0, -1), '\r'];
}
