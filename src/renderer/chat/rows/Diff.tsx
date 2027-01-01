import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { languageFor } from '@shared/languages';
import type { EditItem } from '@shared/chat/work';
import { Segmented } from '../../components/Segmented';
import { tchat as tc } from '../../i18n/chat';
import { useColors } from '../colors';
import { useWhere } from '../context';
import { diffLines, firstOf, pieces, sides, type DiffLine, type Piece } from '../diff';
import { openFileAt, pathHere } from '../files';
import { useNear } from '../near';
import { useOpen } from '../opened';
import { straight } from '../straight';
import { useWhole } from '../whole';

/** Narrower than this, two columns have too little room each to be read. */
const TWO = 560;

type How = 'unified' | 'split';
const KEY = 'atelier.chat.diff';
const told = new Set<() => void>();
let how: How | null = null;
const readHow = (): How => { try { return localStorage.getItem(KEY) === 'split' ? 'split' : 'unified'; } catch { return 'unified'; } };
const getHow = (): How => (how ??= readHow());
function setHow(v: How): void {
  how = v;
  try { localStorage.setItem(KEY, v); } catch { /* it holds in this window */ }
  for (const cb of [...told]) cb();
}
const useHow = (): How => useSyncExternalStore((cb) => { told.add(cb); return () => { told.delete(cb); }; }, getHow);

/** Whether there is room for two columns, as the pane is now. */
function useTwo(el: RefObject<HTMLElement | null>): boolean {
  const [two, setTwo] = useState(false);
  useLayoutEffect(() => {
    const box = el.current!, look = () => setTwo(box.clientWidth >= TWO), sizes = new ResizeObserver(look);
    look();
    sizes.observe(box);
    return () => sizes.disconnect();
  }, [el]);
  return two;
}

const KIND = { '+': 'is-add', '-': 'is-del', ' ': '' };
const MARK = { '+': '+', '-': '−', ' ': '' };

/** A line in its colors. */
export const Pieces = ({ of }: { of: readonly Piece[] }) => of.map((p, i) => (p.color ? <span key={i} style={{ color: p.color }}>{straight(p.text)}</span> : straight(p.text)));

const Code = ({ line, painted, at, caret }: { line: DiffLine; painted: Piece[] | undefined; at?: string; caret?: boolean }) => (
  <span className="chat-dt" data-part={at}>{painted ? <Pieces of={painted} /> : straight(line.text)}{caret && <i className="chat-caret" aria-hidden="true" />}{'\n'}</span>
);

/** One column, each line with the number it has now. `of`: the row they are in. `caret`: the last of them is being written. */
export const DiffLines = ({ lines, painted, of, caret }: { lines: readonly (DiffLine | null)[]; painted: readonly Piece[][] | null; of?: string; caret?: boolean }) => lines.map((l, i) => (l === null ? <div key={i} className="chat-dgap" aria-hidden="true">⋯</div> : (
  <div key={i} className={`chat-dl ${KIND[l.sign]}`}><i>{l.now ?? l.old}</i><u>{MARK[l.sign]}</u><Code line={l} painted={painted?.[i]} at={of && `${of}|${i}`} caret={caret && i === lines.length - 1} /></div>
)));

function Change({ item, as }: { item: EditItem; as: How }) {
  const { hold } = useWhere();
  const whole = useWhole<EditItem>(item.id);
  const [all, setAll] = useOpen(`${item.id}:all`, false);
  const what = whole.item?.what ?? item.what;
  const box = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => diffLines(what.hunks), [what.hunks]);
  const shown = useMemo(() => (all ? lines : firstOf(lines)), [lines, all]);
  const text = useMemo(() => shown.map((l) => l?.text ?? '').join('\n'), [shown]);
  const spans = useColors(text, languageFor(what.path), useNear(box));
  const painted = useMemo(() => spans && pieces(text, spans), [text, spans]);
  const placeOf = useMemo(() => new Map(shown.map((l, i) => [l, i])), [shown]);
  const left = lines.length - shown.length;
  const half = (l: DiffLine | null, no: 'old' | 'now') => (l === null ? <div className="chat-dl is-none" /> : (
    <div className={`chat-dl ${KIND[l.sign]}`}><i>{l[no]}</i><u>{MARK[l.sign]}</u><Code line={l} painted={painted?.[placeOf.get(l)!]} at={`${item.id}|${placeOf.get(l)!}`} /></div>
  ));
  return (
    <div ref={box} className="chat-diff-box">
      <div className={`chat-diff mono is-${as}`}>
        {as === 'unified'
          ? <DiffLines lines={shown} painted={painted} of={item.id} />
          : sides(shown).map((r, i) => (r === null ? <div key={i} className="chat-dgap" aria-hidden="true">⋯</div> : <div key={i} className="chat-dpair">{half(r.was, 'old')}{half(r.is, 'now')}</div>))}
      </div>
      {left > 0 ? <button type="button" className="chat-more" onClick={() => { hold(); setAll(true); }}>{tc.body.moreLines(left)}</button>
        : what.cut && (whole.state === 'gone' ? <div className="chat-rest">{tc.body.gone}</div>
          : <button type="button" className="chat-more" aria-busy={whole.state === 'asked'} onClick={() => { setAll(true); whole.ask(); }}>{tc.body.wholeChange}</button>)}
    </div>
  );
}

/** What Claude changed in a file, in the language's colors: one column or two, and on to the file and to its changes now. */
export function Diffs({ items }: { items: readonly EditItem[] }) {
  const { cwd } = useWhere();
  const as = useHow(), path = items[0]!.what.path;
  const box = useRef<HTMLDivElement>(null), room = useTwo(box);
  // What only adds, or only takes away, has one side.
  const both = room && items.some((i) => i.what.hunks.some((h) => h.lines.some((l) => l[0] === '-') && h.lines.some((l) => l[0] === '+')));
  const first = items.flatMap((i) => i.what.hunks).find((h) => h.newStart > 0)?.newStart ?? null;
  return (
    <div ref={box}>
      <div className="chat-dhead">
        <span className="chat-dpath mono" data-part={`${items[0]!.id}|path`} data-tip={path}>{pathHere(path)}</span>
        {both && <Segmented<How> label={tc.body.diffAs} value={as} onChange={setHow} options={[{ value: 'unified', label: tc.body.unified }, { value: 'split', label: tc.body.split }]} />}
        <button type="button" className="chat-btn" onClick={() => void openFileAt(path, cwd, first)}>{tc.body.openFile}</button>
        <button type="button" className="chat-btn" data-tip={tc.body.openDiffTip} onClick={() => void openFileAt(path, cwd, first, 'diff')}>{tc.body.openDiff}</button>
      </div>
      {items.map((i) => (i.what.hunks.length > 0 ? <Change key={i.id} item={i} as={both ? as : 'unified'} /> : null))}
    </div>
  );
}
