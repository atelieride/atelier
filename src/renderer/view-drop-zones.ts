// What a side view's drag asks while it moves (view-drag-run.ts, out of the window's first load): where the view lands,
// from the pointer and the rectangles of the drop zones, and whether the arrangement takes it there. Inside the
// activity bar the gap below the last view icon, where the space icons sit, is a wall: it means "the end of the
// Sidebar's views", never a position among the spaces. Pure: the caller measures the zones.
import type { Point } from '@shared/popout';
import { moveInLayout, type SidebarViews, type ViewId } from '@shared/sidebar-views';
import { dropIndex, type ViewDropTarget } from './view-drop';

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

/** A drop the arrangement refuses: it would leave the Sidebar without a view that is always drawn. */
export function refusedDrop(l: SidebarViews, v: ViewId, target: ViewDropTarget): boolean {
  return !moveInLayout(l, v, target.dock, dropIndex(l, v, target)).ok;
}
