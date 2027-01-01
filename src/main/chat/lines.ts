// The lines of a transcript, from its end back or from a place on, a few at a time: a file is never read whole to look
// at a part of it.
import type { FileHandle } from 'node:fs/promises';

export const MB = 1024 * 1024;
/** A read grows up to this. */
export const MAX_CHUNK = 4 * MB;

/** A line, and where it begins. */
export interface Line { pos: number; bytes: Buffer }

export async function readAt(fh: FileHandle, pos: number, length: number): Promise<Buffer> {
  const out = Buffer.allocUnsafe(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(out, done, length - done, pos + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return out.subarray(0, done);
}

/** The file before `end`, down to `from`: the last piece first, in pieces that grow up to `most`. */
export async function* piecesBack(fh: FileHandle, end: number, chunk: number, from = 0, most = MAX_CHUNK): AsyncGenerator<Line> {
  for (let to = end, size = chunk; to > from; size = Math.min(size * 2, most)) {
    const pos = Math.max(from, to - size);
    yield { pos, bytes: await readAt(fh, pos, to - pos) };
    to = pos;
  }
}

/** The lines before `end`, down to the one that begins at `from`: the last ones first, as many at a time as a read brings. */
export async function* linesBack(fh: FileHandle, end: number, chunk: number, from = 0, most = MAX_CHUNK): AsyncGenerator<Line[]> {
  // The end of a line whose start is further back, in the order it is written.
  let rest: Buffer[] = [];
  for await (const { pos, bytes } of piecesBack(fh, end, chunk, from, most)) {
    const out: Line[] = [];
    let to = bytes.length;
    for (let nl = bytes.lastIndexOf(10); nl >= 0; nl = nl === 0 ? -1 : bytes.lastIndexOf(10, nl - 1)) {
      const start = bytes.subarray(nl + 1, to);
      out.push({ pos: pos + nl + 1, bytes: rest.length > 0 ? Buffer.concat([start, ...rest]) : start });
      rest = [];
      to = nl;
    }
    if (to > 0) rest.unshift(bytes.subarray(0, to));
    if (pos === from && rest.length > 0) out.push({ pos: from, bytes: Buffer.concat(rest) });
    if (out.length > 0) yield out;
  }
}

/** The lines from `from` up to `to`, in their order, with where the next one begins. One without its end yet isn't given. */
export async function* linesOn(fh: FileHandle, from: number, to: number, chunk: number): AsyncGenerator<{ lines: Line[]; next: number }> {
  let next = from, rest: Buffer[] = [];
  for (let at = from, size = chunk; at < to; size = Math.min(size * 2, MAX_CHUNK)) {
    const bytes = await readAt(fh, at, Math.min(size, to - at));
    if (bytes.length === 0) return;
    at += bytes.length;
    const nl = bytes.lastIndexOf(10);
    if (nl < 0) { rest.push(bytes); continue; }
    const whole = Buffer.concat([...rest, bytes.subarray(0, nl + 1)]), lines: Line[] = [];
    for (let start = 0; start < whole.length;) {
      const stop = whole.indexOf(10, start);
      lines.push({ pos: next + start, bytes: whole.subarray(start, stop) });
      start = stop + 1;
    }
    next += whole.length;
    rest = nl + 1 < bytes.length ? [bytes.subarray(nl + 1)] : [];
    yield { lines, next };
  }
}

const ID = Buffer.from('"uuid":"');
/** The ids a line has: its own, and seldom another. */
export function idsIn(bytes: Buffer): string[] {
  const ids: string[] = [];
  for (let at = bytes.indexOf(ID); at >= 0; at = bytes.indexOf(ID, at + ID.length)) ids.push(bytes.toString('utf8', at + ID.length, bytes.indexOf(34, at + ID.length)));
  return ids;
}
/**
 * Where the lines with some ids begin, each looked for before a place of its own: the last one before it, if it was written
 * twice. However many they are the file is gone through once, back from there: an id may be of a line nobody has.
 */
export async function placesOf(fh: FileHandle, ids: ReadonlyMap<string, number>, chunk: number): Promise<Map<string, number>> {
  const left = new Map(ids), found = new Map<string, number>();
  if (left.size === 0) return found;
  for await (const some of linesBack(fh, Math.max(...left.values()), chunk)) {
    for (const { pos, bytes } of some) for (const id of idsIn(bytes)) if (pos < (left.get(id) ?? 0)) { found.set(id, pos); left.delete(id); }
    if (left.size === 0) break;
  }
  return found;
}

/** Lines the chat reads nothing from say what they are first: a third of a long file, never parsed. */
const NOTHING = /^\{"type":"(?!(?:user|assistant|system|attachment|call-started|queue-operation)")/;
export function parsed(bytes: Buffer): unknown {
  if (bytes.length < 2 || NOTHING.test(bytes.toString('latin1', 0, 32))) return undefined;
  // Without the mark some editors put at the beginning of a file.
  try { return JSON.parse(bytes.toString('utf8').replace(/^\ufeff/, '')); } catch { return undefined; }
}
/** Nearly all of a long turn is what Claude did and what tools gave back: a line's first words say so. */
export const isWork = (bytes: Buffer): boolean => /"type":"(?:message|assistant)"|"tool_use_id"/.test(bytes.toString('latin1', 0, 400));
export const kindOf = (value: unknown): unknown => (typeof value === 'object' && value !== null ? (value as { type?: unknown }).type : undefined);
export const timeOf = (value: unknown): number | null => { const t = Date.parse(String((value as { timestamp?: unknown } | null | undefined)?.timestamp)); return Number.isFinite(t) ? t : null; };
