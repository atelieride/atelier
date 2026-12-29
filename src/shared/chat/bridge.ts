// What the chat's bridge and Atelier say to each other: a line of JSON for each message. The bridge is a plugin inside a
// session's Claude Code (src/main/chat/plugin/register.js), and may be older than the Atelier it talks to. Pure types.

export type BlockKind = 'text' | 'thinking' | 'tool';

/** A block of Claude's answer, as far as it has come: its words, or what a tool is given (JSON). `row`: its line in the transcript, once it is finished. `done`: the call has its result. */
export interface BridgeBlock { i: number; kind: BlockKind; tool?: string; id?: string; s: string; row?: string; done?: true }

export type BridgeStatus = 'busy' | 'idle' | 'waiting';

/** Claude at work. `line`: of the transcript, the prompt it answers from here on; null: not known. */
export interface BridgeTurn { id: string; line: string | null }

/** Everything but the hello comes after Atelier's welcome. Only the conversation itself: nothing of what agents do. */
export type FromBridge =
  /** `can`: what it understands of what Atelier may say. `secret`: what it was given, when it comes back. */
  | { t: 'hello'; v: 1; terminal: string; session: string; version: string; can: string[]; secret?: string }
  /** How things stand: right after the welcome, whether the line is new or comes back. `step`: null when its blocks can't be told again. */
  | { t: 'now'; status: BridgeStatus; for?: string; mode?: string; turn: BridgeTurn | null; step: { n: number; blocks: BridgeBlock[] } | null; retry?: number }
  /** `for`: what it waits for, in Claude Code's words. */
  | { t: 'state'; status: BridgeStatus; for?: string }
  | { t: 'mode'; mode: string }
  /** Claude goes to work, or takes one more prompt in while it works. */
  | ({ t: 'turn' } & BridgeTurn)
  /** Claude begins to answer. `n`: counts the answers of the session, those the connection cut included. */
  | { t: 'step'; n: number }
  | { t: 'block'; i: number; kind: BlockKind; tool?: string; id?: string }
  /** More of a block; of thinking nothing is said but that there is some. */
  | { t: 'text'; i: number; s: string }
  /** The transcript's line of a finished block. */
  | { t: 'row'; n: number; i: number; id: string }
  /** A call of the last answer has its result, whatever came of it. */
  | { t: 'done'; id: string }
  /** The API couldn't, and is asked again: for the nth time in this answer, which begins again (a `step` follows). */
  | { t: 'retry'; n: number }
  | { t: 'end'; how: string; ms: number };

export type Hello = Extract<FromBridge, { t: 'hello' }>;

/** `secret`: to show when the line comes back; not given again to one that did. */
export type ToBridge = { t: 'welcome'; secret?: string };
