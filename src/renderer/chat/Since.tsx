// What is new to whoever comes back to a session's chat: a line over the first turn that ended while nobody looked at it
// and, after a long absence, the way to the Recap of that. The Recap stands in the room there is over the line in any
// case: it can come at any moment, and nothing moves for it.
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ChatTurn } from '@shared/chat/types';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { t } from '../i18n/en';
import { LEAVES } from '../popout-move';
import { openRecap } from '../recap-ask';
import { leftAt } from '../recap-note';
import type { ChatState } from './feed';
import { AWAY_MS, lineOf, looks, recapOf, useLook } from './looks';

/** The turn it begins with, and since when Recap tells of it, if it does. */
export interface News { turn: string; recap: number | null }

/** What a person does in a window they are looking at. */
const TOUCHES = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const;

/**
 * What is new on the page; null: nothing. Somebody looks at the chat while it is on screen, its window has the focus, and
 * they have touched something in it not too long ago: otherwise they left when they did last. `shown`: the turns on the
 * page. `following`: it is at its end. `terminalId` null: it is of no session, and nothing in it is new.
 */
export function useNews(terminalId: string | null, { state, turns }: ChatState, shown: readonly ChatTurn[], following: boolean): News | null {
  const last = useRef<readonly ChatTurn[] | null>(null);
  last.current = state === 'loading' ? null : turns;
  useLayoutEffect(() => {
    if (terminalId === null) return;
    let touched = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const here = () => looks.get(terminalId)?.here === true;
    const leaves = (at: number) => { clearTimeout(timer); looks.left(terminalId, at, last.current); };
    const still = () => { const rest = touched + AWAY_MS - Date.now(); if (rest > 0) timer = setTimeout(still, rest); else leaves(touched); };
    const touch = () => {
      const now = Date.now();
      // The computer slept: no timer told of it.
      if (here() && now - touched >= AWAY_MS) leaves(touched);
      touched = now;
      if (!here() && document.hasFocus()) { looks.came(terminalId, now, last.current); timer = setTimeout(still, AWAY_MS); }
    };
    const gone = () => leaves(Date.now());
    looks.opens(terminalId);
    if (document.hasFocus()) touch();
    // The window's own: what the page gives the keyboard to is nothing somebody did.
    window.addEventListener('focus', touch);
    for (const e of TOUCHES) window.addEventListener(e, touch, { capture: true, passive: true });
    for (const e of ['blur', 'pagehide', LEAVES]) window.addEventListener(e, gone);
    return () => {
      window.removeEventListener('focus', touch);
      for (const e of TOUCHES) window.removeEventListener(e, touch, { capture: true });
      for (const e of ['blur', 'pagehide', LEAVES]) window.removeEventListener(e, gone);
      clearTimeout(timer);
      looks.closes(terminalId, Date.now(), last.current);
    };
  }, [terminalId]);

  const look = useLook(terminalId ?? '');
  // Whenever what is known of them changes: that they left and that they are back may be told at once.
  useEffect(() => { if (terminalId !== null && following && state !== 'loading') looks.read(terminalId); }, [terminalId, look, following, state]);
  const line = look ? lineOf(shown, look.away) : null, turn = line?.turn ?? null, recap = line && recapOf(line.away, turns, Date.now());
  return useMemo(() => (turn === null ? null : { turn, recap }), [turn, recap]);
}

export const Since = memo(function Since({ terminalId, recap }: { terminalId: string; recap: number | null }) {
  return (
    <div className="chat-since">
      {recap !== null && (
        <button type="button" className="chat-recap" aria-haspopup="dialog" data-tip={t.recap.footerTip} onClick={() => openRecap({ terminalId, since: recap })}>
          <Icon name="clock" size={12} stroke={1.8} />{t.recap.title} <span>{tc.since.at(leftAt(recap, Date.now()))}</span>
        </button>
      )}
      <div className="chat-sep is-new" role="separator">{tc.since.label}</div>
    </div>
  );
});
