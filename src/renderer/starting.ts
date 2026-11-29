import type { TerminalInfo } from '@shared/protocol';

// Terminals launched as Claude sessions (New Session, Resume, a conversation from the history): until Claude's
// SessionStart arrives they are "starting" sessions, listed and drawn as sessions — never a plain terminal that jumps
// to Sessions a moment later.

/** Without a session this long after the launch, Claude did not start: it is a plain terminal (atelierd's window too). */
export const STARTING_MS = 30_000;

/** Terminal id → when it was launched as a session. */
export type Starting = Readonly<Record<string, number>>;

export function markStarting(starting: Starting, id: string, now: number): Starting {
  return { ...starting, [id]: now };
}

export function isStarting(term: Pick<TerminalInfo, 'id' | 'session'>, starting: Starting): boolean {
  return !term.session && starting[term.id] !== undefined;
}

/**
 * atelierd's list as the window takes it while `waiting` session launches wait for main's reply: a terminal the window
 * doesn't know yet and without a session may be one of them, so it waits for that reply, which shows it as a starting
 * session. Main reads atelierd's reply and its next list in one go when it is busy, and passes the list on first.
 * The same array when nothing waits.
 */
export function heldBack(list: TerminalInfo[], known: readonly TerminalInfo[], waiting: number): TerminalInfo[] {
  if (waiting <= 0) return list;
  const ids = new Set(known.map((x) => x.id));
  const shown = list.filter((x) => x.session || ids.has(x.id));
  return shown.length === list.length ? list : shown;
}

/**
 * Drops the terminals whose session arrived and those past the window; the same object when nothing changes. A terminal
 * not in the list yet is kept (the create reply comes before atelierd's list); one that exited goes with the window.
 */
export function pruneStarting(starting: Starting, terminals: TerminalInfo[], now: number): Starting {
  const withSession = new Set(terminals.filter((x) => x.session).map((x) => x.id));
  const keep = Object.entries(starting).filter(([id, at]) => !withSession.has(id) && now - at < STARTING_MS);
  return keep.length === Object.keys(starting).length ? starting : Object.fromEntries(keep);
}
