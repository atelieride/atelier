import type { CSSProperties } from 'react';
import type { FolderChoice } from '../folders';
import { folderChip } from '../folder-chip';
import { useApp } from '../store';
import { wsColorVar } from '../workspace-view';
import { FolderChip } from './FolderChip';
import { Icon } from './Icon';

/**
 * One folder in a folder picker (New Session or Terminal in Folder…, New Workspace, Save As): its icon, its path and
 * its branch or "./". In one of the window's extra folders, a folder wears that folder's chip, and the folder's own
 * root its color, first of its group (`group`: a line above it while the list is not filtered).
 */
export function FolderChoiceItem({ c, active, group = false, onMouseMove, onClick }: {
  c: FolderChoice; active: boolean; group?: boolean; onMouseMove: () => void; onClick: () => void;
}) {
  const folders = useApp((s) => (c.root ? s.folders : null));
  const chip = folders && c.rel ? folderChip(folders, c.path) : null;
  const own = folders && !c.rel ? folders.find((f) => f.path === c.root) : undefined;
  return (
    <button type="button" role="option" aria-selected={active} className={`palette-item folder-item ${active ? 'is-active' : ''}${group ? ' is-group' : ''}`}
      onMouseMove={onMouseMove} onClick={onClick}>
      <span className={`palette-cmd ${c.repo ? 'is-repo' : ''}`} {...(own ? { 'data-folder': '', style: { '--fc': wsColorVar(own.color) } as CSSProperties } : {})}>
        <Icon name={c.rel === '' ? 'folderOpen' : c.repo ? 'git' : 'files'} size={11} stroke={2} />
      </span>
      <span className={`palette-label folder-label ${c.rel ? 'mono' : ''}`}>{c.label}</span>
      {chip && <FolderChip chip={chip} />}
      <span className="palette-hint folder-hint mono">{c.hint}</span>
    </button>
  );
}
