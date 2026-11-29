import type { KeyboardEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { ViewId } from '@shared/sidebar-views';
import { radioNext } from '../radio';
import { drawnIn, secondFrontOf, secondVisible, VIEW_ICON, VIEW_LABEL } from '../side-views';
import { t } from '../i18n/en';
import { useApp } from '../store';
import { sideViewMenu } from '../side-view-menu';
import { Icon } from './Icon';
import { ViewBadge } from './ViewBadge';
import { SideView } from './SideView';

// The Second sidebar, opposite the activity bar: the views the arrangement puts there, one in front. Alone, a view
// looks as Changes always has on the right (its own head, no tabs); two or more get a row of tabs on top. It belongs
// to Sessions: another space hides it, as does a pop-out (secondVisible).

const PANEL_ID = 'second-sidebar-panel';

/**
 * The row of tabs: one Tab stop (the tab in front), ←/→ wrapping and Home/End picking as they move. A click brings
 * that view in front; on the tab already there it changes nothing (the container's own toggle hides it).
 */
function DockTabs({ views, front }: { views: ViewId[]; front: ViewId }) {
  const arrived = useApp((s) => s.sideMoved?.view ?? null);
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
      {views.map((v) => (
        <button key={v} type="button" role="tab" id={`dock-tab-${v}`} data-act={v} aria-selected={v === front} aria-controls={v === front ? PANEL_ID : undefined}
          // The name is the tab's accessible name and tip: narrow, the tab shows only its icon.
          aria-label={VIEW_LABEL[v]} tabIndex={v === front ? 0 : -1} data-tip={VIEW_LABEL[v]}
          className={`dock-tab${v === front ? ' is-front' : ''}${v === arrived ? ' is-arrived' : ''}`} onClick={() => useApp.getState().setActivity(v)}
          onContextMenu={(e) => useApp.getState().openMenu(e, sideViewMenu(v, 'second'))}>
          <Icon name={VIEW_ICON[v]} size={14} />
          <span className="dock-tab-name">{VIEW_LABEL[v]}</span>
          <ViewBadge view={v} />
        </button>
      ))}
    </div>
  );
}

export function SecondSidebar() {
  const shown = useApp(secondVisible);
  const views = useApp(useShallow((s) => drawnIn(s, 'second')));
  const front = useApp(secondFrontOf);
  if (!shown || !front) return null;
  return (
    <aside className="second-sidebar" data-dock="second" aria-label={t.secondSidebar}>
      {views.length > 1 && <DockTabs views={views} front={front} />}
      {/* With tabs, the front view's own root is their panel; alone it is no panel. */}
      <SideView view={front} panel={views.length > 1 ? { role: 'tabpanel', id: PANEL_ID, 'aria-labelledby': `dock-tab-${front}` } : undefined} />
    </aside>
  );
}
