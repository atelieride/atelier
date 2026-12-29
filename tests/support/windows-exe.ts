/** A Windows program with nothing in it but what its resources say of it: its product's name, its version. */
export function windowsExe({ product = 'Claude Code', version = [2, 1, 358, 0], sections = ['.text', '.rsrc'], size = 0x800 }: { product?: string; version?: number[]; sections?: string[]; size?: number } = {}): Buffer {
  const AT = 0x80, OPTIONAL = 0xf0, table = AT + 24 + OPTIONAL, from = 0x1000;
  const b = Buffer.alloc(from + sections.length * size);
  b.write('MZ', 0, 'latin1');
  b.writeUInt32LE(AT, 0x3c);
  b.write('PE\0\0', AT, 'latin1');
  b.writeUInt16LE(sections.length, AT + 6);
  b.writeUInt16LE(OPTIONAL, AT + 20);
  sections.forEach((name, i) => {
    b.write(name, table + i * 40, 8, 'latin1');
    b.writeUInt32LE(size, table + i * 40 + 16);
    b.writeUInt32LE(from + i * size, table + i * 40 + 20);
  });
  const own = from + sections.indexOf('.rsrc') * size, [a, c, d, e] = version as [number, number, number, number];
  if (sections.includes('.rsrc')) {
    b.writeUInt32LE(0xfeef04bd, own + 0x100);
    b.writeUInt32LE(0x10000, own + 0x104);
    b.writeUInt32LE(((a << 16) | c) >>> 0, own + 0x108);
    b.writeUInt32LE(((d << 16) | e) >>> 0, own + 0x10c);
    // A name, its zero, what brings the next to a multiple of four, the value and its zero.
    b.write(`ProductName\0\0${product}\0`, own + 0x200, 'utf16le');
  }
  return b;
}
