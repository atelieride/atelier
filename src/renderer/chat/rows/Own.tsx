import { ownIn, type Own as Which } from '../find/parts';
import { straight } from '../straight';

/** Words of a line, the conversation's own among them: those have a name, `at`, that a search finds them by. */
export function Own({ at, own, as: As = 'span', children }: { at: string; own: Which | undefined; as?: 'span' | 'b' | 'code'; children: string }) {
  const as = As === 'code' ? 'code' : 'words';
  if (!own) return As === 'span' ? straight(children, as) : <As>{straight(children, as)}</As>;
  const { text, path } = ownIn(children, own), from = children.lastIndexOf(text), to = from + text.length;
  if (from < 0 || text.length === children.length) return <As data-part={at} data-path={path}>{straight(children, as)}</As>;
  const all = <>{straight(children.slice(0, from), as)}<span data-part={at} data-path={path}>{straight(text, as)}</span>{straight(children.slice(to), as)}</>;
  return As === 'span' ? all : <As>{all}</As>;
}
