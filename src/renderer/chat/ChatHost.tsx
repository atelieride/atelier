import { useEffect, useRef, type CSSProperties } from 'react';
import { tchat as tc } from '../i18n/chat';
import { useChat } from './use-chat';
import './chat.css';

/** A session's chat, over its terminal's area (its cell in a split): the conversation, read from its transcript. */
export function ChatHost({ terminalId, place }: { terminalId: string; place?: CSSProperties }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [chat] = useChat(terminalId);
  // The keyboard is the chat's as soon as it is in front: the arrows scroll it, and nothing typed reaches the terminal.
  useEffect(() => { scroller.current?.focus({ preventScroll: true }); }, [terminalId]);
  return (
    <section className="chat-host" style={place} data-chat={terminalId}>
      <div ref={scroller} className="chat-scroll" role="log" aria-label={tc.region} tabIndex={0}>
        {chat.turns.map((t) => (
          <div key={t.id} className="chat-turn">
            {t.prompt && <p>{t.prompt.text}</p>}
            {t.items.map((i) => (i.k === 'text' ? <p key={i.id}>{i.md}</p> : null))}
          </div>
        ))}
        {chat.state !== 'loading' && chat.turns.length === 0 && <div className="chat-empty"><b>{tc.empty}</b><span>{tc.emptyHint}</span></div>}
      </div>
    </section>
  );
}
