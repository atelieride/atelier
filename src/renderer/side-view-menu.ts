import { DEFAULT_SIDEBAR_VIEWS, dockOf, moveInLayout, shiftInLayout, sameViews, type Dock, type Drawn, type SidebarViews, type ViewId } from '@shared/sidebar-views';
import type { MenuItem } from './menu-model';
import { drawnNow, layoutOf, needOne, VIEW_LABEL } from './side-views';
import { t } from './i18n/en';
import { useApp } from './store';

/**
 * After a move or a reset from the menu, the focus follows the view to its new control (its tab, or its icon) unless it
 * is somewhere useful already: a closed menu or a control that left the page drops it on the body, which a keyboard
 * user would lose their place in.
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
 * one place either way (`drawn`: one that is not there is stepped over).
 */
export function rulesFor(layout: SidebarViews, v: ViewId, drawn: Drawn): { toOther: boolean; up: boolean; down: boolean } {
  const other: Dock = dockOf(layout, v) === 'sidebar' ? 'second' : 'sidebar';
  const can = (delta: -1 | 1) => !sameViews(layout, shiftInLayout(layout, v, delta, drawn));
  return { toOther: moveInLayout(layout, v, other).ok, up: can(-1), down: can(1) };
}

/** What a view can do now, in the window's arrangement. */
export function moveRules(v: ViewId): { toOther: boolean; up: boolean; down: boolean } {
  const st = useApp.getState();
  return rulesFor(layoutOf(st), v, drawnNow(st));
}

/** Mentioned goes, from every window: the switch of Settings › Chat, which brings it back, as Undo does. */
function hideMentioned(): void {
  const turn = (chatMentioned: boolean) => void window.atelier.settings.set({ chatMentioned }).catch(() => {});
  turn(false);
  useApp.getState().showToast(t.sideViews.mentionedHidden, { label: t.comments.undo, run: () => turn(true) }, 'info');
}

/**
 * The menu on a view's icon (`where` 'sidebar') or tab ('second'): move it to the other container, one place along,
 * or put the whole arrangement back (nothing to put back at the default). Up and Down in the Sidebar's column, Left and
 * Right in the tab row; each item wears the icon of where it sends the view. Mentioned can be
 * hidden too.
 */
export function sideViewMenu(v: ViewId, where: Dock): MenuItem[] {
  const other: Dock = where === 'sidebar' ? 'second' : 'sidebar';
  const rules = moveRules(v);
  const refused = !rules.toOther;
  const back = where === 'sidebar';
  const then = (run: () => void) => () => { run(); followFocus(v); };
  const st = useApp.getState;
  return [
    { id: 'move-other', label: back ? t.sideViews.toSecond : t.sideViews.toSidebar, icon: back ? 'secondSidebar' : 'sidebar', disabled: refused, ...(refused ? { tip: needOne(st()) } : {}), run: then(() => st().moveView(v, other)) },
    { id: 'move-up', label: back ? t.sideViews.up : t.sideViews.left, icon: back ? 'chevronUp' : 'chevronLeft', disabled: !rules.up, run: then(() => st().shiftView(v, -1)) },
    { id: 'move-down', label: back ? t.sideViews.down : t.sideViews.right, icon: back ? 'chevronDown' : 'chevron', disabled: !rules.down, run: then(() => st().shiftView(v, 1)) },
    'sep',
    ...(v === 'mentioned' ? [{ id: 'hide', label: t.sideViews.hide(VIEW_LABEL[v]), icon: 'eye-off' as const, run: hideMentioned }] : []),
    { id: 'reset', label: t.sideViews.reset, icon: 'restart', disabled: sameViews(layoutOf(st()), DEFAULT_SIDEBAR_VIEWS), run: then(() => st().resetSideViews()) }
  ];
}
