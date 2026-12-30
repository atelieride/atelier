import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref, type RefObject } from 'react';
import { FileIcon } from '../../components/FileIcon';
import { Icon } from '../../components/Icon';
import { tchat as tc } from '../../i18n/chat';
import { useApp } from '../../store';
import { realPath, treeOf } from '../../worktrees';
import { atOnce, inBits } from '../bits';
import { commands, files, type Asked } from '../known';
import { mentionOf, placing, type Here, type Place } from '../places';
import { commandsFor, filesFor, type CommandRow, type Spot } from '../suggest';

export interface MenuKeys {
  /** Whether the key was for the menu. */
  key(e: KeyboardEvent): boolean;
}

export interface MenuProps {
  id: string;
  /** The name it is for. */
  spot: Spot;
  field: RefObject<HTMLTextAreaElement | null>;
  /** Puts these words in the name's place. `go`: and the message goes. */
  put: (words: string, go?: boolean) => void;
  /** It isn't wanted for this name. */
  shut: () => void;
  ref: Ref<MenuKeys>;
}

const useAsked = <T,>(asked: Asked<T>, id: string): T | undefined => useSyncExternalStore(useCallback((cb) => asked.on(id, cb), [asked, id]), () => asked.of(id));

/** Over the field, what the name being written there may be: the keyboard stays in the field. */
export const Menu = (props: MenuProps) => (props.spot.of === 'command' ? <Commands {...props} /> : <Files {...props} />);

function Commands({ id, spot: { words }, put, ...its }: MenuProps) {
  const all = useAsked(commands, id), rows = useMemo(() => (all ? commandsFor(all.all, words) : []), [all, words]);
  const is = ({ command, as }: CommandRow): boolean => [command.name.toLowerCase(), as].includes(words.toLowerCase());
  return (
    <List {...its} label={tc.suggest.commands} rows={rows} words={words} first={rows[0]?.loose ? -1 : 0} idOf={(r) => r.command.name} isWritten={is}
      take={({ command: { name } }, goesOn) => (goesOn ? put(`/${name} `) : put(`/${name}`, true))}
      draw={({ command: { name, about }, as }) => <><b>/{name}{as && <i> ({as})</i>}</b><span>{about}</span></>} />
  );
}

/** Where the terminal's session is, among the folders of the window. */
function useHere(id: string): Here | null {
  const project = useApp((s) => s.project), folders = useApp((s) => s.folders);
  const cwd = useApp((s) => { const t = s.terminals.find((x) => x.id === id); return t?.session?.cwd ?? t?.cwd ?? ''; });
  const tree = useApp((s) => { const its = treeOf(s.repos, realPath(cwd, s.project, s.folders)); return its?.worktreeOf ? `${its.root}\n${its.worktreeOf}` : null; });
  return useMemo(() => {
    const [root, of] = tree?.split('\n') ?? [];
    return project && { cwd, project, folders, worktree: root && of ? { root, of } : null };
  }, [project, folders, cwd, tree]);
}

function Files({ id, spot: { from, to, words }, put, ...its }: MenuProps) {
  const root = useApp((s) => s.project?.root ?? ''), here = useHere(id), opened = useApp((s) => s.recentFiles), index = useAsked(files, root);
  useEffect(() => { files.ask(root); }, [root, from]);
  const [all, recent] = useMemo((): [Place[], Place[]] => {
    if (!here || !index) return [[], []];
    const placed = placing(here), some = (list: readonly { path: string }[], dir: boolean) => list.flatMap(({ path }) => placed(path, dir) ?? []);
    return [[...some(index.folders, true), ...some(index.files, false)], some(opened, false)];
  }, [here, index, opened]);
  // Of a great many of them the ranking takes longer than a key may: until it is done, the rows for what was written before.
  const [{ rows, of }, setRanked] = useState<{ rows: readonly Place[]; of: string | null }>({ rows: [], of: null });
  useEffect(() => inBits(filesFor(all, words, recent), (rows) => setRanked({ rows, of: words })), [all, words, recent]);
  const mention = (p: Place): string => mentionOf(p, here!);
  /** As it has to be: one that needs quotes, or has them open, isn't yet. */
  const isWritten = (p: Place): boolean => mention(p) === `@${words} ` && to - from === words.length + 1;
  return (
    <List {...its} label={tc.suggest.files} rows={rows} words={of ?? words} first={0} idOf={(p) => p.path} isWritten={isWritten}
      latest={() => (of === words ? rows : atOnce(filesFor(all, words, recent)))}
      // A folder that is gone into: its name without the end of it, and the menu goes on with what is there.
      take={(p, goesOn) => put(goesOn && p.dir ? mention(p).replace(/"? $/, '') : mention(p))}
      draw={(p) => { const name = p.text.slice(p.text.lastIndexOf('/') + 1); return <><b className="is-file">{p.dir ? <Icon name="folderOpen" size={14} stroke={1.6} /> : <FileIcon name={name} size={15} />}<i>{p.text.slice(0, -name.length)}</i><span>{name}{p.dir && '/'}</span></b></>; }} />
  );
}

interface ListProps<T> extends Pick<MenuProps, 'field' | 'shut' | 'ref'> {
  label: string;
  rows: readonly T[];
  /** What the rows are for. */
  words: string;
  /** The one that is lit to begin with; -1: none. */
  first: number;
  /** The rows as they would be now, when these are for words written before. */
  latest?: () => readonly T[];
  idOf: (row: T) => string;
  /** What is written is that already. */
  isWritten: (row: T) => boolean;
  /** Taken; `goesOn`: more is to be written after it. */
  take: (row: T, goesOn: boolean) => void;
  draw: (row: T) => ReactNode;
}

function List<T>({ label, rows, words, first, latest, idOf, isWritten, take, draw, field, shut, ref }: ListProps<T>) {
  const box = useId(), list = useRef<HTMLDivElement>(null);
  /** The row moved to, among those for these words. */
  const [to, setTo] = useState<{ words: string; at: number; byKey: boolean } | null>(null);
  const mine = to?.words === words && to.at < rows.length ? to : null, lit = rows.length === 0 ? -1 : mine?.at ?? first;
  const light = (at: number, byKey: boolean): void => { if (at !== lit) setTo({ words, at, byKey }); };

  useImperativeHandle(ref, () => ({
    key(e) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
      const all = (e.key === 'Enter' || e.key === 'Tab' ? latest?.() : null) ?? rows, last = all.length - 1, at = all === rows ? lit : 0;
      if (last < 0) return false;
      switch (e.key) {
        case 'ArrowDown': light(at === last ? 0 : at + 1, true); return true;
        case 'ArrowUp': light(at <= 0 ? last : at - 1, true); return true;
        case 'Escape': shut(); return true;
        case 'Enter': case 'Tab': {
          const goesOn = e.key === 'Tab', row = all[goesOn ? Math.max(at, 0) : at];
          if (e.repeat) return true;
          if (!row || (!goesOn && isWritten(row))) return false;
          take(row, goesOn);
          return true;
        }
        default: return false;
      }
    }
  }));

  const there = rows.length > 0;
  // The field has the keyboard, and says which row is lit.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || !there) return;
    const says = { 'aria-autocomplete': 'list', 'aria-controls': box, ...(lit < 0 ? {} : { 'aria-activedescendant': `${box}${lit}` }) };
    for (const [k, v] of Object.entries(says)) el.setAttribute(k, v);
    return () => { for (const k of Object.keys(says)) el.removeAttribute(k); };
  }, [field, box, there, lit]);
  useLayoutEffect(() => { if (lit >= 0 && mine?.byKey !== false) list.current?.children[lit]?.scrollIntoView({ block: 'nearest' }); }, [rows, lit, mine]);

  if (!there) return null;
  const rowAt = (e: MouseEvent): number => [...list.current!.children].findIndex((x) => x.contains(e.target as Node));
  return (
    <div className="chat-menu">
      <div ref={list} id={box} className="chat-rows" role="listbox" aria-label={label}
        onMouseMove={(e) => { const at = rowAt(e); if (at >= 0) light(at, false); }} onClick={(e) => { const row = rows[rowAt(e)]; if (row) take(row, false); }}>
        {rows.map((row, i) => <div key={idOf(row)} id={`${box}${i}`} className="chat-option" role="option" aria-selected={i === lit}>{draw(row)}</div>)}
      </div>
    </div>
  );
}
