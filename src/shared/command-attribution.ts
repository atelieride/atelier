import { BASH_SLACK_MS, CHANGE_LOOKBACK_MS, type FileState } from './bash-attribution';
import type { PickReason } from './attribution';
import { weigh, type WeighContext } from './change-evidence';
import { readOnlyCommand } from './readonly-command';
import type { ToolCallWindow } from './tool-calls';

/**
 * Who changed a file, from atelierd's tool-call windows: the session whose writing call was running when the file
 * changed; with several, the one the evidence points to, else unclear between them. Foreground calls first.
 */

/** atelierd's event-loop delay around a hook: same machine, same clock. */
export const CALL_SLACK_MS = 300;

/** Every call may write, except a Bash or Monitor call whose command is proven read-only. */
export function mayWrite(c: ToolCallWindow): boolean {
  return !((c.tool === 'Bash' || c.tool === 'Monitor') && c.command !== undefined && readOnlyCommand(c.command));
}

const overlaps = (c: ToolCallWindow, lo: number, hi: number, slack: number) =>
  c.start - slack <= hi && (c.end === null || c.end + slack >= lo);

/** Whether an eligible session had a writing call between `from` and `to` (else nothing is worth a stat). */
export function writingCallBetween(calls: ToolCallWindow[], from: number, to: number, eligible: (terminalId: string) => boolean, slack = CALL_SLACK_MS): boolean {
  return calls.some((c) => eligible(c.terminalId) && overlaps(c, from, to, slack) && mayWrite(c));
}

/** When the file changed: its mtime when that falls in the status interval (`from`..`to`, with the slacks), else null. */
export function changeTime(change: FileState, from: number, to: number, slack = CALL_SLACK_MS): number | null {
  return change.mtime !== null && change.mtime >= from - BASH_SLACK_MS && change.mtime <= to + slack ? change.mtime : null;
}

export type CallCulprit =
  /**
   * `by` and `over` (the other sessions' calls) when it was picked among several (change-evidence.ts); `writes`: it
   * surely writes files, more of them maybe.
   */
  | { kind: 'one'; call: ToolCallWindow; by?: PickReason; over?: ToolCallWindow[]; writes?: true }
  | { kind: 'maybe'; call: ToolCallWindow }
  /** `calls`: one per session still in question; `among`: all those the change was weighed between. */
  | { kind: 'unclear'; calls: ToolCallWindow[]; among: ToolCallWindow[] };

export interface CulpritContext extends Partial<WeighContext> {
  eligible: (terminalId: string) => boolean;
  known?: (terminalId: string) => boolean;
}

/**
 * The change time is the file's mtime when it falls in the status interval (`from`..`to`, with BASH_SLACK_MS before
 * it, as `changedFiles` counts after an unknown snapshot); otherwise (deleted file, mtime kept by mv or cp -p) the
 * last seconds before `to`. Of the calls open then, what each says about itself decides, when it leaves no real doubt
 * (`weigh`); else all those still in question, one per terminal, sorted by terminal id. A writing call of a terminal
 * that is not `known` (it may be ours, we cannot tell) overlapping the change: no culprit. Background shells count
 * only when no foreground call matches, and one alone is a `maybe`: a dev server or watcher runs for hours, the
 * change may as well be the user's.
 */
export function callCulprit(change: FileState, from: number, to: number, calls: ToolCallWindow[], o: CulpritContext): CallCulprit | null {
  const at = changeTime(change, from, to);
  const lo = at ?? Math.max(from, to - CHANGE_LOOKBACK_MS);
  const hi = at ?? to;
  const open = calls.filter((c) => overlaps(c, lo, hi, CALL_SLACK_MS) && mayWrite(c));
  if (o.known && open.some((c) => !o.known!(c.terminalId))) return null;
  const hits = open.filter((c) => o.eligible(c.terminalId));
  const foreground = hits.filter((c) => !c.background);
  const pool = foreground.length > 0 ? foreground : hits;
  if (pool.length === 0) return null;
  const { one, by, writes, calls: left } = weigh(change.path, pool, { root: o.root ?? '', now: o.now ?? to, own: o.own ?? (() => 0), repoOf: o.repoOf ?? (() => null), real: o.real ?? ((d) => d) });
  if (!one) return { kind: 'unclear', calls: left, among: pool };
  if (foreground.length === 0) return { kind: 'maybe', call: one };
  return { kind: 'one', call: one, ...(writes ? { writes } : {}), ...(by ? { by, over: left.filter((c) => c !== one) } : {}) };
}
