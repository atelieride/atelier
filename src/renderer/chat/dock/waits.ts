// The words around the chat's field: what each message in line waits for, why one didn't come through, and what the empty
// field says. Pure.
import type { LiveState } from '@shared/chat/live';
import type { NotSent, Pending } from '@shared/chat/pending';
import { commandOf } from '@shared/chat/text';
import type { TerminalInfo } from '@shared/protocol';
import { tchat as tc } from '../../i18n/chat';
import { stands } from '../at-work';
import type { Draft } from '../draft';
import type { How, Notice } from '../sending';
import { modeLook } from './modes';

/** Of a message that isn't in the conversation yet. `stopped`: the person stopped Claude, and didn't say anything since. */
export function waitWords({ is, as, not }: Pending, stopped: boolean): string {
  if (not) return not === 'unsure' ? tc.waits.unsure : `${tc.waits.not}: ${tc.why[not]}`;
  if (is === 'stopped') return stopped ? tc.waits.stopped : tc.waits.you;
  if (is === 'step') return as === 'words' ? tc.waits.step : tc.waits.working;
  return is === 'going' ? tc.waits.busy : tc.waits[is];
}

/** The terminal is where to look, or where it can be put right. */
const THERE: readonly Notice['why'][] = ['request', 'menu', 'silent', 'draft', 'unlisted', 'typed', 'unsure', 'stays'] satisfies (NotSent | 'stays')[];

/**
 * `act`: what can be done about it: a look in the terminal, or to send it in another way. `of`: what the field holds.
 * `mode`: the one the session is in now; `goesOn`: there is something to stop; `asks`: Claude waits for the person. Null: it
 * isn't so any more.
 */
export function noticeWords({ act: what, why, to, from, command, of }: Notice & { of: Draft }, mode: string | null, goesOn: boolean, asks: boolean): { words: string; act: 'terminal' | How | null } | null {
  if ((to && mode === to) || (what === 'stop' && why !== 'stays' && !goesOn)) return null;
  // Left on its way there, it is in one that nobody chose.
  const left = to && mode && (why === 'other' || (from && mode !== from)) ? tc.notice.between(modeLook(mode).name, modeLook(to).name) : null;
  if (why === 'other' && !left) return null;
  if (what === 'mode' && !left && why === 'request') return asks ? { words: tc.notice.first, act: 'terminal' } : { words: `${tc.notice.mode}: ${tc.why.request}`, act: null };
  if (to && !left && why === 'not-offered') return { words: tc.notice.noMode(modeLook(to).name), act: null };
  const given = command && `/${commandOf(command)?.name ?? ''}`;
  if (given && why === 'unknown') return { words: tc.notice.unknown(given), act: null };
  if (why === 'pictures' && of.shell) return { words: tc.notice.shell, act: 'alone' };
  if (why === 'unknown' || why === 'pictures') return { words: tc.notice[why](`/${commandOf(of.text)?.name ?? ''}`), act: why === 'unknown' ? 'words' : 'alone' };
  const act = THERE.includes(why) || (what === 'back' && why === 'image') ? 'terminal' : null;
  if (why === 'stays') return { words: tc.notice.stays, act };
  if (why === 'unsure') return { words: tc.notice.unsure, act };
  return { words: `${left ?? (given ? tc.notice.command(given) : tc.notice[what])}: ${what === 'back' && why === 'image' ? tc.notice.picture : tc.why[why]}`, act };
}

/** What can be written now, and when it goes. `asked`: there is something to answer first. `comes`: its Claude is being started again. */
export function placeholder(term: Pick<TerminalInfo, 'session' | 'asleep' | 'over'>, live: LiveState, { asked = false, comes = false } = {}): string {
  if (comes) return tc.field.waking;
  if (term.asleep) return term.asleep.waking ? tc.field.waking : tc.field.asleep;
  if (!term.session && term.over) return tc.field.over;
  const is = stands(term);
  if (is === 'waits' || asked) return tc.field.answer;
  if (is === 'works' && live.bridge === 'on') return tc.field.step;
  return is === 'works' || term.session?.compacting ? tc.field.later : tc.field.ask;
}
