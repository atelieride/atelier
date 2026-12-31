import { useMemo } from 'react';
import { tchat as tc } from '../../i18n/chat';
import { Words } from '../markdown/Words';
import { answers } from './answers';
import { OneOf, type CardOf } from './Asking';
import { More, Scrolls, What } from './Box';
import { hides } from './hides';
import { shown } from './shown';
import { intoModes, type Plan as Ask } from './words';

/** Whether a plan is there as Claude wrote it; read once, however often its card comes in front. */
const raws = new WeakMap<Ask, boolean>();
function isRaw(ask: Ask): boolean {
  const known = raws.get(ask) ?? hides(ask.md);
  raws.set(ask, known);
  return known;
}

/** Claude's plan: nothing changes before the person says how to go on. */
export function Plan(of: CardOf<Ask>) {
  const { id, ask } = of, is = tc.cards.plan, does = tc.mode.does, raw = isRaw(ask);
  const { md, more } = useMemo(() => ({ md: raw ? { t: 'words' as const, text: ask.md } : shown(ask.md, 'words'), more: ask.more?.trim() ? { t: 'words' as const, text: ask.more } : null }), [ask, raw]);
  const ways = ask.by === null ? null : intoModes(ask).map((then, i) => ({ label: is.into[then], tip: does[then], kind: i === 0 ? 'go' as const : 'plain' as const, does: () => { void answers.give(id, ask, { a: 'plan', then }); } }));
  return (
    <OneOf of={of} tone="question" glyph="plan" title={is.title} ways={ways}
      instead={{ way: is.change, tip: is.changeTip, label: is.changes, hint: is.changesHint, send: is.send, empty: false, does: (words) => { void answers.give(id, ask, { a: 'change', words }); } }}>
      {raw && <p className="chat-card-note">{is.raw}</p>}
      {typeof md === 'string' ? <Scrolls label={is.what} className="is-plan" about><Words id={`${id}:plan:${ask.n}`} md={md} whole /></Scrolls> : <What is={md} label={is.what} />}
      {more && <More is={more} label={is.also} />}
      {!ways && <p className="chat-card-note">{tc.cards.onlyThere}</p>}
    </OneOf>
  );
}
