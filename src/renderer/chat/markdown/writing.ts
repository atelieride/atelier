// The texts of the conversation as pieces ready to be drawn: one that is there is read once, one that is being written has
// only its end read again.
import { Blocks, type Piece } from './blocks';
import { NO_DEFS, namesIn, saidOf, type Defs } from './defs';
import { closed } from './open';
import { clean } from './parse';
import { read, type Flow, type Inline } from './tree';

/** A text the reader can't take, with thousands of quotes one in another, is there as it is written. */
const plain = (md: string): Flow[] => [{ t: 'p', in: [md] }];

/** A finished piece as it was read, with what the text said then of the names in it. */
interface Known { of: Piece; names: ReadonlySet<string>; said: string; flows: Flow[] }
/** One block, or what else its pieces are. */
interface Drawn { parts: Flow[][]; flows: Flow[] }

/** Pieces of the same block put together: a list with the items of all, a table with their rows. */
function together(parts: Flow[][]): Flow[] {
  const first = parts[0]![0], one = parts.length > 1 && parts.every((p) => p.length === 1 && p[0]!.t === first!.t) ? parts.map((p) => p[0]!) : null;
  if (one && first?.t === 'list') return [{ ...first, items: one.flatMap((f) => (f.t === 'list' ? f.items : [])) }];
  if (one && first?.t === 'table') return [{ ...first, rows: one.flatMap((f) => (f.t === 'table' ? f.rows : [])) }];
  return parts.length > 1 ? parts.flat() : parts[0]!;
}

/** A text while it is written. */
export interface Written {
  flows: Flow[];
  /** How many of them, from the first, are finished: the same ones every time. */
  done: number;
  /** Of the next one, a list or a table that goes on, how many items or rows are. */
  kept: number;
}

export class Writing {
  readonly #blocks = new Blocks();
  /** A text that couldn't be read: neither is what follows it. */
  #lost: string | null = null;
  #known: Known[] = [];
  #drawn: Drawn[] = [];
  /** What `#drawn` was made of. */
  #of: { done: readonly Piece[]; defs: Defs } = { done: [], defs: NO_DEFS };

  /** The text as it is now. */
  read(md: string): Written {
    if (this.#lost !== null && md.startsWith(this.#lost)) return { flows: plain(md), done: 0, kept: 0 };
    try { return this.#read(md); } catch {
      this.#lost = md;
      return { flows: plain(md), done: 0, kept: 0 };
    }
  }

  #read(md: string): Written {
    const b = this.#blocks;
    b.set(md);
    const { done, defs, open, more } = b;
    if (done !== this.#of.done || defs !== this.#of.defs) this.#finish(done, defs);
    const last = read(closed(open), { defs, live: true, last: true }), all = this.#drawn, goesOn = more ? all.at(-1)! : null;
    const before = (goesOn ? all.slice(0, -1) : all).flatMap((d) => d.flows);
    if (!goesOn) return { flows: [...before, ...last], done: before.length, kept: 0 };
    return { flows: [...before, ...together([goesOn.flows, last.slice(0, 1)]), ...last.slice(1)], done: before.length, kept: partsOf(goesOn.flows) };
  }

  /** Reads what is finished since, and again only what names something that the text says now. */
  #finish(done: readonly Piece[], defs: Defs): void {
    const blocks: Flow[][][] = [];
    this.#known = done.map((of, i) => {
      const was = this.#known[i]?.of === of ? this.#known[i] : undefined, names = was?.names ?? namesIn(of.text), said = saidOf(names, defs);
      const now = was?.said === said ? was : { of, names, said, flows: read(of.text, { defs, live: true }) };
      if (of.more) blocks.at(-1)!.push(now.flows); else blocks.push([now.flows]);
      return now;
    });
    this.#drawn = blocks.map((parts, i) => {
      const was = this.#drawn[i];
      return was?.parts.length === parts.length && parts.every((p, n) => p === was.parts[n]) ? was : { parts, flows: together(parts) };
    });
    this.#of = { done, defs };
  }
}

/** How many items a list has, or a table rows. */
const partsOf = ([f]: readonly Flow[]): number => (f?.t === 'list' ? f.items.length : f?.t === 'table' ? f.rows.length : 0);

const KEPT = 400, LARGEST = 200_000;
const texts = new Map<string, Flow[]>();

/** A text that is over. */
export function finished(md: string): Flow[] {
  let flows = texts.get(md);
  texts.delete(md);
  if (!flows) try { flows = read(clean(md)); } catch { flows = plain(md); }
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
