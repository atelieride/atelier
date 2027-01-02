// The words of a line: what is bold, what is code, what leads somewhere.
import { useMemo, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { fileName } from '@shared/chat/step-words';
import { FileIcon } from '../../components/FileIcon';
import { tchat as tc } from '../../i18n/chat';
import type { MenuItem } from '../../menu-model';
import { seen } from '../address';
import { useWhere } from '../context';
import { isAway, openFileAt, pathHere } from '../files';
import { copyItem, menuOn } from '../rows/Line';
import { Link, dragged, tells } from '../rows/Links';
import { straight } from '../straight';
import { useFound } from './found';
import { colorIn, fileIn, isRun } from './named';
import { toNote } from './notes';
import { Picture } from './Picture';
import { useReading } from './reading';
import type { Inline } from './tree';

/** Where some words are: `open`, more of them is to come, and what they name isn't looked for yet; `link`, one leads somewhere already. */
export type Among = 'words' | 'open' | 'link';

export function inlines(all: readonly Inline[], among: Among): ReactNode[] {
  return all.map((i, n) => {
    if (typeof i === 'string') return straight(i, 'words');
    switch (i.t) {
      case 'b': return <strong key={n}>{inlines(i.in, among)}</strong>;
      case 'i': return <em key={n}>{inlines(i.in, among)}</em>;
      case 's': return <del key={n}>{inlines(i.in, among)}</del>;
      case 'kbd': return <kbd key={n}>{inlines(i.in, among)}</kbd>;
      case 'sub': return <sub key={n}>{inlines(i.in, among)}</sub>;
      case 'sup': return <sup key={n}>{inlines(i.in, among)}</sup>;
      case 'br': return <br key={n} />;
      case 'code': return among === 'words' ? <Named key={n} text={i.text} /> : <code key={n} dir="ltr">{straight(i.text)}</code>;
      case 'web': return <Link key={n} url={i.url} among>{inlines(i.in, 'link')}</Link>;
      case 'file': return <FileLink key={n} path={i.path} line={i.line}>{inlines(i.in, 'link')}</FileLink>;
      case 'img': return <Picture key={n} src={i.src} alt={i.alt} linked={among === 'link'} />;
      case 'mark': return <Mark key={n} id={i.id} />;
    }
  });
}

/** Something to follow that has no address of its own for the browser: a click, or Enter with the keyboard on it. */
export function Go({ className, tip, menu, label, onGo, children }: {
  className: string; tip?: string; menu?: () => MenuItem[]; label?: string; onGo: (el: HTMLElement) => void; children: ReactNode;
}) {
  return (
    <a className={className} role="link" tabIndex={0} aria-label={label} data-tip={tip} draggable={false} {...(tip !== undefined && tells(tip))} onContextMenu={menu && menuOn(menu)}
      onClick={(e: MouseEvent<HTMLElement>) => { if (!dragged(e.currentTarget)) onGo(e.currentTarget); }}
      onKeyDown={(e: KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' && !e.metaKey) { e.preventDefault(); onGo(e.currentTarget); } }}>
      {children}
    </a>
  );
}

const placeOf = (path: string, line: number | null) => `${seen(pathHere(path))}${line === null ? '' : `:${line}`}`;
const fileMenu = (path: string, cwd: string, line: number | null) => (): MenuItem[] => [
  { id: 'chat-open-file', label: tc.body.openFile, icon: 'file', run: () => void openFileAt(path, cwd, line) }, copyItem('path', tc.menu.copyPath, path)
];

function FileLink({ path, line, children }: { path: string; line: number | null; children: ReactNode }) {
  const { cwd } = useWhere();
  return <Go className="chat-link is-among" tip={placeOf(path, line)} menu={fileMenu(path, cwd, line)} onGo={() => void openFileAt(path, cwd, line)}>{children}</Go>;
}

/** Words of the person's that may name a file: they lead to it as a file in code does, and stay as they were written. */
export function FileWords({ path, line, near, children }: { path: string; line: number | null; near: boolean; children: ReactNode }) {
  const { cwd } = useWhere(), away = isAway(path), found = useFound(away ? null : path, cwd, near);
  const its = away ? (isRun(path) ? null : path) : found?.path ?? null;
  return its === null ? <>{children}</> : <FileLink path={its} line={line}>{children}</FileLink>;
}

/**
 * Code in a line: a file opens, a color is seen; anything else is only code. A name is a file once the project is known to
 * have it. One from elsewhere is taken at its word, and looked for only when it is clicked: the system may ask the person
 * before it lets Atelier look in their folders.
 */
function Named({ text }: { text: string }) {
  const { cwd } = useWhere(), { near } = useReading();
  const file = useMemo(() => fileIn(text), [text]), found = useFound(file?.path ?? null, cwd, near);
  const path = found?.path ?? (file && isAway(file.path) && (/^file:/i.test(text) || !isRun(file.path)) ? file.path : null);
  if (file && path !== null) {
    const as = text.slice(0, text.length - file.said.length), name = as.split(/[\\/]/).at(-1)!;
    return (
      <Go className="chat-file" tip={placeOf(path, file.line)} menu={fileMenu(path, cwd, file.line)} onGo={() => void openFileAt(path, cwd, file.line)}>
        <FileIcon name={fileName(path)} size={14} /><code dir="ltr"><span className="chat-folder">{straight(as.slice(0, -name.length))}</span>{straight(name)}{file.said && <i>{file.said}</i>}</code>
      </Go>
    );
  }
  const color = colorIn(text), [first = ''] = color ? /^\S*/.exec(text)! : [];
  return <code dir="ltr">{color && <span className="chat-color"><span className="chat-swatch" style={{ background: color }} aria-hidden="true" />{first}</span>}{straight(text.slice(first.length))}</code>;
}

/** The number that leads to a note. */
function Mark({ id }: { id: string }) {
  const n = useReading().notes.get(id) ?? 0;
  return <sup data-mark={id}><Go className="chat-ref" label={tc.words.note(n)} onGo={(el) => toNote(el, id)}>{n}</Go></sup>;
}
