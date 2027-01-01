// Messages on their way from the chat's field to Claude, as the windows that show the chat are told of them. Pure.
import type { Span } from './spans';
import type { SendAs } from './text';

/** A picture that goes with a message. `thumb`: it, small, as a data URL. */
export interface Picture { path: string; name: string; thumb: string | null }
/** With one message, at most; and how long the small one may be. */
export const MAX_PICTURES = 20, MAX_THUMB = 100_000;
/** A picture that is no file yet, and becomes one of Atelier's. */
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
/** What one terminal has waiting at most: messages, their characters, and how their pictures look, all together. */
export const MOST_WAITING = 200, MOST_WAITING_TEXT = 1_000_000, MOST_LOOKS = 500_000;
/** Of what was pasted in one, this many are told apart from what was written. */
export const MAX_PASTED = 200;
/** What a person wrote in the chat's field. `pasted`: where in it something was, first to last. */
export interface Written { text: string; pasted?: readonly Span[]; as: SendAs; images: readonly Picture[] }

/**
 * Why nothing can be typed in a terminal now. 'menu': something of Claude Code's is open that isn't a request. 'schedule':
 * a scheduled prompt has it. 'silent': the bridge doesn't answer. 'gone': it isn't there, or the session isn't.
 */
const SHUT = ['request', 'menu', 'schedule', 'silent', 'gone'] as const;
export type Shut = typeof SHUT[number];
/**
 * Why a message didn't go in. 'draft': something is in the terminal's box that couldn't be put back there. 'changed': the
 * box didn't hold what was written. 'command': words that Claude Code takes for a command of its own. 'unknown': a command
 * the session doesn't have. 'unlisted': one Atelier doesn't know of, where the session can't tell. 'pictures': one that
 * would lose the pictures it came with. 'image': a picture wasn't taken. 'typed': it is in the terminal's box, with no
 * Enter. 'unsure': the Enter went, and Claude Code didn't say what came of it. 'full': too much waits there already.
 */
export const NOT_SENT = [...SHUT, 'busy', 'draft', 'changed', 'command', 'unknown', 'unlisted', 'pictures', 'image', 'typed', 'unsure', 'full'] as const;
export type NotSent = typeof NOT_SENT[number];

/**
 * What a message waits for before it goes in by itself: an answer to what Claude asks, a menu to close, a scheduled prompt
 * to be gone, somebody else's typing to be over, Claude to be done, its session to be there. 'over': Claude, which is over,
 * to be started again, as its window does. 'stopped': for the person.
 */
export type WaitsFor = 'answer' | 'menu' | 'schedule' | 'busy' | 'working' | 'waking' | 'over' | 'stopped';

/**
 * A message that isn't in the conversation yet. `is`: 'going' there in a moment; 'step': in Claude Code's own line, where
 * words go in at Claude's next step and the rest once it is done; else what it waits for. `not`: why it didn't go in when
 * it was its turn. `text`: null for a command somebody wrote in the terminal. `box`: a draft that was in the terminal's box.
 */
export interface Pending { key: string; text: string | null; pasted?: readonly Span[]; as: SendAs; images: readonly Picture[]; is: 'going' | 'step' | WaitsFor; not?: NotSent; box?: true }

/** What came of a message. `waits`: for what; null: it went in. One that didn't is still there by its `key`, for the person. */
export type Said = { ok: true; waits: 'step' | WaitsFor | null } | { ok: false; why: NotSent; key?: string };
/**
 * What came of a stop. 'idle': there was nothing to stop. `key`: the message Claude had said nothing to yet, that waits
 * again. `stays`: something came back that only the terminal can send, and is in its box.
 */
export type Halted = ({ ok: true } | { ok: false; why: Shut | 'busy' | 'draft' | 'idle' }) & { key?: string; stays?: true };
/**
 * What came of a change of the permission mode. 'not-offered': this session doesn't have it. 'code': in Code Mode it isn't
 * changed while Claude works. `from`: the mode it was in.
 * Where it didn't come to an end it may be in another by now: one on the way, or the first of the round, where it was in
 * one that the key doesn't come back to. The live state says which.
 */
export type Moded = { ok: true } | { ok: false; why: Shut | 'busy' | 'not-offered' | 'code'; from?: string | null };
/** What came of closing a panel of Claude Code's: 'menu', it stays open. */
export type Closed = { ok: true } | { ok: false; why: Shut | 'busy' };
/** What came of ending Claude Code. 'working': it is at work, which that would cut short. */
export type Ended = { ok: true } | { ok: false; why: NotSent | 'working' };
/** What a person has written in the terminal's box. `text`: null where only the terminal can send it. */
export interface Draft { text: string | null; shell: boolean }
/** 'went': it doesn't wait any more. 'image': one is in line with a picture that only the terminal can send. */
export type Taken = { ok: true; message: Written } | { ok: false; why: Shut | 'busy' | 'draft' | 'went' | 'image' };
