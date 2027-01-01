import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import type { ChatMark } from '@shared/chat/marks';
import { tchat as tc } from '../i18n/chat';
import { kbd } from '../kbd';
import { useApp } from '../store';
import { stands } from './at-work';
import { turnOf } from './blocks';
import { onPage, type ChatFeed, type ChatState } from './feed';
import { promptsOf } from './marks';
import { atOf, fits, placesOf, ticksOf, whenOf, type Tick } from './ticks';
import type { Way } from './way';

interface Props { terminalId: string; chat: ChatState; feed: ChatFeed; way: Way; page: RefObject<HTMLElement | null>; column: RefObject<HTMLElement | null>; following: boolean }

/**
 * A mark for each message of the person's, at the side of the page where that leaves room: what came of each, which one is
 * being read, and the way to any of them. Where there is no room nothing is drawn, or asked for.
 */
export const Rail = memo(function Rail(props: Props) {
  const box = useRef<HTMLDivElement>(null), [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!, sizes = new ResizeObserver(() => setHeight(el.clientHeight));
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  return <div ref={box} className="chat-rail">{height > 0 && <Marks {...props} height={height} />}</div>;
});

const wordsOf = (m: ChatMark) => m.words || tc.picture(null);
const about = (m: ChatMark, what: string | null) => [m.at === null ? null : whenOf(m.at, Date.now()), what].filter((x) => x !== null);
const cameOf = (m: ChatMark, waits: boolean) => (waits ? tc.rail.waits : m.failed ? tc.rail.failed : m.changed ? tc.rail.changed : null);

/** How far the keys of a slider go; Home and End to its ends. */
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, PageDown: 10, PageUp: -10, End: Infinity, Home: -Infinity };

function Marks({ terminalId, chat, feed, way, page, column, following, height }: Props & { height: number }) {
  const prompts = promptsOf(terminalId, feed), { marks, whole } = useSyncExternalStore(prompts.subscribe, prompts.get);
  useEffect(() => prompts.look(), [prompts]);
  const waits = useApp((s) => stands(s.terminals.find((t) => t.id === terminalId)) === 'waits');

  // Which one is being read.
  const turns = onPage(chat), places = useMemo(() => placesOf(turns, marks), [turns, marks]), [now, setNow] = useState(-1);
  const see = useCallback(() => {
    const el = page.current, all = column.current?.children, to = way.headed();
    let at = to === null ? -1 : marks.findIndex((m) => m.id === to);
    if (at < 0 && following) at = marks.length - 1;
    if (at < 0 && el && all) {
      const { top } = el.getBoundingClientRect(), turn = (i: number) => (all[i] as HTMLElement | undefined)?.dataset.turn;
      let i = atOf(all.length, (n) => all[n]!.getBoundingClientRect().top - top);
      while (i > 0 && turn(i) === undefined) i--;
      while (i < all.length && turn(i) === undefined) i++;
      at = places.get(turnOf(turn(i) ?? '')) ?? 0;
    }
    setNow(at);
  }, [page, column, way, marks, places, following]);
  useLayoutEffect(() => {
    const el = page.current, off = way.subscribe(see);
    see();
    el?.addEventListener('scroll', see, { passive: true });
    return () => { off(); el?.removeEventListener('scroll', see); };
  }, [page, way, see]);

  // Under the pointer they stay where they are, however many come. `quiet`: that one was clicked, and what it leads to is there to be read.
  const [over, setOver] = useState<{ at: number; quiet: boolean } | null>(null), held = useRef({ count: 0, height: 0 });
  if (over === null) held.current = { count: marks.length, height };
  const { count } = held.current, fit = fits(count, held.current.height);
  const ticks = useMemo(() => (fit ? ticksOf(marks.slice(0, count), fit.each, waits) : []), [marks, count, fit?.each, waits]);
  if (!whole || !fit) return null;

  const tickAt = (e: MouseEvent) => { const at = (e.target as HTMLElement).closest<HTMLElement>('.chat-tick')?.dataset.at; return at === undefined ? null : Number(at); };
  const onKey = (e: KeyboardEvent) => {
    const by = STEPS[e.key], to = by === undefined || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey ? undefined : marks[Math.max(0, Math.min(marks.length - 1, now + by))];
    if (to) { e.preventDefault(); void way.to(to.id); }
  };
  /** The page is under them too. */
  const onWheel = (e: { deltaY: number }) => { page.current?.dispatchEvent(new WheelEvent('wheel', { deltaY: e.deltaY })); page.current?.scrollBy(0, e.deltaY); };
  const one = marks[now], is = one && about(one, cameOf(one, waits && now === marks.length - 1)), tip = over && !over.quiet ? ticks[over.at] : undefined;
  return (
    <div className="chat-marks" role="slider" tabIndex={0} aria-label={tc.rail.label} aria-orientation="vertical" aria-valuemin={1} aria-valuemax={marks.length} aria-valuenow={now + 1}
      aria-valuetext={one && is ? `${tc.rail.at(now + 1, marks.length)}: ${[wordsOf(one), ...is].join(', ')}` : undefined}
      onKeyDown={onKey} onWheel={onWheel} onMouseDown={(e) => e.preventDefault()} onMouseLeave={() => setOver(null)}
      onMouseOver={(e) => { const at = tickAt(e); if (at !== null) setOver((was) => (was?.at === at ? was : { at, quiet: false })); }}
      onClick={(e) => { const at = tickAt(e), tick = at === null ? undefined : ticks[at]; if (tick) { setOver({ at: at!, quiet: true }); void way.to(marks[tick.from]!.id); } }}>
      {ticks.map((t, i) => <i key={t.from} className={`chat-tick${t.is ? ` is-${t.is}` : ''}${now >= t.from && now < t.from + t.count ? ' is-now' : ''}`} data-at={i} style={{ height: fit.pitch }} />)}
      {tip && <Tip tick={tip} marks={marks} way={way} at={(over!.at + 0.5) / ticks.length} />}
    </div>
  );
}

/** What a mark stands for, beside it: its message's first words, when, what came of it, and the keys that lead there. `at`: how far down the marks it is. */
function Tip({ tick, marks, way, at }: { tick: Tick; marks: readonly ChatMark[]; way: Way; at: number }) {
  const m = marks[tick.from]!, several = tick.count > 1, keys = way.next(-1) === m.id ? '⌥↑' : way.next(1) === m.id ? '⌥↓' : null;
  const came = several ? (tick.is === 'waits' ? tc.rail.waits : tick.is ? tc.rail.some : null) : cameOf(m, tick.is === 'waits');
  return (
    <span className="tooltip" aria-hidden="true" style={{ top: `${at * 100}%`, translate: `0 ${at * -100}%` }}>
      <span className="tooltip-lines">
        <span className="tooltip-line is-head">{wordsOf(m)}</span>
        <span className="tooltip-line">{[...(several ? [tc.rail.first(tick.count)] : []), ...about(m, came)].join(' · ')}</span>
      </span>
      {keys && <span className="tooltip-kbd mono">{kbd(keys)}</span>}
    </span>
  );
}
