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

/** The file before `end`, the last piece first, in pieces that grow. */
export async function* piecesBack(fh: FileHandle, end: number, chunk: number): AsyncGenerator<Line> {
  for (let to = end, size = chunk; to > 0; size = Math.min(size * 2, MAX_CHUNK)) {
    const pos = Math.max(0, to - size);
    yield { pos, bytes: await readAt(fh, pos, to - pos) };
    to = pos;
  }
}

/** The lines before `end`, the last ones first, as many at a time as a read brings. */
export async function* linesBack(fh: FileHandle, end: number, chunk: number): AsyncGenerator<Line[]> {
  // The end of a line whose start is further back, in the order it is written.
  let rest: Buffer[] = [];
  for await (const { pos, bytes } of piecesBack(fh, end, chunk)) {
    const out: Line[] = [];
    let to = bytes.length;
    for (let nl = bytes.lastIndexOf(10); nl >= 0; nl = nl === 0 ? -1 : bytes.lastIndexOf(10, nl - 1)) {
      const start = bytes.subarray(nl + 1, to);
      out.push({ pos: pos + nl + 1, bytes: rest.length > 0 ? Buffer.concat([start, ...rest]) : start });
      rest = [];
      to = nl;
    }
    if (to > 0) rest.unshift(bytes.subarray(0, to));
    if (pos === 0 && rest.length > 0) out.push({ pos: 0, bytes: Buffer.concat(rest) });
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

/** Lines the chat reads nothing from say what they are first: a third of a long file, never parsed. */
const NOTHING = /^\{"type":"(?!(?:user|assistant|system|attachment|call-started|queue-operation)")/;
export function parsed(bytes: Buffer): unknown {
  if (bytes.length < 2 || NOTHING.test(bytes.toString('latin1', 0, 32))) return undefined;
  // Without the mark some editors put at the beginning of a file.
  try { return JSON.parse(bytes.toString('utf8').replace(/^\ufeff/, '')); } catch { return undefined; }
}
export const kindOf = (value: unknown): unknown => (typeof value === 'object' && value !== null ? (value as { type?: unknown }).type : undefined);
export const timeOf = (value: unknown): number | null => { const t = Date.parse(String((value as { timestamp?: unknown } | null | undefined)?.timestamp)); return Number.isFinite(t) ? t : null; };
