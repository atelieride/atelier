// A file's edits as lines to draw: their numbers, side by side when wanted, and the colors of the language. Pure.
import type { Hunk } from '@shared/chat/types';
import type { TokenSpans } from '../editor/tokens';

/** `old`, `now`: its number before and after; null: it wasn't there, or nobody knows. */
export interface DiffLine { sign: ' ' | '+' | '-'; text: string; old: number | null; now: number | null }

/** null: lines left out between two pieces of the file. */
export function diffLines(hunks: readonly Hunk[]): (DiffLine | null)[] {
  const out: (DiffLine | null)[] = [];
  let old = 0, now = 0;
  hunks.forEach((h, n) => {
    const known = h.oldStart > 0 || h.newStart > 0;
    if (n > 0 && h.oldStart !== old) out.push(null);
    [old, now] = [h.oldStart, h.newStart];
    for (const l of h.lines) {
      const sign = l[0] === '+' ? '+' : l[0] === '-' ? '-' : ' ';
      if (l[0] === '\\') continue;
      out.push({ sign, text: l.slice(1), old: known && sign !== '+' ? old : null, now: known && sign !== '-' ? now : null });
      if (sign !== '+') old++;
      if (sign !== '-') now++;
    }
  });
  return out;
}

const FIRST = 60, FEW = 10;
/** Those of a long change that are shown before the rest is asked for: it isn't worth a button for a few more. */
export const firstOf = <T>(lines: readonly T[]): readonly T[] => (lines.length <= FIRST + FEW ? lines : lines.slice(0, FIRST));

/** The same lines in two columns, before and after. */
export function sides(lines: readonly (DiffLine | null)[]): ({ was: DiffLine | null; is: DiffLine | null } | null)[] {
  const out: ({ was: DiffLine | null; is: DiffLine | null } | null)[] = [];
  let gone: DiffLine[] = [], come: DiffLine[] = [];
  const pair = () => {
    for (let i = 0; i < Math.max(gone.length, come.length); i++) out.push({ was: gone[i] ?? null, is: come[i] ?? null });
    [gone, come] = [[], []];
  };
  for (const l of lines) {
    if (l?.sign === '+') { come.push(l); continue; }
    // What came before it took the place of something else.
    if (l?.sign !== '-' || come.length > 0) pair();
    if (l?.sign === '-') gone.push(l); else out.push(l && { was: l, is: l });
  }
  pair();
  return out;
}

export interface Piece { text: string; color?: string }

/** The pieces of each line of a text, with their colors. */
export function pieces(text: string, { colors, spans }: TokenSpans): Piece[][] {
  const lines: Piece[][] = [[]];
  const add = (s: string, color?: string) => s.split('\n').forEach((part, n) => {
    if (n > 0) lines.push([]);
    if (part) lines.at(-1)!.push(color === undefined ? { text: part } : { text: part, color });
  });
  let at = 0;
  for (let i = 0; i + 2 < spans.length; i += 3) {
    const from = spans[i]!, to = spans[i + 1]!;
    if (from > at) add(text.slice(at, from));
    add(text.slice(from, to), colors[spans[i + 2]!]);
    at = to;
  }
  if (at < text.length) add(text.slice(at));
  return lines;
}
