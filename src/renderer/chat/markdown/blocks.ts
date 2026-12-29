// A text cut in its blocks while it is still being written: those that nothing written later can change are finished, and
// are never read again; what is left at the end is read anew as it grows.
import type { RootContent } from 'mdast';
import { foldsLeft, isFold, openCode, parse } from './parse';

/** What some blocks say of the links and the notes of the whole text. */
interface Said { notes: readonly string[]; links: string }
const NOTHING: Said = { notes: [], links: '' };

export class Blocks {
  #all = '';
  #over = false;
  #done: readonly string[] = [];
  #open = '';
  #said = { done: NOTHING, open: NOTHING };

  /** The blocks that are finished: the same list until there is another. */
  get done(): readonly string[] { return this.#done; }
  /** What may still change: the last block, and the one before it as long as the last may turn out to be more of it. */
  get open(): string { return this.#open; }
  /** What the links and the notes named anywhere in the text stand for, as `read` takes it. */
  get defs(): string {
    const { done, open } = this.#said;
    return [...done.notes, ...open.notes].map((n) => `[^${n}]: .\n\n`).join('') + done.links + open.links;
  }

  push(text: string): void {
    if (this.#over) { this.set(this.#all + text); return; }
    const more = (this.#all.endsWith('\r') && text.startsWith('\n') ? text.slice(1) : text).replace(/\r\n?/g, '\n');
    this.#all += text;
    this.#open += more;
    // Only the end of a line can finish anything.
    if (more.includes('\n')) this.#cut();
  }

  /** The whole text as it is now: what follows the one there was, or another. */
  set(all: string): void {
    if (!all.startsWith(this.#all) || (this.#over && all.length > this.#all.length)) {
      this.#all = this.#open = '';
      this.#over = false;
      this.#done = [];
      this.#said = { done: NOTHING, open: NOTHING };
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
    const text = this.#open, blocks = together(parse(text).children);
    let n = blocks.length;
    // The last one goes on; the one before it too, until the first line of the last is over.
    if (!this.#over && n > 0) n -= n > 1 && text.indexOf('\n', blocks[n - 1]![0]!.position!.start.offset) < 0 ? 2 : 1;
    if (n > 0) {
      this.#done = [...this.#done, ...blocks.slice(0, n).map((b) => text.slice(startOf(b, text), b.at(-1)!.position!.end.offset))];
      this.#said.done = both(this.#said.done, saidBy(blocks.slice(0, n), text));
      this.#open = n < blocks.length ? text.slice(startOf(blocks[n]!, text)) : '';
    }
    if (this.#over) this.#open = '';
    this.#said.open = saidBy(blocks.slice(n), text);
  }
}

/** Blocks as they are drawn: a section that folds is one, with all that is in it. */
function together(nodes: readonly RootContent[]): RootContent[][] {
  const out: RootContent[][] = [];
  let left = 0;
  for (const n of nodes) {
    if (left > 0) out.at(-1)!.push(n); else out.push([n]);
    if (n.type === 'html' && (left > 0 || isFold(n.value))) left += foldsLeft(n.value);
  }
  return out;
}

/** Where a block begins: with its line, as what sets a list's items or code apart is before them; words begin with themselves. */
function startOf([first]: RootContent[], text: string): number {
  const at = first!.position!.start.offset!;
  return first!.type === 'paragraph' || first!.type === 'heading' ? at : text.lastIndexOf('\n', at - 1) + 1;
}

const both = (a: Said, b: Said): Said => ({ notes: [...a.notes, ...b.notes], links: a.links + b.links });
function saidBy(blocks: readonly RootContent[][], text: string): Said {
  const notes: string[] = [];
  let links = '';
  for (const n of blocks.flat()) {
    if (n.type === 'definition') links += `${text.slice(n.position!.start.offset, n.position!.end.offset)}\n`;
    if (n.type === 'footnoteDefinition') notes.push(n.label ?? n.identifier);
  }
  return { notes, links };
}
