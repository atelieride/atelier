// The line at the end of a turn that changed files, in numbers. Pure.
import type { ChatTurn, TurnDid } from './types';

export interface TurnStrip {
  files: number;
  /** null: nobody counted them. */
  added: number | null;
  removed: number | null;
  /** Files another may have changed: they aren't among the others. */
  unsure: number;
  tests: TurnDid['tests'];
  ms: number | null;
}

/** null: it has none. Tests alone are told by the command that ran them. */
export function stripOf({ end, did }: Pick<ChatTurn, 'end' | 'did'>): TurnStrip | null {
  const sure = did?.files.filter((f) => !f.unsure) ?? [];
  if (!end || !did || sure.length === 0) return null;
  const counted = sure.filter((f) => f.added !== null || f.removed !== null);
  const sum = (of: 'added' | 'removed') => (counted.length === 0 ? null : counted.reduce((n, f) => n + (f[of] ?? 0), 0));
  return { files: sure.length, added: sum('added'), removed: sum('removed'), unsure: did.files.length - sure.length, tests: did.tests, ms: end.ms };
}
