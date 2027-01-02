// The arrangement of the window's side views: seven views (sessions, files, search, services, source control, changes,
// mentioned) spread over two containers, the Sidebar and the Second sidebar, in an order the user chooses. Every view is
// in exactly one container. The Sidebar always keeps a view that is drawn whatever the settings say: Services and
// Mentioned are drawn only while their settings are on, so they don't count, or the Sidebar could end up empty. Pure.

export type ViewId = 'sessions' | 'files' | 'search' | 'services' | 'scm' | 'changes' | 'mentioned';
export type Dock = 'sidebar' | 'second';
export interface SidebarViews {
  sidebar: ViewId[];
  second: ViewId[];
}

export const VIEW_IDS: readonly ViewId[] = ['sessions', 'files', 'search', 'services', 'scm', 'changes', 'mentioned'];

/** The views that are there only while their settings are on. */
export type Drawn = Record<'services' | 'mentioned', boolean>;

export const DEFAULT_SIDEBAR_VIEWS: SidebarViews = {
  sidebar: ['sessions', 'files', 'search', 'services', 'scm'],
  second: ['changes', 'mentioned'],
};

export const isViewId = (v: unknown): v is ViewId => typeof v === 'string' && (VIEW_IDS as readonly string[]).includes(v);

/** Whether a view is drawn whatever the settings say (Services and Mentioned follow theirs, the rest are always there). */
export const alwaysDrawn = (v: ViewId): boolean => v !== 'services' && v !== 'mentioned';

const hasAlwaysDrawn = (ids: readonly ViewId[]): boolean => ids.some(alwaysDrawn);

const defaultDock = (v: ViewId): Dock => (DEFAULT_SIDEBAR_VIEWS.sidebar.includes(v) ? 'sidebar' : 'second');

/** From whatever was saved to a valid arrangement: each view once, none missing, the Sidebar never without a drawn view. */
export function normalizeSidebarViews(raw: unknown): SidebarViews {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return structuredClone(DEFAULT_SIDEBAR_VIEWS);
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.sidebar) || !Array.isArray(r.second)) return structuredClone(DEFAULT_SIDEBAR_VIEWS);
  const seen = new Set<ViewId>();
  const take = (list: unknown[]): ViewId[] =>
    list.filter((v): v is ViewId => {
      if (!isViewId(v) || seen.has(v)) return false;
      seen.add(v);
      return true;
    });
  const out: SidebarViews = { sidebar: take(r.sidebar), second: take(r.second) };
  for (const v of VIEW_IDS) {
    if (seen.has(v)) continue;
    // Mentioned came later than the rest: an arrangement saved before has it beside Changes, wherever that is. Anywhere
    // else, it would bring back a Second sidebar to whoever had emptied it.
    if (v === 'mentioned') { const its = out[dockOf(out, 'changes')]; its.splice(its.indexOf('changes') + 1, 0, v); continue; }
    const list = out[defaultDock(v)];
    const at = list.findIndex((o) => VIEW_IDS.indexOf(o) > VIEW_IDS.indexOf(v));
    list.splice(at < 0 ? list.length : at, 0, v);
  }
  if (!hasAlwaysDrawn(out.sidebar)) {
    out.second = out.second.filter((v) => v !== 'sessions');
    out.sidebar.unshift('sessions');
  }
  return out;
}

/** Whether `v` is a valid arrangement exactly: what a change coming from a window must be. Never throws. */
export function isSidebarViews(v: unknown): v is SidebarViews {
  try {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const keys = Object.keys(v);
    if (keys.length !== 2 || !keys.includes('sidebar') || !keys.includes('second')) return false;
    return sameViews(v as SidebarViews, normalizeSidebarViews(v));
  } catch {
    return false;
  }
}

export function dockOf(l: SidebarViews, v: ViewId): Dock {
  return l.sidebar.includes(v) ? 'sidebar' : 'second';
}

/** The views a container draws now: Services and Mentioned only while they are there. */
export function drawnViews(l: SidebarViews, dock: Dock, o: Drawn): ViewId[] {
  return l[dock].filter((v) => (v !== 'services' && v !== 'mentioned') || o[v]);
}

export type MoveResult = { ok: true; layout: SidebarViews } | { ok: false; reason: 'last-view' };

/** `v` moved to a container, at `index` (clamped) or at the end. Refused when it would leave the Sidebar with no drawn view. */
export function moveInLayout(l: SidebarViews, v: ViewId, to: Dock, index?: number): MoveResult {
  const layout: SidebarViews = { sidebar: l.sidebar.filter((o) => o !== v), second: l.second.filter((o) => o !== v) };
  const list = layout[to];
  const at = index === undefined || Number.isNaN(index) ? list.length : Math.min(Math.max(Math.trunc(index), 0), list.length);
  list.splice(at, 0, v);
  if (!hasAlwaysDrawn(layout.sidebar)) return { ok: false, reason: 'last-view' };
  return { ok: true, layout };
}

/**
 * `v` one place earlier or later among the views its container draws (one that `o` says is not drawn is
 * stepped over): it lands right before or after that neighbour. The same arrangement when it is already at that end.
 */
export function shiftInLayout(l: SidebarViews, v: ViewId, delta: -1 | 1, o: Drawn = { services: true, mentioned: true }): SidebarViews {
  const dock = dockOf(l, v);
  const drawn = drawnViews(l, dock, o);
  const at = drawn.indexOf(v);
  const neighbour = at < 0 ? undefined : drawn[at + delta];
  if (neighbour === undefined) return l;
  const list = l[dock].filter((x) => x !== v);
  list.splice(list.indexOf(neighbour) + (delta === 1 ? 1 : 0), 0, v);
  return { ...l, [dock]: list };
}

export function sameViews(a: SidebarViews, b: SidebarViews): boolean {
  const eq = (x: readonly ViewId[], y: readonly ViewId[]) => x.length === y.length && x.every((v, i) => v === y[i]);
  return eq(a.sidebar, b.sidebar) && eq(a.second, b.second);
}
