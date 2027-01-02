import { CONNECTOR_IDS, type ConnectorId } from '@shared/tasks';
import { beginsWords, fuzzyFilter, fuzzyScore } from '@shared/fuzzy';
import { isStarting, type Launched, type Starting } from './starting';

export type PaletteMode = 'all' | 'commands' | 'sessions' | 'line' | 'resume' | 'tasks' | 'scheduled' | 'workspaces' | 'move-view';

export interface PaletteQuery {
  mode: PaletteMode;
  text: string;
  line?: number;
  /** `clickup:` / `notion:`: one connector's tasks only. */
  source?: ConnectorId;
}

/**
 * Palette prefixes: ">" commands, "@" sessions, ":n" line of the active file, "resume:" sessions to resume, "task:"
 * every connector's tasks, "clickup:" / "notion:" one connector's (case-sensitive, like the others), "move-view:" the
 * drawn views, to send one to the other sidebar, "scheduled:" every scheduled prompt, "#" workspaces while the project
 * uses them (otherwise # is searched as typed).
 */
export function parseQuery(raw: string, opts: { workspaces?: boolean } = {}): PaletteQuery {
  const q = raw.trimStart();
  if (q.startsWith('>')) return { mode: 'commands', text: q.slice(1).trim() };
  if (q.startsWith('@')) return { mode: 'sessions', text: q.slice(1).trim() };
  if (opts.workspaces && q.startsWith('#')) return { mode: 'workspaces', text: q.slice(1).trim() };
  if (q.startsWith('resume:')) return { mode: 'resume', text: q.slice(7).trim() };
  if (q.startsWith('move-view:')) return { mode: 'move-view', text: q.slice(10).trim() };
  if (q.startsWith('task:')) return { mode: 'tasks', text: q.slice(5).trim() };
  if (q.startsWith('scheduled:')) return { mode: 'scheduled', text: q.slice(10).trim() };
  const source = CONNECTOR_IDS.find((id) => q.startsWith(`${id}:`));
  if (source) return { mode: 'tasks', source, text: q.slice(source.length + 1).trim() };
  if (q.startsWith(':')) {
    const text = q.slice(1).trim();
    const n = /^\d+$/.test(text) ? Number(text) : NaN;
    return n >= 1 ? { mode: 'line', text, line: n } : { mode: 'line', text };
  }
  return { mode: 'all', text: q.trim() };
}

/** The palette's two groups, as in the sidebar: Claude sessions (starting ones too) and plain terminals. */
export function splitTerminals<T extends Launched>(terminals: T[], starting: Starting): { sessions: T[]; plain: T[] } {
  const sessions: T[] = [];
  const plain: T[] = [];
  for (const x of terminals) (x.session || isStarting(x, starting) ? sessions : plain).push(x);
  return { sessions, plain };
}

/** Commands shown while searching everything (every one of them with ">"). */
const COMMANDS_SHOWN = 6;

/**
 * The commands while searching everything. Those with words that begin as typed are what was asked for: `first`, over
 * sessions, tasks and files. The ones that only have the letters in order somewhere go `last`: on top they would take
 * the first row, and Enter, from nearly every file typed by name.
 */
export function commandPlaces<T>(commands: readonly T[], text: string, label: (c: T) => string): { first: T[]; last: T[] } {
  // Words typed in another order than the command's have no fuzzy score: after the others, as they are listed.
  const score = (c: T): number => fuzzyScore(text, label(c)) ?? -1000;
  const begins = new Set(commands.filter((c) => beginsWords(text, label(c))));
  const first = [...begins].map((c) => ({ c, s: score(c) })).sort((a, b) => b.s - a.s).slice(0, COMMANDS_SHOWN).map((x) => x.c);
  return { first, last: fuzzyFilter(commands.filter((c) => !begins.has(c)), text, label, COMMANDS_SHOWN - first.length) };
}

/** Palette arrows: one step through `length` items, wrapping around both ends (0 for an empty list). */
export function stepActive(active: number, delta: 1 | -1, length: number): number {
  if (length <= 0) return 0;
  const from = Math.min(Math.max(active, 0), length - 1);
  return (from + delta + length) % length;
}

/**
 * The row to stand on once the rows changed under the same query: the one the person had moved to (`key`), wherever it
 * went. The first row is nobody's choice: it stays the first.
 */
export function sameRow(keys: readonly string[], active: number, key: string | undefined): number {
  const to = active > 0 && key !== undefined ? keys.indexOf(key) : -1;
  return to >= 0 ? to : active;
}
