import { Fragment, useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { spaceOfActivity } from '../spaces';
import { pullLabel, pullTipLines, toPull } from '../sync';
import { Icon, type IconName } from './Icon';
import { t } from '../i18n/en';
import { useApp, type Activity } from '../store';
import { isViewId, type Drawn, type ViewId } from '@shared/sidebar-views';
import { drawnIn, drawnNow, plainName, sidebarFallback, VIEW_ICON } from '../side-views';
import { ViewBadge } from './ViewBadge';
import { attentionConnector, needsAttention } from '../connectors-view';
import { useDocker } from '../docker/store';
import { dockerShown, hasProblem } from '../docker/view';
import { groupContainers } from '@shared/docker';
import { useRedis } from '../redis/store';
import { redisShown } from '../redis/view';
import { leaveRedis } from '../redis/install';
import { useDb } from '../databases/store';
import { databasesShown } from '../databases/view';
import { leaveDatabases } from '../databases/install';
import { leaveDocker } from '../docker/install';
import { activeCount } from '../automations/view';
import { kbd } from '../kbd';
import { sideViewMenu } from '../side-view-menu';
import { caretClass, caretOf, pressView } from '../view-drag';

type Item = { id: Activity; icon: IconName; label: string };

/** The views' buttons, labelled with their keys (`t.activity.*`). */
const VIEW_ITEM: Record<ViewId, Item> = {
  sessions: { id: 'sessions', icon: VIEW_ICON.sessions, label: t.activity.sessions },
  files: { id: 'files', icon: VIEW_ICON.files, label: t.activity.files },
  search: { id: 'search', icon: VIEW_ICON.search, label: t.activity.search },
  services: { id: 'services', icon: VIEW_ICON.services, label: t.activity.services },
  scm: { id: 'scm', icon: VIEW_ICON.scm, label: t.activity.scm },
  changes: { id: 'changes', icon: VIEW_ICON.changes, label: t.activity.changes },
  mentioned: { id: 'mentioned', icon: VIEW_ICON.mentioned, label: t.activity.mentioned }
};

/** The spaces' buttons, after the views. */
const SPACE_ITEMS: Item[] = [
  { id: 'docker', icon: 'whale', label: t.activity.docker },
  { id: 'redis', icon: 'redis', label: t.activity.redis },
  { id: 'databases', icon: 'databases', label: t.activity.databases },
  { id: 'automations', icon: 'automation', label: t.activity.automations }
];

/**
 * Services, Mentioned or Automations turned off: its view goes at once, sidebar and tab, as Redis's Never does. The
 * Sidebar then shows its first view (Sessions, unless it moved to the second sidebar).
 */
export function leaveTurnedOff({ services, mentioned, automations }: Drawn & { automations: boolean }): void {
  const st = useApp.getState();
  if (!mentioned && st.activity === 'mentioned') st.setActivity(sidebarFallback(st), { keepHidden: true });
  if (!services) {
    if (st.activity === 'services') st.setActivity(sidebarFallback(st), { keepHidden: true });
    if (st.servicesOpen) st.closeTab('services');
  }
  if (!automations) {
    if (st.activity === 'automations') st.setActivity(sidebarFallback(st), { keepHidden: true });
    for (const r of st.autoTabs) st.closeTab(r.key);
  }
}

export function ActivityBar() {
  const activity = useApp((s) => s.activity);
  // Hidden: no view is shown in front; any item shows the sidebar on its view.
  const front = useApp((s) => (s.sidebarHidden ? null : s.activity));
  const clickActivity = useApp((s) => s.clickActivity);
  const arrived = useApp((s) => s.sideMoved);
  // The views the Sidebar draws, in the arrangement's order.
  const views = useApp(useShallow((s) => drawnIn(s, 'sidebar')));
  // A view dragged over the bar: the caret where it lands, between two icons.
  const caret = useApp((s) => caretOf(s, 'sidebar'));
  const settingsOpen = useApp((s) => s.settingsOpen !== null);
  // A connector that needs you (signed out, unavailable) puts a quiet amber dot on the gear.
  const attention = useApp((s) => s.connectors.find((c) => needsAttention([c]))?.name ?? null);
  const settingsLabel = attention ? `${t.activity.settings} · ${t.conn.attention(attention)}` : t.activity.settings;
  // Docker: shown per Settings (Auto: an engine answers); a rose dot when one of this project's
  // containers failed or is unhealthy.
  const show = useApp((s) => s.settings.showDocker);
  const project = useApp((s) => s.project);
  const engine = useDocker((s) => s.engine.state);
  const dockerBad = useDocker((s) => !!project && groupContainers(s.containers, project, false).mine.some((g) => g.containers.some(hasProblem)));
  const docker = show !== 'never' && (dockerShown(show, engine) || activity === 'docker');
  // Never: the view goes at once, sidebar and tabs, as Redis's Never does.
  useEffect(() => { if (show === 'never') leaveDocker(); }, [show]);
  // Redis: shown per Settings (Auto: an instance answers or the project mentions one), dimmed
  // when the project's own isn't running; a rose dot for failed jobs not looked at yet.
  const showRedis = useApp((s) => s.settings.showRedis);
  const redisSnap = useRedis((s) => s.snap);
  const redis = showRedis !== 'never' && (redisShown(showRedis, redisSnap) || activity === 'redis');
  // Never: the view goes at once (sidebar and tab), unlike Auto's instance going away while you look at it.
  useEffect(() => { if (showRedis === 'never') leaveRedis(); }, [showRedis]);
  // Databases: shown per Settings (Auto: a connection shown in this project, a suggestion
  // found in it, or a mention); Never takes the view away at once, as Redis's does.
  const showDb = useApp((s) => s.settings.showDatabases);
  const dbSnap = useDb((s) => s.snap);
  const databases = showDb !== 'never' && (databasesShown(showDb, dbSnap) || activity === 'databases');
  useEffect(() => { if (showDb === 'never') leaveDatabases(); }, [showDb]);
  // Services and Automations (2026-11-02), and Mentioned while the chat is on: only once turned on in Settings (Services never on Windows). Turned off, the
  // view goes at once, sidebar and tab, as Redis's Never does; a window restored on it opens Sessions instead.
  const { services, mentioned } = useApp(useShallow(drawnNow));
  const automations = useApp((s) => s.settings.automationsEnabled);
  const loaded = useApp((s) => s.settingsLoaded);
  useEffect(() => {
    // The defaults (both off) before main's settings arrive must not close a tab restored on one of them.
    if (loaded) leaveTurnedOff({ services, mentioned, automations });
  }, [loaded, services, mentioned, automations, activity]);
  const redisDim = useRedis((s) => !s.snap?.instances.some((i) => i.state === 'running'));
  const redisBad = useRedis((s) => Object.keys(s.status?.unseen ?? {}).length > 0);
  // Automations: this project's runs at work.
  const autoRuns = useApp((s) => activeCount(s.automations, s.project?.root ?? null));
  // Source Control: a quiet dot in the pull colour while a working tree of the window has commits to pull (its ↓, as of
  // the last fetch), its label and tooltip saying which; Settings › Source Control turns it off. Strings, compared as
  // such: a status broadcast with nothing new to pull leaves the bar alone.
  const pull = useApp(useShallow((s) => {
    const items = s.settings.scmPullDot ? toPull(s.repos, s.project ? [s.project.root, s.project.realRoot] : []) : [];
    return items.length ? { label: pullLabel(items), lines: pullTipLines(items).join('\n') } : { label: '', lines: '' };
  }));
  const shown = [...views.map((v) => VIEW_ITEM[v]), ...SPACE_ITEMS.filter((it) => (it.id !== 'docker' || docker) && (it.id !== 'redis' || redis) && (it.id !== 'databases' || databases) && (it.id !== 'automations' || automations))];
  // The spaces: Docker, Redis, Databases and Automations change the whole window; a hairline
  // with a little gap sets them apart from Sessions' own views.
  const firstSpace = shown.find((it) => spaceOfActivity(it.id) !== 'sessions')?.id;
  return (
    <nav className="activity-bar" aria-label={t.views}>
      {shown.map((it) => {
        const name = plainName(it.label);
        const toPullHere = it.id === 'scm' && pull.label !== '';
        return (
        <Fragment key={it.id}>
        {it.id === firstSpace && <span className="act-gap" aria-hidden="true" />}
        <button type="button" className={`act ${front === it.id ? 'is-active' : ''} ${it.id === 'docker' ? 'act-docker' : ''} ${it.id === arrived ? 'is-arrived' : ''} ${it.id === 'redis' && redisDim ? 'is-dim' : ''}${caretClass(caret, it.id)}`}
          aria-label={toPullHere ? `${it.label} · ${pull.label}` : it.label}
          // The view in front: a click hides the sidebar, and its tip says so. With something to pull, a rich tip: the
          // view's name, then one line per working tree.
          data-tip={front === it.id ? t.activity.hide : toPullHere ? `${name}\n${pull.lines}` : name} data-kbd={front === it.id ? kbd('⌘B') : it.label.match(/\((.*)\)$/)?.[1]}
          data-act={it.id} aria-pressed={front === it.id} onClick={() => clickActivity(it.id)}
          // A view's menu moves it, as dragging its icon does; the spaces (Docker, Redis…) are not views and have neither.
          onContextMenu={isViewId(it.id) ? (e) => { const v = it.id as ViewId; useApp.getState().openMenu(e, sideViewMenu(v, 'sidebar')); } : undefined}
          onPointerDown={isViewId(it.id) ? (e) => pressView(e.nativeEvent, it.id as ViewId, e.currentTarget) : undefined}>
          <span className="act-bar" />
          <Icon name={it.icon} />
          {isViewId(it.id) && <ViewBadge view={it.id} />}
          {it.id === 'docker' && dockerBad && <span className="act-dot is-error" />}
          {it.id === 'redis' && redisBad && <span className="act-dot is-error" />}
          {it.id === 'automations' && autoRuns > 0 && <span className="act-count">{autoRuns}</span>}
        </button>
        </Fragment>
        );
      })}
      <button type="button" className={`act act-bottom ${settingsOpen ? 'is-active' : ''}`} aria-label={settingsLabel} data-tip={settingsLabel} data-kbd={kbd('⌘,')}
        onClick={() => {
          const st = useApp.getState();
          // The dot opens the details of the connector that needs you.
          const id = settingsOpen ? null : attentionConnector(st.connectors);
          st.setSettingsOpen(settingsOpen ? null : id ? 'connectors' : 'appearance');
          if (id) st.openConnector(id);
        }}>
        <span className="act-bar" />
        <Icon name="settings" />
        {attention && <span className="act-dot is-waiting is-quiet" />}
      </button>
    </nav>
  );
}
