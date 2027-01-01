// What a text says of its links and of its notes (`[name]: address`, `[^name]: words`), which it does wherever it likes: a
// part of it that is read on its own is told what the rest says of the names it uses.
import type { Nodes } from 'mdast';

/** By name, as Markdown compares them. */
export interface Defs { links: ReadonlyMap<string, string>; notes: ReadonlySet<string> }
export const NO_DEFS: Defs = { links: new Map(), notes: new Set() };

/** What is being gathered. */
export class Said implements Defs {
  readonly links: Map<string, string>;
  readonly notes: Set<string>;
  constructor(of: Defs = NO_DEFS) {
    this.links = new Map(of.links);
    this.notes = new Set(of.notes);
  }

  /** Takes note of what `n` says, and all that is in it. The first time a name is said counts. `over`: whether what ends there is all there. */
  take(n: Nodes, over: (end: number) => boolean = () => true): void {
    if (n.type === 'definition' && !this.links.has(n.identifier) && over(n.position!.end.offset!)) this.links.set(n.identifier, n.url);
    if (n.type === 'footnoteDefinition') this.notes.add(n.identifier);
    if ('children' in n) for (const c of n.children) this.take(c, over);
  }
}

export const same = (a: Defs, b: Defs): boolean => a.links.size === b.links.size && a.notes.size === b.notes.size
  && [...a.links].every(([name, url]) => b.links.get(name) === url) && [...a.notes].every((name) => b.notes.has(name));

const normal = (name: string) => name.replace(/[\t\n\r ]+/g, ' ').trim().toLowerCase().toUpperCase().toLowerCase();

/** Every name a piece of text may use: what is in a pair of brackets with no others in it. A note's begins with `^`. */
export function namesIn(text: string): Set<string> {
  const names = new Set<string>();
  if (text.includes('[')) for (const m of text.matchAll(/\\[^]|\[((?:[^[\]\\]|\\[^])+)\]/g)) if (m[1]) names.add(normal(m[1]));
  return names;
}

/** What of `defs` some names stand for, as a text that changes when it does. */
export function saidOf(names: ReadonlySet<string>, { links, notes }: Defs): string {
  let all = '';
  for (const n of names) { const url = links.get(n); if (url !== undefined) all += `${n}\n${url}\n`; else if (notes.has(n.slice(1)) && n.startsWith('^')) all += `${n}\n`; }
  return all;
}

/**
 * `[words][name]` or `[name][]`, a picture so written, or one that is a link's words: these may have links with their
 * address in them. Each sign can be read in one way only: in two, a list of links would be gone over twice as long for
 * each one it has.
 */
const REFERENCE = /\[((?:[^[\]]|\[[^[\]]*\](?:\([^()\s]*\)|(?!\([^()\s]*\))))*)\]\[([^\]\n]*)\]/g;
/** Words, and not the places of a table (`[row][col]`) or something to work out (`[i + 1][j]`). */
const isProse = (s: string) => /\p{L}{2}/u.test(s) && /\S\s+\S/.test(s) && !/(?:^|\s)[-+*/%=<>&|]+(?:\s|$)/.test(s);

/**
 * The names that a piece of a text still being written uses and nothing says yet, when they are surely a link's or a
 * note's: what isn't is written that way for good (`dp[i][j]`, `[^abc]`), and a sign must never go missing.
 */
export function yetToSay(text: string, add: (name: string) => void): void {
  for (const m of text.matchAll(REFERENCE)) {
    const before = text[m.index - 1] ?? ' ', words = m[1]!, name = m[2]!.trim();
    if (words.includes('[')) yetToSay(words, add);
    if (name.startsWith('^') || words.startsWith('^') || /[\p{L}\p{N}_\])]/u.test(before)) continue;
    if (before === '!' || (name ? isProse(words) : /\p{L}{2}/u.test(words))) add(normal(name || words));
  }
  for (const m of text.matchAll(/\[\^([^[\]\s]+)\](?![*+?{])/g)) {
    const name = m[1]!, before = text[m.index - 1] ?? ' ';
    if (/^\d+$/.test(name) || (/^[\p{L}\d][\p{L}\d_-]*$/u.test(name) && !/^[\p{L}\d]-[\p{L}\d]/u.test(name) && /[^\s([{|"'`]/.test(before))) add(`^${normal(name)}`);
  }
}
