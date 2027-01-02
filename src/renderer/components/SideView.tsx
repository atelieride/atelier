import { lazy, Suspense, type HTMLAttributes } from 'react';
import type { ViewId } from '@shared/sidebar-views';
import type { Entered } from '../inbox';
import { ScmSidebar } from '../scm/ScmSidebar';
import { VIEW_LABEL } from '../side-views';
import { ChangesPanel } from './ChangesPanel';
import { FileTree } from './FileTree';
import { ServicesList } from './ServicesList';
import { SessionsView } from './Sidebar';
import { MentionedView } from '../chat/mount';

// One of the side views, drawn the same in either container (the Sidebar or the Second sidebar): its root keeps
// its classes wherever it is (`aside.sidebar.is-<view>`, Changes' `aside.changes`) and says which view it is
// (`data-view`), so what looks a view up by its root finds it in both. Its own head says so too (`data-view-head`):
// alone in the Second sidebar, that head is the view's handle.

// Find in Files: the view, its list, its stylesheet and strings come with its chunk; its head shows meanwhile.
const FindInFiles = lazy(() => import('../search/FindInFiles').then((m) => ({ default: m.FindInFiles })));

/** Find in Files' head while its chunk loads: its name and the room of its three buttons, as the view lays them out. */
function SearchHeadLoading() {
  return (
    <div className="sidebar-head" data-view-head="">
      <span className="section-label">{VIEW_LABEL.search}</span>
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

/**
 * What the Second sidebar puts on its view's root: with tabs, it is their panel; alone, it is a landmark of its own,
 * named after the view.
 */
export type PanelAttrs = Pick<HTMLAttributes<HTMLElement>, 'role' | 'id' | 'aria-labelledby' | 'aria-label'>;

export function SideView({ view, panel }: { view: ViewId; panel?: PanelAttrs }) {
  switch (view) {
    case 'sessions': return <SessionsView entered={entered} panel={panel} />;
    case 'files': return <aside className="sidebar is-files" data-view="files" {...panel}><FileTree /></aside>;
    case 'search': return <aside className="sidebar is-search" data-view="search" {...panel}><Suspense fallback={<SearchHeadLoading />}><FindInFiles /></Suspense></aside>;
    case 'services': return <aside className="sidebar is-services" data-view="services" {...panel}><ServicesList /></aside>;
    case 'scm': return <aside className="sidebar is-scm" data-view="scm" {...panel}><ScmSidebar /></aside>;
    case 'changes': return <ChangesPanel panel={panel} />;
    case 'mentioned': return <aside className="sidebar is-mentioned" data-view="mentioned" {...panel}><MentionedView /></aside>;
  }
}
