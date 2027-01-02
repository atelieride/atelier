// Mentioned, the side view: what the chat of the session in front names. With tabs over it, its tab is its head.
import { useSyncExternalStore } from 'react';
import { tchat as tc } from '../../i18n/chat';
import { useApp } from '../../store';
import { MentionedList, Nothing } from './MentionedList';
import { mentionsOf } from './lists';

const tm = tc.mentioned;

function Count({ id }: { id: string }) {
  const list = mentionsOf(id), { count } = useSyncExternalStore(list.subscribe, list.get);
  return count > 0 && <span className="count mono">{count.toLocaleString('en-US')}</span>;
}

export function MentionedView() {
  const id = useApp((s) => s.mentionedSession);
  return (
    <>
      <div className="sidebar-head" data-view-head=""><span className="section-label">{tm.title}</span>{id !== null && <Count id={id} />}</div>
      {id === null ? <Nothing title={tm.noSession} hint={tm.noSessionHint} /> : <MentionedList key={id} terminalId={id} />}
    </>
  );
}
