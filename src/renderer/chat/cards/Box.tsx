// All of what a request is about, in a box that scrolls and says how much is below: what is allowed is what can be read.
// What hides in a text, or turns it around, has its marks (shown.ts).
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Hunk } from '@shared/chat/types';
import { languageFor, type LanguageId } from '@shared/languages';
import { Icon } from '../../components/Icon';
import type { TokenSpans } from '../../editor/tokens';
import { tchat as tc } from '../../i18n/chat';
import { useColors } from '../colors';
import { diffLines, pieces, type Piece } from '../diff';
import { bits, shown } from './shown';
import type { Holds } from './words';

/** A text that has its marks already, with those told apart. */
export const Bits = ({ text }: { text: string }) => bits(text).map((b, n) => (b.mark ? <mark key={n} className="chat-odd" data-tip={tc.cards.mark}>{b.text}</mark> : b.text));

/** A long one is laid out as it is scrolled to, so many lines at a time. */
const AT_ONCE = 200;
function piled<T>(lines: readonly T[], draw: (l: T, n: number) => ReactNode): ReactNode {
  if (lines.length <= AT_ONCE) return lines.map(draw);
  return Array.from({ length: Math.ceil(lines.length / AT_ONCE) }, (_, i) => {
    const its = lines.slice(i * AT_ONCE, (i + 1) * AT_ONCE);
    return <div key={i} className="chat-box-piece" style={{ '--lines': its.length } as CSSProperties}>{its.map((l, n) => draw(l, i * AT_ONCE + n))}</div>;
  });
}

/** The lines of a text, painted once its colors are known. */
const linesOf = (text: string, spans: TokenSpans | null): Piece[][] => (spans ? pieces(text, spans) : text.split('\n').map((l) => [{ text: l }]));
const Painted = ({ of }: { of: readonly Piece[] }) => of.map((p, n) => (p.color ? <span key={n} style={{ color: p.color }}><Bits text={p.text} /></span> : <Bits key={n} text={p.text} />));

/** Drawn once, however often the card around it changes: with each letter written in it, it does. */
export const Code = memo(function Code({ text, lang }: { text: string; lang: LanguageId | null }) {
  // The break at its end is no line of its own.
  const its = useMemo(() => shown(text.replace(/\r\n/g, '\n').replace(/\n$/, ''), 'code'), [text]), spans = useColors(its, lang, true);
  const lines = useMemo(() => linesOf(its, spans), [its, spans]);
  return <>{piled(lines, (l, n) => <div key={n} className="chat-box-l"><Painted of={l} />{'\n'}</div>)}</>;
});

const SIGN = { '+': ['is-add', '+'], '-': ['is-del', '−'], ' ': ['', ''] } as const;

function Change({ hunks, path }: { hunks: readonly Hunk[]; path: string }) {
  const lines = useMemo(() => diffLines(hunks).map((l) => l && { ...l, text: shown(l.text, 'code') }), [hunks]);
  const text = useMemo(() => lines.map((l) => l?.text ?? '').join('\n'), [lines]), spans = useColors(text, languageFor(path), true);
  const painted = useMemo(() => linesOf(text, spans), [text, spans]), numbered = lines.some((l) => l && (l.now ?? l.old) !== null);
  return (
    <div className={numbered ? undefined : 'is-bare'}>
      {piled(lines, (l, n) => (l === null ? <div key={n} className="chat-dgap" aria-hidden="true">⋯</div> : (
        <div key={n} className={`chat-dl ${SIGN[l.sign][0]}`}>{numbered && <i>{l.now ?? l.old}</i>}<u>{SIGN[l.sign][1]}</u><span className="chat-dt"><Painted of={painted[n]!} />{'\n'}</span></div>
      )))}
    </div>
  );
}

/** What of it is out of sight, in lines; null: nothing ever is, it fits. */
function useBelow(): [box: { current: HTMLDivElement | null }, below: number | null, look: () => void] {
  const box = useRef<HTMLDivElement>(null), [below, setBelow] = useState<number | null>(null);
  const look = useCallback(() => {
    const el = box.current!, { lineHeight, paddingBottom } = getComputedStyle(el), edge = parseFloat(paddingBottom), far = el.scrollHeight - el.clientHeight;
    // Cut, it is lower by its lower edge.
    if (far <= (el.classList.contains('is-cut') ? edge : 0) + 1) { setBelow(null); return; }
    const rest = far - el.scrollTop - edge;
    setBelow(rest <= 1 ? 0 : Math.ceil((rest - 1) / parseFloat(lineHeight)));
  }, []);
  useLayoutEffect(() => {
    const el = box.current!, sizes = new ResizeObserver(look);
    look();
    for (const its of [el, ...el.children]) sizes.observe(its);
    return () => sizes.disconnect();
  }, [look]);
  return [box, below, look];
}

/** A box as tall as there is room for; more than it holds is told under it, always in the same place. `about`: its lines aren't all as tall. */
export function Scrolls({ label, className = '', about = false, children }: { label: string; className?: string; about?: boolean; children: ReactNode }) {
  const [box, below, look] = useBelow();
  /** A page of it, with the last lines of the one before. */
  const on = (): void => { const el = box.current!; el.scrollBy({ top: Math.max(el.clientHeight - 2 * parseFloat(getComputedStyle(el).lineHeight), el.clientHeight / 2) }); };
  return (
    <div className="chat-box">
      <div ref={box} className={`chat-box-in ${className}${below === null ? '' : ' is-cut'}`} role="group" aria-label={label} tabIndex={below === null ? undefined : 0} onScroll={look}><div>{children}</div></div>
      {below !== null && <button type="button" className="chat-box-more" aria-disabled={below === 0} onClick={on}>{below === 0 ? tc.cards.end : <><Icon name="arrowDown" size={12} stroke={1.9} />{tc.cards[about ? 'belowAbout' : 'below'](below)}</>}</button>}
    </div>
  );
}

/** What else is allowed with it, which the rest of the card doesn't show. */
export const More = ({ is, label }: { is: Holds; label: string }) => <div className="chat-card-more"><b>{label}</b><What is={is} label={label} /></div>;

/** Of a step that is asked for. */
export const What = memo(function What({ is, label = tc.cards.what }: { is: Holds; label?: string }) {
  switch (is.t) {
    case 'code': return <Scrolls label={label} className="is-code mono"><Code text={is.text} lang={is.lang} /></Scrolls>;
    case 'words': return <Scrolls label={label} className="mono"><Code text={is.text} lang={null} /></Scrolls>;
    case 'change': return <Scrolls label={label} className="is-change mono"><Change hunks={is.hunks} path={is.path} /></Scrolls>;
  }
});
