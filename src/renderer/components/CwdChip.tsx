import type { CSSProperties } from 'react';
import type { TerminalInfo } from '@shared/protocol';
import { folderChip } from '../folder-chip';
import { cwdLabel, truncateLeft } from '../folders';
import { useApp } from '../store';
import { wsColorVar } from '../workspace-view';
import { realPath, worktreeAt } from '../worktrees';
import { Icon } from './Icon';

/**
 * Where a session or terminal runs, when it is not the project root: "api/", "…/apps/web/" (full path on hover); in an
 * extra folder of the window, that folder's name ("n8n", "n8n/sub"). In a linked worktree, the worktree's name with
 * its glyph, not its long hidden path.
 * Kept short so the title, which shrinks first, still shows.
 */
export function CwdChip({ term }: { term: TerminalInfo }) {
  const project = useApp((s) => s.project);
  const folders = useApp((s) => s.folders);
  // The same folder the tab tooltip shows: Claude's own when known.
  const cwd = term.session?.cwd ?? term.cwd;
  const wt = useApp((s) => worktreeAt(s.repos, realPath(cwd, s.project, s.folders))?.name ?? null);
  if (wt) return <span className="cwd-chip is-wt mono" data-tip={cwd}><Icon name="branchOff" size={10} stroke={1.9} /><span className="cwd-wt-name">{truncateLeft(wt, 14)}</span></span>;
  const rel = cwdLabel(cwd, project, folders);
  if (!rel) return null;
  // In one of the window's extra folders: that folder's chip, in its color, with the path inside it.
  const extra = folderChip(folders, cwd);
  if (extra) {
    return (
      <span className="cwd-chip is-folder mono" data-tip={cwd} style={{ '--fc': wsColorVar(extra.color) } as CSSProperties}>
        <i className="wf-chip-dot" aria-hidden="true" /><bdi dir="ltr">{truncateLeft(rel, 14)}</bdi>
      </span>
    );
  }
  // The chip is right-to-left only to put its ellipsis at the start; the path inside reads left to right. A crowded row
  // shows the folder glyph alone.
  return <span className="cwd-chip mono" data-tip={cwd}><span className="chip-glyph"><Icon name="folderOpen" size={10} stroke={1.9} /></span><bdi dir="ltr">{truncateLeft(rel, 14)}</bdi></span>;
}
