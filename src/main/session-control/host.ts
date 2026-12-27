// What the code that types into Claude sessions needs of its host (the sessions listed, the waits they are in, the
// answers given), its timings, the terminals it reads and types through, and the refusals it answers with. Shared by
// every sender of keys: a paired phone, the voice.
import type { TerminalInfo } from '@shared/protocol';
import { testMs } from '../dev-env';
import type { ErrorCode } from '../remote/messages';
import type { RemoteTerminals } from '../remote/remote-hub';
import type { WaitBook } from '../remote/rows';
import type { AnswerBook } from './answers';

/** What the senders of keys need of the hub. */
export interface ConversationHost {
  terminal(id: string): TerminalInfo | undefined;
  listed(id: string): boolean;
  /** A Claude session, or a terminal launched as one whose Claude is starting. */
  claude(id: string): boolean;
  /** The keys of every wait sessions are in (a row's `ask`). */
  asks: WaitBook;
  /** The answers given to waits, every sender's. */
  answers: AnswerBook;
  /** What the windows show of the phones may have changed (the sessions followed). */
  statusChanged(): void;
  log(message: string): void;
}

export interface ConversationTiming {
  /** A followed session's changes go at most this often (what comes in between goes together). */
  chatMs: number;
  /** Typing into a session: the pause between keys, before an Enter, and the longest an Enter waits for. */
  keyMs: number;
  enterMs: number;
  enterCapMs: number;
  /**
   * The longest a prompt's image waits for its marker (Claude Code reads and scales the file first), and a whole
   * prompt's typing, its images and its text.
   */
  imageCapMs: number;
  typingCapMs: number;
  /** The clock an Enter's wait is measured on (ms): Date.now unless given. */
  now?: () => number;
}

/**
 * The terminals' side of typing: reading a screen, pressing a key, when a window last typed, the guarded Enter when
 * atelierd offers one (absent: unsupported), and waking a sleeping session.
 */
export type SessionTerminals = Pick<RemoteTerminals, 'screenView' | 'answerKey' | 'lastWindowInput' | 'canGuardSubmit' | 'guardedSubmit' | 'wakeSession'>;

export type Refusal = { code: ErrorCode; message: string };
export const GONE = 'This session is not on this computer any more.';
export const NOT_CLAUDE = 'This is not a Claude session.';
export const ANSWER_FIRST: Refusal = { code: 'busy', message: 'Answer Claude\'s request first.' };
export const TYPED: Refusal = { code: 'busy', message: 'Text is typed in Claude\'s prompt on the computer.' };
export const NO_PROMPT: Refusal = { code: 'busy', message: 'Claude\'s prompt isn\'t on screen.' };
export const NOT_REACHED: Refusal = { code: 'failed', message: 'The text didn\'t reach Claude\'s prompt.' };

/** A window typed in a session this recently (ms): what it typed may not be drawn yet, so no key goes in. */
export const TYPED_RECENTLY_MS = 1500;
/** The window above, as it is now: a test may shorten it (a spec that types an `ev:` line and then lets the voice type). */
export const typedRecentlyMs = (): number => testMs('ATELIER_TEST_TYPED_RECENTLY_MS') ?? TYPED_RECENTLY_MS;

/** An error's `code` (a Node error's, a daemon's), when it has one. */
export const codeOf = (e: unknown): string | null => (typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : null);
/** An error for the log: its code when it has one (fs errors' messages hold paths), else its message. */
export const reasonOf = (e: unknown): string => codeOf(e) ?? (e instanceof Error ? e.message : 'error');
