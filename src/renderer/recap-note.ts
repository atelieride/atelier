// Back after a while: how many of the window's sessions finished meanwhile, for the footer's line. Counted once, as the
// person comes back, and left as it is until Recap is opened or they leave again: a line that moves while they work
// would ask to be watched.
import type { TerminalInfo } from '@shared/protocol';
import type { Away } from '@shared/recap/types';
import { effectiveState } from '@shared/background';
import { isWaiting } from '@shared/session-view';
import { clockTime } from './connectors-view';
import { useApp } from './store';

export interface RecapNote { since: number; finished: number }

/** The sessions whose turn ended during an absence; those at work, asking something or stopped by an error are said elsewhere. */
export function recapNote(terminals: readonly TerminalInfo[], away: Away): RecapNote | null {
  const finished = terminals.filter((x) => (x.session?.lastMessageAt ?? 0) >= away.from && !isWaiting(x.session) && x.session?.state !== 'error' && effectiveState(x) !== 'running').length;
  return finished > 0 ? { since: away.from, finished } : null;
}

const DAY_MS = 24 * 3600_000;
/** When the person left: the hour alone for the last day ("23:40" the morning after), with its date from then on. */
export const leftAt = (at: number, now: number): string => clockTime(at, now - at < DAY_MS ? at : now);

export function noteAway(away: Away): void {
  const st = useApp.getState();
  if (!st.recapOpen) useApp.setState({ recapNote: recapNote(st.terminals, away) });
}
