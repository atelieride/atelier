// Where the window's side views are on screen: the Sidebar shows `activity` (a view or a space), the Second sidebar
// its own view in front. Both read the arrangement the settings hold (which views live in which container, in what
// order); Services and Mentioned are drawn only while they are on. Pure over the store's state.
import { dockOf, drawnViews, isViewId, type Dock, type Drawn, type SidebarViews, type ViewId } from '@shared/sidebar-views';
import { mentionedOn } from './chat/slice';
import { servicesView } from './features';
import { t } from './i18n/en';
import type { IconName } from './components/Icon';
import type { Activity } from './spaces';
import type { AppState } from './store';

type Side = Pick<AppState, 'settings' | 'popout' | 'space' | 'activity' | 'sidebarHidden' | 'showChanges' | 'secondFront'>;

export function layoutOf(s: Pick<AppState, 'settings'>): SidebarViews {
  return s.settings.sidebarViews;
}

/** Which of the views that follow a setting are there now. */
export function drawnNow(s: Pick<AppState, 'settings'>): Drawn {
  return { services: servicesView(s.settings.showServices), mentioned: mentionedOn(s) };
}

/** The views container `dock` draws, in order. */
export function drawnIn(s: Pick<AppState, 'settings'>, dock: Dock): ViewId[] {
  return drawnViews(layoutOf(s), dock, drawnNow(s));
}

/** The Second sidebar's view in front: the one picked last while it is drawn there, else its first; null when it draws none. */
export function secondFrontOf(s: Pick<AppState, 'settings' | 'secondFront'>): ViewId | null {
  const drawn = drawnIn(s, 'second');
  return s.secondFront !== null && drawn.includes(s.secondFront) ? s.secondFront : drawn[0] ?? null;
}

/** The Second sidebar is on screen: it belongs to Sessions, a pop-out has none, and it needs a view to draw. */
export function secondVisible(s: Pick<AppState, 'settings' | 'popout' | 'space' | 'showChanges'>): boolean {
  return !s.popout && s.space === 'sessions' && s.showChanges && drawnIn(s, 'second').length > 0;
}

/** View `v` is on screen, in whichever container holds it. */
export function viewShown(s: Side, v: ViewId): boolean {
  if (dockOf(layoutOf(s), v) === 'second') return secondVisible(s) && secondFrontOf(s) === v;
  return !s.popout && s.space === 'sessions' && !s.sidebarHidden && s.activity === v && drawnIn(s, 'sidebar').includes(v);
}

/** What the Sidebar shows when its view went to the Second sidebar: its first drawn view (it always keeps one). */
export function sidebarFallback(s: Pick<AppState, 'settings'>): Activity {
  return drawnIn(s, 'sidebar')[0] ?? 'sessions';
}

/** `a` when the Sidebar can show it (a space, or a view the Sidebar holds), else the Sidebar's first view. */
export function sidebarActivity(s: Pick<AppState, 'settings'>, a: Activity): Activity {
  return isViewId(a) && dockOf(layoutOf(s), a) !== 'sidebar' ? sidebarFallback(s) : a;
}

/** The icon each view wears on the activity bar and on its tab. */
export const VIEW_ICON: Record<ViewId, IconName> = {
  sessions: 'sessions', files: 'files', search: 'search', services: 'services', scm: 'git', changes: 'changes', mentioned: 'link'
};

/** An activity's label without its key: "Files (⌘⇧2)" is "Files". */
export const plainName = (label: string): string => label.replace(/ \(.*\)$/, '');

/** Each view's plain name. */
export const VIEW_LABEL: Record<ViewId, string> = {
  sessions: plainName(t.activity.sessions), files: plainName(t.activity.files), search: plainName(t.activity.search),
  services: plainName(t.activity.services), scm: plainName(t.activity.scm), changes: plainName(t.activity.changes), mentioned: t.activity.mentioned
};

/** Why a view can't leave the Sidebar; Mentioned is named only where there is one. */
export const needOne = (s: Pick<AppState, 'settings'>): string => t.sideViews.needOne(mentionedOn(s));
