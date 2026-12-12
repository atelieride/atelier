import { SINGLE_ROOT, type Scope } from './window-scope';
import { repoOf } from './git/watch';

/**
 * Repo and relative path to read in HEAD for a file in one of the window's folders (real path: a symlink leads to the
 * actual file). The project's key is its window's spelling of the folder, the one the scope knows it by (its real root
 * differs for a project opened through a link).
 */
export function headTarget(project: { key: string; repos: string[] }, path: string, scope: Scope = SINGLE_ROOT): { repo: string; rel: string } | null {
  const real = scope.inside(project.key, path);
  if (!real) return null;
  const repo = repoOf(project.repos, real);
  if (!repo) return null;
  return { repo, rel: real.slice(repo.length + 1) };
}
