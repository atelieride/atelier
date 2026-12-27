// A new session's own worktree: what it can come from where the session would start, and making it. Loaded with New
// Session's row for it.
import type { GitOpResult } from '@shared/git-write';
import type { MadeWorktree, WorktreeBase, WorktreeBases } from '@shared/own-worktree';
import { failText } from './git/actions';
import { tw } from './i18n/worktree';
import { workspaceFolder } from './launch';
import { useApp } from './store';

const folder = (): string | undefined => workspaceFolder() ?? useApp.getState().project?.root;

/** The repository last picked in this window, when there are several. */
let picked: string | null = null;
export const pickRepo = (root: string): void => { picked = root; };

/** With no `base`, why; null: there is no repository here. */
export interface Bases { bases: WorktreeBase[]; base: WorktreeBase | null; why: string | null }

/** The repositories it can come from, and the one to propose. */
export async function readBases(): Promise<Bases> {
  const { bases, why } = await window.atelier.git.worktreeBases(folder()).catch((): WorktreeBases => ({ bases: [], why: 'error' }));
  return { bases, base: bases.find((b) => b.root === picked) ?? bases[0] ?? null, why: why && tw.none[why] };
}

/** `why`: git's or Atelier's reason not to. */
async function makeWorktree(root: string, name: string): Promise<{ made: MadeWorktree } | { why: string }> {
  const at = folder();
  let r: GitOpResult;
  try {
    r = await window.atelier.git.sessionWorktree({ root, name: name.trim(), ...(at ? { folder: at } : {}) });
  } catch (e) {
    r = { outcome: 'error', message: e instanceof Error ? e.message : String(e) };
  }
  return r.outcome === 'ok' && r.worktree ? { made: r.worktree } : { why: failText('worktreeAdd', root, r) };
}

/**
 * The worktree of a new session named `name`, from `base` or, chosen before main had read the repositories, from the one
 * `reading` proposes (`now`: read again, when that one had none to). Null only where there is no repository: the session
 * starts without. `wanted` says whether the sheet is still there: closed while git was at it, the session was given up,
 * and the worktree goes again.
 */
export async function worktreeFor(name: string, base: WorktreeBase | null, reading: Promise<Bases> | null, wanted: () => boolean, now: () => Promise<Bases> = readBases): Promise<{ made: MadeWorktree } | { why: string } | 'given-up' | null> {
  let read = base ? null : await reading;
  if (!base && (!read || read.why !== null)) read = await now();
  const from = base ?? read?.base;
  if (!wanted()) return 'given-up';
  if (!from) return read?.why ? { why: read.why } : null;
  const r = await makeWorktree(from.root, name);
  if (!('made' in r) || wanted()) return r;
  const gone = await window.atelier.git.worktreeRemove(r.made.path).catch((e: unknown): GitOpResult => ({ outcome: 'error', message: e instanceof Error ? e.message : String(e) }));
  return gone.outcome === 'ok' ? 'given-up' : { why: failText('worktreeRemove', r.made.path, gone) };
}
