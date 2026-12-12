import type { CSSProperties } from 'react';
import type { FolderChipOf } from '../folder-chip';
import { wsColorVar } from '../workspace-view';

/**
 * The extra folder something lives in: its name in its color (the workspace chips' look), the folder holding it dimmed
 * when two of the window's folders share a name; the path on hover.
 */
export function FolderChip({ chip }: { chip: FolderChipOf }) {
  return (
    <span className="wf-chip" data-wf-chip={chip.path} data-tip={chip.path} style={{ '--fc': wsColorVar(chip.color) } as CSSProperties}>
      <i className="wf-chip-dot" aria-hidden="true" />
      <span className="wf-chip-name">{chip.name}</span>
      {chip.parent && <span className="wf-chip-parent">{chip.parent}</span>}
    </span>
  );
}
