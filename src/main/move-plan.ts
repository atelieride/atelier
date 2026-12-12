// A move across project windows, as main plans it before anything moves: the one folder it adds to the target, whether
// the target is asked first, and the refusals. The parcel itself was checked by move-parcel-schema.ts. Pure: no
// Electron, no disk but the window scope's.
import type { AddRefusal } from '@shared/folders';
import { parcelFiles, parcelTerminals, type MoveRefusal, type Parcel } from '@shared/move-parcel';
import { isInside, splitPath, toCanonical, trimTrailingSep } from '@shared/paths';
import type { Scope } from './window-scope';

/** A terminal of the source window, as the plan needs it. `repo`: the repository's working tree holding its cwd. */
export interface PlanTerminal { title: string; cwd: string; session: boolean; repo: string | null }

export interface PlanInput {
  parcel: Parcel;
  /** The request's key: `t:<id>` for a session's tab, `place:<id>` for a workspace or an activity. */
  key: string;
  source: { primary: string; scope: Scope };
  target: { primary: string; scope: Scope };
  /** One of the source window's terminals, null when it isn't one. */
  terminal(id: string): PlanTerminal | null;
  /** A file the source may read: in one of its folders, or granted to it. */
  readable(path: string): boolean;
  /** That tab lives in one of the source's pop-outs now. */
  popped(key: string): boolean;
  /** Why the target couldn't take the folder (its own check, on real paths), null when it can. */
  canAdd?(folder: string): AddRefusal | null;
  /** The name of a target's extra folder that adding `folder` would take in (it lies inside), null when none. */
  absorbs?(folder: string): string | null;
}

/** What moves, and the folder it adds; or why not (no reason: it can't, nothing to tell). */
export type Plan = { ok: true; add: string | null; ask: boolean; terminals: string[]; files: string[] } | { ok: false; why?: MoveRefusal };

const cmp = (p: string) => trimTrailingSep(toCanonical(p));
const holds = (folder: string, p: string) => isInside(cmp(folder), cmp(p));
const nameOf = (p: string) => splitPath(cmp(p)).filter((x) => x !== '').at(-1) ?? p;

export function planMove(i: PlanInput): Plan {
  const p = i.parcel;
  const terminals = parcelTerminals(p, i.key);
  const files = parcelFiles(p);
  const terms = new Map<string, PlanTerminal>();
  for (const id of terminals) {
    const t = i.terminal(id);
    if (!t) return { ok: false };
    terms.set(id, t);
  }
  if (files.some((f) => !i.readable(f))) return { ok: false };
  if ([...terminals.map((id) => `t:${id}`), ...files.map((f) => `f:${f}`)].some((k) => i.popped(k))) return { ok: false, why: { reason: 'popout' } };
  const src = i.source;
  // A workspace or an activity: its workspace's folder. A session: that folder when it works there, else its
  // repository's working tree, else the folder it works in.
  const wsFolder = p.folder ?? src.primary;
  let folder = wsFolder;
  if (p.kind === 'tab') {
    const t = terms.get(i.key.slice(2));
    if (!i.key.startsWith('t:') || !t) return { ok: false };
    folder = holds(wsFolder, t.cwd) ? wsFolder : t.repo && src.scope.inside(src.primary, t.repo) !== null ? t.repo : t.cwd;
  }
  // Only a folder the source has: inside one of its folders.
  if (src.scope.inside(src.primary, folder) === null) return { ok: false };
  const tgt = i.target;
  const add = tgt.scope.inside(tgt.primary, folder) !== null ? null : folder;
  if (add !== null) {
    const why = holds(add, tgt.primary) ? 'holds-primary' : i.canAdd?.(add) ?? null;
    if (why === 'holds-primary') return { ok: false, why: { reason: 'holds-primary', folder: nameOf(add) } };
    if (why) return { ok: false, why: { reason: 'add', refusal: why, folder: nameOf(add) } };
    // Taken in, a folder the target has would leave with the move's undo or its Move Back.
    const inner = i.absorbs?.(add) ?? null;
    if (inner !== null) return { ok: false, why: { reason: 'absorbs', folder: nameOf(add), inner } };
  }
  // One folder at most: a Claude session working anywhere else in the source would land in a window without its folder.
  for (const t of terms.values()) {
    if (!t.session || tgt.scope.inside(tgt.primary, t.cwd) !== null || (add !== null && holds(add, t.cwd))) continue;
    return { ok: false, why: { reason: 'session-folder', session: t.title, folder: nameOf(src.scope.rootFor(src.primary, t.cwd)) } };
  }
  return { ok: true, add, ask: add !== null || p.kind !== 'tab', terminals, files };
}
