// The colors of a text that may still be growing: one request at a time, for all of the text there is by then, never one
// for each piece that comes.
import type { HighlightResult } from '../editor/highlighter';
import type { TokenSpans } from '../editor/tokens';

/** What passes at least from an answer to the next request. */
const EVERY = 150;

export class Painter {
  #text: string | null = null;
  #asked: string | null = null;
  #busy = false;
  #over = false;
  #wait: (() => void) | null = null;

  /** `later` gives back what calls it off. */
  constructor(
    private readonly ask: (text: string) => Promise<HighlightResult>, private readonly got: (text: string, spans: TokenSpans) => void,
    private readonly later: (fn: () => void, ms: number) => () => void = (fn, ms) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); }, private readonly now: () => number = () => performance.now()
  ) {}

  /** The text as it is now. */
  want(text: string): void {
    this.#text = text;
    this.#next();
  }

  stop(): void {
    this.#over = true;
    this.#wait?.();
    this.#wait = null;
  }

  #next(): void {
    const text = this.#text;
    if (this.#over || this.#busy || this.#wait || text === null || text === this.#asked) return;
    const from = this.now();
    this.#busy = true;
    this.#asked = text;
    void this.ask(text).then((spans) => {
      this.#busy = false;
      if (this.#over) return;
      // No colors for this language, ever.
      if (spans === null) { this.#over = true; return; }
      if (spans === 'dropped') this.#asked = null; else this.got(text, spans);
      if (this.#asked !== this.#text) this.#wait = this.later(() => { this.#wait = null; this.#next(); }, Math.max(EVERY, (this.now() - from) * 2));
    });
  }
}
