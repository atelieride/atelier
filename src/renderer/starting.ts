import type { TerminalInfo } from '@shared/protocol';
import { isShell } from '@shared/shells';
import { t } from './i18n/en';

// Terminals launched as Claude sessions (New Session, Resume, a conversation from the history): until Claude's
// SessionStart arrives they are "starting" sessions, listed and drawn as sessions — never a plain terminal that jumps
// to Sessions a moment later.

/** Without a session this long after the launch, Claude did not start: it is a plain terminal (atelierd's window too). */
export const STARTING_MS = 30_000;

/** Terminal id → when it was launched as a session (one whose worktree is set up first says it by itself: settingUp). */
export type Starting = Readonly<Record<string, number>>;

export function markStarting(starting: Starting, id: string, now: number): Starting {
  return { ...starting, [id]: now };
}

/** What tells a starting session. `over`: main says that the last one there is being started again (whoever asked for it). */
export interface Launched { id: string; session: unknown; settingUp?: true; over?: { comes?: true } | null }

export function isStarting(term: Launched, starting: Starting): boolean {
  return !term.session && (!!term.settingUp || !!term.over?.comes || starting[term.id] !== undefined);
}

/** What a starting session is doing. */
export const startingText = (term: Launched): string => (term.settingUp ? t.settingUp : t.starting);

/**
 * What to say when a set-up ended without a Claude: it failed, or was stopped, and its terminal is back at the prompt;
 * or it closed its own terminal (nobody else did: `closing`). Null otherwise, with a Claude in front that says nothing too.
 */
export function setUpEnd(before: readonly TerminalInfo[], now: readonly TerminalInfo[], closing: Readonly<Record<string, true>>): string | null {
  const ends = before.filter((x) => x.settingUp).map((x) => {
    const after = now.find((y) => y.id === x.id);
    if (!after) return closing[x.id] ? null : t.setUpClosed;
    return !after.settingUp && !after.session && isShell(after.foreground) ? t.setUpFailed : null;
  });
  return ends.find((x) => x !== null) ?? null;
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
 * Drops the terminals whose session arrived, those whose start main said was coming in the list `before` and says no more,
 * and those past the window; the same object when nothing changes. A terminal not in the list yet is kept (the create
 * reply comes before atelierd's list); one that exited goes with the window.
 */
export function pruneStarting(starting: Starting, terminals: TerminalInfo[], now: number, before: readonly TerminalInfo[] = []): Starting {
  const came = new Set(before.filter((x) => x.over?.comes).map((x) => x.id));
  const over = new Set(terminals.filter((x) => x.session || (came.has(x.id) && !x.over?.comes && !x.settingUp)).map((x) => x.id));
  const keep = Object.entries(starting).filter(([id, at]) => !over.has(id) && now - at < STARTING_MS);
  return keep.length === Object.keys(starting).length ? starting : Object.fromEntries(keep);
}
