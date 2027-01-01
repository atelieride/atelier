import { useCallback, useEffect, useRef, type KeyboardEvent, type Ref } from 'react';
import type { Picture } from '@shared/chat/pending';
import type { TerminalInfo } from '@shared/protocol';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { kbd } from '../../kbd';
import { fractionalRects } from '../../split-tree';
import { useApp } from '../../store';
import type { Aloud } from '../aloud';
import { Cards } from '../cards/Cards';
import { usePause } from '../cards/Limit';
import type { ChatWhere } from '../context';
import { stands } from '../at-work';
import { useEach } from '../each';
import type { ChatState } from '../feed';
import { openPeek } from '../peek';
import { comingText } from '../resume';
import { sending, type How } from '../sending';
import { dockOf } from '../slice';
import { canStop } from '../state';
import { StateLine } from '../StateLine';
import { Act } from './Act';
import { Field } from './Field';
import { modeNow } from './modes';
import { Waiting } from './Waiting';
import { noticeWords, placeholder } from './waits';

/** `over`: it comes over the chat, for what is open there. */
const ToTerminal = ({ id, over = false }: { id: string; over?: boolean }) => (over
  ? <Act icon="terminal" words={tc.toTerminal} tip={tc.peek.tip} onClick={() => openPeek(id)} />
  : <Act icon="terminal" words={tc.openTerminal} tip={tc.terminalTip} keys={kbd('⌘⌥J')} onClick={() => useApp.getState().setFace(id, 'terminal')} />);

/** Something typed in the terminal, before the chat was opened. */
function Offer({ id, aloud, toField }: { id: string; aloud: Aloud; toField: () => void }) {
  const its = useEach(sending.offers, id);
  useEffect(() => { if (its) aloud(its.text === null ? tc.offer.only : `${tc.offer.in}: ${its.text.slice(0, 200)}`); }, [its, aloud]);
  if (!its) return null;
  return (
    <div className="chat-wait is-offer">
      <Icon name="terminal" size={13} stroke={1.7} />
      <span className="chat-wait-w" dir="auto">{its.text === null ? tc.offer.only : its.shell ? <code>! {its.text}</code> : its.text}</span>
      {its.text !== null && <em>{tc.offer.in}</em>}
      <span className="chat-wait-end">
        {its.text === null ? <ToTerminal id={id} /> : <Act icon="arrowDown" words={tc.offer.take} tip={tc.offer.takeTip} onClick={() => { void sending.take(id).then(toField); }} />}
      </span>
    </div>
  );
}

/** What didn't come through, for as long as the field holds what it was about. */
function Notice({ id, mode, goesOn, asks, onSent, toField }: { id: string; mode: string | null; goesOn: boolean; asks: boolean } & Pick<DockProps, 'onSent' | 'toField'>) {
  const its = useEach(sending.notices, id), here = its ? noticeWords(its, mode, goesOn, asks) : null, over = !!its && !here;
  useEffect(() => { if (over) sending.hush(id); }, [id, over]);
  const send = (how: How): void => { void sending.send(id, how); onSent(); toField(); };
  // In the mode that was chosen after all: that is over, whichever comes next.
  const there = its?.act === 'mode' && its.to === mode;
  useEffect(() => { if (there) sending.notices.set(id, undefined); }, [there, id]);
  return (
    <div className="chat-notice" role="status">
      {here && <>
        <Icon name="warning" size={13} stroke={1.8} /><span>{here.words}</span>
        {here.act === 'terminal' ? <ToTerminal id={id} over={its?.why === 'menu' || its?.why === 'request'} /> : here.act && <button type="button" className="chat-btn" onClick={() => send(here.act as How)}>{tc.notice.how[here.act]}</button>}
      </>}
    </div>
  );
}

export interface DockProps {
  term: TerminalInfo;
  chat: ChatState;
  aloud: Aloud;
  box: Ref<HTMLTextAreaElement>;
  /** Claude is stopped, if there is something to stop. */
  stop: () => boolean;
  toField: () => void;
  toPage: () => void;
  turnPage: (by: 1 | -1) => void;
  look: (picture: Picture) => void;
  /** One that is drawn already. */
  large: ChatWhere['look'];
  onSent: () => void;
}

/**
 * Under the conversation: what the session is at, what waits to go in, and the field. It grows upwards: the field stays
 * where it is.
 */
export function Dock({ term, chat, aloud, box, stop, toField, toPage, turnPage, look, large, onSent }: DockProps) {
  const { id, session } = term, { live, pending, turns } = chat, mode = modeNow(term, live), dock = useRef<HTMLDivElement>(null), pause = usePause(term);
  const goesOn = canStop(term, chat), works = stands(term) === 'works' && goesOn, comes = useApp((s) => comingText(s, term) !== null);
  // The pane it is in, where that goes down to the window's bottom: what floats there finds this by it (chat.css).
  const pane = useApp(({ split: { panes, tree } }) => { const at = Math.max(0, panes.findIndex((p) => p.front === `t:${id}`)), { y, h } = fractionalRects(tree)[at]!; return y + h > .999 ? at : null; });

  // What was written in the terminal before the chat came over it: looked at once, as soon as it can be.
  const looks = !!session && !term.asleep && live.bridge === 'on' && live.status !== 'waiting', looked = useRef(false);
  useEffect(() => { if (looks && !looked.current) { looked.current = true; void sending.look(id); } }, [id, looks]);

  const last = useRef(pending);
  last.current = pending;
  const takeLast = useCallback(() => {
    const p = last.current.findLast((x) => x.is !== 'going');
    // One at a time: until it is in the field, the next key would take another one too.
    if (p && !sending.taking.get(id)) void sending.takeBack(id, p.key);
    return !!p;
  }, [id]);
  // Shift+Tab, from the field: to what Claude asks, before anything else. Without that, what goes with its words is before
  // them, then what is said of them and what waits, then the conversation. The line in between has keys of its own.
  const back = useCallback(() => {
    const card = dock.current!.querySelector<HTMLElement>('.chat-card'), all = dock.current!.querySelectorAll<HTMLElement>(':is(.chat-waits, .is-offer, .chat-notice, .chat-chips) button:not(:disabled)');
    if (card) card.focus({ preventScroll: true }); else if (all.length > 0) all[all.length - 1]!.focus(); else toPage();
  }, [toPage]);
  const onKey = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.defaultPrevented || e.key !== 'Tab' || !e.shiftKey || e.target !== e.currentTarget.querySelector('.chat-card, button:not(:disabled)')) return;
    e.preventDefault();
    toPage();
  };

  return (
    <div ref={dock} className="chat-dock" style={{ anchorName: pane === null ? dockOf(id) : `${dockOf(id)}, --chat-dock-${pane}` }} onKeyDown={onKey}>
      <StateLine term={term} chat={chat} pause={pause} aloud={aloud} stop={stop} toField={toField} onSent={onSent} />
      {chat.state !== 'loading' && <Cards id={id} asks={chat.asks} was={chat.was} pause={pause} mode={live.bridge === 'on' ? live.mode : null} chat={chat.key} cwd={session?.cwd ?? term.cwd} look={large} aloud={aloud} toField={toField} toPage={toPage} />}
      <Offer id={id} aloud={aloud} toField={toField} />
      <Waiting id={id} pending={pending} stopped={turns.findLast((t) => !t.left)?.end?.how === 'stopped'} works={works} reads={live.bridge === 'on'} aloud={aloud} toField={toField} />
      <Notice id={id} mode={mode} goesOn={goesOn} asks={live.status === 'waiting' || stands(term) === 'waits'} onSent={onSent} toField={toField} />
      <Field id={id} hint={placeholder(term, live, { asked: chat.asks.length > 0, comes })} session={[session?.sessionId, live.bridge, !!term.asleep].join()} mode={mode} can={live.bridge === 'on'} effort={session?.effort ?? null} model={session?.model ?? null}
        aloud={aloud} box={box} stop={stop} takeLast={takeLast} back={back} turnPage={turnPage} look={look} onSent={onSent} />
    </div>
  );
}
