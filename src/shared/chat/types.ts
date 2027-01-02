// The chat's view of a conversation: turns, each a prompt and what Claude did with it, as data the window draws. Read
// from Claude Code's transcript by chat/model.ts. Pure types.
import type { AnsweredIn, Ask } from './asks';
import type { LiveEvent, LiveState } from './live';
import type { Pending } from './pending';
import type { Span } from './spans';

/** `lost`: the session ended before it did, and nobody knows how it went. */
export type RowStatus = 'running' | 'ok' | 'error' | 'stopped' | 'lost';

/** What a command or a tool printed, colors kept: its end, and how many lines it had in all. */
export interface Output { text: string; lines: number; cut: boolean }

/** A piece of a diff: its lines start with "+", "-" or a space. */
export interface Hunk { oldStart: number; newStart: number; lines: string[] }

/** What a call is about, by kind of tool. */
export type ToolWhat =
  /** `from`, `to`: the lines read, when not all of them. */
  | { t: 'read'; path: string; from: number | null; to: number | null; media: 'image' | 'pdf' | 'notebook' | null }
  | { t: 'search'; words: string; where: string | null; found: number | null; unit: 'file' | 'line' | 'match' }
  /** `plan`: Claude's own plan file, no file of the project. */
  | { t: 'edit'; path: string; made: boolean; added: number | null; removed: number | null; hunks: Hunk[]; cut: boolean; plan: boolean }
  | { t: 'run'; command: string; out: Output | null; exit: number | null; tests: { ok: boolean | null; passed?: number; failed?: number } | null; background: boolean }
  | { t: 'web'; url: string | null; query: string | null; links: { title: string; url: string }[]; out: Output | null }
  | { t: 'mcp'; service: string; tool: string; input: string; out: Output | null }
  | { t: 'code'; code: string; out: Output | null }
  | { t: 'skill'; name: string; args: string }
  /** Words for another agent or session. `about`: Claude's own few words for them; `report`: what the agent they woke answered. */
  | { t: 'message'; to: string; about: string | null; text: string; report: string | null }
  /** A background task Claude stopped: its command, or what it was for. */
  | { t: 'stop'; what: string | null }
  | { t: 'other'; input: string; out: Output | null };

/** Who let a call go, or didn't. `yes`: how long for; null: it was refused. `words`: what they said with it. */
export interface Decision { by: 'you' | 'auto' | 'rule' | 'hook'; yes: 'once' | 'session' | 'always' | null; words: string | null }

export interface Asked { question: string; header: string | null; several: boolean; options: { label: string; description: string | null; preview: string | null }[] }

export interface Todo { text: string; status: 'pending' | 'in_progress' | 'completed' }

/** What is neither Claude's nor a prompt: commands and their answers, and what happened to the conversation. */
export type ChatNote =
  /** A command Claude Code answered itself (/context, /effort high). */
  | { t: 'command'; name: string; args: string; out: Output | null; failed: boolean }
  /** Bash mode: `!ls`. */
  | { t: 'shell'; command: string; out: Output | null }
  /** A new conversation in the same session. */
  | { t: 'clear' }
  | { t: 'compact'; auto: boolean; before: number | null; after: number | null; ms: number | null; words: string | null }
  /**
   * A background task is over, or says something on its way (`going`). `call`: the row that started it. `text`: the line
   * it printed; an agent's report, when no row has it.
   */
  | { t: 'background'; call: string | null; what: string | null; agent: boolean; how: 'going' | 'ok' | 'failed' | 'stopped'; exit: number | null; text: string | null }
  /** From another session, or an agent. */
  | { t: 'message'; from: string | null; text: string }
  /** A prompt somebody had scheduled went off. */
  | { t: 'scheduled'; text: string }
  /** What a hook did besides its work. `prompt`: the one it refused, which went nowhere. */
  | { t: 'hook'; hook: string; did: 'said' | 'refused' | 'stopped' | 'failed'; text: string; prompt: string | null }
  | { t: 'info'; text: string; warns: boolean }
  /** Claude couldn't answer. */
  | { t: 'error'; text: string; why: 'limit' | 'busy' | 'signin' | 'other' };

/** `id`: a call's own, else its line's in the transcript (with the place of the block in it, past the first one). */
interface Row { id: string; at: number | null }

export type ChatItem =
  /** `open`: it is still being written. */
  | (Row & { k: 'text'; md: string; open?: true })
  | (Row & { k: 'thinking'; ms: number | null; text: string })
  /** `title`: Claude's own words for the step. */
  | (Row & { k: 'tool'; tool: string; title: string | null; what: ToolWhat; status: RowStatus; ms: number | null; why: string | null; decision: Decision | null })
  | (Row & { k: 'agent'; what: string; kind: string | null; status: RowStatus; steps: number | null; ms: number | null; report: string | null; why: string | null; decision: Decision | null })
  | (Row & { k: 'question'; questions: Asked[]; status: RowStatus; answers: string[][] | null; words: string | null })
  | (Row & { k: 'plan'; md: string; status: RowStatus; words: string | null })
  | (Row & { k: 'todos'; items: Todo[] })
  | (Row & { k: 'note'; note: ChatNote });

/** A picture of a prompt, read when it is shown. `n`: the number its label in the text has ("[Image #2]"). */
export interface ChatImage { id: string; mime: string; n: number | null }

export interface ChatPrompt {
  /** As it was sent, pasted texts and all; and where those are in it, when there are. */
  text: string;
  pasted?: Span[];
  /** Set for a command Claude took up as a prompt: a skill, /init, /review. */
  command: { name: string; args: string } | null;
  images: ChatImage[];
}

export interface TurnEnd {
  at: number | null;
  /** null: Claude did nothing in it, or it isn't known. */
  ms: number | null;
  /** `next`: Claude was still at work when the next prompt went in. `lost`: the session ended in the middle of it. */
  how: 'done' | 'stopped' | 'error' | 'next' | 'lost';
}

/** What a turn came to. */
export interface TurnDid {
  /** The files changed, by their paths. null: how much of one changed isn't known. `unsure`: another may have changed it. */
  files: { path: string; added: number | null; removed: number | null; unsure?: true }[];
  /** The last tests it ran. `ok` is null when nothing says how they went; `stale`: a file changed after them. */
  tests: { ok: boolean | null; passed?: number; failed?: number; stale?: true } | null;
}

export interface ChatTurn {
  /** The line of its prompt, or of what opened it. */
  id: string;
  at: number | null;
  /** null: Claude went on by itself (a background task ended), or a command was given between two prompts. */
  prompt: ChatPrompt | null;
  items: ChatItem[];
  /** null: not over, as far as the transcript says. */
  end: TurnEnd | null;
  /** Once it is over, if it changed or tested anything. Of a turn in parts, on the last one alone. */
  did?: TurnDid;
  /** The person went back to an earlier prompt: this one isn't in the conversation any more. */
  left?: true;
  /** A turn too long for one page comes in parts, one after the other, each with an `id` of its own and the same prompt. */
  part?: 'first' | 'middle' | 'last';
  /** Of a part past the first: the `id` of the turn, that the first one has. */
  of?: string;
}

/**
 * A turn that changed, with the rows added or changed alone: one with a known `id` takes the place of the one before.
 * `begins`: the turn is new, after all the others; any other one may be on a page that whoever is told never asked for.
 */
export interface ChatPatch { begins?: true; turn: Omit<ChatTurn, 'items'>; items: ChatItem[] }

/** Turns, oldest first. `older`: there are more before them. */
export interface ChatPage { turns: ChatTurn[]; older: boolean }

/** A terminal's conversation as a window gets it: its last turns, then an event for each change. */
export interface ChatView extends ChatPage {
  /** Names the conversation: another one in the same terminal has another. */
  key: string;
  /** What was told up to this number is in it. */
  seq: number;
  /** What its session's bridge told, up to that number. */
  live: LiveState;
  /** The messages for Claude that aren't in it yet. */
  pending: Pending[];
  /** What Claude asks, in the order its terminal does. */
  asks: Ask[];
  /** Its transcript is there, and can't be read. */
  unreadable?: true;
}

export type ChatEvent =
  /** More was read. `pending`: what waits now, when that changed with it: one that came to be a turn is told once. */
  | { terminalId: string; e: 'grown'; key: string; seq: number; patches: ChatPatch[]; pending?: Pending[] }
  | { terminalId: string; e: 'pending'; key: string; seq: number; pending: Pending[] }
  /** What Claude asks now. `was`: the request that has just gone, by its number, and where it was answered. */
  | { terminalId: string; e: 'asks'; key: string; seq: number; asks: Ask[]; was?: { n: number; in: AnsweredIn } }
  /** What its session's bridge told since. */
  | { terminalId: string; e: 'live'; key: string; seq: number; events: LiveEvent[] }
  /** Another conversation, or the same one read again. */
  | { terminalId: string; e: 'view'; view: ChatView }
  /** No more of it can be read, for now: what was read stays. */
  | { terminalId: string; e: 'unreadable'; key: string; seq: number }
  /** To the windows that list what it names, whether they show it or not: there may be more of that, or another conversation. */
  | { terminalId: string; e: 'mentioned' };
