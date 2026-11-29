// Where a dropped side view goes in the arrangement: a target is a container and the view it lands right before (null:
// the end of that container's views). The store applies a drop with these; where the pointer puts the target is the
// drag's own (view-drop-zones.ts).
import type { Dock, SidebarViews, ViewId } from '@shared/sidebar-views';

export type ViewDropTarget = { dock: Dock; before: ViewId | null };

/** The index `moveInLayout` takes: into the target container's views without the dragged one (hidden views count). */
export function dropIndex(l: SidebarViews, v: ViewId, target: ViewDropTarget): number {
  const list = l[target.dock].filter((o) => o !== v);
  if (target.before === null) return list.length;
  const at = list.indexOf(target.before);
  return at < 0 ? list.length : at;
}

/**
 * A target that leaves the view where it is: in its own container, right before itself or before the next drawn view
 * after it (the end, for the last drawn one). `drawn` lists a container's drawn views in order.
 */
export function sameViewSpot(l: SidebarViews, v: ViewId, target: ViewDropTarget, drawn: (dock: Dock) => ViewId[]): boolean {
  if (!l[target.dock].includes(v)) return false;
  if (target.before === v) return true;
  const order = drawn(target.dock);
  const i = order.indexOf(v);
  if (i < 0) return false;
  return target.before === (order[i + 1] ?? null);
}
