import { SINGLE_ROOT, type Scope } from './window-scope';
import { repoOf } from './git/watch';

/**
 * Repo and relative path to read in HEAD for a file in one of the window's folders (real path: a symlink leads to the
 * actual file).
 */
export function headTarget(root: string, repos: string[], path: string, scope: Scope = SINGLE_ROOT): { repo: string; rel: string } | null {
  const real = scope.inside(root, path);
  if (!real) return null;
  const repo = repoOf(repos, real);
  if (!repo) return null;
  return { repo, rel: real.slice(repo.length + 1) };
}
