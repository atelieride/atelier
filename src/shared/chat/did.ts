// What a turn changed, for the line at its end: the files, once each, and the last tests. Pure.
import { isUnsure, type Attribution } from '../attribution';
import { isInside } from '../paths';
import type { Counts } from '../recap/counts';
import type { TurnDid } from './types';

/** A file somebody saw change while a command of Claude's ran. `unsure`: another may have changed it. */
export interface Changed { path: string; at: number; unsure?: true }

/** What the attributions of a project say a session's commands changed. Its edits are left to its transcript, which has them all. */
export const changesOf = (attributions: readonly Attribution[], session: string | undefined): Changed[] =>
  attributions.filter((a) => a.via && a.sessionId === session).map((a) => ({ path: a.path, at: a.changedAt ?? a.at, ...(isUnsure(a) ? { unsure: true } : {}) }));

/** Where programs keep what they mean to throw away. */
const TEMPORARY = /^(?:\/private)?\/(?:tmp|var\/tmp|var\/folders)\/|\/AppData\/Local\/Temp\//;
/** Claude's plans, and the notes it takes on a project, next to its settings. */
const PAPERS = /\/\.claude[^/]*\/(?:plans|projects)\//;
/** Claude's own papers and what it tries out are no change of the person's files. A project may well be in there, though. */
const isOwn = (path: string, root: string): boolean => !isInside(root, path) && (TEMPORARY.test(path) || PAPERS.test(path));

/** null: nothing. `seen`: the files seen to change, by their path; the transcript itself doesn't always say it. */
export function didOf(counts: Counts, seen: ReadonlyMap<string, Changed>, root: string): TurnDid | null {
  const all = new Map<string, TurnDid['files'][number] & { at: number }>([...counts.files].map(([path, { added, removed, at, unsure }]) => [path, { path, added, removed, at, ...(unsure ? { unsure } : {}) }]));
  for (const { path, at, unsure } of seen.values()) {
    const was = all.get(path);
    if (was && !was.unsure) continue;
    all.set(path, { path, added: was?.added ?? null, removed: was?.removed ?? null, at, ...(unsure ? { unsure } : {}) });
  }
  const files = [...all.values()].filter((f) => !isOwn(f.path, root)), { tests } = counts;
  if (files.length === 0 && !tests) return null;
  const { ok, passed, failed, at = 0 } = tests ?? { ok: null };
  const run = { ok, ...(passed === undefined ? {} : { passed }), ...(failed === undefined ? {} : { failed }), ...(files.some((f) => !f.unsure && f.at > at) ? { stale: true as const } : {}) };
  return { files: files.map(({ at: _, ...f }) => f), tests: tests && run };
}
