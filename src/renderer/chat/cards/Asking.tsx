// What the cards of all requests have in common: who asks, what came of an answer, and what is left of one that nobody
// asks any more. And the card of those that are answered with one of a few.
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Ask } from '@shared/chat/asks';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { openPeek } from '../peek';
import { answers, type Own } from './answers';
import { Bits } from './Box';
import { Card, Press, type CardProps } from './Card';
import { Say } from './Say';
import { asker, byFigure, notIn, whereAnswered } from './words';

/** What a card is given: its request, what the person did in it so far, and its place among those that are open. */
export interface CardOf<T> {
  id: string;
  ask: T;
  own: Own;
  /** It isn't asked any more. */
  over: boolean;
  which: readonly [number, number] | null;
  leave: () => void;
  /** Words that went nowhere are for the field. */
  toDraft: (words: string) => void;
}

/** Why the last answer did nothing. */
const failed = ({ not }: Own): string | null => (not === null ? null : notIn(not === 'lost' ? null : not));
const digits = (n: number): string => Array.from({ length: n }, (_, i) => i + 1).join(' ');
/** The keys of so many choices, in words. */
export const keysOf = (n: number): string => tc.cards.keys(digits(n));

/** The card itself: as it is asked, and as it is after. `back`: the keyboard leaves it. */
export function cardOf({ id, ask, own, over, which, leave }: CardOf<Ask>, its: Pick<CardProps, 'glyph' | 'title' | 'hint' | 'keys' | 'pick'> & { tone: 'permission' | 'question' }, back = leave): Omit<CardProps, 'children'> {
  if (!over) return { of: ask, who: asker(ask.who), which, leave: back, ...its };
  const close = <Press kind="quiet" label={tc.close} tip={tc.close} onPress={() => { answers.drop(id, ask.n); leave(); }}><Icon name="x" size={13} stroke={1.8} /></Press>;
  return { of: 'over', tone: 'over', glyph: its.glyph, title: failed(own) ?? (own.in && whereAnswered(own.in)) ?? tc.cards.gone, who: its.title, end: close, leave: back };
}

/** What was pressed did nothing: why. */
export const NotDone = ({ why }: { why: string | null }) => (why === null ? null : <p className="chat-card-not" role="status"><Icon name="warning" size={13} stroke={1.8} />{why}</p>);
/** The last answer did nothing. */
export const NotIn = ({ own }: { own: Own }) => <NotDone why={failed(own)} />;

/** What was written for a request that is over, before those words; `alone`: for one that takes none now. */
export const Stays = ({ alone = false }: { alone?: boolean }) => <p className="chat-card-note">{alone ? tc.cards.staysAlone : tc.cards.stays}</p>;
/** They are for the field. */
export const ToDraft = ({ words, toDraft, off = false }: { words: string; toDraft: (words: string) => void; off?: boolean }) => <Press tip={tc.cards.toFieldTip} off={off} onPress={() => toDraft(words)}>{tc.cards.toField}</Press>;

/** The same request where Claude Code draws it. `only`: it can't be answered here. */
export const InTerminal = ({ id, only = false, tip = tc.cards.inTerminalTip }: { id: string; only?: boolean; tip?: string }) => (
  <Press kind={only ? 'go' : 'quiet'} label={tc.cards.inTerminal} tip={tip} onPress={() => openPeek(id)}><Icon name="terminal" size={14} stroke={1.7} /><span className={only ? undefined : 'chat-press-w'}>{tc.cards.inTerminal}</span></Press>
);

/** All there is to do about it here. */
export const OnlyThere = ({ id, tip }: { id: string; tip?: string }) => <div className="chat-acts"><InTerminal id={id} only tip={tip} /></div>;

/** One of the answers to a request. */
export interface Way { label: string; tip: string; kind: 'go' | 'plain' | 'quiet'; does: () => void }
/** The last of them, which has words of the person's. `empty`: none is an answer too. `alone`: this once it takes none. */
export interface Instead { way: string; tip: string; label: string; hint: string; send: string; empty: boolean; alone?: boolean | undefined; does: (words: string) => void }

/** A request that is answered with one of a few. `ways`: null where it can't be from here. */
export function OneOf({ of, tone, glyph, title, ways, instead, children }: { of: CardOf<Ask>; ways: readonly Way[] | null; instead: Instead; children: ReactNode } & Pick<CardProps, 'glyph' | 'title'> & { tone: 'permission' | 'question' }) {
  const { id, ask, own, over, leave, toDraft } = of, busy = own.is !== null, words = own.words.trim(), say = useRef<HTMLTextAreaElement>(null);
  // The keyboard goes there with the hand that opened it, and is in no hurry otherwise.
  const opens = useRef(false), open = (): void => { opens.current = true; answers.set(id, ask, { open: true }); };
  useLayoutEffect(() => { if (opens.current && say.current) { opens.current = false; say.current.focus({ preventScroll: true }); say.current.scrollIntoView({ block: 'nearest' }); } });
  const last: Way = instead.alone ? { label: instead.send, tip: instead.tip, kind: 'quiet', does: () => instead.does('') } : { label: instead.way, tip: instead.tip, kind: 'quiet', does: open }, figures = byFigure(ways ?? [], last);
  const press = (w: Way, n: number) => { const at = figures.indexOf(w) + 1; return <Press key={n} kind={w.kind} keys={at > 0 ? String(at) : undefined} tip={w.tip} off={busy} onPress={w.does}><Bits text={w.label} /></Press>; };
  const back = (): void => { if (own.open && !words) answers.set(id, ask, { open: false, words: '' }); leave(); };
  const send = (): void => { if (words || instead.empty) instead.does(words); };
  // What was being written has no answer to go with: it is for the field.
  const stays = over || !!instead.alone;
  return (
    <Card {...cardOf(of, { tone, glyph, title, keys: figures.length > 0 ? keysOf(figures.length) : null, pick: (n) => { if (!busy) figures[n - 1]?.does(); } }, back)}>
      {!over && <>
        {children}
        <NotIn own={own} />
        <div className="chat-acts">
          {ways?.map(press)}
          <span className="chat-acts-end">{ways && press(last, ways.length)}<InTerminal id={id} only={!ways?.length} /></span>
        </div>
      </>}
      {stays && words !== '' && <Stays alone={!over} />}
      {(stays ? words !== '' : own.open) && (
        <div className="chat-card-say">
          <Say ref={say} id={id} label={instead.label} hint={instead.hint} value={own.words} onChange={(w) => answers.set(id, ask, { words: w })} onEnter={stays || busy ? undefined : send} />
          {stays ? <ToDraft words={own.words} toDraft={toDraft} off={!over && busy} /> : <Press off={busy || (!words && !instead.empty)} onPress={send}>{instead.send}</Press>}
        </div>
      )}
    </Card>
  );
}
