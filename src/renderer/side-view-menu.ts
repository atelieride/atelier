import { dockOf, moveInLayout, shiftInLayout, sameViews, type Dock, type SidebarViews, type ViewId } from '@shared/sidebar-views';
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
 * What view `v` can do in arrangement `layout`, as the context menu and Settings both offer it: switch container, step
 * one place either way (`services`: whether Services is drawn, so stepped over when it is not).
 */
export function rulesFor(layout: SidebarViews, v: ViewId, services: boolean): { toOther: boolean; up: boolean; down: boolean } {
  const other: Dock = dockOf(layout, v) === 'sidebar' ? 'second' : 'sidebar';
  const can = (delta: -1 | 1) => !sameViews(layout, shiftInLayout(layout, v, delta, { services }));
  return { toOther: moveInLayout(layout, v, other).ok, up: can(-1), down: can(1) };
}

/** What a view can do now, in the window's arrangement. */
export function moveRules(v: ViewId): { toOther: boolean; up: boolean; down: boolean } {
  const st = useApp.getState();
  return rulesFor(layoutOf(st), v, servicesView(st.settings.showServices));
}

/**
 * The menu on a view's icon (`where` 'sidebar') or tab ('second'): move it to the other container, one place along,
 * or put the whole arrangement back. Up and Down in the Sidebar's column, Left and Right in the tab row.
 */
export function sideViewMenu(v: ViewId, where: Dock): MenuItem[] {
  const other: Dock = where === 'sidebar' ? 'second' : 'sidebar';
  const rules = moveRules(v);
  const refused = !rules.toOther;
  const back = where === 'sidebar';
  const can = (delta: -1 | 1) => (delta === -1 ? rules.up : rules.down);
  return [
    { id: 'move-other', label: back ? t.sideViews.toSecond : t.sideViews.toSidebar, disabled: refused, ...(refused ? { tip: t.sideViews.needOne } : {}), run: () => { useApp.getState().moveView(v, other); followFocus(v); } },
    { id: 'move-up', label: back ? t.sideViews.up : t.sideViews.left, disabled: !can(-1), run: () => { useApp.getState().shiftView(v, -1); followFocus(v); } },
    { id: 'move-down', label: back ? t.sideViews.down : t.sideViews.right, disabled: !can(1), run: () => { useApp.getState().shiftView(v, 1); followFocus(v); } },
    'sep',
    { id: 'reset', label: t.sideViews.reset, run: () => useApp.getState().resetSideViews() }
  ];
}
