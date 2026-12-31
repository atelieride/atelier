import { useMemo } from 'react';
import { tchat as tc } from '../../i18n/chat';
import { pathHere } from '../files';
import { Lines } from '../rows/Step';
import { answers } from './answers';
import { OneOf, type CardOf } from './Asking';
import { Bits, More, What } from './Box';
import { shown } from './shown';
import { denialOf, held, offerWords, titleOf, type Permission as Ask } from './words';

/** Claude wants to do something. */
export function Permission(of: CardOf<Ask>) {
  const { id, ask } = of, its = useMemo(() => held(ask), [ask]), { tip, none, label, hint } = denialOf(ask.who);
  // What isn't all there can't be allowed by what is seen of it.
  const ways = ask.by === null ? null : !its.whole ? [] : [
    { label: tc.cards.once, tip: tc.cards.onceTip, kind: 'go' as const, does: () => { void answers.give(id, ask, { a: 'once' }); } },
    ...ask.offers.map((offer) => ({ ...offerWords(offer), kind: 'plain' as const, does: () => { void answers.give(id, ask, { a: 'always', offer }); } }))
  ];
  return (
    <OneOf of={of} tone="permission" glyph="lock" title={titleOf(ask)} ways={ways}
      instead={{ way: tc.cards.denies, tip: ask.wordless ? none : tip, label, hint, send: tc.cards.deny, empty: true, alone: ask.wordless, does: (words) => { void answers.give(id, ask, { a: 'no', words }); } }}>
      {ask.why !== null && <p className="chat-card-why"><b>{ask.who === null ? tc.cards.says : tc.cards.agentSays}</b> <Bits text={shown(ask.why, 'words')} /></p>}
      {its.over !== null && (
        <div className="chat-card-path"><span className="mono" data-tip={its.over}><Bits text={shown(pathHere(its.over), 'code')} /></span>{its.is?.t === 'change' && <Lines added={its.is.added} removed={its.is.removed} />}</div>
      )}
      {its.is !== null && <What is={its.is} />}
      {its.more !== null && <More is={its.more} label={tc.cards.more} />}
      {its.note !== null && <p className="chat-card-note">{its.note}</p>}
      {!ways?.length && <p className="chat-card-note">{ways ? tc.cards.notWhole : tc.cards.onlyThere}</p>}
    </OneOf>
  );
}
