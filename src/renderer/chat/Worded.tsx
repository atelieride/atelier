import { useMemo, type ReactNode } from 'react';
import { APART } from './find/match';
import { FileWords } from './markdown/Inlines';
import { plainLinks, type PlainLink } from './mentioned/plain-links';
import { Pasted, PastedName } from './Pasted';
import { marksIn, type Mark } from './pastes';
import type { Words } from './prompt';
import { Link } from './rows/Links';

/** The addresses and the files among some words, with `marks` in them for what was pasted. `cut`: there is more after them. */
function linksIn(text: string, marks: readonly Mark[], cut: boolean): PlainLink[] {
  const all = plainLinks(marks.reduce((s, { from, to }) => s.slice(0, from) + APART.repeat(to - from) + s.slice(to), text));
  // The one they end with may go on after that.
  return cut ? all.filter((l) => /\s/.test(text.slice(l.to))) : all;
}

/**
 * What a person wrote: a command's `name` as one, and what stands for each long text pasted there. `opens`: that can be
 * opened, and so can what the words name. `near`: it is about to be on screen, and files are worth a look.
 */
export function Worded({ text, pastes, name, opens = false, near = false, cut = false }: Words & { name?: string | undefined; opens?: boolean; near?: boolean; cut?: boolean }) {
  const marks = useMemo(() => marksIn(text, pastes), [text, pastes]), links = useMemo(() => (opens ? linksIn(text, marks, cut) : []), [text, marks, opens, cut]);
  const out: ReactNode[] = [];
  let at = 0;
  if (name && text.startsWith(name)) { out.push(<code key="name">{name}</code>); at = name.length; }
  for (const its of [...marks, ...links].sort((a, b) => a.from - b.from)) {
    const { from, to } = its;
    if (from < at) continue;
    out.push(text.slice(at, from));
    if ('paste' in its) out.push(opens ? <Pasted key={from} paste={its.paste} behind={/\S$/.test(text.slice(0, from))} /> : <PastedName key={from} paste={its.paste} />);
    else if (its.url !== undefined) out.push(<Link key={from} url={its.url} among>{text.slice(from, to)}</Link>);
    else out.push(<FileWords key={from} path={its.path!} line={its.line} near={near}>{text.slice(from, to)}</FileWords>);
    at = to;
  }
  return <>{out}{text.slice(at)}</>;
}
