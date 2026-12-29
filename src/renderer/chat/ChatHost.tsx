import type { CSSProperties } from 'react';
import { useApp } from '../store';
import { useAloud } from './aloud';
import { Conversation } from './Conversation';
import { StateLine } from './StateLine';
import { useChat } from './use-chat';
import './chat.css';

/**
 * A session's chat, over its terminal's area (its cell in a split): the conversation, read from its transcript, and under
 * it what the session is at. `focused`: its pane has the keyboard. `turned`: it came over its terminal, which was in front.
 */
export function ChatHost({ terminalId, place, focused, turned }: { terminalId: string; place?: CSSProperties; focused: boolean; turned: boolean }) {
  const [chat, feed] = useChat(terminalId);
  const term = useApp((s) => s.terminals.find((t) => t.id === terminalId)), root = useApp((s) => s.project?.root);
  const [region, aloud] = useAloud();
  return (
    <section className="chat-host" style={place} data-chat={terminalId}>
      <Conversation key={terminalId} terminalId={terminalId} chat={chat} feed={feed} alive={!!term?.session && !term.asleep} cwd={term?.session?.cwd ?? term?.cwd ?? root ?? '/'} focused={focused} turned={turned} aloud={aloud} />
      {term && <div className="chat-dock"><StateLine key={terminalId} term={term} chat={chat} aloud={aloud} /></div>}
      <div ref={region} className="sr-only" aria-live="polite" aria-relevant="additions" />
    </section>
  );
}
