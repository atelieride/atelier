import type { KeyboardEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { ViewId } from '@shared/sidebar-views';
import { radioNext } from '../radio';
import { drawnIn, secondFrontOf, secondVisible, VIEW_ICON, VIEW_LABEL } from '../side-views';
import { t } from '../i18n/en';
import { useApp } from '../store';
import { sideViewMenu } from '../side-view-menu';
import { Icon } from './Icon';
import { badgeWords, ViewBadge } from './ViewBadge';
import { SideView } from './SideView';
import { openFindInFiles } from '../search/open';
import { caretClass, caretOf, pressView } from '../view-drag';

// The Second sidebar, opposite the activity bar: the views the arrangement puts there, one in front. Alone, a view
// looks as Changes always has on the right (its own head, no tabs; the view's own landmark, named after it, and none
// around it); two or more get a row of tabs on top, in a region named after the container. It belongs to Sessions:
// another space hides it, as does a pop-out (secondVisible).

const PANEL_ID = 'second-sidebar-panel';

/**
 * A view's tab: its icon, its name (narrow, only in its accessible name and tip) and its badge, which its accessible
 * name says too. A click brings that view in front (on the tab already there it changes nothing: the container's own
 * toggle hides it); Find in Files' puts the caret in its field, as its icon on the activity bar does. Enter or Space on
 * it, like the arrows, leaves the keyboard on the tab. Dragged, it moves the view (view-drag.ts), and a view dragged
 * over the row puts a caret on the tab it would land beside.
 */
function DockTab({ v, front, arrived }: { v: ViewId; front: boolean; arrived: boolean }) {
  const badge = useApp((s) => badgeWords(s, v));
  const caret = useApp((s) => caretClass(caretOf(s, 'second'), v));
  return (
    <button type="button" role="tab" id={`dock-tab-${v}`} data-act={v} aria-selected={front} aria-controls={front ? PANEL_ID : undefined}
      aria-label={badge ? `${VIEW_LABEL[v]} · ${badge}` : VIEW_LABEL[v]} tabIndex={front ? 0 : -1} data-tip={VIEW_LABEL[v]}
      className={`dock-tab${front ? ' is-front' : ''}${arrived ? ' is-arrived' : ''}${caret}`}
      onPointerDown={(e) => pressView(e.nativeEvent, v, e.currentTarget)}
      onClick={(e) => (v === 'search' && e.detail > 0 ? openFindInFiles() : useApp.getState().setActivity(v))}
      onContextMenu={(e) => useApp.getState().openMenu(e, sideViewMenu(v, 'second'))}>
      <Icon name={VIEW_ICON[v]} size={14} />
      <span className="dock-tab-name">{VIEW_LABEL[v]}</span>
      <ViewBadge view={v} />
    </button>
  );
}

/** The row of tabs: one Tab stop (the tab in front), ←/→ wrapping and Home/End picking as they move. */
function DockTabs({ views, front }: { views: ViewId[]; front: ViewId }) {
  const arrived = useApp((s) => s.sideMoved);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const next = radioNext(views, front, e.key);
    if (next === null) return;
    e.preventDefault();
    useApp.getState().setActivity(next);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[views.indexOf(next)]?.focus();
  };
  return (
    <div className="dock-tabs" role="tablist" aria-label={t.secondSidebar} onKeyDown={onKeyDown}>
      {views.map((v) => <DockTab key={v} v={v} front={v === front} arrived={v === arrived} />)}
    </div>
  );
}

/**
 * The head of a view alone in the Second sidebar (the one its view marks `data-view-head`, however deep in its root):
 * its handle, as a tab is with several. A press on what the head holds of its own stays theirs: its controls and
 * fields, and a popover that opens from it (Changes' Filters).
 */
const OWN = 'button, input, textarea, select, label, summary, a, [role="button"], [role="dialog"], [contenteditable]';
/** The lone view's head when the event is on its empty part, else null. */
function loneHead(e: { target: EventTarget; currentTarget: HTMLElement }): HTMLElement | null {
  const t = e.target instanceof Element ? e.target : null;
  const head = e.currentTarget.querySelector<HTMLElement>('[data-view-head]');
  return t && head?.contains(t) && !t.closest(OWN) ? head : null;
}

export function SecondSidebar() {
  const shown = useApp(secondVisible);
  const views = useApp(useShallow((s) => drawnIn(s, 'second')));
  const front = useApp(secondFrontOf);
  if (!shown || !front) return null;
  return (
    <aside className="second-sidebar" data-dock="second"
      {...(views.length === 1 ? {
        onPointerDown: (e) => { const head = loneHead(e); if (head) pressView(e.nativeEvent, front, head); },
        onContextMenu: (e) => { if (loneHead(e)) useApp.getState().openMenu(e, sideViewMenu(front, 'second')); }
      } : {})}
      {...(views.length > 1 ? { 'aria-label': t.secondSidebar } : { role: 'none' })}>
      {views.length > 1 && <DockTabs views={views} front={front} />}
      {/* With tabs, the front view's own root is their panel; alone, a landmark named after it (told apart from the
          Sidebar's). */}
      <SideView view={front} panel={views.length > 1 ? { role: 'tabpanel', id: PANEL_ID, 'aria-labelledby': `dock-tab-${front}` } : { 'aria-label': VIEW_LABEL[front] }} />
    </aside>
  );
}
