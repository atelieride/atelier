// What the chat mentions as the lines of a tree: a head for each section, its rows, under an open one its mentions. What the
// filter leaves, how tall each line is, where a key goes. Pure: the list draws only the lines in sight.
import { SECTIONS, type Mention, type Section } from '@shared/chat/mentions';
import type { Listed, Row } from './list';

export type Part = Section | 'steps';
/** `level`, `pos`, `size`: where it is among its own. */
export type Line = { key: string; level: number; pos: number; size: number } & (
  | { k: 'head'; in: Part; count: number; open: boolean }
  | { k: 'row'; in: Part; row: Row; open: boolean }
  | { k: 'mention'; row: Row; m: Mention }
);

/** Every word of what is looked for is in its name, where it is, or its address. */
function finder(q: string): (row: Row) => boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return ({ name, under, path, url }) => { const all = [name, under, path, url].join('\n').toLowerCase(); return words.every((w) => all.includes(w)); };
}

export function linesOf({ rows, steps }: Pick<Listed, 'rows' | 'steps'>, { q, shut, open }: { q: string; shut: ReadonlySet<string>; open: ReadonlySet<string> }): Line[] {
  const is = finder(q), parts: { in: Part; rows: Row[] }[] = [
    ...SECTIONS.map((s) => ({ in: s, rows: rows.filter((r) => r.in === s && is(r)) })), { in: 'steps' as const, rows: steps.filter(is) }
  ].filter((p) => p.rows.length > 0);
  return parts.flatMap((p, at): Line[] => [
    { k: 'head', key: p.in, in: p.in, count: p.rows.length, open: !shut.has(p.in), level: 1, pos: at + 1, size: parts.length },
    ...(shut.has(p.in) ? [] : p.rows.flatMap((row, i): Line[] => {
      const opened = open.has(row.id) && row.mentions.length > 0, key = `${p.in}|${row.id}`;
      return [
        { k: 'row', key, in: p.in, row, open: opened, level: 2, pos: i + 1, size: p.rows.length },
        ...(opened ? row.mentions.map((m, n): Line => ({ k: 'mention', key: `${key}|${m.n}`, row, m, level: 3, pos: n + 1, size: row.mentions.length })) : [])
      ];
    }))
  ]);
}

/** In px, as mentioned.css draws them. */
export const HEAD_H = 30, ROW_H = 43, WORDS = { one: 43, two: 60 };

/** Where each line starts, and where the last one ends. `short`: those words need one line. */
export function topsOf(lines: readonly Line[], short: (words: string) => boolean): number[] {
  const tops = [0];
  for (const l of lines) tops.push(tops.at(-1)! + (l.k === 'head' ? HEAD_H : l.k === 'row' ? ROW_H : short(l.m.around.text) ? WORDS.one : WORDS.two));
  return tops;
}

/** What a key does on line `at` (-1: on none yet): another line, or this one opens or closes. Null: nothing. */
export function stepTo(lines: readonly Line[], at: number, key: string): { to: number } | { toggle: number } | null {
  const last = lines.length - 1, line = lines[at];
  const has = (l: Line) => l.k === 'head' || (l.k === 'row' && l.row.mentions.length > 0);
  switch (key) {
    case 'ArrowDown': return { to: Math.min(last, at + 1) };
    case 'ArrowUp': return { to: Math.max(0, at - 1) };
    case 'Home': return { to: 0 };
    case 'End': return { to: last };
    case 'ArrowRight': return !line || line.k === 'mention' || !has(line) ? null : line.open ? { to: at + 1 } : { toggle: at };
    case 'ArrowLeft': {
      if (!line) return null;
      if (line.k !== 'mention' && line.open) return { toggle: at };
      for (let i = at - 1; i >= 0; i--) if (lines[i]!.level < line.level) return { to: i };
      return null;
    }
    default: return null;
  }
}
