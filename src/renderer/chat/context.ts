// What every line of a conversation needs to know of where it is drawn.
import { createContext, useContext } from 'react';
import type { Aloud } from './aloud';

export interface ChatWhere {
  terminalId: string;
  /** The conversation's name in main, to ask for more of it. */
  key: string | null;
  /** The folder paths without a root are of. */
  cwd: string;
  /** The page is about to change height by the person's own hand. */
  hold(): void;
  /** A picture as large as it is, over the conversation. */
  look(picture: { src: string; label: string }): void;
  /** Reads a finished part of what Claude writes to who listens to the page. */
  aloud: Aloud;
  /** What was written before this isn't read out. */
  since: number;
  /** It is read with no session: what needs one isn't offered. */
  past: boolean;
}

const Where = createContext<ChatWhere>({ terminalId: '', key: null, cwd: '/', hold: () => {}, look: () => {}, aloud: () => {}, since: Infinity, past: false });
export const WhereProvider = Where.Provider;
export const useWhere = (): ChatWhere => useContext(Where);
