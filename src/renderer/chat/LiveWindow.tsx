import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { doing, writing } from '@shared/chat/doing';
import type { LiveState } from '@shared/chat/live';
import { address, fileName, firstLine, plainly, quoted, say, stepWords, type AgentItem, type StepWords } from '@shared/chat/step-words';
import type { ChatItem } from '@shared/chat/types';
import type { EditItem, ToolItem } from '@shared/chat/work';
import { languageFor } from '@shared/languages';
import { FileIcon } from '../components/FileIcon';
import { tchat as tc } from '../i18n/chat';
import { useApp } from '../store';
import { stillTold, type WindowShows } from './at-work';
import { useColors } from './colors';
import { useWhere } from './context';
import { diffLines, pieces } from './diff';
import { pathHere } from './files';
import { DiffLines } from './rows/Diff';
import { Lines, Painted, Said } from './rows/Step';
import { useUntil } from './until';
import { Writing } from './Writing';
import { tailOf, type Written } from './written';

/** As many as there is room for. */
const LOOKS = 6, CHANGED = 7;
/** With less to see for this long the window gets lower: between a step and the next one it would go down and up again. */
const LOWER_MS = 700;

/** The one being written. */
const lineOf = (text: string): number => tailOf(text, 1).from;
const isTool = (i: ChatItem): i is ToolItem => i.k === 'tool';
const edited = (i: ChatItem | null): EditItem | null => (i !== null && isTool(i) && i.what.t === 'edit' && !i.what.plan && i.what.path ? i as EditItem : null);

/** A file read, words looked for, a page: and what came of it. */
const Look = memo(function Look({ item }: { item: ToolItem }) {
  const w = item.what, words = stepWords(item);
  const [what, more] = w.t === 'read' ? [pathHere(w.path), words.tail]
    : w.t === 'search' ? [w.words ? firstLine(w.words) : pathHere(w.where ?? ''), w.found === null ? words.tail : tc.found(w.found, w.unit)]
      : w.t === 'web' ? [w.query === null ? address(w.url ?? '').all : quoted(w.query), item.status === 'ok' && w.query !== null ? tc.results(w.links.length) : null]
        : [plainly(words), null];
  return <div className={item.status === 'error' ? 'is-bad' : undefined}><span>{what}</span>{more !== null && <i>{more}</i>}</div>;
});

const Command = memo(function Command({ text }: { text: string }) {
  return <pre className="chat-live-run mono"><Painted text={text} spans={useColors(text, 'shellscript', true)} /></pre>;
});

/** The first lines of a change. */
const Change = memo(function Change({ what }: { what: EditItem['what'] }) {
  const all = useMemo(() => diffLines(what.hunks), [what.hunks]);
  const lines = all.length > CHANGED ? all.slice(0, CHANGED - 1) : all, left = all.length - lines.length;
  const text = lines.map((l) => l?.text ?? '').join('\n'), spans = useColors(text, languageFor(what.path), true);
  return <div className="chat-diff mono"><DiffLines lines={lines} painted={spans && pieces(text, spans)} />{left > 0 && <div className="chat-rest">{tc.body.further(left)}</div>}</div>;
});

/** What was written last, of the call it was: all of it once that is `whole`. */
interface Seen { id: string; text: Written; whole: boolean }

/** What there is to see: null when there is nothing. */
function insideOf(shows: Exclude<WindowShows, { t: 'writes' }>, seen: Seen | null): ReactNode {
  switch (shows.t) {
    case 'none': return null;
    case 'looks': return shows.items.filter(isTool).slice(-LOOKS).map((i) => <Look key={i.id} item={i} />);
    case 'steps': return shows.items.slice(-LOOKS).map((i) => (isTool(i) ? <div key={i.id}><span><Said words={stepWords(i)} /></span></div> : null));
    case 'step': {
      const { id, what: w } = shows.item;
      if (seen?.id === id && seen.whole) return <Writing key={id} text={seen.text} open={false} hunks={w.t === 'edit' ? w.hunks : null} />;
      return w.t === 'run' ? <Command key={id} text={w.command} /> : w.t === 'code' ? <Command key={id} text={w.code} /> : w.t === 'edit' && !w.plan ? <Change key={id} what={w} /> : 'input' in w && w.input ? <pre key={id} className="chat-live-run mono">{w.input}</pre> : null;
    }
  }
}

/** Keeps the window as tall as its head and its `body`: taller at once, lower once it has been so for a while. */
function useTall(box: RefObject<HTMLElement | null>, body: RefObject<HTMLElement | null>): void {
  const tall = useRef(0), lower = useRef<ReturnType<typeof setTimeout> | null>(null);
  const off = useCallback(() => { if (lower.current !== null) clearTimeout(lower.current); lower.current = null; }, []);
  const look = useCallback((late: boolean) => {
    const is = body.current?.offsetHeight ?? 0;
    if (is < tall.current && !late) { lower.current ??= setTimeout(() => { look(true); }, LOWER_MS); return; }
    off();
    if (is === tall.current) return;
    tall.current = is;
    box.current?.style.setProperty('--tall', `${is}px`);
  }, [box, body, off]);
  useLayoutEffect(() => { look(false); });
  // Of another width, its lines are as many as they are.
  useEffect(() => {
    const sizes = new ResizeObserver(() => { look(false); });
    sizes.observe(box.current!);
    return () => { sizes.disconnect(); off(); };
  }, [box, look, off]);
}

/** What Claude is at, in one place at the end of the turn: a line, and under it what there is to see. `waits`: for the person. */
export function LiveWindow({ shows, live, waits }: { shows: WindowShows; live: LiveState; waits: boolean }) {
  const { terminalId } = useWhere();
  const box = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null), seen = useRef<Seen | null>(null);
  const activity = useApp((s) => s.terminals.find((t) => t.id === terminalId)?.session?.activity ?? null);
  const now = Date.now(), is = doing(live, now), told = stillTold(shows, live, now), over = shows.t === 'step' && shows.over && told === null;
  useUntil(is?.until ?? null, told);
  const one = shows.t === 'writes' ? shows.item : shows.t === 'step' && !over ? shows.item : null, file = edited(one);
  const words: StepWords = shows.t === 'writes' ? writing({ tool: isTool(shows.item) ? shows.item.tool : 'Agent', item: shows.item })
    : one ? stepWords(one as ToolItem | AgentItem) : is?.words ?? say(activity ?? 'Thinking');
  const lines = (sign: '+' | '-') => (file && !file.what.cut ? file.what.hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith(sign)).length, 0) : null);
  const text = shows.t === 'writes' ? shows.text : null, shown = shows.t === 'writes' ? shows.was : shows;
  if ('text' in shows && shows.text) seen.current = { id: shows.item.id, text: shows.text, whole: shows.t === 'step' };
  const inside = text ? <Writing key={one!.id} text={text} open hunks={null} /> : shown && insideOf(shown, seen.current);
  useTall(box, body);
  return (
    <div ref={box} className="chat-live" data-row="live">
      <div className="chat-live-h">
        {waits ? <span className="chat-dot is-waiting" aria-hidden="true" /> : <span className="chat-spin" aria-hidden="true" />}
        {file ? <span className="chat-file" data-tip={file.what.path}><FileIcon name={fileName(file.what.path)} size={14} /><code>{fileName(file.what.path)}</code></span> : <span className="chat-live-w"><Said words={words} /></span>}
        {shows.t === 'writes' ? file && text?.t === 'text' && <em>{tc.live.line(lineOf(text.text))}</em>
          : file ? <Lines added={lines('+')} removed={lines('-')} /> : one !== null && shows.t === 'step' && shows.item.what.t === 'run' && <em>{tc.live.atEnd}</em>}
      </div>
      {inside && <div ref={body} className={`chat-live-b is-${text ? 'writes' : shown!.t}${over || (shows.t === 'writes' && !text) ? ' is-over' : ''}`}>{inside}</div>}
    </div>
  );
}
