// The texts of the conversation as pieces ready to be drawn: one that is there is read once, one that is being written has
// only its end read again.
import { Blocks } from './blocks';
import { closed } from './open';
import { read, type Flow, type Inline } from './tree';

/** A text the reader can't take, with thousands of quotes one in another, is there as it is written. */
const plain = (md: string): Flow[] => [{ t: 'p', in: [md] }];

export class Writing {
  readonly #blocks = new Blocks();
  /** A text that couldn't be read: neither is what follows it. */
  #lost: string | null = null;
  /** The finished blocks as they were read; one with a bracket may name what the text says elsewhere. */
  readonly #known = new Map<string, Flow[]>();

  /** The text as it is now. `done`: how many of its pieces, from the first, are finished: the same ones every time. */
  read(md: string): { flows: Flow[]; done: number } {
    if (this.#lost !== null && md.startsWith(this.#lost)) return { flows: plain(md), done: 0 };
    try { return this.#read(md); } catch {
      this.#lost = md;
      return { flows: plain(md), done: 0 };
    }
  }

  #read(md: string): { flows: Flow[]; done: number } {
    const b = this.#blocks;
    b.set(md);
    const { defs } = b, flows = b.done.flatMap((text) => {
      const key = text.includes('[') ? `${defs}\u0000${text}` : text;
      let f = this.#known.get(key);
      if (!f) this.#known.set(key, f = read(text, { defs, live: true }));
      return f;
    });
    const done = flows.length;
    flows.push(...read(closed(b.open), { defs, live: true, last: true }));
    return { flows, done };
  }
}

const KEPT = 400, LARGEST = 200_000;
const texts = new Map<string, Flow[]>();

/** A text that is over. */
export function finished(md: string): Flow[] {
  let flows = texts.get(md);
  texts.delete(md);
  if (!flows) try { flows = read(md); } catch { flows = plain(md); }
  if (md.length <= LARGEST) texts.set(md, flows);
  if (texts.size > KEPT) texts.delete(texts.keys().next().value!);
  return flows;
}

export type Notes = ReadonlyMap<string, number>;
const NONE: Notes = new Map();

/** The numbers of a text's notes: in the order it names them, then those it never does. */
export function notesOf(flows: readonly Flow[]): Notes {
  let notes: Map<string, number> | null = null;
  const feet: string[] = [];
  const add = (id: string) => { notes ??= new Map(); if (!notes.has(id)) notes.set(id, notes.size + 1); };
  const line = (all: readonly Inline[]) => { for (const i of all) if (typeof i !== 'string') { if (i.t === 'mark') add(i.id); if ('in' in i) line(i.in); } };
  const flow = (all: readonly Flow[]) => {
    for (const f of all) {
      switch (f.t) {
        case 'p': case 'h': line(f.in); break;
        case 'foot': feet.push(f.id); flow(f.in); break;
        case 'quote': case 'alert': flow(f.in); break;
        case 'fold': line(f.title); flow(f.in); break;
        case 'list': for (const i of f.items) flow(i.in); break;
        case 'table': for (const c of [...f.head, ...f.rows.flat()]) line(c); break;
      }
    }
  };
  flow(flows);
  feet.forEach(add);
  return notes ?? NONE;
}
