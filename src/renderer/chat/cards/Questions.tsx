// Claude's questions, a page for each: what can be chosen, a look at each where Claude gave one, and words in their place.
import { useContext, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import type { Ask as Any } from '@shared/chat/asks';
import type { Asked } from '@shared/chat/types';
import { tchat as tc } from '../../i18n/chat';
import { fenceLanguage } from '../../markdown/text';
import type { Aloud } from '../aloud';
import { answers, pickOf } from './answers';
import { cardOf, InTerminal, keysOf, NotIn, Stays, ToDraft, type CardOf } from './Asking';
import { Bits, Code } from './Box';
import { Card, Hears, Press } from './Card';
import { answerOf, picked, wrote, type Picked } from './picks';
import { Say } from './Say';
import { shown } from './shown';

type Ask = Extract<Any, { k: 'question' }>;
const words = (s: string): string => shown(s, 'words');

/** `onLook`: that one is under the pointer, or has the keyboard; null: none is. */
function Options({ q, pick, off, onPick, onLook }: { q: Asked; pick: Picked; off: boolean; onPick: (n: number) => void; onLook: (n: number | null) => void }) {
  const { deaf, hears } = useContext(Hears), one = !q.several, at = pick.at[0] ?? 0;
  // As anywhere: among those of which one is chosen the arrows choose, among the others they only move.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key], all = [...e.currentTarget.children] as HTMLElement[], from = all.indexOf(e.target as HTMLElement);
    if (by === undefined || from < 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    const to = (from + by + all.length) % all.length;
    all[to]!.focus();
    if (one && !off && !deaf) onPick(to);
  };
  const press = (e: MouseEvent, n: number): void => { if (!off && hears(e)) onPick(n); };
  return (
    <div className="chat-opts" role={one ? 'radiogroup' : 'group'} aria-label={words(q.question)} onKeyDown={onKeyDown} onPointerLeave={() => onLook(null)} onBlur={() => onLook(null)}>
      {q.options.map((o, n) => (
        <button key={n} type="button" role={one ? 'radio' : 'checkbox'} aria-checked={pick.at.includes(n)} aria-disabled={off || deaf} tabIndex={one && n !== at ? -1 : 0} data-digit={n + 1} className="chat-opt" onClick={(e) => press(e, n)} onPointerEnter={() => onLook(n)} onFocus={() => onLook(n)}>
          <i aria-hidden="true" /><span><Bits text={words(o.label)} />{o.description && o.description !== o.label && <small><Bits text={words(o.description)} /></small>}</span><kbd aria-hidden="true">{n + 1}</kbd>
        </button>
      ))}
    </div>
  );
}

/** One that is all code says of which kind. */
const FENCED = /^\s*(`{3,}|~{3,})([\w+#.-]*)[ \t]*\n([\s\S]*?)\n?[ \t]*\1\s*$/;
const MOST = 14;
/** What one of them would be like, in a box as tall whichever it is. */
function Look({ q, n }: { q: Asked; n: number }) {
  const all = useMemo(() => q.options.map(({ preview }) => { const m = FENCED.exec(preview ?? ''); return m ? { text: m[3]!, lang: fenceLanguage(m[2]) } : { text: preview ?? '', lang: null }; }), [q]);
  const lines = Math.min(MOST, Math.max(...all.map((x) => x.text.split('\n').length))), its = all[n]!, label = tc.cards.question.look(words(q.options[n]!.label));
  return (
    <div className="chat-look">
      <b><Bits text={label} /></b>
      <div className="chat-look-in mono" role="group" aria-label={label} style={{ '--lines': lines } as CSSProperties}>{its.text.trim() ? <Code key={n} {...its} /> : <span className="chat-card-note">{tc.cards.question.noLook}</span>}</div>
    </div>
  );
}

export function Questions(of: CardOf<Ask> & { aloud: Aloud }) {
  const { id, ask, own, over, which, leave, toDraft, aloud } = of, { questions } = ask, is = tc.cards.question;
  const count = questions.length, page = Math.min(own.page, count - 1), q = questions[page]!, pick = pickOf(own, page), full = answerOf(q, pick).length > 0;
  const can = ask.by !== null, off = !can || own.is !== null, last = page === count - 1, any = q.options.length;
  const left = own.words.trim() !== '', look = !over && q.options.some((o) => o.preview?.trim());
  const say = useRef<HTMLTextAreaElement>(null), go = useRef<HTMLButtonElement>(null), [looked, setLooked] = useState<number | null>(null);
  const put = (p: Picked): void => answers.pick(id, ask, page, p), title = words(q.question);
  const turn = (to: number): void => { answers.set(id, ask, { page: to }); setLooked(null); aloud(`${is.page(to + 1, count)}. ${words(questions[to]!.question)}`); };
  const on = (): void => { if (!full || off) return; if (last) void answers.give(id, ask, { a: 'answers', answers: questions.map((x, n) => answerOf(x, pickOf(own, n))) }); else turn(page + 1); };
  /** What is written is the answer again. */
  const mean = (): void => { if (!off && !pick.meant && pick.words.trim()) put(wrote(q, pick, pick.words)); };
  // A figure picks, and Enter goes on from there; the one after the last is for words.
  const byKey = (n: number): void => {
    if (off || n < 1 || n > any + 1) return;
    if (n > any) { mean(); say.current?.focus(); return; }
    put(picked(q, pick, n - 1));
    go.current?.focus({ preventScroll: true });
  };
  const hint = [count > 1 && (which ? is.pageOf : is.page)(page + 1, count), q.several && is.any].filter(Boolean).join(', ');
  return (
    <Card {...cardOf(of, { tone: 'question', glyph: 'ask', title, hint: hint || null, keys: can ? (hint ? is.keys : keysOf)(any + 1) : null, pick: byKey })}>
      {(!over || left) && <div key="asks" className={`chat-asks${q.several ? ' is-several' : ''}${look ? ' has-look' : ''}`}>
        {over ? <Stays /> : <Options key={page} q={q} pick={pick} off={off} onPick={(n) => put(picked(q, pick, n))} onLook={setLooked} />}
        {(over || can) && (
          <div key="say" className={over ? 'chat-card-say' : `chat-opt is-else${pick.meant ? ' is-on' : ''}`} onClick={over ? undefined : () => { mean(); say.current?.focus(); }}>
            {!over && <i aria-hidden="true" />}
            <Say key={page} ref={say} id={id} label={over ? tc.cards.yours : is.other} hint={is.otherHint} value={over ? own.words : pick.words} onChange={(w) => (over ? answers.set(id, ask, { words: w }) : put(wrote(q, pick, w)))} onEnter={over ? undefined : on} />
            {over ? <ToDraft words={own.words} toDraft={toDraft} /> : <kbd aria-hidden="true">{any + 1}</kbd>}
          </div>
        )}
        {look && <Look q={q} n={Math.min(looked ?? pick.at[0] ?? 0, any - 1)} />}
      </div>}
      {!over && !can && <p className="chat-card-note">{tc.cards.onlyThere}</p>}
      {!over && <NotIn own={own} />}
      {!over && (
        <div className="chat-acts">
          {can && <Press ref={go} kind="go" tip={full ? undefined : is.first} off={off || !full} onPress={on}>{last ? (count > 1 ? is.send : is.sendOne) : is.next}</Press>}
          {can && page > 0 && <Press off={off} onPress={() => turn(page - 1)}>{is.back}</Press>}
          <span className="chat-acts-end">{can && <Press kind="quiet" tip={is.decideTip} off={off} onPress={() => { void answers.give(id, ask, { a: 'decide' }); }}>{is.decide}</Press>}<InTerminal id={id} only={!can} /></span>
        </div>
      )}
    </Card>
  );
}
