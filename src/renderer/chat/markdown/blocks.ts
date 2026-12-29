// A text cut in its blocks while it is still being written: those that nothing written later can change are finished, and
// are never read again; what is left at the end is read anew as it grows. A list is cut in its items too, and a table in
// its rows, or in a long one each word would have all of it read again.
import type { List, Nodes, RootContent, Table } from 'mdast';
import { NO_DEFS, Said, same, type Defs } from './defs';
import { clean, foldsLeft, isFold, openCode, parse } from './parse';

/** A part of a text that is finished, and is read alone. */
export interface Piece {
  text: string;
  /** It is more of the block before it: a list's next items, or a table's next rows, under the two lines that make it one. */
  more: boolean;
}

export class Blocks {
  #all = '';
  #over = false;
  #done: readonly Piece[] = [];
  #open = '';
  #more = false;
  /** What the finished pieces say of links and notes, and the whole text. */
  #said = new Said();
  #defs = NO_DEFS;

  /** What is finished: the same list until there is more. */
  get done(): readonly Piece[] { return this.#done; }
  /** What may still change: the last block, or what is left of it, and what is before it as long as the last may turn out to be more of that. */
  get open(): string { return this.#open; }
  /** Whether `open` begins with more of the last finished block, as a piece may. */
  get more(): boolean { return this.#more; }
  /** What the text says of its links and notes, wherever it does: the same until it says more. */
  get defs(): Defs { return this.#defs; }

  push(text: string): void {
    if (this.#over) { this.set(this.#all + text); return; }
    const more = this.#all === '' ? clean(text) : (this.#all.endsWith('\r') && text.startsWith('\n') ? text.slice(1) : text).replace(/\r\n?/g, '\n');
    this.#all += text;
    this.#open += more;
    // Only the end of a line can finish anything.
    if (more.includes('\n')) this.#cut();
  }

  /** The whole text as it is now: what follows the one there was, or another. */
  set(all: string): void {
    if (!all.startsWith(this.#all) || (this.#over && all.length > this.#all.length)) {
      this.#all = this.#open = '';
      this.#over = this.#more = false;
      this.#done = [];
      this.#said = new Said();
      this.#defs = NO_DEFS;
    }
    if (all.length > this.#all.length) this.push(all.slice(this.#all.length));
  }

  /** Nothing more is to come: the last blocks are finished as they are. */
  end(): void {
    this.#over = true;
    this.#cut();
  }

  #cut(): void {
    // Code goes on until the marks that end it: nothing in it finishes anything.
    if (!this.#over && openCode(this.#open)) return;
    const text = this.#open, blocks = together(parse(text).children), pieces: Piece[] = [];
    let n = blocks.length, more = this.#more;
    // The last one goes on; the one before it too, until it is sure that the last is another.
    if (!this.#over && n > 0) n -= n > 1 && !isSure(blocks[n - 1]![0]!, text) ? 2 : 1;
    // Up to the end of `last`, and never into what comes after it: code with no end in an item is told as ending there.
    const finish = (from: number, last: Nodes, next: number, under = '') => {
      const end = last.position!.end.offset!;
      pieces.push({ text: under + (end >= next ? text.slice(from, next).trimEnd() : text.slice(from, end)), more });
    };
    blocks.slice(0, n).forEach((b, i) => {
      const next = blocks[i + 1];
      finish(startOf(b[0]!, text), b.at(-1)!, next ? startOf(next[0]!, text) : text.length);
      b.forEach((x) => this.#said.take(x));
      more = false;
    });
    const left = blocks.slice(n), [first] = left, only = first?.length === 1 ? first[0]! : null;
    let open = first ? text.slice(startOf(first[0]!, text)) : blocks.length > 0 ? '' : text;
    if (only?.type === 'list' || only?.type === 'table') {
      const { under, parts } = partsOf(only, text);
      // As for the blocks: the last goes on, and the one before it until the last is surely another. (A table's rows are, from their first sign.)
      const over = parts.length - (only.type === 'list' && !isSure(parts.at(-1)!, text) ? 2 : 1);
      if (over > 0) {
        const next = lineOf(parts[over]!, text);
        finish(lineOf(parts[0]!, text), parts[over - 1]!, next, under);
        parts.slice(0, over).forEach((x) => this.#said.take(x));
        open = under + text.slice(next);
        more = true;
      }
    }
    if (pieces.length > 0) this.#done = [...this.#done, ...pieces];
    this.#open = this.#over ? '' : open;
    this.#more = more && !this.#over;
    this.#hear(left.flat(), text);
  }

  /** What the open part says counts too, as soon as its line is over. */
  #hear(nodes: readonly RootContent[], text: string): void {
    const all = new Said(this.#said);
    if (text.includes(']:')) for (const n of nodes) all.take(n, (end) => this.#over || text.indexOf('\n', end) >= 0);
    if (!same(all, this.#defs)) this.#defs = all;
  }
}

/** Blocks as they are drawn: a section that folds is one, with all that is in it. */
function together(nodes: readonly RootContent[]): RootContent[][] {
  const out: RootContent[][] = [];
  let left = 0;
  for (const n of nodes) {
    if (left > 0) out.at(-1)!.push(n); else out.push([n]);
    if (n.type === 'html' && (left > 0 || isFold(n.value))) left = Math.max(0, left + foldsLeft(n.value));
  }
  return out;
}

/** A list's items; a table's rows, `under` the lines that make it one. */
function partsOf(n: List | Table, text: string): { under: string; parts: readonly Nodes[] } {
  const parts = n.type === 'list' ? n.children : n.children.slice(1);
  return { under: n.type === 'table' && parts.length > 0 ? text.slice(startOf(n, text), lineOf(parts[0]!, text)) : '', parts };
}

/** Whether nothing that comes can make a block, or an item, a part of what is before it: once its first line is over, or a table's second. */
function isSure(n: Nodes, text: string): boolean {
  const over = text.indexOf('\n', n.position!.start.offset);
  return over >= 0 && (n.type !== 'table' || text.indexOf('\n', over + 1) >= 0);
}

const lineOf = (n: Nodes, text: string): number => text.lastIndexOf('\n', n.position!.start.offset! - 1) + 1;
/** Where a block begins: with its line, as what sets a list's items or code apart is before them; words begin with themselves. */
const startOf = (n: Nodes, text: string): number => (n.type === 'paragraph' || n.type === 'heading' ? n.position!.start.offset! : lineOf(n, text));
