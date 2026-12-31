import { Component, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from 'react';
import type { ChatTurn } from '@shared/chat/types';
import { rowsOf, type Density } from '@shared/chat/work';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { reducedMotion } from '../motion';
import { useApp } from '../store';
import type { Aloud } from './aloud';
import { atWork, stands, underWay } from './at-work';
import { Going } from './Going';
import { Left, Turn, type UnderWay } from './Turn';
import { blocksOf, turnOf } from './blocks';
import { WhereProvider } from './context';
import { sameLine, useDensity } from './density';
import { densityMenu } from './Eye';
import type { ChatFeed, ChatPlace, ChatState } from './feed';
import { BY_HAND, useStick } from './follow';
import { backTo, nextIn, placeIn } from './place';
import { menuOn } from './rows/Line';
import { tellTip } from './rows/Links';

/** Earlier turns are asked for when this little is left above. */
const AHEAD = 800;
/** Farther than this many screens from the end, it is reached at once. */
const FAR = 3;

interface HeldProps { page: RefObject<HTMLElement | null>; turns: readonly ChatTurn[]; density: Density; alive: boolean; following: boolean; keep: (put: () => void) => void; toEnd: () => void; children: ReactNode }

/** `atTop`: the page was at its very top. */
type Snapshot = ChatPlace & { atTop: boolean };

/**
 * Keeps what is being read where it is when the page changes over it: at another density, and when earlier turns come
 * while the page is at its very top. (Anywhere else the browser itself keeps the place when something above grows.) When
 * it isn't in the conversation any more, the page goes to its end.
 */
class Held extends Component<HeldProps> {
  getSnapshotBeforeUpdate(was: HeldProps): Snapshot | null {
    const { page: { current: page }, turns, density, following } = this.props;
    if (!page || following || (was.density === density && was.turns[0]?.id === turns[0]?.id)) return null;
    const place = placeIn(page);
    return place && { ...place, atTop: page.scrollTop <= 0 };
  }

  componentDidUpdate(was: HeldProps, _state: unknown, place: Snapshot | null): void {
    const { page: { current: page }, turns, density, alive } = this.props;
    if (!page || !place) return;
    if (!turns.some((t) => t.id === turnOf(place.turn))) { this.props.toEnd(); return; }
    const back = (to: ChatPlace) => this.props.keep(() => { backTo(page, to); });
    if (was.density === density) { if (place.atTop) back(place); return; }
    const turn = turns.find((t) => t.id === place.turn), before = turn && rowsOf(turn.items, was.density, alive);
    if (!turn || !before?.some((r) => r.id === place.row)) { back(place); return; }
    const row = sameLine(before, rowsOf(turn.items, density, alive), turn.items, place.row);
    // No line of the turn is left after it: how the turn ended is what follows, or the next one.
    const last = row ?? [...page.querySelectorAll<HTMLElement>(`[data-turn="${CSS.escape(turn.id)}"] > :is([data-row="end"], [data-row="strip"], [data-row="ops"])`)][0]?.dataset.row;
    const next = turns[turns.indexOf(turn) + 1];
    back(last !== undefined || !next ? { ...place, row: last ?? place.row } : { turn: next.id, row: '', top: place.top });
  }

  render(): ReactNode { return this.props.children; }
}

/** A picture as large as the chat allows, until a click or Escape. */
function Large({ src, label, onClose }: { src: string; label: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const was = document.activeElement;
    box.current?.focus();
    return () => { if (was instanceof HTMLElement && was.isConnected) was.focus(); };
  }, []);
  return (
    <div ref={box} className="chat-large" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <img src={src} alt={label} draggable={false} />
      <button type="button" className="chat-x" aria-label={tc.close} data-tip={tc.close} onClick={onClose}><Icon name="x" size={14} stroke={1.8} /></button>
    </div>
  );
}

const Blocks = memo(function Blocks({ turns, density, alive, now }: { turns: readonly ChatTurn[]; density: Density; alive: boolean; now: UnderWay | null }) {
  return blocksOf(turns).map((b) => (b.b === 'turn' ? <Turn key={b.id} turn={b.turn} density={density} alive={alive} now={now?.turn === b.turn.id ? now : null} /> : <Left key={b.id} id={b.id} turns={b.turns} density={density} />));
});

/** The last turn, when Claude is at work on it. */
function useUnderWay({ turns, live, asks }: ChatState, terminalId: string, density: Density): UnderWay | null {
  const is = useApp((s) => stands(s.terminals.find((t) => t.id === terminalId))), on = is === null ? null : underWay(turns, live), asked = asks.some((a) => a.who === null && a.k !== 'something');
  return useMemo(() => on && { ...atWork(on.items, live, density, is === 'waits', asked), turn: on.id, live, waits: is === 'waits' }, [on?.id, on?.items, live, density, is, asked]);
}

/** What the rest of the chat does with it. */
export interface Page {
  focus(): void;
  toEnd(): void;
  /** A page up (-1) or down. */
  turn(by: 1 | -1): void;
  /** A picture, as large as there is room for. */
  look(picture: { src: string; label: string }): void;
}
/** What is left of a page when the next one comes. */
const OVERLAP = 48;

/** What was said, from its end: earlier turns come as the page is scrolled up to them. `toField`: the keyboard goes to the field. */
export function Conversation({ terminalId, chat, feed, alive, cwd, aloud, ref, toField }: { terminalId: string; chat: ChatState; feed: ChatFeed; alive: boolean; cwd: string; aloud: Aloud; ref: Ref<Page>; toField: () => void }) {
  const page = useRef<HTMLDivElement>(null), column = useRef<HTMLDivElement>(null), room = useRef<HTMLDivElement>(null);
  const density = useDensity(), now = useUnderWay(chat, terminalId, density);
  const [left] = useState(() => feed.place), [since] = useState(() => Date.now());
  const { following, isFollowing, isMoving, toEnd, byKey, stay, hold, keep, goes } = useStick(page, column, room, { start: left === null, as: density });
  const [large, setLarge] = useState<{ src: string; label: string } | null>(null);
  const where = useMemo(() => ({ terminalId, key: chat.key, cwd, hold, look: setLarge, aloud, since }), [terminalId, chat.key, cwd, hold, aloud, since]);

  useImperativeHandle(ref, () => ({
    focus: () => page.current?.focus({ preventScroll: true }),
    toEnd,
    turn: (by) => { const el = page.current; goes(); el?.scrollBy({ top: by * (el.clientHeight - OVERLAP), behavior: reducedMotion() ? 'auto' : 'smooth' }); },
    look: setLarge
  }), [toEnd, goes]);
  useEffect(() => () => tellTip(null), []);

  // Back where it was left.
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    if (left) keep(() => { backTo(el, left); });
    return () => { feed.place = isFollowing() ? null : placeIn(el); };
  }, [feed, left, keep, isFollowing]);

  // Another conversation in the same terminal starts at its end.
  const key = useRef(chat.key);
  useLayoutEffect(() => { if (key.current !== null && chat.key !== null && key.current !== chat.key) toEnd(); key.current = chat.key ?? key.current; }, [chat.key, toEnd]);

  // What comes is followed at once, not at the next look at the page's size: earlier turns aren't asked for in between.
  useLayoutEffect(stay, [chat.turns, stay]);

  const more = useCallback(() => { const el = page.current; if (el && el.scrollTop < AHEAD) feed.older(); }, [feed]);
  useEffect(more, [more, chat, density]);

  const down = () => {
    const el = page.current;
    if (!el) return;
    if (reducedMotion() || isMoving() || el.scrollHeight - el.scrollTop - el.clientHeight > FAR * el.clientHeight) toEnd();
    else {
      // Turns take their real height as they come in sight: where the end was isn't always where it is. Moved by hand meanwhile, the page stays there.
      const going = new AbortController(), over = () => going.abort(), { signal } = going;
      el.addEventListener('scrollend', () => { over(); if (el.scrollHeight - el.scrollTop - el.clientHeight < el.clientHeight / 2) toEnd(); }, { signal });
      for (const e of BY_HAND) el.addEventListener(e, over, { signal, passive: true });
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
    toField();
  };

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Tab') tellTip(null);
    if (e.target !== e.currentTarget) return;
    if (e.key === 'End' || (e.metaKey && e.key === 'ArrowDown')) byKey(e);
    // The first of them would be a page away, and earlier ones would come for it.
    const next = e.key === 'Tab' && !e.shiftKey ? nextIn(e.currentTarget) : null;
    if (next) { e.preventDefault(); next.focus(); }
  };

  const going = chat.pending.filter((p) => p.is === 'going'), none = chat.turns.length === 0 && going.length === 0;
  const toTerminal = <button type="button" className="chat-btn" onClick={() => useApp.getState().setFace(terminalId, 'terminal')}><Icon name="terminal" size={13} stroke={1.7} />{tc.openTerminal}</button>;
  return (
    <WhereProvider value={where}>
      <div className="chat-view">
        <div ref={page} className="chat-scroll" role="log" aria-label={tc.region} aria-live="off" tabIndex={0} onScroll={more} onKeyDown={onKey} onContextMenu={menuOn(() => densityMenu(density))}>
          <Held page={page} turns={chat.turns} density={density} alive={alive} following={following} keep={keep} toEnd={toEnd}>
            <div ref={column} className={`chat-col is-${density}`}>
              {chat.fetching && <div className="chat-older">{tc.older}</div>}
              <Blocks turns={chat.turns} density={density} alive={alive} now={now} />
              {going.map((p) => <Going key={p.key} message={p} />)}
            </div>
          </Held>
          <div ref={room} className="chat-room" aria-hidden="true" />
          {none && (chat.state === 'loading' ? <div className="chat-empty is-late">{tc.loading}</div>
            : <div className="chat-empty"><b>{chat.state === 'unreadable' ? tc.unreadable : tc.empty}</b><span>{chat.state === 'unreadable' ? tc.inTerminal : tc.emptyHint}</span>{chat.state === 'unreadable' && toTerminal}</div>)}
        </div>
        {!following && !none && <button type="button" className="chat-latest" data-tip={tc.latestTip} onClick={down}><Icon name="arrowDown" size={13} stroke={1.9} />{tc.latest}</button>}
      </div>
      {!none && chat.state === 'unreadable' && <div className="chat-bar" role="status"><Icon name="warning" size={13} stroke={1.8} /><span>{tc.noMore}. {tc.inTerminal}.</span>{toTerminal}</div>}
      {large && <Large {...large} onClose={() => setLarge(null)} />}
    </WhereProvider>
  );
}
