// Which of the window's terminals are drawn by WebGL: the ones on screen, and the one just left. A WebGL renderer costs
// about 50 MB of GPU memory for a full-size terminal, seen or not, and Chromium keeps 16 of their contexts in a page: a
// window with a tab for every session ran into both. A terminal behind another tab needs none: xterm goes on reading
// its program's output and draws nothing until it is shown.

/** Gives a terminal's WebGL renderer back, its GPU memory included: the DOM renderer takes its place. */
export type ReleaseWebgl = () => void;

/** Hidden terminals that keep theirs: the one just left comes back as it was, the usual back and forth between two. */
const SPARE = 1;

export class WebglPool {
  /** The terminals holding a renderer, the one shown or left last at the end. */
  private readonly held = new Map<string, ReleaseWebgl>();
  private readonly shown = new Set<string>();
  private trimming = false;

  /** make: a WebGL renderer for this terminal, null where there is none to have; `lost` says its context is gone. */
  constructor(private readonly make: (id: string, lost: () => void) => ReleaseWebgl | null, private readonly spare = SPARE) {}

  show(id: string): void {
    this.shown.add(id);
    if (!this.held.has(id)) {
      const release: ReleaseWebgl | null = this.make(id, () => { if (release && this.held.get(id) === release) this.give(id); });
      if (release) this.held.set(id, release);
    }
    this.trimSoon();
  }

  hide(id: string): void {
    if (!this.shown.delete(id)) return;
    const release = this.held.get(id);
    if (!release) return;
    this.held.delete(id);
    this.held.set(id, release);
    this.trimSoon();
  }

  /** The terminal is closed. */
  drop(id: string): void {
    this.shown.delete(id);
    this.give(id);
  }

  /**
   * The hidden terminals beyond the spare ones give theirs back, the one left longest ago first. Once everything that
   * hides and shows in this turn has: a terminal about to be shown keeps its own, and a new renderer is made before an
   * old one goes, for the two share the glyphs drawn so far, which go with the last renderer using them.
   */
  private trimSoon(): void {
    if (this.trimming) return;
    this.trimming = true;
    queueMicrotask(() => {
      this.trimming = false;
      const hidden = [...this.held.keys()].filter((id) => !this.shown.has(id));
      for (const id of hidden.slice(0, Math.max(0, hidden.length - this.spare))) this.give(id);
    });
  }

  private give(id: string): void {
    const release = this.held.get(id);
    this.held.delete(id);
    release?.();
  }
}
