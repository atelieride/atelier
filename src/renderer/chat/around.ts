// What is done to a session from around its chat while that is in front: the session panel's commands and its modes,
// Continue on Phone, Restart, Ask's way to an answer. It goes in as what is written in the field does, after a look at what
// is open there, and the chat stays. What opens something of Claude Code's brings the terminal up over it.
import type { NotSent } from '@shared/chat/pending';
import { tchat as tc } from '../i18n/chat';
import { t } from '../i18n/en';
import { useApp } from '../store';
import { focusTerminal } from '../terminal/focus';
import { acted, isHere, openPeek } from './peek';
import { sending } from './sending';
import { chatNow } from './use-chat';

export const command = (id: string, text: string): void => { void sending.command(id, text); };

/** The next permission mode, whichever Claude Code has there. Where nobody tells which that is, the terminal comes up and shows it. */
export function nextMode(id: string): void {
  if (isHere(id) && chatNow(id)?.live.bridge !== 'on') openPeek(id);
  void sending.mode(id, null);
}

/** To what Claude asks, to answer it: its card, or else the terminal over the chat, which has all that is asked. */
export function toAnswer(id: string): void {
  focusTerminal(id);
  const card = chatNow(id)?.asks.length ? document.querySelector<HTMLElement>(`[data-chat="${CSS.escape(id)}"] .chat-card`) : null;
  if (card) card.focus({ preventScroll: true }); else openPeek(id);
}

/** Over by itself, or by an answer; and those after which only time tells whether it went. */
const PASSES: readonly (NotSent | 'working')[] = ['working', 'request', 'menu', 'schedule', 'busy'], TELLS: readonly (NotSent | 'working')[] = ['gone', 'unsure'];

/** Claude Code ends, to be started again; `just`: the person asked for it this moment. 'later': it can't just now. 'no': nor in a moment, and why is said. */
export async function leave(id: string, just: boolean): Promise<'ends' | 'later' | 'no'> {
  // With something of its own running behind it, it asks first.
  if (just) acted(id);
  const r = await window.atelier.chat.leave(id).catch(() => null);
  if (r?.ok || (r && TELLS.includes(r.why))) return 'ends';
  if (r && PASSES.includes(r.why)) return 'later';
  useApp.getState().showToast(`${tc.notice.restart}: ${tc.why[r && r.why !== 'working' ? r.why : 'lost']}`);
  return 'no';
}

/** It is there still, after a while: what keeps it is on its screen. By then something else may be being written here, or be in front. */
export const stays = (id: string): void => useApp.getState().showToast(t.restart.noExit, { label: tc.toTerminal, run: () => { useApp.getState().select(id); openPeek(id); } });
