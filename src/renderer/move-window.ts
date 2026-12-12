// Moving a tab or a place (a workspace or an activity) to another project's window: what may move and the menus' "Move
// to Window ›". The moves themselves, from here and arriving, are move-across.ts, loaded with the first one. Types only
// from @shared/popout: it is backend-only for the demo bundle.
import type { DbScope } from '@shared/databases';
import type { AdoptRequest, ProjectWindowInfo } from '@shared/popout';
import { useDb } from './databases/store';
import { parseDbTabKey } from './databases/tabs';
import { t } from './i18n/en';
import type { MenuItem } from './menu-model';
import { isStarting } from './starting';
import { useApp, type AppState } from './store';
import type { TabKey } from './tabs-model';
import { isUntitled } from './untitled';

const st = () => useApp.getState();
const isAbs = (p: string) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);

/** A tab, or a place of the sidebar (`place:<id>`, a workspace or an activity). */
export type MoveKey = TabKey | `place:${string}`;

/**
 * A file on disk (never an untitled buffer), a terminal or a Claude session (never one starting), or a table tab of a
 * connection this window shows (where it may go: refusedFor).
 */
export function canMoveToWindow(s: Pick<AppState, 'terminals' | 'starting'>, key: TabKey): boolean {
  if (key.startsWith('f:')) { const p = key.slice(2); return !isUntitled(p) && isAbs(p); }
  if (key.startsWith('db:')) return dbScopeOf(key) !== null;
  if (!key.startsWith('t:')) return false;
  const term = s.terminals.find((x) => x.id === key.slice(2));
  return !!term && !isStarting(term, s.starting);
}

/** Moves of a Claude session's tab or a place, and other windows' questions about them: loaded with the first. */
export const across = () => import('./move-across');

/** The place whose head main follows now (its drag began with another project window open). */
let following: string | null = null;
/**
 * A workspace's or an activity's head dragged (`end`: its drag ended): main follows the pointer only while another
 * project's window is open to take it; a drag it followed is ended there whatever opened or closed since.
 */
export function placeDragOut(id: string, end?: boolean): Promise<void> {
  if (!end) {
    if (targets().length === 0) return Promise.resolve();
    following = id;
  } else if (following !== id) return Promise.resolve();
  else following = null;
  return across().then((m) => m.placeDrag(id, end));
}


/** A table tab's connection's projects, as this window's snapshot has it; null when it doesn't show that connection. */
function dbScopeOf(key: TabKey): DbScope | null {
  const p = parseDbTabKey(key);
  return p ? useDb.getState().snap.connections.find((v) => v.conn.id === p.connId)?.conn.scope ?? null : null;
}

/**
 * Why the tab can't go to that window, or null: a table of a connection of one project goes nowhere else (no
 * per-project grant list) — "This connection belongs to <project>", named as the menus
 * name its window.
 */
function refusedFor(key: TabKey, root: string): string | null {
  if (!key.startsWith('db:')) return null;
  const scope = dbScopeOf(key);
  if (!scope || scope.kind === 'all' || scope.root === root) return null;
  const s = st();
  const at = s.projectWindows.findIndex((w) => w.root === scope.root);
  const name = at >= 0 ? windowLabels(s.projectWindows)[at]! : s.project?.root === scope.root ? s.project.name : scope.root.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? scope.root;
  return t.db.tab.belongsTo(name);
}

/** The windows' names in the menus: the folder's, with its parent when two open projects share it. */
export function windowLabels(list: readonly ProjectWindowInfo[]): string[] {
  return list.map((w) => {
    if (list.filter((x) => x.name === w.name).length < 2) return w.name;
    const parent = w.root.replace(/[\\/]+$/, '').split(/[\\/]/).at(-2) ?? '';
    return parent ? `${w.name} — ${parent}` : w.name;
  });
}

/** The other project windows this window may send a tab to. */
export function targets(): { root: string; label: string }[] {
  const s = st();
  const labels = windowLabels(s.projectWindows);
  return s.projectWindows.map((w, i) => ({ root: w.root, label: labels[i]! })).filter((w) => w.root !== s.project?.root);
}

/**
 * Move to Window › (tab, sidebar row, pop-out bar, a place's head): the other project windows; none alone or for what
 * can't move. Disabled while a move from this window waits for its answer.
 */
export function moveToWindowItems(key: MoveKey): MenuItem[] {
  const list = targets();
  if (!list.length || (!key.startsWith('place:') && !canMoveToWindow(st(), key as TabKey))) return [];
  const pending = st().movingAcross !== null;
  return [{
    id: 'move-to-window', label: t.moveWin.menu, icon: 'window', run: () => {}, ...(pending ? { disabled: true, tip: t.moveWin.pending } : {}),
    submenu: list.map((w) => {
      const why = key.startsWith('place:') ? null : refusedFor(key as TabKey, w.root);
      return { id: `move-to-window:${w.root}`, label: w.label, ...(why ? { disabled: true, tip: why } : {}), run: () => { if (!why) void moveToWindow(key, w.root); } };
    })
  }];
}

/** The palette's commands for the tab in front: Move Tab to “B”, one per other window that may take it. */
export function moveToWindowCommands(key: TabKey | null): { root: string; label: string }[] {
  return key && st().movingAcross === null && canMoveToWindow(st(), key) ? targets().filter((w) => refusedFor(key, w.root) === null).map((w) => ({ root: w.root, label: t.moveWin.command(w.label) })) : [];
}

/**
 * Sends it (move-across.ts, loaded with the first move): a file or a terminal with its view and buffer, a Claude
 * session's tab or a place as a parcel. One at a time from a window: another waits for the answer it is waiting for.
 */
export async function moveToWindow(key: MoveKey, root: string): Promise<void> {
  if (st().movingAcross !== null) { st().showToast(t.moveWin.pending, undefined, 'info'); return; }
  await across().then((m) => m.moveToWindow(key, root));
}

/** Takes (or refuses) what another window sends, and answers main (move-across.ts). */
export const applyAdopt = (r: AdoptRequest): Promise<void> => across().then((m) => m.adopt(r));
