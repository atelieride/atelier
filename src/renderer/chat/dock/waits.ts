// The words around the chat's field: what each message in line waits for, why one didn't come through, and what the empty
// field says. Pure.
import type { LiveState } from '@shared/chat/live';
import type { NotSent, Pending } from '@shared/chat/pending';
import type { TerminalInfo } from '@shared/protocol';
import { tchat as tc } from '../../i18n/chat';
import { stands } from '../at-work';
import type { Notice } from '../sending';

/** Of a message that isn't in the conversation yet. `stopped`: the person stopped Claude, and didn't say anything since. */
export function waitWords({ is, as, not }: Pending, stopped: boolean): string {
  if (not) return not === 'unsure' ? tc.waits.unsure : `${tc.waits.not}: ${tc.why[not]}`;
  if (is === 'stopped') return stopped ? tc.waits.stopped : tc.waits.you;
  if (is === 'step') return as === 'words' ? tc.waits.step : tc.waits.working;
  return is === 'going' ? tc.waits.busy : tc.waits[is];
}

/** The terminal is where to look, or where it can be put right. */
const THERE: readonly Notice['why'][] = ['request', 'menu', 'silent', 'draft', 'typed', 'unsure', 'stays'] satisfies (NotSent | 'stays')[];

export function noticeWords({ act, why }: Notice): { words: string; look: boolean } {
  const look = THERE.includes(why) || (act === 'back' && why === 'image');
  if (why === 'stays') return { words: tc.notice.stays, look };
  if (why === 'unsure') return { words: tc.notice.unsure, look };
  return { words: `${tc.notice[act]}: ${act === 'back' && why === 'image' ? tc.notice.picture : tc.why[why]}`, look };
}

/** What can be written now, and when it goes. */
export function placeholder(term: Pick<TerminalInfo, 'session' | 'asleep'>, live: LiveState): string {
  if (term.asleep) return tc.field.asleep;
  const is = stands(term);
  if (is === 'waits') return tc.field.answer;
  if (is === 'works' && live.bridge === 'on') return tc.field.step;
  return is === 'works' || term.session?.compacting ? tc.field.later : tc.field.ask;
}
