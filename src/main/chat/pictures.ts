// Pictures pasted or dropped in the chat that are no files of their own (a screenshot, one from a web page): Claude Code
// reads pictures by their path, so they become some. They can be large, and many: nothing waits for the disk.
import { keepImage, MAX_IMAGE_BYTES, pruneImages, type ImageExt } from '../clipboard-image';
import { join, toOut } from '../cpath';

/** One in a field that nobody has sent, or that Claude was given, is there as long. */
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/** What a file of each kind that Claude Code takes begins with. */
const BEGINS: readonly [ImageExt, RegExp][] = [['png', /^\x89PNG\r\n\x1a\n/], ['jpg', /^\xff\xd8\xff/], ['gif', /^GIF8[79]a/], ['webp', /^RIFF[^]{4}WEBP/]];

export class Pictures {
  readonly #dir: string;

  /** `waiting`: the paths of those of the messages that wait; null: that isn't known. */
  constructor(home: string, private readonly waiting: () => ReadonlySet<string> | null = () => new Set()) { this.#dir = join(home, 'chat', 'images'); }

  /** Its path, as pages write it; null: it isn't a picture. */
  async keep(bytes: Uint8Array): Promise<{ path: string } | { tooLarge: true } | null> {
    const all = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), begin = all.toString('latin1', 0, 12);
    const kind = BEGINS.find(([, begins]) => begins.test(begin))?.[0];
    if (!kind) return null;
    if (all.length > MAX_IMAGE_BYTES) return { tooLarge: true };
    const path = await keepImage(all, this.#dir, kind);
    void this.sweep();
    return { path: toOut(path) };
  }

  /** The old ones go, but for those of a message that waits: that can be for longer. */
  async sweep(): Promise<void> {
    const waiting = this.waiting();
    if (waiting) await pruneImages(this.#dir, KEPT_MS, (p) => waiting.has(toOut(p)));
  }
}
