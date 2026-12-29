import type { CSSProperties } from 'react';
import { useApp } from '../store';
import { Conversation } from './Conversation';
import { useChat } from './use-chat';
import './chat.css';

/**
 * A session's chat, over its terminal's area (its cell in a split): the conversation, read from its transcript.
 * `focused`: its pane has the keyboard.
 */
export function ChatHost({ terminalId, place, focused }: { terminalId: string; place?: CSSProperties; focused: boolean }) {
  const [chat, feed] = useChat(terminalId);
  const alive = useApp((s) => s.terminals.some((t) => t.id === terminalId && !!t.session && !t.asleep));
  const cwd = useApp((s) => { const t = s.terminals.find((x) => x.id === terminalId); return t?.session?.cwd ?? t?.cwd ?? s.project?.root ?? '/'; });
  return (
    <section className="chat-host" style={place} data-chat={terminalId}>
      <Conversation key={terminalId} terminalId={terminalId} chat={chat} feed={feed} alive={alive} cwd={cwd} focused={focused} />
    </section>
  );
}
