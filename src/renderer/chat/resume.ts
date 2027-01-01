// A session that is over, in the terminal whose chat goes on showing it (TerminalInfo.over): what is said while it comes
// back, and how it does.
import type { TerminalInfo } from '@shared/protocol';
import { refreshHistory, resumeConversation } from '../history';
import { t } from '../i18n/en';
import { saidWhere } from '../said';
import { isRestarting } from '../session-restart';
import { isStarting, markStarting, startingText } from '../starting';
import { useApp, type AppState } from '../store';
import type { PastAsk } from './slice';

/** Claude is being started again there, from a restart's `/exit` on; null: it isn't. */
export function comingText(s: Pick<AppState, 'restarts' | 'starting'>, term: TerminalInfo): string | null {
  if (isRestarting(s, term)) return t.restart.restarting;
  return isStarting(term, s.starting) ? startingText(term) : null;
}

/** Said at once to be starting; `false`: it isn't after all. */
function starts(id: string, does: boolean): void {
  const { [id]: _, ...rest } = useApp.getState().starting;
  useApp.setState({ starting: does ? markStarting(rest, id, Date.now()) : rest });
}

/**
 * The conversation goes on: in the shell its Claude left, if nothing else is there by now, or else in a new terminal,
 * which has all that was this one's.
 */
export async function resume(id: string): Promise<void> {
  const s = useApp.getState(), term = s.terminals.find((x) => x.id === id), over = term?.over, { claude } = window.atelier;
  const its = over?.sessionId;
  if (!term || !its || comingText(s, term) !== null) return;
  starts(id, true);
  try {
    const command = await claude.resumeInPlace(id, its);
    if (command !== null) { useApp.getState().resumeHere(id, its, command); return; }
    const { size: { cols, rows }, sessionLaunch } = useApp.getState();
    await sessionLaunch(() => claude.resume(its, cols || 120, rows || 36, undefined, id), (info) => {
      starts(id, false);
      useApp.getState().phoneResumed(id, info.id);
      useApp.getState().launched(info);
    });
    void refreshHistory();
  } catch {
    starts(id, false);
    useApp.getState().showToast(t.cannotResume);
  }
}

/** A past conversation goes on, from the sheet it is read in: as its row in the palette would, with its chat in front. */
export async function resumePast({ sessionId, account }: PastAsk): Promise<void> {
  const s = useApp.getState(), where = saidWhere({ sessionId }, s.terminals, s.resumables);
  s.readPast(null);
  if (where.kind === 'open') { s.setFace(where.id, 'chat'); s.select(where.id); return; }
  const term = await (where.kind === 'resumable' ? s.resume(where.id) : resumeConversation(sessionId, account));
  if (term) useApp.getState().setFace(term.id, 'chat');
  else if (where.kind === 'resumable') useApp.getState().showToast(t.cannotResume);
}
