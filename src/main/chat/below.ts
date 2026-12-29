// Whether anything runs from a terminal's shell now. What the terminal says is in front of it is up to a second old, and
// Windows has no foreground program: until a Claude tells of its session, its terminal seems to have its shell in front.
import type { ProcArgs } from '@shared/background';
import { descendants, readArgs, readProcessTree } from '../procs/exec';

export interface BelowReads {
  /** The children of each process there is. */
  tree(): Promise<Map<number, number[]>>;
  args(pids: readonly number[]): Promise<ProcArgs[]>;
}

/** Read anew each time: what the others share (procs/shared-tree.ts) may be two seconds old, and a Claude starts in less. */
export const PROCESSES: BelowReads = { tree: () => readProcessTree(), args: (pids) => readArgs(pids) };

/** `started`: only what has this among its arguments counts. False whenever it can't be told. */
export async function nothingBelow(shell: number | undefined, started: string | undefined, d: BelowReads): Promise<boolean> {
  if (shell === undefined) return false;
  try {
    const tree = await d.tree();
    if (![...tree.values()].some((kids) => kids.includes(shell))) return false;
    const below = descendants(tree, shell).slice(1);
    if (below.length === 0) return true;
    if (started === undefined) return false;
    const args = await d.args(below);
    return below.every((pid) => { const its = args.find((p) => p.pid === pid)?.args; return its !== undefined && !its.includes(started); });
  } catch { return false; }
}
