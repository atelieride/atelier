// The sessions' conversations as the demo's chat plays them (engine/chat.ts): what src/demo/compile/chat.ts makes of
// them with the app's own reading of Claude Code's transcripts. In a module of its own, loaded with the chat's player:
// the first paint carries none of it.
import type { Ask } from '@shared/chat/asks';
import type { ChatItem, ChatPatch, ChatTurn } from '@shared/chat/types';

type Without<A> = A extends unknown ? Omit<A, 'n' | 'at' | 'who' | 'by'> : never;
/** What a request's card shows; its number and its time are the player's. */
export type Asked = Without<Extract<Ask, { k: 'permission' | 'question' }>>;

/**
 * What a step of a beat is in the chat. `{play}` in the ids is filled in with the play's own name, so a beat played twice in
 * a session makes two turns; `{prompt}` and `{answer}` as in the terminal. Times are the player's.
 */
export interface ChatCue {
  /** Words Claude writes while the step plays, and the row they come to be. */
  says?: { id: string; md: string };
  /** A call it begins. `line`: its own in the transcript. */
  calls?: { id: string; line: string; tool: string; item: ChatItem };
  /** The call that has its result. */
  done?: string;
  asks?: Asked;
  /** The turn is over. */
  over?: true;
  /** The conversation with all that in it. */
  patches: ChatPatch[];
}

export interface ChatWorld {
  /** The build's clock, which the conversations' times are around. */
  t0: number;
  /** Each scripted session's conversation when the demo starts, by terminal id. */
  sessions: Record<string, ChatTurn[]>;
  /** By beat, segment, and the step's place in the segment as the terminal plays it. */
  beats: Record<string, Record<string, Record<number, ChatCue[]>>>;
}
