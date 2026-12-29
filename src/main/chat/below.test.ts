import { describe, expect, it } from 'vitest';
import { nothingBelow } from './below';

const DIR = 'C:\\Users\\me\\.atelier\\chat\\plugin-0123456789ab';
/** pwsh (20) is a child of atelierd (10). */
const reads = (below: number[][], args: Record<number, string> = {}) => {
  const tree = new Map<number, number[]>([[1, [10]], [10, [20, 30]], [30, [31]]]);
  for (const [parent, ...kids] of below) tree.set(parent!, kids);
  return { tree: async () => tree, args: async (pids: readonly number[]) => pids.flatMap((pid) => (args[pid] === undefined ? [] : [{ pid, ppid: 0, args: args[pid] }])) };
};

describe('whether anything runs from a terminal’s shell', () => {
  it('nothing does when the shell is there and has no process of its own', async () => {
    expect(await nothingBelow(20, undefined, reads([]))).toBe(true);
    expect(await nothingBelow(20, undefined, reads([[20, 40]], { 40: 'node server.js' }))).toBe(false);
  });

  it('or none that was started with this folder, at any depth', async () => {
    const claude = `"C:\\Users\\me\\.local\\bin\\claude.exe" --settings x "--plugin-dir" "${DIR}"`;
    expect(await nothingBelow(20, DIR, reads([[20, 40, 41]], { 40: 'gpg-agent --daemon', 41: 'claude.exe --plugin-dir C:\\other\\plugin-ffffffffffff' }))).toBe(true);
    expect(await nothingBelow(20, DIR, reads([[20, 40], [40, 41]], { 40: 'cmd /c claude.cmd', 41: claude }))).toBe(false);
    expect(await nothingBelow(20, DIR, reads([]))).toBe(true);
  });

  it('it isn’t so when that can’t be told', async () => {
    for (const dir of [undefined, DIR]) {
      expect(await nothingBelow(undefined, dir, reads([]))).toBe(false);
      // A shell that isn't in the list, a list with nothing in it, one that can't be read.
      expect(await nothingBelow(99, dir, reads([]))).toBe(false);
      expect(await nothingBelow(20, dir, { tree: async () => new Map(), args: async () => [] })).toBe(false);
      expect(await nothingBelow(20, dir, { tree: async () => { throw new Error('no'); }, args: async () => [] })).toBe(false);
    }
    // One of its processes doesn't show how it was started.
    expect(await nothingBelow(20, DIR, reads([[20, 40]]))).toBe(false);
    expect(await nothingBelow(20, DIR, { ...reads([[20, 40]]), args: async () => { throw new Error('no'); } })).toBe(false);
  });
});
