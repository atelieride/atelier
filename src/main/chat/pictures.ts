// A picture pasted or dropped in the chat that is no file of its own (a screenshot, one from a web page): Claude Code reads
// pictures by their path, so it becomes one.
import { MAX_IMAGE_BYTES, saveClipboardImage, type ImageExt } from '../clipboard-image';
import { join, toOut } from '../cpath';

/** A message can wait for days before Claude has it. */
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/** What a file of each kind that Claude Code takes begins with. */
const BEGINS: readonly [ImageExt, RegExp][] = [['png', /^\x89PNG\r\n\x1a\n/], ['jpg', /^\xff\xd8\xff/], ['gif', /^GIF8[79]a/], ['webp', /^RIFF[^]{4}WEBP/]];

/** Its path, as pages write it; null: it isn't a picture. */
export function keepPicture(home: string, bytes: Uint8Array): { path: string } | { tooLarge: true } | null {
  const all = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), begin = all.toString('latin1', 0, 12);
  const kind = BEGINS.find(([, begins]) => begins.test(begin))?.[0];
  if (!kind) return null;
  if (all.length > MAX_IMAGE_BYTES) return { tooLarge: true };
  const path = saveClipboardImage(all, join(home, 'chat', 'images'), new Date(), undefined, kind, KEPT_MS);
  return path === null ? null : { path: toOut(path) };
}
