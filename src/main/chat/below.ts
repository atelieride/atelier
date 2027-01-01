// What a terminal's shell is at now. Whether anything runs from it: what the terminal says is in front of it is up to a
// second old, and Windows has no foreground program: until a Claude tells of its session, its terminal seems to have its
// shell in front. And whether it waits for the rest of a command: there anything typed is a part of that one.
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
    return below.every((pid) => { const its = args.find((p) => p.pid === pid)?.args; return its !== undefined && !its.toLowerCase().includes(started.toLowerCase()); });
  } catch { return false; }
}

/** Which folder of the chat's bridge, by its name in `root`, a program there was started with; null: none, or it can't be told. */
export async function startedWith(shell: number | undefined, root: string, d: BelowReads): Promise<string | null> {
  if (shell === undefined) return null;
  try {
    const below = descendants(await d.tree(), shell).slice(1);
    if (below.length === 0) return null;
    // However its command line has it: with quotes or none, and on Windows with either slash, in any case.
    const at = root.split(/[\\/]/).map((part) => part.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('[\\\\/]');
    const given = new RegExp(`--plugin-dir["']?[ =]+["']?${at}[\\\\/](plugin-[0-9a-f]{12}(?:-\\d+)?)(?=["' ]|$)`, 'i');
    for (const { pid, args } of await d.args(below)) {
      const name = below.includes(pid) ? given.exec(args)?.[1] : undefined;
      if (name) return name.toLowerCase();
    }
    return null;
  } catch { return null; }
}

/** What zsh says before a sign when it waits for the rest of something: all that isn't closed yet. */
const OPEN = 'for|while|repeat|select|until|if|then|else|elif|math|cond|cmdor|cmdand|pipe|errpipe|foreach|case|function|subsh|cursh|array|quote|dquote|bquote|cmdsubst|mathsubst|elif-then|heredoc|heredocd|brace|braceparam|always';
const GOES_ON = new RegExp(`^(?:(?:(?:${OPEN}) )*(?:${OPEN})>|>{1,2}|∙)$`);

/** Whether the last row of a screen is the prompt of a shell that waits for the rest of what was typed there: a quote, or a text of many lines, that isn't closed. */
export const goesOn = (lines: readonly string[]): boolean => GOES_ON.test(lines.findLast((l) => l.trim() !== '')?.trimEnd() ?? '');
