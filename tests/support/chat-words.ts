/// <reference types="vite/client" />
// The Markdown samples of the chat's tests, and what a person would see of a text: its words, without how they are drawn.
import type { Flow, Inline } from '../../src/renderer/chat/markdown/tree';

const files = import.meta.glob<string>('../fixtures/chat/markdown/*.md', { query: '?raw', import: 'default', eager: true });
/** By name, without the extension: one for each thing Claude can write, and `answer`, which has all of them. */
export const SAMPLES: Record<string, string> = Object.fromEntries(Object.entries(files).map(([path, text]) => [/([^/]+)\.md$/.exec(path)![1]!, text]));

/** A picture and a note's mark have no words: one sign each. */
const PICTURE = '▣', MARK = '°';

const word = (i: Inline): string => (typeof i === 'string' ? i
  : i.t === 'code' ? i.text : i.t === 'br' ? '\n' : i.t === 'img' ? PICTURE : i.t === 'mark' ? MARK : words(i.in));
export const words = (all: readonly Inline[]): string => all.map(word).join('');

const block = (f: Flow): string => {
  switch (f.t) {
    case 'p': case 'h': return words(f.in);
    case 'rule': return '―';
    case 'code': return f.text;
    case 'quote': case 'alert': case 'foot': return seen(f.in);
    case 'list': return f.items.map((i) => (i.done === null ? '' : i.done ? '☑' : '☐') + seen(i.in)).join('\n');
    case 'table': return [f.head, ...f.rows].map((r) => r.map(words).join('\t').trimEnd()).join('\n');
    case 'fold': return [words(f.title), ...f.in.map(block)].join('\n');
  }
};
/** What can be read of a text, a block a line. */
export const seen = (all: readonly Flow[]): string => all.map(block).join('\n');

/** Every piece a text is made of, by its letter: what is bold, a link, a table… */
export function kinds(all: readonly (Flow | Inline)[]): Set<string> {
  const out = new Set<string>();
  const look = (n: Flow | Inline): void => {
    if (typeof n === 'string') return;
    out.add(n.t);
    if ('in' in n) n.in.forEach(look);
    if (n.t === 'fold') n.title.forEach(look);
    if (n.t === 'list') n.items.forEach((i) => i.in.forEach(look));
    if (n.t === 'table') [...n.head, ...n.rows.flat()].forEach((c) => c.forEach(look));
  };
  all.forEach(look);
  return out;
}
