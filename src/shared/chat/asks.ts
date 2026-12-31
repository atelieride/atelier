// What Claude asks the person before it goes on: to let it do something, to answer its questions, to look at its plan. Pure.
import type { Shut } from './pending';
import type { Asked, ToolWhat } from './types';

/**
 * What Claude Code offers to allow without asking from now on, in its own words. `kept`: where it writes that down; null: for
 * this session. `edits`: with it the session goes to Accept edits; where that is all there is to it, it has no words.
 */
export interface Offer { words: string; kept: 'project' | 'local' | 'user' | null; edits?: true }

/**
 * A request that is open. `n`: its number, that no other has. `who`: the sub-agent that asks, by its name; null: Claude
 * itself. `by`: how an answer goes, on the line it came by, or as the digit of an option read from the terminal; null: it can only be
 * given there.
 */
export type Ask = { n: number; at: number; who: string | null; by: 'line' | 'screen' | null } & (
  /**
   * `what`: the whole of it, nothing cut. `more`: what else the call is given that `what` doesn't show, a line each; to be
   * seen before it is allowed. `wordless`: a No to it takes no words.
   */
  | { k: 'permission'; tool: string; what: ToolWhat; why: string | null; offers: readonly Offer[]; more?: string; wordless?: true }
  | { k: 'question'; questions: readonly Asked[] }
  /** `auto`: Claude Code offers to go on in Auto, too. `then`: the other ways it offers; both, where it isn't said. `more`: what else approving it allows. */
  | { k: 'plan'; md: string; auto: boolean; then?: readonly ('acceptEdits' | 'default')[]; more?: string }
  /** All that is known is that somebody asks. */
  | { k: 'something' }
);

/** What each question is answered with when Claude is to decide. */
export const DECIDE = 'Decide yourself';

/** `offer`: as its card said it. `answers`: of each question the options picked, by their labels, and what was written in their place. `decide`: Claude does. */
export type Answer =
  | { a: 'once' }
  | { a: 'always'; offer: Offer }
  | { a: 'no'; words: string }
  | { a: 'answers'; answers: readonly (readonly string[])[] }
  | { a: 'decide' }
  | { a: 'plan'; then: 'acceptEdits' | 'default' | 'auto' }
  | { a: 'change'; words: string };

/** Where one was answered. 'over': nowhere, and nobody asks it any more. */
export type AnsweredIn = 'chat' | 'terminal' | 'phone' | 'voice' | 'over';

/** Which answer that was, with no word of it: how long a call was allowed for, how Claude goes on with its plan. */
export const GIVEN = ['once', 'session', 'always', 'no', 'answers', 'decide', 'acceptEdits', 'default', 'auto', 'change'] as const;
export type Given = (typeof GIVEN)[number];

/** One of Claude's calls, by its id, that somebody answered from here. `a` left out: it was typed in the terminal, and the transcript tells which. */
export interface Answered { call: string; a?: Given; from: Exclude<AnsweredIn, 'terminal' | 'over'>; at: number }

/**
 * What came of calling off the wait at a usage limit, after which Claude goes on by itself. 'idle': it waits for none.
 * 'draft': something is in the terminal's box that couldn't be put back there. 'changed': a person typed there meanwhile.
 */
export type Unwaited = { ok: true } | { ok: false; why: Shut | 'busy' | 'draft' | 'changed' | 'idle' };

/** What came of an answer. 'gone': that isn't asked any more, and where it was answered. 'changed': the terminal shows another request by now. */
export type Replied = { ok: true } | { ok: false; why: 'gone' | 'changed' | 'busy' | Exclude<Shut, 'request'>; in?: AnsweredIn };
