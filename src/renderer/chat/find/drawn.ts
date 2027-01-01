// A part of the conversation as it stands on the page: its text, the way a search reads it, and where on the page each
// character of it is. Nothing is added to what is drawn: what is found is a stretch of it.
import type { Span } from '@shared/chat/spans';
import { APART, type Looked } from './match';
import { spansIn, type Shown } from './parts';

/** Drawn there, and no words of it: the signs of a change, the caret, a note's number. */
const SIGNS = '[aria-hidden="true"], [data-mark]';
/** Something else among the words: a picture, what was pasted, a button. */
const THINGS = 'button, img, .chat-chip, .chat-pic-off';
const CELLS = new Set(['TD', 'TH']), LINES = new Set(['DIV', 'PRE', 'P', 'LI', 'BR']);
/** What a long text is drawn in, a stretch at a time. */
const PIECE = '.chat-out-piece, .chat-code-part';

/** The parts of what is in `el`, in their order. A prompt's is its bubble. */
export const partsIn = (el: Element): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('[data-part], .chat-bub')];
/** The name of one. */
export const nameOf = (part: HTMLElement): string => part.dataset.part ?? part.closest<HTMLElement>('[data-row]')?.dataset.row ?? '';
/** Those of a long text; of any other, itself. */
export function piecesOf(part: HTMLElement): HTMLElement[] {
  const all = [...part.querySelectorAll<HTMLElement>(PIECE)];
  return all.length > 0 ? all : [part];
}

export class Drawn {
  text = '';
  private readonly nodes: Text[] = [];
  /** Where each of them begins in the text. */
  private readonly starts: number[] = [];

  constructor(private readonly el: Element) { this.read(el); }

  private read(el: Node): void {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n instanceof Text) { this.starts.push(this.text.length); this.nodes.push(n); this.text += n.data; }
      if (!(n instanceof Element) || n.matches(SIGNS)) continue;
      if (n.matches(THINGS)) { this.text += APART; continue; }
      const line = LINES.has(n.tagName);
      if (CELLS.has(n.tagName)) this.text += APART; else if (line) this.newLine();
      this.read(n);
      if (line) this.newLine();
    }
  }
  private newLine(): void { if (this.text !== '' && !this.text.endsWith('\n')) this.text += '\n'; }

  /** Which of the nodes has a character. */
  private index(at: number): number {
    let [lo, hi] = [0, this.starts.length - 1];
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.starts[mid]! <= at) lo = mid; else hi = mid - 1; }
    return lo;
  }

  /** Where it says it. */
  spans(looked: Looked, part: Pick<Shown, 'seen'> = {}): Span[] {
    const { path } = (this.el as HTMLElement).dataset;
    return spansIn({ text: this.text, ...(path === undefined ? {} : { path }), ...part }, looked);
  }

  /** A stretch of the text on the page: more than one where it goes on in the next piece of a long text, each drawn on its own. */
  on({ from, to }: Span): StaticRange[] {
    const { nodes, starts } = this, a = this.index(from), b = this.index(to - 1), piece = (n: number) => nodes[n]!.parentElement!.closest(PIECE);
    // The folder of a file named in a text is there and isn't seen: its name says it.
    const end = nodes[b]!.parentElement!.classList.contains('chat-folder') ? b + 1 : b, last = end === b ? to - starts[b]! : nodes[end]?.length ?? 0;
    const range = (x: number, y: number) => new StaticRange({ startContainer: nodes[x]!, startOffset: x === a ? from - starts[a]! : 0, endContainer: nodes[y]!, endOffset: y === end ? last : nodes[y]!.length });
    let cut = a + 1;
    while (cut <= end && piece(cut) === piece(a)) cut++;
    return cut > end ? [range(a, end)] : [range(a, cut - 1), range(cut, end)];
  }

  /** How much of the text comes before a place on the page. */
  before(node: Node, offset: number): number {
    const all = document.createRange();
    all.setStart(this.el, 0);
    all.setEnd(node, offset);
    let n = 0;
    for (const [i, t] of this.nodes.entries()) if (all.intersectsNode(t)) n = this.starts[i]! + (t === node ? offset : t.length);
    return n;
  }
}
