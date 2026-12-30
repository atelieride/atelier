import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { isImeComposing, isMod } from '@shared/keys';
import { insideOverlay, mayFaceFocus } from '../pane-focus';
import { useApp } from '../store';
import { coverTerminal } from '../terminal/focus';
import { useAloud } from './aloud';
import { stands } from './at-work';
import { Conversation, type Page } from './Conversation';
import { Dock } from './dock/Dock';
import { sending } from './sending';
import { canStop } from './state';
import { useChat } from './use-chat';
import './chat.css';

/** A key that writes something, or pastes: what a person types with the conversation in their hands is for the field. */
const writes = (e: KeyboardEvent): boolean => (e.key.length === 1 && e.key !== ' ' && !e.metaKey && (!e.ctrlKey || e.getModifierState('AltGraph'))) || (isMod(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v');

/**
 * A session's chat, over its terminal's area (its cell in a split): the conversation, read from its transcript, and under
 * it what the session is at and the field. `focused`: its pane has the keyboard. `turned`: it came over its terminal,
 * which was in front.
 */
export function ChatHost({ terminalId, place, focused, turned }: { terminalId: string; place?: CSSProperties; focused: boolean; turned: boolean }) {
  const [chat, feed] = useChat(terminalId);
  const term = useApp((s) => s.terminals.find((t) => t.id === terminalId)), root = useApp((s) => s.project?.root);
  const [region, aloud] = useAloud();
  const page = useRef<Page>(null), box = useRef<HTMLTextAreaElement>(null);

  // The keyboard is the field's as soon as the chat is in front: nothing typed reaches the terminal. Over its terminal it
  // may have come by itself: then it takes it from nobody.
  const fresh = useRef(turned);
  const toField = useCallback(() => (box.current ?? page.current)?.focus({ preventScroll: true }), []);
  useEffect(() => { if (focused && (!fresh.current || mayFaceFocus(terminalId))) toField(); fresh.current = false; }, [terminalId, focused, toField]);
  useLayoutEffect(() => coverTerminal(terminalId, toField), [terminalId, toField]);

  const now = useRef({ term, chat });
  now.current = { term, chat };
  const stop = useCallback((): boolean => {
    const { term: t, chat: c } = now.current;
    if (!t || !canStop(t, c)) return false;
    void sending.stop(terminalId, 'stop');
    return true;
  }, [terminalId]);
  const toPage = useCallback(() => page.current?.focus(), []), turnPage = useCallback((by: 1 | -1) => page.current?.turn(by), []);
  // What was written is seen where it goes: at the end, unless Claude is at work and it waits over the field.
  const onSent = useCallback(() => { if (stands(now.current.term) === null) page.current?.toEnd(); }, []);

  const onKey = (e: KeyboardEvent<HTMLElement>): void => {
    const at = e.target as HTMLElement;
    if (e.defaultPrevented || isImeComposing(e.nativeEvent) || !e.currentTarget.contains(at)) return;
    if (isMod(e) && !e.shiftKey && !e.altKey && e.key === '.') { e.preventDefault(); if (!e.repeat) stop(); return; }
    if (at.matches('input, textarea') || insideOverlay(at)) return;
    // The letter itself comes after: it lands there.
    if (writes(e)) toField(); else if (e.key === 'Escape') { e.preventDefault(); toField(); }
  };

  return (
    <section className="chat-host" style={place} data-chat={terminalId} onKeyDown={onKey}>
      <Conversation key={terminalId} ref={page} terminalId={terminalId} chat={chat} feed={feed} alive={!!term?.session && !term.asleep} cwd={term?.session?.cwd ?? term?.cwd ?? root ?? '/'} aloud={aloud} toField={toField} />
      {term && <Dock key={terminalId} term={term} chat={chat} aloud={aloud} box={box} stop={stop} toField={toField} toPage={toPage} turnPage={turnPage} onSent={onSent} />}
      <div ref={region} className="sr-only" aria-live="polite" aria-relevant="additions" />
    </section>
  );
}
