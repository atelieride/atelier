import { moveInLayout, shiftInLayout, sameViews, type Dock, type ViewId } from '@shared/sidebar-views';
import type { MenuItem } from './menu-model';
import { servicesView } from './features';
import { layoutOf } from './side-views';
import { t } from './i18n/en';
import { useApp } from './store';

/**
 * After a move from the menu, the focus follows the view to its new control (its tab, or its icon) unless it is
 * somewhere useful already: a closed menu or a control that left the page drops it on the body, which a keyboard user
 * would lose their place in.
 */
function followFocus(v: ViewId): void {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const a = document.activeElement;
    if (a && a !== document.body && !a.closest('[role="menu"]')) return;
    document.querySelector<HTMLElement>(`.activity-bar [data-act="${v}"], .dock-tabs [data-act="${v}"]`)?.focus();
  }));
}

/**
 * The menu on a view's icon (`where` 'sidebar') or tab ('second'): move it to the other container, one place along,
 * or put the whole arrangement back. Up and Down in the Sidebar's column, Left and Right in the tab row.
 */
export function sideViewMenu(v: ViewId, where: Dock): MenuItem[] {
  const st = useApp.getState();
  const layout = layoutOf(st);
  const other: Dock = where === 'sidebar' ? 'second' : 'sidebar';
  const refused = !moveInLayout(layout, v, other).ok;
  const drawn = { services: servicesView(st.settings.showServices) };
  const back = where === 'sidebar';
  const can = (delta: -1 | 1) => !sameViews(layout, shiftInLayout(layout, v, delta, drawn));
  return [
    { id: 'move-other', label: back ? t.sideViews.toSecond : t.sideViews.toSidebar, disabled: refused, ...(refused ? { tip: t.sideViews.needOne } : {}), run: () => { useApp.getState().moveView(v, other); followFocus(v); } },
    { id: 'move-up', label: back ? t.sideViews.up : t.sideViews.left, disabled: !can(-1), run: () => { useApp.getState().shiftView(v, -1); followFocus(v); } },
    { id: 'move-down', label: back ? t.sideViews.down : t.sideViews.right, disabled: !can(1), run: () => { useApp.getState().shiftView(v, 1); followFocus(v); } },
    'sep',
    { id: 'reset', label: t.sideViews.reset, run: () => useApp.getState().resetSideViews() }
  ];
}
