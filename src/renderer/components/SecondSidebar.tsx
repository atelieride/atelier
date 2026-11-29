import type { KeyboardEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { ViewId } from '@shared/sidebar-views';
import { radioNext } from '../radio';
import { drawnIn, secondFrontOf, secondVisible } from '../side-views';
import { t } from '../i18n/en';
import { useApp } from '../store';
import { Icon, type IconName } from './Icon';
import { SideView } from './SideView';

// The Second sidebar, opposite the activity bar: the views the arrangement puts there, one in front. Alone, a view
// looks as Changes always has on the right (its own head, no tabs); two or more get a row of tabs on top. It belongs
// to Sessions: another space hides it, as does a pop-out (secondVisible).

/** A view's tab: its icon and plain name (the activity bar's label without its key). */
const TAB: Record<ViewId, { icon: IconName; name: string }> = {
  sessions: { icon: 'sessions', name: t.activity.sessions.replace(/ \(.*\)$/, '') },
  files: { icon: 'files', name: t.activity.files.replace(/ \(.*\)$/, '') },
  search: { icon: 'search', name: t.activity.search.replace(/ \(.*\)$/, '') },
  services: { icon: 'services', name: t.activity.services.replace(/ \(.*\)$/, '') },
  scm: { icon: 'git', name: t.activity.scm.replace(/ \(.*\)$/, '') },
  changes: { icon: 'git', name: t.changes }
};

/**
 * The row of tabs: one Tab stop (the tab in front), ←/→ wrapping and Home/End picking as they move. A click brings
 * that view in front; on the tab already there it changes nothing (the container's own toggle hides it).
 */
function DockTabs({ views, front }: { views: ViewId[]; front: ViewId }) {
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
        <button key={v} type="button" role="tab" aria-selected={v === front} tabIndex={v === front ? 0 : -1} data-tip={TAB[v].name}
          className={`dock-tab${v === front ? ' is-front' : ''}`} onClick={() => useApp.getState().setActivity(v)}>
          <Icon name={TAB[v].icon} size={14} />
          <span className="dock-tab-name">{TAB[v].name}</span>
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
    <aside className="second-sidebar" data-dock="second">
      {views.length > 1 && <DockTabs views={views} front={front} />}
      <SideView view={front} />
    </aside>
  );
}
