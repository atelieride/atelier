// What a Windows program says of itself in its resources: its product's name and its version. A few KB of the file are read,
// however large it is, and nothing is started.
import { open } from 'node:fs/promises';

/** As many sections as Windows takes in a program, and more than any one's resources need. */
const SECTIONS = 96, RESOURCES = 4 * 1024 * 1024;
/** How the block with the version's numbers begins (VS_FIXEDFILEINFO). */
const FIXED = Buffer.from([0xbd, 0x04, 0xef, 0xfe]);
const PRODUCT = Buffer.from('ProductName\0', 'utf16le');

/** Null when it is no Windows program, or doesn't say. */
export async function exeInfo(path: string): Promise<{ product: string | null; version: string } | null> {
  const file = await open(path, 'r').catch(() => null);
  if (!file) return null;
  const at = async (from: number, length: number): Promise<Buffer> => {
    const b = Buffer.alloc(length);
    if ((await file.read(b, 0, length, from)).bytesRead < length) throw new Error('not whole');
    return b;
  };
  try {
    const dos = await at(0, 64);
    if (dos.toString('latin1', 0, 2) !== 'MZ') return null;
    const start = dos.readUInt32LE(0x3c), head = await at(start, 24), count = Math.min(SECTIONS, head.readUInt16LE(6));
    if (head.toString('latin1', 0, 4) !== 'PE\0\0') return null;
    const table = await at(start + 24 + head.readUInt16LE(20), count * 40);
    const own = Array.from({ length: count }, (_, i) => table.subarray(i * 40, i * 40 + 40)).find((s) => s.toString('latin1', 0, 6) === '.rsrc\0');
    if (!own || own.readUInt32LE(16) > RESOURCES) return null;
    const all = await at(own.readUInt32LE(20), own.readUInt32LE(16)), n = all.indexOf(FIXED);
    return n < 0 ? null : { product: valueOf(all), version: [n + 10, n + 8, n + 14].map((x) => all.readUInt16LE(x)).join('.') };
  } catch { return null; } finally { await file.close(); }
}

/** The product's name: after its own, and the zeros in between. */
function valueOf(all: Buffer): string | null {
  const name = all.indexOf(PRODUCT);
  if (name < 0) return null;
  let from = name + PRODUCT.length;
  while (from + 1 < all.length && all.readUInt16LE(from) === 0) from += 2;
  let to = from;
  while (to + 1 < all.length && all.readUInt16LE(to) !== 0) to += 2;
  return all.toString('utf16le', from, to);
}
