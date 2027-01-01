// What Recap opens on when a session's chat opens it: that session, since the person looked at it last. By itself, so
// that whoever opens it doesn't bring the sheet along.
import { useApp } from './store';

export interface RecapAsk { terminalId: string; since: number }

let ask: RecapAsk | null = null;
/** null: it was opened for all there is. */
export const recapAsk = (): RecapAsk | null => ask;

export function openRecap(on: RecapAsk): void {
  ask = on;
  useApp.getState().setRecapOpen(true);
  // Opened again from somewhere else, it is for all there is.
  const off = useApp.subscribe((s) => { if (!s.recapOpen) { off(); if (ask === on) ask = null; } });
}
