import { lazy, Suspense, type HTMLAttributes } from 'react';
import type { ViewId } from '@shared/sidebar-views';
import type { Entered } from '../inbox';
import { ScmSidebar } from '../scm/ScmSidebar';
import { t } from '../i18n/en';
import { ChangesPanel } from './ChangesPanel';
import { FileTree } from './FileTree';
import { ServicesList } from './ServicesList';
import { SessionsView } from './Sidebar';

// One of the six side views, drawn the same in either container (the Sidebar or the Second sidebar): its root keeps
// its classes wherever it is (`aside.sidebar.is-<view>`, Changes' `aside.changes`) and says which view it is
// (`data-view`), so what looks a view up by its root finds it in both.

// Find in Files: the view, its list, its stylesheet and strings come with its chunk; its head shows meanwhile.
const FindInFiles = lazy(() => import('../search/FindInFiles').then((m) => ({ default: m.FindInFiles })));

/** Find in Files' head while its chunk loads: its name and the room of its three buttons, as the view lays them out. */
function SearchHeadLoading() {
  return (
    <div className="sidebar-head">
      <span className="section-label">{t.activity.search.replace(/ \(.*\)$/, '')}</span>
      <span className="grow" />
      <span className="icon-btn" /><span className="icon-btn" /><span className="icon-btn" />
    </div>
  );
}

/**
 * When each session row entered its section, per list: one map for the window, outside every view, so it survives
 * Sessions hiding, giving way to another view or moving to the other sidebar (its rows keep their places).
 */
const entered = new Map<string, Map<string, Entered>>();

/** The attributes a tab row puts on the view in front: its root is the tabs' panel. */
export type PanelAttrs = Pick<HTMLAttributes<HTMLElement>, 'role' | 'id' | 'aria-labelledby'>;

export function SideView({ view, panel }: { view: ViewId; panel?: PanelAttrs }) {
  switch (view) {
    case 'sessions': return <SessionsView entered={entered} panel={panel} />;
    case 'files': return <aside className="sidebar is-files" data-view="files" {...panel}><FileTree /></aside>;
    case 'search': return <aside className="sidebar is-search" data-view="search" {...panel}><Suspense fallback={<SearchHeadLoading />}><FindInFiles /></Suspense></aside>;
    case 'services': return <aside className="sidebar is-services" data-view="services" {...panel}><ServicesList /></aside>;
    case 'scm': return <aside className="sidebar is-scm" data-view="scm" {...panel}><ScmSidebar /></aside>;
    case 'changes': return <ChangesPanel panel={panel} />;
  }
}
