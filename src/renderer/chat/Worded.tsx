import type { ReactNode } from 'react';
import { Pasted, PastedName } from './Pasted';
import { marksIn } from './pastes';
import type { Words } from './prompt';

/** What a person wrote: a command's `name` as one, and what stands for each long text pasted there, that `opens` or not. */
export function Worded({ text, pastes, name, opens = false }: Words & { name?: string | undefined; opens?: boolean }) {
  const out: ReactNode[] = [];
  let at = 0;
  if (name && text.startsWith(name)) { out.push(<code key="name">{name}</code>); at = name.length; }
  for (const { from, to, paste } of marksIn(text, pastes)) {
    out.push(text.slice(at, from), opens ? <Pasted key={from} paste={paste} behind={/\S$/.test(text.slice(0, from))} /> : <PastedName key={from} paste={paste} />);
    at = to;
  }
  return <>{out}{text.slice(at)}</>;
}
