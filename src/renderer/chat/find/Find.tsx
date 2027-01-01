import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { MOST_WORDS, type Among } from '@shared/chat/find';
import type { Density } from '@shared/chat/work';
import { isImeComposing, isMod, isOtherMod, isSourceControlKey } from '@shared/keys';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { kbd } from '../../kbd';
import { leaveKeyboard } from '../../pane-focus';
import { radioNext } from '../../radio';
import { useApp } from '../../store';
import { inBits } from '../bits';
import { onPage, type ChatFeed } from '../feed';
import { BY_HAND } from '../follow';
import { called, callUp, opened } from '../opened';
import { straight } from '../straight';
import { hand } from '../whole';
import { Drawn } from './drawn';
import { Finder, type FindNow, type There } from './finder';
import { Marks } from './marks';
import type { Looked } from './match';
import { closeFind, setFind, useFindBox } from './open';
import { bring, lastIn, noRoom, rectOf, uncover } from './sight';
import { chipOf, pasteOf, placeAt, rangesOf, whoseIs, type PasteThere } from './spot';
import { wayTo } from './way';

interface FindProps {
  id: string;
  feed: ChatFeed;
  /** The conversation's page, and what it is in. */
  page: RefObject<HTMLElement | null>;
  view: RefObject<HTMLElement | null>;
  /** Puts the page where `to` says, and holds it there. */
  put: (to: (page: HTMLElement) => void) => void;
  isFollowing: () => boolean;
  density: Density;
  alive: boolean;
  toField: () => void;
}

const WHERE: readonly Among[] = ['all', 'mine', 'claude', 'work'];
const NOTHING: FindNow = { looked: null, among: 'all', count: 0, more: false, done: true, at: 0, there: null };
const nobody = () => () => {}, nothing = () => NOTHING;

/** What was chosen on the page, when that is what is looked for: the part it is in, and how much of it comes up to its end. */
function chosenIn(page: HTMLElement, words: string): [HTMLElement, number] | null {
  const its = getSelection(), text = its && page.contains(its.anchorNode) ? String(its) : '';
  if (text.trim() !== words || words === '') return null;
  const { startContainer, startOffset } = its!.getRangeAt(0), at = startContainer instanceof Element ? startContainer : startContainer.parentElement!, part = at.closest<HTMLElement>('[data-part], .chat-bub');
  return part && [part, new Drawn(part).before(startContainer, startOffset) + text.length];
}

/** What was pasted in a prompt, by the word that stands for it there, while something found in it (`first`) is the one gone to. */
function FoundPaste({ paste, chip, first, onClose }: { paste: PasteThere; chip: () => HTMLElement | undefined; first: () => StaticRange | undefined; onClose: () => void }) {
  const over = useRef<HTMLDivElement>(null), closing = useRef(onClose), is = useRef(first);
  closing.current = onClose;
  is.current = first;
  useLayoutEffect(() => {
    const its = chip();
    its?.style.setProperty('anchor-name', '--chat-found');
    return () => { its?.style.removeProperty('anchor-name'); };
  }, [paste.name]);
  // It is as tall as there is room under that word, and the page may be on its way: what was found stays in the middle, until somebody scrolls.
  useLayoutEffect(() => {
    const el = over.current!, sizes = new ResizeObserver(() => { const it = is.current(); if (it) el.scrollTop += rectOf(it).top - el.getBoundingClientRect().top - el.clientHeight / 2; }), theirs = () => sizes.disconnect();
    sizes.observe(el);
    for (const e of BY_HAND) el.addEventListener(e, theirs, { passive: true });
    return () => { theirs(); for (const e of BY_HAND) el.removeEventListener(e, theirs); };
  }, []);
  // It lies over the conversation: whoever goes on there doesn't want it any more.
  useEffect(() => {
    const press = (e: PointerEvent) => { if (!(e.target as Element).closest('.chat-find, .chat-found')) closing.current(); };
    window.addEventListener('pointerdown', press, true);
    return () => window.removeEventListener('pointerdown', press, true);
  }, []);
  return (
    <div ref={over} className="chat-found" role="group" aria-label={tc.field.paste(paste.n)}>
      {paste.before > 0 && <div className="chat-rest">{tc.field.rest(paste.before)}</div>}
      <pre className="chat-pasted mono" data-part={paste.name}>{straight(paste.text)}</pre>
      {paste.after > 0 && <div className="chat-rest">{tc.field.rest(paste.after)}</div>}
    </div>
  );
}

/**
 * Looks for words in the whole conversation: how many times they are in it, and from one to the next, the last thing said
 * first. What one is behind opens, the page goes to it, and it is marked, with all the others in sight.
 */
export function Find({ id, feed, page, view, put, isFollowing, density, alive, toField }: FindProps) {
  const { words, among, wants, chosen, there: goes } = useFindBox(id)!;
  const box = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null);
  const [finder, setFinder] = useState<Finder | null>(null), [marks, setMarks] = useState<Marks | null>(null), [paste, setPaste] = useState<PasteThere | null>(null);
  const now = useSyncExternalStore(finder?.subscribe ?? nobody, finder?.get ?? nothing);
  const as = useRef({ density, alive });
  as.current = { density, alive };

  /** The one gone to, by the name its part has on the page, and where that was drawn last. */
  const one = useRef<{ there: There; at: string; looked: Looked; paste: PasteThere | null; ranges: StaticRange[] } | null>(null);
  const ranges = useCallback((): StaticRange[] => {
    const its = one.current;
    if (!its) return [];
    // The same words are where they were, unless they are drawn anew.
    if (its.ranges.length === 0 || its.ranges.some((r) => !r.startContainer.isConnected || !r.endContainer.isConnected || r.endOffset > (r.endContainer as Text).length)) its.ranges = rangesOf(view.current!, its.there, its.at, its.looked, its.paste);
    return its.ranges;
  }, [view]);

  useLayoutEffect(() => {
    const m = new Marks(view.current!, page.current!);
    setMarks(m);
    return () => m.close();
  }, [view, page]);

  // A search starts from what was chosen on the page, or from what is in sight: it is looked at before the keyboard leaves it.
  useLayoutEffect(() => {
    const el = page.current!, turns = onPage(feed.get()), is = chosenIn(el, words), at = is ? is[0] : isFollowing() ? null : lastIn(el);
    const from = at && placeAt(turns, at, as.current, is?.[1]);
    const f: Finder = new Finder(id, feed, window.atelier.chat, { place: () => from, show: (there) => show(f, there) }, (work, got) => inBits(work, got).stop);
    setFinder(f);
    f.look(words, among, is !== null || goes);
    return () => { f.close(); one.current = null; };
  }, [id, feed, chosen]);

  const show = (f: Finder, there: There): void => {
    const { density, alive } = as.current, { turn, item, hit, whole } = there, up = called.get(turn.id);
    const way = wayTo(hit, { turns: onPage(feed.get()), turn, item, density, alive, ...(up ? { called: up } : {}) }), its = pasteOf(there);
    flushSync(() => {
      for (const [name, open] of way.open) opened.set(name, open);
      if (way.calls) callUp(turn.id, way.calls);
      if (whole) hand(whole);
      setPaste(its);
    });
    one.current = { there, at: way.at, looked: f.get().looked!, paste: its, ranges: [] };
    let moved = false;
    noRoom(page.current!);
    put((el) => {
      const [first] = ranges(), chip = its && chipOf(el, its), row = el.querySelector(`[data-turn="${CSS.escape(turn.id)}"]`);
      if (first) uncover(first, its ? view.current! : el);
      const where = () => (chip ? chip.getBoundingClientRect() : first ? rectOf(first) : row?.getBoundingClientRect());
      if (where()) moved = bring(el, where as () => DOMRect, box.current!, moved) || moved;
    });
    marks_.current?.go(ranges());
  };
  const marks_ = useRef(marks);
  marks_.current = marks;

  const none = now.done && now.count === 0;
  useLayoutEffect(() => {
    const { looked, among } = now;
    marks?.look(looked && { looked, counts: (part) => among === 'all' || whoseIs(onPage(feed.get()), part) === among, now: () => (one.current || none ? ranges() : null) });
    if (!looked || none) setPaste(null);
  }, [marks, feed, now.looked, now.among, now.there, none, density, paste, ranges]);

  useLayoutEffect(() => {
    if (!wants) return;
    field.current!.focus({ preventScroll: true });
    field.current!.select();
    setFind(id, { wants: false });
  }, [id, wants]);
  // The chat goes, and nobody asked for the terminal: what is being written isn't meant for what comes in its place.
  useLayoutEffect(() => {
    const el = box.current!, its = page.current!;
    return () => {
      noRoom(its);
      if (el.contains(document.activeElement) && useApp.getState().chatFaces.includes(id)) leaveKeyboard(id);
    };
  }, [id, page]);

  const look = (is: { words?: string; among?: Among }): void => {
    setFind(id, is);
    one.current = null;
    finder?.look(is.words ?? words, is.among ?? among);
  };
  const step = (by: 1 | -1): void => finder?.step(by);
  const close = (): void => { closeFind(id); toField(); };

  const onKey = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.defaultPrevented || isImeComposing(e.nativeEvent)) return;
    const typed = e.target === field.current, plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    const does = (): boolean => {
      if (e.key === 'Escape') { close(); return true; }
      if (isMod(e) && !isOtherMod(e) && !e.altKey && e.key.toLowerCase() === 'g' && !isSourceControlKey(e)) { step(e.shiftKey ? 1 : -1); return true; }
      if (!plain || !typed) return false;
      if (e.key === 'Enter') { step(e.shiftKey ? 1 : -1); return true; }
      if (!e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { step(e.key === 'ArrowUp' ? -1 : 1); return true; }
      return false;
    };
    if (does()) { e.preventDefault(); e.stopPropagation(); return; }
    // What is written on a button is for the field: the letter itself comes after, and lands there.
    if (plain && !typed && e.key.length === 1 && e.key !== ' ') { field.current!.focus(); e.stopPropagation(); }
  };
  const onWhere = (e: KeyboardEvent<HTMLElement>): void => {
    const next = radioNext(WHERE, among, e.key);
    if (next === null) return;
    e.preventDefault();
    look({ among: next });
    e.currentTarget.querySelector<HTMLElement>(`[data-among="${next}"]`)!.focus();
  };

  const { count, at, more, done } = now, all = `${count.toLocaleString('en-US')}${more ? '+' : ''}`;
  const said = !now.looked || (count === 0 && !done) ? '' : count === 0 ? tc.find.none : !done ? `${all}…` : at > 0 && !more ? tc.find.at(at, count) : more ? tc.find.many(all) : tc.results(count);
  return (
    <>
      <div ref={box} className="chat-find" role="search" onKeyDown={onKey} onMouseDown={(e) => { if (e.target !== field.current) e.preventDefault(); }}>
        <div className="chat-find-row">
          <input ref={field} type="text" value={words} maxLength={MOST_WORDS} aria-label={tc.find.label} placeholder={tc.find.label} autoComplete="off" spellCheck={false} onChange={(e) => look({ words: e.target.value })} />
          <output aria-busy={!done}>{said}</output>
          <button type="button" className="chat-ib" aria-label={tc.find.previous} data-tip={tc.find.previous} data-kbd="⏎" disabled={count === 0} onClick={() => step(-1)}><Icon name="arrowUp" size={15} stroke={1.8} /></button>
          <button type="button" className="chat-ib" aria-label={tc.find.next} data-tip={tc.find.next} data-kbd={kbd('⇧⏎')} disabled={count === 0} onClick={() => step(1)}><Icon name="arrowDown" size={15} stroke={1.8} /></button>
        </div>
        <div className="chat-find-row is-among" role="radiogroup" aria-label={tc.find.where} onKeyDown={onWhere}>
          {WHERE.map((w) => <button key={w} type="button" role="radio" aria-checked={w === among} tabIndex={w === among ? 0 : -1} data-among={w} onClick={() => look({ among: w })}>{tc.find.among[w]}</button>)}
        </div>
      </div>
      {paste && <FoundPaste paste={paste} chip={() => chipOf(page.current!, paste)} first={() => ranges()[0]} onClose={() => setPaste(null)} />}
    </>
  );
}
