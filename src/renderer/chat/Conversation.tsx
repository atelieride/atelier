import { Component, Fragment, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from 'react';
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
import { onPage, type ChatFeed, type ChatPlace, type ChatState } from './feed';
import { Find } from './find/Find';
import { chatMenu } from './find/Lens';
import { useFindBox } from './find/open';
import { BY_HAND, useStick } from './follow';
import { promptsOf } from './marks';
import { called } from './opened';
import { backTo, nextIn, placeIn, toStart } from './place';
import { Rail } from './Rail';
import { menuOn } from './rows/Line';
import { tellTip } from './rows/Links';
import { Since, useNews, type News } from './Since';
import { useThere } from './there';
import { FAR, Way } from './way';

/** Earlier turns are asked for when this little is left above, later ones when it is below. */
const AHEAD = 800;
interface HeldProps { page: RefObject<HTMLElement | null>; turns: readonly ChatTurn[]; apart: boolean; density: Density; wide: boolean; alive: boolean; following: boolean; keep: (put: () => void) => void; toEnd: () => void; children: ReactNode }

/** `atTop`: the page was at its very top. */
type Snapshot = ChatPlace & { atTop: boolean };

/**
 * Keeps what is being read where it is when the page changes over it: at another density or width, and when earlier turns
 * come while the page is at its very top. (Anywhere else the browser itself keeps the place when something above grows.) When
 * it isn't in the conversation any more, the page goes to its end; somewhere else in it, whoever went there puts the page.
 */
class Held extends Component<HeldProps> {
  getSnapshotBeforeUpdate(was: HeldProps): Snapshot | null {
    const { page: { current: page }, turns, density, wide, following } = this.props;
    if (!page || following || (was.density === density && was.wide === wide && was.turns[0]?.id === turns[0]?.id)) return null;
    const place = placeIn(page);
    return place && { ...place, atTop: page.scrollTop <= 0 };
  }

  componentDidUpdate(was: HeldProps, _state: unknown, place: Snapshot | null): void {
    const { page: { current: page }, turns, apart, density, wide, alive } = this.props;
    if (!page || !place) return;
    if (!turns.some((t) => t.id === turnOf(place.turn))) { if (!apart && !was.apart) this.props.toEnd(); return; }
    const back = (to: ChatPlace) => this.props.keep(() => { backTo(page, to); });
    if (was.density === density) { if (place.atTop || was.wide !== wide) back(place); return; }
    const turn = turns.find((t) => t.id === place.turn), up = turn && called.get(turn.id), before = turn && rowsOf(turn.items, was.density, alive, up);
    if (!turn || !before?.some((r) => r.id === place.row)) { back(place); return; }
    const row = sameLine(before, rowsOf(turn.items, density, alive, up), turn.items, place.row);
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

const Blocks = memo(function Blocks({ terminalId, turns, density, alive, now, news }: { terminalId: string; turns: readonly ChatTurn[]; density: Density; alive: boolean; now: UnderWay | null; news: News | null }) {
  return blocksOf(turns).map((b) => (
    <Fragment key={b.id}>
      {news?.turn === b.id && <Since terminalId={terminalId} recap={news.recap} />}
      {b.b === 'turn' ? <Turn turn={b.turn} density={density} alive={alive} now={now?.turn === b.turn.id ? now : null} /> : <Left id={b.id} turns={b.turns} density={density} />}
    </Fragment>
  ));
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
  /** Puts the page where `to` says, and holds it there while what is around takes its real height. It follows the end no more. */
  put(to: (page: HTMLElement) => void): void;
  /** Goes to where a turn begins, wherever in the conversation it is. False: there is none, or the page went somewhere else meanwhile. */
  toTurn(turn: string): Promise<boolean>;
  /** Goes to the message of the person's before (-1) or after, from where the page is. */
  message(by: 1 | -1): void;
  /** A picture, as large as there is room for. */
  look(picture: { src: string; label: string }): void;
}
/** What is left of a page when the next one comes. */
const OVERLAP = 48;

/**
 * What was said, from its end: earlier turns come as the page is scrolled up to them. Somebody may go to a turn far from
 * there: then it is around that one, and the later ones come as it is scrolled down. `toField`: the keyboard goes to the
 * field. `past`: it is read with no session, nor a terminal.
 */
export function Conversation({ terminalId, chat, feed, alive, cwd, aloud, ref, toField, past = false }: { terminalId: string; chat: ChatState; feed: ChatFeed; alive: boolean; cwd: string; aloud: Aloud; ref: Ref<Page>; toField: () => void; past?: boolean }) {
  const page = useRef<HTMLDivElement>(null), column = useRef<HTMLDivElement>(null), room = useRef<HTMLDivElement>(null);
  const density = useDensity(), wide = useApp((s) => s.settings.chatWidth === 'wide'), now = useUnderWay(chat, terminalId, density), turns = onPage(chat), apart = chat.apart !== null;
  const [left] = useState(() => feed.place), [since] = useState(() => Date.now());
  const { following, isFollowing, isMoving, toEnd: toBottom, byKey, stay, hold, keep, goes } = useStick(page, column, room, { start: left === null, as: density, apart });
  const put = useCallback<Page['put']>((to) => { const el = page.current; if (el) { hold(); keep(() => to(el)); } }, [hold, keep]);
  const ways = useRef<Way | null>(null), view = useRef<HTMLDivElement>(null);
  const leave = useThere(terminalId, { feed, page, view, put: useCallback((to) => { ways.current?.over(); put(to); }, [put]), density, alive });
  const toEnd = useCallback(() => { leave(); ways.current?.over(); feed.last(); toBottom(); }, [feed, toBottom, leave]);
  const way = ways.current ??= new Way(feed, promptsOf(terminalId, feed), { page: () => page.current, put, toEnd, goes, smooth: () => !reducedMotion() });
  const news = useNews(past ? null : terminalId, chat, turns, following);
  const [large, setLarge] = useState<{ src: string; label: string } | null>(null);
  const finding = useFindBox(terminalId)?.open === true;
  const where = useMemo(() => ({ terminalId, key: chat.key, cwd, hold, look: setLarge, aloud, since, past }), [terminalId, chat.key, cwd, hold, aloud, since, past]);

  useImperativeHandle(ref, () => ({
    focus: () => page.current?.focus({ preventScroll: true }),
    toEnd,
    turn: (by) => { const el = page.current; way.over(); goes(); el?.scrollBy({ top: by * (el.clientHeight - OVERLAP), behavior: reducedMotion() ? 'auto' : 'smooth' }); },
    put: (to) => { way.over(); put(to); },
    toTurn: async (turn) => { way.over(); const there = await feed.reach(turn); if (there) put((el) => toStart(el, turn)); return there; },
    message: (by) => { void way.by(by); },
    look: setLarge
  }), [feed, way, toEnd, put, goes]);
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
  useLayoutEffect(stay, [turns, stay]);

  const more = useCallback(() => {
    const el = page.current;
    if (!el) return;
    if (el.scrollTop < AHEAD) feed.older();
    if (el.scrollHeight - el.scrollTop - el.clientHeight < AHEAD) feed.newer();
  }, [feed]);
  useEffect(more, [more, chat, density]);

  const down = () => {
    const el = page.current;
    if (!el) return;
    way.over();
    if (apart || reducedMotion() || isMoving() || el.scrollHeight - el.scrollTop - el.clientHeight > FAR * el.clientHeight) toEnd();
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
    if (e.key === 'End' || (e.metaKey && e.key === 'ArrowDown')) { way.over(); if (apart) { e.preventDefault(); toEnd(); } else byKey(e); }
    // The first of them would be a page away, and earlier ones would come for it.
    const next = e.key === 'Tab' && !e.shiftKey ? nextIn(e.currentTarget) : null;
    if (next) { e.preventDefault(); next.focus(); }
  };

  const going = apart ? [] : chat.pending.filter((p) => p.is === 'going'), none = turns.length === 0 && going.length === 0;
  const toTerminal = !past && <button type="button" className="chat-btn" onClick={() => useApp.getState().setFace(terminalId, 'terminal')}><Icon name="terminal" size={13} stroke={1.7} />{tc.openTerminal}</button>;
  return (
    <WhereProvider value={where}>
      <div ref={view} className="chat-view">
        <Rail terminalId={terminalId} chat={chat} feed={feed} way={way} page={page} column={column} following={following} />
        <div ref={page} className="chat-scroll" role="log" aria-label={tc.region} aria-live="off" tabIndex={0} onScroll={more} onKeyDown={onKey} onContextMenu={menuOn(() => chatMenu(terminalId))}>
          <Held page={page} turns={turns} apart={apart} density={density} wide={wide} alive={alive} following={following} keep={keep} toEnd={toEnd}>
            <div ref={column} className={`chat-col is-${density}${apart ? ' is-apart' : ''}`}>
              {chat.fetching && <div className="chat-older">{tc.older}</div>}
              <Blocks terminalId={terminalId} turns={turns} density={density} alive={alive} now={now} news={news} />
              {chat.coming && <div className="chat-older">{tc.newer}</div>}
              {going.map((p) => <Going key={p.key} message={p} />)}
            </div>
          </Held>
          <div ref={room} className="chat-room" aria-hidden="true" />
          {none && (chat.state === 'loading' ? <div className="chat-empty is-late">{tc.loading}</div>
            : past ? <div className="chat-empty"><b>{chat.state === 'unreadable' ? tc.unreadable : tc.past.none}</b></div>
            : <div className="chat-empty"><b>{chat.state === 'unreadable' ? tc.unreadable : tc.empty}</b><span>{chat.state === 'unreadable' ? tc.inTerminal : tc.emptyHint}</span>{chat.state === 'unreadable' && toTerminal}</div>)}
        </div>
        {!following && !none && <button type="button" className="chat-latest" data-tip={tc.latestTip} onClick={down}><Icon name="arrowDown" size={13} stroke={1.9} />{tc.latest}</button>}
        {finding && <Find id={terminalId} feed={feed} page={page} view={view} put={put} isFollowing={isFollowing} density={density} alive={alive} toField={toField} />}
      </div>
      {!none && chat.state === 'unreadable' && <div className="chat-bar" role="status"><Icon name="warning" size={13} stroke={1.8} /><span>{tc.noMore}.{!past && ` ${tc.inTerminal}.`}</span>{toTerminal}</div>}
      {large && <Large {...large} onClose={() => setLarge(null)} />}
    </WhereProvider>
  );
}
