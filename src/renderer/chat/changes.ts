// What a turn changed, shown in the review.
import { hideWorktreeFolders } from '@shared/change-rows';
import type { TurnDid } from '@shared/chat/types';
import { samePath } from '@shared/paths';
import { tchat as tc } from '../i18n/chat';
import { reviewRows } from '../review';
import { lookingForRepos } from '../scm/view';
import { useApp, type AppState } from '../store';
import { realPath } from '../worktrees';

/**
 * Where the review has these files, and the first of them there: with the rest of what the session changed, or with
 * everything if that has more of them. null: git has nothing of any.
 */
export function reviewFor(files: readonly string[], terminalId: string, s: Pick<AppState, 'repos' | 'attributions' | 'project' | 'folders'>): { scope: string; at: string } | null {
  const repos = hideWorktreeFolders(s.repos), real = files.map((f) => realPath(f, s.project, s.folders));
  const inScope = (scope: string) => {
    const rows = reviewRows(repos, s.attributions, scope, null), at = (path: string, f: string) => samePath(f, path);
    // One that has another name since is told by the one it had, unless that is another file's by now.
    const old = real.filter((f) => !rows.some((r) => at(r.path, f)));
    return rows.filter((r) => real.some((f) => at(r.path, f)) || (r.origRel !== undefined && old.some((f) => at(`${r.repo}/${r.origRel}`, f))));
  };
  const all = inScope('all'), own = inScope(terminalId), rows = own.length === all.length ? own : all;
  return rows[0] ? { scope: rows === own ? terminalId : 'all', at: rows[0].path } : null;
}

export function showChanges(did: TurnDid, terminalId: string): void {
  const s = useApp.getState(), sure = did.files.filter((f) => !f.unsure), files = (sure.length > 0 ? sure : did.files).map((f) => f.path);
  // Nothing was read of git yet: the review goes to the file as soon as it is there.
  const looking = s.repos.length === 0 && (s.scmSearch === null || lookingForRepos(s.scmSearch) !== null);
  const found = looking && files[0] ? { scope: terminalId, at: realPath(files[0], s.project, s.folders) } : reviewFor(files, terminalId, s);
  // What isn't committed is what was found there, whatever the review compares with at other times.
  if (found) s.openReview(found.scope, { againstMain: false, at: found.at }); else s.showToast(tc.strip.none(files.length), undefined, 'info');
}
