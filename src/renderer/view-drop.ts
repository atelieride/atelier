// Where a dragged side view lands, from the pointer and the rectangles of the drop zones. A target is a container and
// the view it lands right before (null: the end of that container's views). Inside the activity bar the gap below the
// last view icon, where the space icons sit, is a wall: it means "the end of the Sidebar's views", never a position
// among the spaces. Pure: the caller measures the zones.
import type { Point } from '@shared/popout';
import { moveInLayout, type Dock, type SidebarViews, type ViewId } from '@shared/sidebar-views';

export type Rect = { left: number; top: number; right: number; bottom: number };

export interface DropZones {
  /** The activity bar and its view icons, in drawn order. */
  bar: { rect: Rect; items: { view: ViewId; rect: Rect }[] } | null;
  /** The Sidebar's body while shown. */
  sidebar: Rect | null;
  /** The Second sidebar's tab row, if it has one. */
  tabs: { rect: Rect; items: { view: ViewId; rect: Rect }[] } | null;
  /** The Second sidebar's body while shown, else the drop strip that stands for it while dragging. */
  second: Rect | null;
}

export type ViewDropTarget = { dock: Dock; before: ViewId | null };

const inside = (p: Point, r: Rect): boolean => p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom;

/** The first item whose middle (on the axis) the pointer has not passed: the view the drop lands before. */
function beforeItem(items: { view: ViewId; rect: Rect }[], at: number, axis: 'x' | 'y'): ViewId | null {
  for (const it of items) {
    const mid = axis === 'x' ? (it.rect.left + it.rect.right) / 2 : (it.rect.top + it.rect.bottom) / 2;
    if (at < mid) return it.view;
  }
  return null;
}

/** What releasing at `p` lands on: tab row, second body, activity bar, Sidebar body, in that order; null elsewhere. */
export function dropTargetAt(p: Point, z: DropZones): ViewDropTarget | null {
  if (z.tabs && inside(p, z.tabs.rect)) return { dock: 'second', before: beforeItem(z.tabs.items, p.x, 'x') };
  if (z.second && inside(p, z.second)) return { dock: 'second', before: null };
  if (z.bar && inside(p, z.bar.rect)) return { dock: 'sidebar', before: beforeItem(z.bar.items, p.y, 'y') };
  if (z.sidebar && inside(p, z.sidebar)) return { dock: 'sidebar', before: null };
  return null;
}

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

/** A drop the arrangement refuses: it would leave the Sidebar without a view that is always drawn. */
export function refusedDrop(l: SidebarViews, v: ViewId, target: ViewDropTarget): boolean {
  return !moveInLayout(l, v, target.dock, dropIndex(l, v, target)).ok;
}
