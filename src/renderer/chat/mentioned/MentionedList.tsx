// What a session's chat mentions, as a list to go back to: a filter, and a tree of which only the lines in sight are in the
// page. The same in the side view and in a pop-out's popover. Nothing in it moves by itself: what is new waits behind a
// button until the person asks for it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { isImeComposing, isMod, isOtherMod } from '@shared/keys';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { scrollToShow, visibleRange } from '../../search/rows-geometry';
import { useApp } from '../../store';
import { goThere } from '../there';
import { openRow, rowMenu } from './acts';
import { flipped, folds } from './folds';
import { mentionsOf } from './lists';
import { TreeLine, tipOf } from './Rows';
import { linesOf, stepTo, topsOf, type Line } from './tree';
import { tells } from '../rows/Links';
import './mentioned.css';

const tm = tc.mentioned;
const NONE: ReadonlySet<string> = new Set();

/** Whether some words need one line only, in `room` px. Each is measured once. */
function lineOf(font: string, room: number): (words: string) => boolean {
  const pen = document.createElement('canvas').getContext('2d'), known = new Map<string, boolean>();
  if (pen) pen.font = font;
  return (words) => {
    let is = known.get(words);
    if (is === undefined) known.set(words, is = !!pen && Math.ceil(pen.measureText(words).width) < room);
    return is;
  };
}
/** What of a mention's line isn't its words: mentioned.css' `.mn-at`, and the list's sides. */
const AT_SIDES = 16 + 31 + 8 + 8;

/** `focused`: the keyboard goes to its filter as it opens. `onGone`: something was opened, or gone to. */
export function MentionedList({ terminalId, focused = false, onGone }: { terminalId: string; focused?: boolean; onGone?: () => void }) {
  const list = mentionsOf(terminalId), listed = useSyncExternalStore(list.subscribe, list.get);
  const project = useApp((s) => s.project?.name ?? ''), title = useApp((s) => s.terminals.find((t) => t.id === terminalId)?.title ?? '');
  const shut = useSyncExternalStore(folds.subscribe, folds.get);
  // What is folded while something is looked for is so for that alone.
  const [{ q, shutNow }, setLooked] = useState<{ q: string; shutNow: ReadonlySet<string> }>({ q: '', shutNow: NONE });
  const [open, setOpen] = useState<ReadonlySet<string>>(NONE), [on, setOn] = useState<string | null>(null);
  const [view, setView] = useState({ top: 0, height: 0, width: 0 });
  const input = useRef<HTMLInputElement>(null), scroller = useRef<HTMLDivElement>(null);
  /** The line the keyboard is on; and whether it goes to the one that is on now, once drawn. */
  const held = useRef<string | null>(null), follow = useRef(false);

  useEffect(() => list.look('list'), [list]);

  const looked = q.trim() !== '';
  const lines = useMemo(() => linesOf(listed, { q, shut: looked ? shutNow : shut, open }), [listed, q, looked, shutNow, shut, open]);
  const short = useMemo(() => lineOf(`12px ${getComputedStyle(document.body).fontFamily}`, view.width - AT_SIDES), [view.width]);
  const tops = useMemo(() => topsOf(lines, short), [lines, short]);
  const at = on === null ? -1 : lines.findIndex((l) => l.key === on);
  const some = listed.rows.length + listed.steps.length > 0;
  useEffect(() => { if (focused && some) input.current!.focus(); }, [focused, some]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setView((v) => (v.top === el.scrollTop && v.height === el.clientHeight && v.width === el.clientWidth ? v : { top: el.scrollTop, height: el.clientHeight, width: el.clientWidth }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', measure); };
  }, [some]);

  // The line the keyboard was on has gone, folded or filtered away: it goes to the filter, rather than nowhere.
  useLayoutEffect(() => {
    if (held.current === null || lines.some((l) => l.key === held.current)) return;
    held.current = null;
    if (!document.activeElement || document.activeElement === document.body) input.current?.focus();
  }, [lines]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!follow.current || !el || at < 0) return;
    follow.current = false;
    el.scrollTop = scrollToShow(tops, at, el.scrollTop, el.clientHeight);
    el.querySelector<HTMLElement>(`[data-i="${at}"]`)?.focus({ preventScroll: true });
  });

  const look = (to: string) => setLooked({ q: to, shutNow: NONE });
  const toLine = (i: number) => { const l = lines[i]; if (!l) return; follow.current = true; setOn(l.key); };
  const toggle = (l: Line) => {
    if (l.k === 'row') { if (!l.open) list.opens(l.row); setOpen(flipped(open, l.row.id)); }
    else if (l.k === 'head') { if (looked) setLooked({ q, shutNow: flipped(shutNow, l.in) }); else folds.toggle(l.in); }
  };
  const act = (l: Line, side = false) => {
    if (l.k === 'head') { toggle(l); return; }
    if (l.k === 'mention') goThere(terminalId, l.m); else openRow(terminalId, l.row, side);
    onGone?.();
  };
  const lineAt = (e: { target: EventTarget }): { line: Line; el: HTMLElement } | null => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-i]'), line = el && lines[Number(el.dataset.i)];
    return line ? { line, el } : null;
  };

  const onClick = (e: MouseEvent) => {
    const its = lineAt(e);
    // The second click of a double one: its page is open already.
    if (!its || (e.detail > 1 && its.line.k === 'row' && its.line.row.url !== undefined && !(e.target as HTMLElement).closest('.mn-more'))) return;
    setOn(its.line.key);
    if ((e.target as HTMLElement).closest('.mn-more')) { its.el.focus({ preventScroll: true }); toggle(its.line); } else act(its.line, isMod(e));
  };
  // As in the Files tree, a double click keeps the preview tab open.
  const onDoubleClick = (e: MouseEvent) => {
    const line = lineAt(e)?.line;
    if (line?.k === 'row' && line.row.path !== undefined && !(e.target as HTMLElement).closest('.mn-more')) useApp.getState().keepOpen(line.row.path);
  };
  const onContextMenu = (e: MouseEvent) => {
    const its = lineAt(e);
    if (!its || its.line.k === 'head') return;
    e.preventDefault();
    setOn(its.line.key);
    useApp.getState().openMenu(e, rowMenu(terminalId, its.line.row, its.line.k === 'mention' ? its.line.m : undefined));
  };
  const onFocus = (e: FocusEvent<HTMLElement>) => {
    const its = lineAt(e);
    if (!its) return;
    held.current = its.line.key;
    if (its.line.key !== on) setOn(its.line.key);
    // Where a page leads is told to the keyboard too.
    if (its.line.k === 'row' && its.line.row.url !== undefined && e.target === its.el) tells(tipOf(its.line.row)).onFocus({ ...e, currentTarget: its.el });
  };

  const onTreeKey = (e: KeyboardEvent) => {
    const k = e.nativeEvent, line = lines[at];
    if (isImeComposing(k) || isOtherMod(k)) return;
    const mod = isMod(k), step = mod || k.altKey || k.shiftKey ? null : stepTo(lines, at, e.key);
    if (step) { if ('to' in step) toLine(step.to); else toggle(lines[step.toggle]!); }
    else if (e.key === 'Enter' && line && !k.altKey && !k.shiftKey) act(line, mod);
    else if (e.key === ' ' && line && !mod) { if (line.k === 'mention') act(line); else toggle(line); }
    else if (e.key === 'Escape' && q) { look(''); input.current?.focus(); }
    // A letter goes to the filter.
    else if (e.key.length === 1 && e.key !== ' ' && !mod && !k.altKey) { look(q + e.key); input.current?.focus(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onFieldKey = (e: KeyboardEvent) => {
    if (isImeComposing(e.nativeEvent)) return;
    const row = lines.findIndex((l) => l.k === 'row');
    if (e.key === 'ArrowDown' && lines.length > 0) toLine(row < 0 ? 0 : row);
    else if (e.key === 'Enter' && looked && row >= 0) act(lines[row]!, isMod(e));
    else if (e.key === 'Escape' && q) look('');
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  if (listed.state === 'ready' && !some || listed.state === 'none') return <Nothing title={tm.none} hint={tm.noneHint} />;
  if (!some) return listed.state === 'unreadable' ? <Nothing title={tc.unreadable} hint={tc.inTerminal} /> : <p className="mn-quiet" role="status">{tc.loading}</p>;

  const { start, end } = visibleRange(tops, view.top, view.height);
  const drawn = lines.slice(start, end).map((line, n) => ({ line, i: start + n }));
  // The one with the keyboard stays in the page, wherever it is.
  if (at >= 0 && (at < start || at >= end)) drawn.push({ line: lines[at]!, i: at });
  // Tab comes to the line that is on, or to the first one in sight.
  const first = at >= 0 ? at : Math.min(Math.max(0, tops.findIndex((t) => t >= view.top)), lines.length - 1);
  return (
    <>
      <div className="mn-look">
        <div className="mn-field">
          <Icon name="search" size={13} stroke={1.8} />
          <input ref={input} type="text" aria-label={tm.filter} placeholder={tm.filter} spellCheck={false} autoComplete="off" value={q} onChange={(e) => look(e.target.value)} onKeyDown={onFieldKey} />
          {q && <button type="button" className="icon-btn mn-clear" aria-label={tm.clear} data-tip={tm.clear} onClick={() => { look(''); input.current?.focus(); }}><Icon name="x" size={11} stroke={1.8} /></button>}
        </div>
        <span role="status" className="mn-news">
          {listed.waiting > 0 && (
            <button type="button" className="mn-new" data-tip={tm.freshTip} onClick={() => { list.arrange(); if (scroller.current) scroller.current.scrollTop = 0; input.current?.focus(); }}>{tm.fresh(listed.waiting)}</button>
          )}
        </span>
      </div>
      <div className="mn-list" ref={scroller}>
        {lines.length > 0
          ? <div className="mn-canvas" role="tree" aria-label={tm.of(title)} style={{ height: tops.at(-1) }} onClick={onClick} onDoubleClick={onDoubleClick} onContextMenu={onContextMenu} onFocus={onFocus} onBlur={tells('').onBlur} onKeyDown={onTreeKey}>
              {drawn.map(({ line, i }) => <TreeLine key={line.key} line={line} i={i} top={tops[i]!} height={tops[i + 1]! - tops[i]!} on={i === at} first={i === first} project={project} />)}
            </div>
          : <p className="mn-quiet">{tm.noMatch} <button type="button" className="link-btn" onClick={() => { look(''); input.current?.focus(); }}>{tm.clear}</button></p>}
        {/* Under the rows, which so stay where they are as it comes and goes. */}
        {listed.state === 'reading' ? <p className="mn-quiet" role="status">{tc.loading}</p>
          : listed.state === 'unreadable' ? <p className="mn-quiet">{tc.unreadable}</p>
          : listed.more && !looked && <p className="mn-quiet">{tm.older}</p>}
      </div>
    </>
  );
}

export function Nothing({ title, hint }: { title: string; hint: string }) {
  return <div className="mn-none"><Icon name="link" size={24} stroke={1.3} /><b>{title}</b><span>{hint}</span></div>;
}
