// What Claude asks before it goes on, over the field: one request at a time, in the order its terminal has them.
import { Component, memo, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import type { AnsweredIn, Ask } from '@shared/chat/asks';
import { tchat as tc } from '../../i18n/chat';
import { leaveKeyboard } from '../../pane-focus';
import { useApp } from '../../store';
import type { Aloud } from '../aloud';
import { WhereProvider, type ChatWhere } from '../context';
import { drafts, EMPTY, joined } from '../draft';
import { useEach } from '../each';
import { sending } from '../sending';
import { useUntil } from '../until';
import { answers, leftOf, ownOf, type Own } from './answers';
import { OnlyThere, type CardOf } from './Asking';
import { Card } from './Card';
import { Limit } from './Limit';
import type { Pause } from './pause';
import { Permission } from './Permission';
import { Plan } from './Plan';
import { Questions } from './Questions';
import { shown } from './shown';
import { asker, somethingFor, titleOf, waitsFor } from './words';
import './cards.css';

/** The keyboard stays with the card it is on, whatever changes in it; `lost`: that card is gone. */
class Keeps extends Component<{ box: RefObject<HTMLElement | null>; lost: () => void; children: ReactNode }> {
  private has(): boolean { return !!this.props.box.current?.contains(document.activeElement); }
  getSnapshotBeforeUpdate(): HTMLElement | null { return this.has() ? document.activeElement!.closest<HTMLElement>('.chat-card') : null; }
  componentDidUpdate(_props: unknown, _state: unknown, on: HTMLElement | null): void {
    if (on === null || this.has()) return;
    if (on.isConnected) on.focus({ preventScroll: true }); else this.props.lost();
  }
  render(): ReactNode { return this.props.children; }
}

/** What is read out as a request comes. */
function spoken(ask: Ask): string {
  if (ask.k === 'permission') return [titleOf(ask), asker(ask.who)].filter(Boolean).join(' ');
  if (ask.k === 'something') return somethingFor(ask.who);
  return ask.k === 'question' ? `${waitsFor(ask)}. ${shown(ask.questions[0]!.question, 'words')}` : waitsFor(ask);
}

/** Claude Code is in the mode a plan was approved into by then, and tells of it; later than `LATE_MS` it may be another for other reasons. */
const THERE_MS = 1500, LATE_MS = 8000;
/** A plan that went on in another mode than the one chosen: the person hears of it. */
function useModeAfter(id: string, mode: string | null): void {
  const its = useEach(answers.modes, id);
  useUntil(its ? its.at + THERE_MS : null);
  useEffect(() => {
    const gone = its ? Date.now() - its.at : 0;
    if (!its || gone < THERE_MS) return;
    answers.modes.set(id, undefined);
    if (mode !== null && mode !== its.to && gone < LATE_MS) sending.unlike(id, its.to);
  });
}

const nothing = (): void => {};

export interface CardsProps {
  id: string;
  asks: readonly Ask[];
  was: { n: number; in: AnsweredIn } | null;
  /** The usage limit that holds it. */
  pause: Pause | null;
  /** The mode Claude Code says it is in; null: nobody tells. */
  mode: string | null;
  /** The conversation's name in main, and its folder: a plan names files. */
  chat: string | null;
  cwd: string;
  /** A picture of a plan's, as large as it is. */
  look: ChatWhere['look'];
  aloud: Aloud;
  toField: () => void;
  toPage: () => void;
}

export const Cards = memo(function Cards({ id, asks, was, pause, mode, chat, cwd, look, aloud, toField, toPage }: CardsProps) {
  const where = useMemo((): ChatWhere => ({ terminalId: id, key: chat, cwd, hold: nothing, look, aloud: nothing, since: Infinity, past: false }), [id, chat, cwd, look]);
  useModeAfter(id, mode);
  const all = useEach(answers.all, id), front = asks[0], left = leftOf(all, asks, was), box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => answers.settle(id, asks, was), [id, asks, was, all]);
  useEffect(() => { if (front) aloud(spoken(front)); }, [front, aloud]);
  // Where the whole of it has no room, another begins at its first line.
  useLayoutEffect(() => { box.current!.scrollTop = 0; }, [front?.n]);
  // The chat goes, and nobody asked for the terminal: a key meant for a card isn't for what Claude Code shows there.
  useLayoutEffect(() => () => { if (box.current?.contains(document.activeElement) && useApp.getState().chatFaces.includes(id)) leaveKeyboard(id); }, [id]);

  // The card that had the keyboard is gone. Answered here, what comes next is for the field; else a key was on its way to
  // the card: it goes where it does nothing.
  const limit = useEach(answers.limits, id), off = limit?.is === 'off' && limit.since === pause?.since;
  const mine = off || was?.in === 'chat' || !!all?.some((o) => o.is !== null && !asks.some((a) => a.n === o.ask.n));
  const card = (ask: Ask, own: Own, over: boolean) => {
    const its: Omit<CardOf<Ask>, 'ask'> = { id, own, over, which: !over && asks.length > 1 ? [1, asks.length] : null, leave: toField, toDraft: (words) => { drafts.set(id, joined(drafts.get(id), { ...EMPTY, text: words.trim() })); answers.drop(id, ask.n); toField(); } };
    switch (ask.k) {
      case 'permission': return <Permission key={ask.n} ask={ask} {...its} />;
      case 'question': return <Questions key={ask.n} ask={ask} aloud={aloud} {...its} />;
      case 'plan': return <Plan key={ask.n} ask={ask} {...its} />;
      case 'something': return <Card key={ask.n} of={ask} tone="permission" glyph="helper" title={somethingFor(ask.who)} which={its.which} leave={toField}><p className="chat-card-note">{tc.cards.onlyThere}</p><OnlyThere id={id} /></Card>;
    }
  };
  return (
    <div ref={box} className="chat-cards">
      <WhereProvider value={where}>
        <Keeps box={box} lost={mine ? toField : toPage}>
          {[...(front ? [card(front, ownOf(all, front), false)] : pause && pause.is !== 'off' ? [<Limit key="limit" id={id} pause={pause} leave={toField} />] : []), ...left.map((o) => card(o.ask, o, true))]}
        </Keeps>
      </WhereProvider>
    </div>
  );
});
