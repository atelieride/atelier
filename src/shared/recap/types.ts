// What each request made of Claude came to (Recap): its files, commits, last tests and what it left open, from the
// sessions' transcripts. Pure types.

export interface RecapFile {
  /** Absolute. */
  path: string;
  /** null: how much of it changed isn't known. */
  added: number | null;
  removed: number | null;
  /**
   * What tells it, when it is no edit of Claude's: a command it ran (`unsure`: another session, or nobody of them, may
   * have changed it), or a commit made here that no edit nor command seen accounts for.
   */
  by?: 'command' | 'commit';
  unsure?: true;
}

export interface RecapCommit { hash: string; subject: string }

export interface RecapTests {
  command: string;
  /** null: its command didn't say how they went. */
  ok: boolean | null;
  passed?: number;
  failed?: number;
  at: number;
  /** A file of the request changed after them. */
  stale?: true;
}

export interface RecapRequest {
  /** When it was asked, and Claude's last line about it. */
  at: number;
  end: number;
  prompt: string;
  /** How its turn ended, when it wasn't Claude finishing. */
  stopped?: 'interrupted' | 'error';
  files: RecapFile[];
  commits: RecapCommit[];
  tests: RecapTests | null;
  /** What was still to do of its own list. */
  left: string[];
  /** Claude's last words. */
  reply: string | null;
  /** The last thing asked in its conversation: what its session is doing now is about this. */
  last?: true;
}

export interface RecapSession {
  sessionId: string;
  title: string;
  cwd: string;
  /** The Claude account it is of; absent for the default one. */
  account?: string;
  /** Its terminal, when Atelier has it; absent: the conversation is closed. */
  terminalId?: string;
  /** Oldest first. */
  requests: RecapRequest[];
}

/** An absence from the computer, or from Atelier's windows, long enough to need a recap. */
export interface Away { from: number; to: number }

export interface Recap {
  since: number;
  /** When it was read. */
  at: number;
  /** The one with the latest news first. */
  sessions: RecapSession[];
  /** Some conversations were too many or too long to read whole. */
  partial?: true;
}
