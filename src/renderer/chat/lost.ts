// What was written for a new session whose Claude never came. Its terminal, which says why, has taken its chat's place: a
// notice has the words, to copy them, at once wherever the person is and again as they get to that terminal.
import type { TerminalInfo } from '@shared/protocol';
import { copyText } from '../clipboard';
import { livesElsewhere, shownIn } from '../companion/attention';
import { tchat as tc } from '../i18n/chat';
import { useApp } from '../store';
import { drafts, unsent } from './draft';
import { chatOn } from './slice';
import { chatNow } from './use-chat';

/** Long enough to be read by who looks somewhere else, and to find where to put it. */
const SAID_MS = 20_000;

/** Its first session was on its way there. */
const comes = ({ over }: TerminalInfo): boolean => !!over?.comes && over.sessionId === null;

/** From here on, in this window. */
export function sayWhatIsLost(): () => void {
  /** What was said to somebody who wasn't there, by its terminal. */
  const left = new Map<string, string>();
  const say = (id: string, words: string, title: string | null): void => useApp.getState().showToast(
    tc.notStarted.said(title), { label: tc.notStarted.copy, run: () => { left.delete(id); void copyText(words); } }, undefined, SAID_MS
  );
  return useApp.subscribe((s, was) => {
    if (s.terminals !== was.terminals) {
      for (const { id } of was.terminals.filter(comes)) {
        const now = s.terminals.find((t) => t.id === id);
        if (!now || now.session || now.over || !chatOn(s) || livesElsewhere(s, id)) continue;
        const words = unsent(chatNow(id)?.pending ?? [], drafts.get(id));
        if (!words) continue;
        left.set(id, words);
        if (!shownIn(s).has(id)) say(id, words, now.title);
      }
      // A Claude that is there has it in its chat.
      for (const id of left.keys()) if (s.terminals.find((t) => t.id === id)?.session !== null) left.delete(id);
    }
    if (left.size > 0) for (const id of shownIn(s)) {
      const words = left.get(id);
      if (words) { left.delete(id); say(id, words, null); }
    }
  });
}
