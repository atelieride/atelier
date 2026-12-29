import { memo, useMemo, type ReactNode } from 'react';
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

/** As many as there is room for. */
const LOOKS = 6, CHANGED = 7;

const isTool = (i: ChatItem): i is ToolItem => i.k === 'tool';
const edited = (i: ChatItem | null): EditItem | null => (i !== null && isTool(i) && i.what.t === 'edit' && !i.what.plan && i.what.path ? i as EditItem : null);

/** A file read, words looked for, a page: and what came of it. */
function Look({ item }: { item: ToolItem }) {
  const w = item.what, words = stepWords(item);
  const [what, more] = w.t === 'read' ? [pathHere(w.path), words.tail]
    : w.t === 'search' ? [w.words ? firstLine(w.words) : pathHere(w.where ?? ''), w.found === null ? words.tail : tc.found(w.found, w.unit)]
      : w.t === 'web' ? [w.query === null ? address(w.url ?? '').all : quoted(w.query), item.status === 'ok' && w.query !== null ? tc.results(w.links.length) : null]
        : [plainly(words), null];
  return <div className={item.status === 'error' ? 'is-bad' : undefined}><span>{what}</span>{more !== null && <i>{more}</i>}</div>;
}

function Command({ text }: { text: string }) {
  return <pre className="chat-live-run mono"><Painted text={text} spans={useColors(text, 'shellscript', true)} /></pre>;
}

/** The first lines of a change. */
function Change({ what }: { what: EditItem['what'] }) {
  const all = useMemo(() => diffLines(what.hunks), [what.hunks]);
  const lines = all.length > CHANGED ? all.slice(0, CHANGED - 1) : all, left = all.length - lines.length;
  const text = lines.map((l) => l?.text ?? '').join('\n'), spans = useColors(text, languageFor(what.path), true);
  return <div className="chat-diff mono"><DiffLines lines={lines} painted={spans && pieces(text, spans)} />{left > 0 && <div className="chat-rest">{tc.body.further(left)}</div>}</div>;
}

const Inside = memo(function Inside({ shows }: { shows: WindowShows }): ReactNode {
  switch (shows.t) {
    case 'none': case 'writes': return null;
    case 'looks': return shows.items.filter(isTool).slice(-LOOKS).map((i) => <Look key={i.id} item={i} />);
    case 'steps': return shows.items.slice(-LOOKS).map((i) => (isTool(i) ? <div key={i.id}><span><Said words={stepWords(i)} /></span></div> : null));
    case 'step': {
      const w = shows.item.what;
      return w.t === 'run' ? <Command text={w.command} /> : w.t === 'code' ? <Command text={w.code} /> : w.t === 'edit' && !w.plan ? <Change what={w} /> : 'input' in w && w.input ? <pre className="chat-live-run mono">{w.input}</pre> : null;
    }
  }
}, (a, b) => {
  const [x, y] = [a.shows, b.shows], of = (s: WindowShows): readonly ChatItem[] => ('items' in s ? s.items : 'item' in s ? [s.item] : []);
  const [i, j] = [of(x), of(y)];
  return x.t === y.t && i.length === j.length && i.every((item, n) => item === j[n]);
});

/** What Claude is at, in one place at the end of the turn: always as tall, whatever is in it. `waits`: for the person. */
export function LiveWindow({ shows, live, waits }: { shows: WindowShows; live: LiveState; waits: boolean }) {
  const { terminalId } = useWhere();
  const activity = useApp((s) => s.terminals.find((t) => t.id === terminalId)?.session?.activity ?? null);
  const now = Date.now(), is = doing(live, now), told = stillTold(shows, live, now), over = shows.t === 'step' && shows.over && told === null;
  useUntil(is?.until ?? null, told);
  const one = shows.t === 'writes' ? shows.item : shows.t === 'step' && !over ? shows.item : null, file = edited(one);
  const words: StepWords = shows.t === 'writes' ? writing({ tool: isTool(shows.item) ? shows.item.tool : 'Agent', item: shows.item })
    : one ? stepWords(one as ToolItem | AgentItem) : is?.words ?? say(activity ?? 'Thinking');
  const lines = (sign: '+' | '-') => (file && !file.what.cut ? file.what.hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith(sign)).length, 0) : null);
  return (
    <div className="chat-live" data-row="live">
      <div className="chat-live-h">
        {waits ? <span className="chat-dot is-waiting" aria-hidden="true" /> : <span className="chat-spin" aria-hidden="true" />}
        {file ? <span className="chat-file" data-tip={file.what.path}><FileIcon name={fileName(file.what.path)} size={14} /><code>{fileName(file.what.path)}</code></span> : <span className="chat-live-w"><Said words={words} /></span>}
        {file ? <Lines added={lines('+')} removed={lines('-')} /> : one !== null && shows.t === 'step' && shows.item.what.t === 'run' && <em>{tc.live.atEnd}</em>}
      </div>
      <div className={`chat-live-b is-${shows.t}${over ? ' is-over' : ''}`}><Inside shows={shows} /></div>
    </div>
  );
}
