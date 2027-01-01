// What Claude writes, drawn: every part of it as what it is. A part that is finished isn't drawn again while others come,
// nor is an item of a list, or a row of a table, that goes on.
import { memo, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { t } from '../../i18n/en';
import type { Aloud } from '../aloud';
import { useWhere } from '../context';
import { useNear } from '../near';
import { useOpen } from '../opened';
import { Code } from './Code';
import { Go, inlines, type Among } from './Inlines';
import { toMark } from './notes';
import { ReadingProvider, useReading } from './reading';
import { spoken } from './spoken';
import { Table } from './Table';
import type { AlertKind, Flow } from './tree';
import { Writing, finished, notesOf, type Notes } from './writing';
import './words.css';

const ALERTS: Record<AlertKind, IconName> = { note: 'info', tip: 'sparkle', important: 'comment', warning: 'warning', caution: 'caution' };

const Check = ({ done }: { done: boolean }) => <span role="img" aria-label={done ? tc.words.done : tc.words.toDo} className={`chat-check${done ? ' is-on' : ''}`}>{done && <Icon name="check" size={11} stroke={2.4} />}</span>;

/** A section with a name, that opens: as the person leaves it, and never closed over what was being read. */
function Fold({ fold, id, among }: { fold: Extract<Flow, { t: 'fold' }>; id: string; among: Among }) {
  const { hold } = useWhere(), { whole } = useReading();
  const seen = useRef(whole);
  seen.current ||= fold.open;
  const [open, setOpen] = useOpen(id, seen.current);
  return (
    <details className="chat-fold" open={open}>
      <summary data-part={id} onClick={(e) => { e.preventDefault(); hold(); setOpen(!open); }}>{inlines(fold.title, among)}</summary>
      {open && flows(fold.in, id, among)}
    </details>
  );
}

function Foot({ foot, id, among }: { foot: Extract<Flow, { t: 'foot' }>; id: string; among: Among }) {
  const n = useReading().notes.get(foot.id) ?? 0;
  return (
    <div className="chat-foot" data-foot={foot.id}>
      <Go className="chat-foot-n" label={`${tc.words.note(n)}. ${tc.words.back}`} tip={tc.words.back} onGo={(el) => toMark(el, foot.id)}>{n}</Go>
      <div>{flows(foot.in, id, among)}</div>
    </div>
  );
}

const Item = memo(function Item({ item, id, among }: { item: Extract<Flow, { t: 'list' }>['items'][number]; id: string; among: Among }) {
  // What is to be ticked begins with words: the box goes before the first of them.
  const box = item.done === null ? null : <Check done={item.done} />;
  return <li className={box ? 'is-check' : undefined}>{item.in.map((x, n) => flow(x, `${id}.${n}`, among, { key: n, lead: n === 0 ? box : null }))}</li>;
});

/** Each part with words of its own has its `id` on the page, for a search to find it by. `lead`: what goes before a paragraph's first word. `kept`: how many items or rows are finished, in one that isn't. */
function flow(f: Flow, id: string, among: Among, o: { key?: number; dir?: 'auto'; lead?: ReactNode; kept?: number } = {}): ReactNode {
  const { key, dir, lead, kept = 0 } = o;
  switch (f.t) {
    case 'p': return <p key={key} data-part={id} dir={dir}>{lead}{inlines(f.in, among)}</p>;
    case 'h': { const H = `h${f.level}` as const; return <H key={key} data-part={id} dir={dir}>{inlines(f.in, among)}</H>; }
    case 'rule': return <hr key={key} />;
    case 'code': return <Code key={key} id={id} lang={f.lang} text={f.text} open={f.open} />;
    case 'quote': return <blockquote key={key} dir={dir}>{flows(f.in, id, among)}</blockquote>;
    case 'alert': return (
      <div key={key} className={`chat-alert is-${f.kind}`} dir={dir}>
        <div className="chat-alert-name"><Icon name={ALERTS[f.kind]} size={14} stroke={1.8} />{t.md.alerts[f.kind]}</div>
        {flows(f.in, id, among)}
      </div>
    );
    case 'list': {
      const items = f.items.map((i, n) => <Item key={n} item={i} id={`${id}.${n}`} among={n < kept ? 'words' : among} />);
      if (f.start === null) return <ul key={key} dir={dir}>{items}</ul>;
      const digits = String(f.start + f.items.length - 1).length;
      return <ol key={key} dir={dir} start={f.start} style={digits > 2 ? { paddingInlineStart: `calc(${digits}ch + 12px)` } : undefined}>{items}</ol>;
    }
    case 'table': return <Table key={key} id={id} table={f} among={among} open={among === 'open'} kept={kept} />;
    case 'fold': return <Fold key={key} fold={f} id={id} among={among} />;
    case 'foot': return <Foot key={key} foot={f} id={id} among={among} />;
  }
}
const flows = (all: readonly Flow[], id: string, among: Among): ReactNode[] => all.map((f, n) => flow(f, `${id}.${n}`, among, { key: n }));

/** A part of the text; it chooses which way it goes. */
const Part = memo(function Part({ f, id, open, kept }: { f: Flow; id: string; open: boolean; kept: number }) {
  return flow(f, id, open ? 'open' : 'words', { dir: 'auto', kept });
});

/** The same numbers are the same object: who shows one isn't drawn again for the rest of the text. */
function useNotes(all: readonly Flow[]): Notes {
  const now = useMemo(() => notesOf(all), [all]), kept = useRef(now), was = kept.current;
  return (kept.current = now.size === was.size && [...now].every(([id, n]) => was.get(id) === n) ? was : now);
}

/**
 * `id`: its name, for what the person opened in it. `live`: more of it is to come. `quiet`: beside Claude's own words, those
 * of others. `whole`: all of it is there to be read, with nothing to open first. `aloud`: who listens to the page is told
 * each part of it that is finished from now on.
 */
export const Words = memo(function Words({ id, md, live = false, quiet = false, whole = false, aloud }: { id: string; md: string; live?: boolean; quiet?: boolean; whole?: boolean; aloud?: Aloud }) {
  const box = useRef<HTMLDivElement>(null), near = useNear(box), writing = useRef<Writing | null>(null);
  const { flows: all, done, kept } = useMemo(() => {
    if (live) return (writing.current ??= new Writing()).read(md);
    writing.current = null;
    const f = finished(md);
    return { flows: f, done: f.length, kept: 0 };
  }, [md, live]);
  const notes = useNotes(all), reading = useMemo(() => ({ notes, near, whole }), [notes, near, whole]);
  const told = useRef(live ? done : 0);
  useEffect(() => { if (aloud) for (; told.current < done; told.current++) aloud(spoken(all[told.current]!)); }, [all, done, aloud]);
  return (
    <ReadingProvider value={reading}>
      <div ref={box} className={quiet ? 'chat-words is-quiet' : 'chat-words'}>{all.map((f, n) => <Part key={n} f={f} id={`${id}/${n}`} open={n >= done} kept={n === done ? kept : 0} />)}</div>
    </ReadingProvider>
  );
});
