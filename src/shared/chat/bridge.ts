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
  /** `can`: what it understands of what Atelier may say. `code`: Claude writes code that calls its tools (Code Mode). `secret`: what it was given, when it comes back. */
  | { t: 'hello'; v: 1; terminal: string; session: string; version: string; can: string[]; code?: boolean; secret?: string }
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
  | { t: 'end'; how: string; ms: number }
  | Did
  /** Claude's box isn't what it was: an Enter took it (or somebody cleared it), a prompt from before is there, Claude Code put a text of its own there. */
  | { t: 'box'; by: 'clear' | 'history' | 'engine' }
  /** What Atelier said would go in did: at once, or, while Claude works, in line. */
  | { t: 'heard'; waits?: true }
  /** Something else was about to, and was stopped. '': too long to be told. */
  | { t: 'stray'; text: string };

export type Hello = Extract<FromBridge, { t: 'hello' }>;

/** One of the session's commands, without its slash. `from`: whose it is, in Claude Code's words. */
export interface BridgeCommand { name: string; about: string; from: string }

/**
 * What Atelier may ask of a bridge that `can` 'write'. None of it sends or answers anything: that takes a key, typed in
 * the terminal like a person's.
 */
export type Order =
  /** Every permission check waits, until `free` or for five seconds: then what would have been allowed is asked. */
  | { t: 'hold' }
  /** What is in Claude's box. */
  | { t: 'read' }
  /** Puts a text there: in place of what there is, or after it. */
  | { t: 'fill'; text: string; add?: true }
  /**
   * The box shows `text`, and what goes in from it next must be that (`whole`, where the box shows less of it), or is
   * stopped: as words; as this command with these words after it; as a line for the shell, which nobody else hears of.
   * `pasted`: something in it was, and Claude is told where: it must read the same, whatever blanks are put around that.
   * Only while the checks are held.
   */
  | ({ t: 'expect'; text: string; whole?: string; pasted?: true } & ({ as: 'words' } | { as: 'command'; name: string; args: string } | { as: 'shell' }))
  /** The session's commands. */
  | { t: 'commands' };

/**
 * How an order went. `why`: 'dialog' when something is open over the box, 'changed' when it isn't what it was, 'free'
 * when the checks aren't held any more, 'long' when there is too much to say; else in Claude Code's words. `text`: what is
 * in the box then.
 */
export interface Did { t: 'did'; n: number; ok: boolean; why?: string; text?: string; commands?: BridgeCommand[] }

/**
 * `secret`: to show when the line comes back; not given again to one that did. `late`: the checks go on as if they had been
 * held for too long. `n`: an order's own number, for its answer.
 */
export type ToBridge = { t: 'welcome'; secret?: string } | { t: 'free'; late?: true } | (Order & { n: number });
