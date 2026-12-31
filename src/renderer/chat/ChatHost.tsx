import { useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import type { Picture } from '@shared/chat/pending';
import { isImeComposing, isMod } from '@shared/keys';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { insideOverlay, mayFaceFocus } from '../pane-focus';
import { useApp } from '../store';
import { coverTerminal } from '../terminal/focus';
import { useAloud } from './aloud';
import { stands } from './at-work';
import { onCopy } from './clean';
import { Conversation, type Page } from './Conversation';
import { Dock } from './dock/Dock';
import { useDrop } from './drop';
import { give, looksOf } from './given';
import { Peek, toPeek, usePeek } from './PeekSheet';
import { sending } from './sending';
import { canStop } from './state';
import { ANSWERS, handsOver } from './stray';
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
  // While the terminal is up over the chat, it is the terminal's.
  const toField = useCallback(() => { if (!toPeek(terminalId)) (box.current ?? page.current)?.focus({ preventScroll: true }); }, [terminalId]);
  const peek = usePeek(terminalId, { term, chat, focused, toField });
  useEffect(() => { if (focused && (!fresh.current || mayFaceFocus(terminalId))) toField(); fresh.current = false; }, [terminalId, focused, toField]);
  useLayoutEffect(() => coverTerminal(terminalId, toField), [terminalId, toField]);
  // An Enter that is down still as the terminal comes in front was for a button here.
  useLayoutEffect(() => () => handsOver(ANSWERS, 0), []);

  const now = useRef({ term, chat });
  now.current = { term, chat };
  const stop = useCallback((): boolean => {
    const { term: t, chat: c } = now.current;
    if (!t || !canStop(t, c)) return false;
    void sending.stop(terminalId, 'stop');
    return true;
  }, [terminalId]);
  const toPage = useCallback(() => page.current?.focus(), []), turnPage = useCallback((by: 1 | -1) => page.current?.turn(by), []);
  const look = useCallback((picture: Picture) => { void looksOf(picture).then((src) => { if (src) page.current?.look({ src, label: picture.name }); else useApp.getState().showToast(tc.noPicture); }); }, []);
  const large = useCallback((picture: { src: string; label: string }) => page.current?.look(picture), []);
  // What was written is seen where it goes: at the end, unless Claude is at work and it waits over the field.
  const onSent = useCallback(() => { if (stands(now.current.term) === null) page.current?.toEnd(); }, []);

  // A drop is no press of the pointer: its pane has the keyboard from here on, and nothing selected in the field goes for it.
  const [over, drops] = useDrop((all) => {
    const { split, focusPane } = useApp.getState(), pane = split.panes.findIndex((p) => p.front === `t:${terminalId}`), field = box.current;
    if (split.panes.length > 1 && pane >= 0) focusPane(pane);
    toField();
    field?.setSelectionRange(field.selectionEnd, field.selectionEnd);
    give(terminalId, all);
  });

  const onKey = (e: KeyboardEvent<HTMLElement>): void => {
    const at = e.target as HTMLElement;
    if (e.defaultPrevented || isImeComposing(e.nativeEvent) || !e.currentTarget.contains(at)) return;
    if (isMod(e) && !e.shiftKey && !e.altKey && e.key === '.') { e.preventDefault(); if (!e.repeat) stop(); return; }
    if (at.matches('input, textarea') || insideOverlay(at)) return;
    // The letter itself comes after: it lands there.
    if (writes(e)) toField(); else if (e.key === 'Escape') { e.preventDefault(); toField(); }
  };

  return (
    <section className="chat-host" style={place} data-chat={terminalId} onKeyDown={onKey} onCopy={onCopy} {...drops}>
      <Conversation key={terminalId} ref={page} terminalId={terminalId} chat={chat} feed={feed} alive={!!term?.session && !term.asleep} cwd={term?.session?.cwd ?? term?.cwd ?? root ?? '/'} aloud={aloud} toField={toField} />
      {term && <Dock key={terminalId} term={term} chat={chat} aloud={aloud} box={box} stop={stop} toField={toField} toPage={toPage} turnPage={turnPage} look={look} large={large} onSent={onSent} />}
      {peek && <Peek key={`${terminalId} peek`} id={terminalId} seen={peek} toField={toField} />}
      {over && <div className="chat-drop" aria-hidden="true"><div className="file-drop-pill"><Icon name="plus" size={14} />{tc.field.drop}</div></div>}
      <div ref={region} className="sr-only" aria-live="polite" aria-relevant="additions" />
    </section>
  );
}
