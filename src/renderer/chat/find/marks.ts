// What is found, marked on the page as it stands: its words take a color, and nothing is added to them. Only what is in
// sight, or nearly, is looked in, again as the page moves and as what is on it changes: a bit at a time, so that neither the
// page nor a key waits for it.
import { inBits, type Bits } from '../bits';
import { Drawn, partsIn, piecesOf } from './drawn';
import type { Looked } from './match';

export interface Marking {
  looked: Looked;
  /** Whether the words of a part are among those that are looked in. */
  counts: (part: HTMLElement) => boolean;
  /** The one gone to, where it is now; null: that isn't known yet, and the one before it stays marked. */
  now: () => StaticRange[] | null;
}
type Found = [all: StaticRange[], now: StaticRange[] | null];

/** By these names the styles color them. */
const ALL = 'chat-hit', NOW = 'chat-hit-now';
/** While something goes on in the conversation, or the page is scrolled, it is looked in this often, in milliseconds. */
const AGAIN_MS = 100;
/** Of a letter that is everywhere, that many are enough. */
const MOST = 3000;

/** The window has one of each, whatever chats are in it: each of them adds its own and takes them away. */
function light(name: string): Highlight {
  const had = CSS.highlights.get(name);
  if (had) return had;
  const its = new Highlight();
  its.priority = name === NOW ? 1 : 0;
  CSS.highlights.set(name, its);
  return its;
}
function change(name: string, was: readonly StaticRange[], is: readonly StaticRange[]): void {
  const its = light(name);
  for (const r of was) its.delete(r);
  for (const r of is) its.add(r);
}

export class Marks {
  private its: Marking | null = null;
  private all: StaticRange[] = [];
  private one: StaticRange[] = [];
  private work: Bits<Found> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When it was looked in last, and where the page was. */
  private last = -Infinity;
  private top = 0;
  private readonly off: () => void;

  /** `view`: what the page is in, and whatever opens over it. */
  constructor(private readonly view: HTMLElement, private readonly page: HTMLElement) {
    const soon = () => this.soon(), changes = new MutationObserver(soon), sizes = new ResizeObserver(soon);
    changes.observe(page, { childList: true, characterData: true, subtree: true });
    sizes.observe(page);
    // Of the page itself more is marked than is in sight; of a long output in it, scrolled by itself, less than there is.
    const scrolled = (e: Event) => { if (e.target !== page || Math.abs(page.scrollTop - this.top) > page.clientHeight / 2) this.soon(); };
    page.addEventListener('scroll', scrolled, { capture: true, passive: true });
    this.off = () => { changes.disconnect(); sizes.disconnect(); page.removeEventListener('scroll', scrolled, { capture: true }); };
  }

  /** Marks these from here on; null: none. */
  look(its: Marking | null): void {
    this.its = its;
    if (its) this.again(); else { this.rest(); this.put([[], []]); }
  }

  /** The one gone to, at once: it is there with the page. */
  go(to: StaticRange[]): void { change(NOW, this.one, to); this.one = to; }

  close(): void {
    this.off();
    this.look(null);
  }

  private rest(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.work?.stop();
  }

  private soon(): void { if (this.its) this.timer ??= setTimeout(() => this.again(), Math.max(0, this.last + AGAIN_MS - performance.now())); }

  private again(): void {
    this.rest();
    this.last = performance.now();
    this.work = inBits(this.finding(this.its!), (found) => this.put(found));
  }

  private put([all, now]: Found): void {
    change(ALL, this.all, all);
    this.all = all;
    if (now) this.go(now);
  }

  private *finding({ looked, counts, now }: Marking): Generator<void, Found> {
    const { page } = this, { top, bottom, height } = page.getBoundingClientRect(), all: StaticRange[] = [];
    this.top = page.scrollTop;
    const near = (e: Element) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.bottom > top - height && r.top < bottom + height; };
    const look = (e: HTMLElement) => { const its = new Drawn(e); for (const s of its.spans(looked)) all.push(...its.on(s)); };
    // What opened over the page has a part of its own.
    for (const e of this.view.querySelectorAll<HTMLElement>(':scope > .chat-found [data-part]')) look(e);
    for (const turn of page.querySelectorAll(':scope > .chat-col > [data-turn]')) {
      // Those out of sight may not be laid out: they are asked where they are, and nothing in them is.
      if (near(turn)) for (const part of partsIn(turn)) {
        yield;
        if (all.length >= MOST) break;
        if (!near(part) || !counts(part)) continue;
        for (const piece of piecesOf(part)) if (piece === part || near(piece)) { look(piece); yield; }
      }
    }
    return [all, now()];
  }
}
