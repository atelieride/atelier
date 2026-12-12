// Workspace menus: the workspace's own (right-click on its head or card,
// Shift+F10) and Move to Workspace › on rows and tabs.
import type { MenuItem } from './menu-model';
import type { IconName } from './components/Icon';
import type { TabKey } from './tabs-model';
import { useApp } from './store';
import { t } from './i18n/en';
import { kbd } from './kbd';
import { newTerminalIn } from './launch';
import { moveToWindowItems } from './move-window';
import { MAX_ACTIVITIES, activitiesOf, memberOf, workspaceKey, workspaceOf, workspacesOf, WS_COLOR_ORDER, type Workspace } from './workspaces';
import { cardOf, wsActivityCard, wsColorVar } from './workspace-view';

const st = () => useApp.getState();

/** New Activity… in workspace `wsId`: disabled at the limit, with why. */
function newActivityItem(id: string, wsId: string, run: () => void): MenuItem {
  const ws = st().ws;
  const full = !!ws && activitiesOf(ws, wsId).length >= MAX_ACTIVITIES;
  const name = ws?.list.find((w) => w.id === wsId)?.name ?? '';
  return { id, label: t.wsAct.newActivity, icon: 'wsActivity', ...(full ? { disabled: true, tip: t.wsAct.full(name) } : {}), run };
}

/**
 * The workspace's menu: Rename, Color ›, New Session/Terminal Here (and New Activity… while activities are on), Move
 * Up/Down, Move to Window › (with its activities), New Workspace…, Close Workspace….
 */
export function workspaceMenu(id: string): MenuItem[] {
  const ws = st().ws;
  const wss = ws ? workspacesOf(ws) : [];
  const i = wss.findIndex((w) => w.id === id);
  const w = wss[i];
  if (!ws || !w) return [];
  // "Here": the workspace comes to the front first, so what starts belongs to it.
  const here = (fn: () => void) => () => { st().switchWorkspace(id); fn(); };
  const last = wss.length <= 1;
  const colors: MenuItem[] = WS_COLOR_ORDER.map((c) => ({
    id: `ws-color:${c}`, label: t.ws.colors[c - 1]!, swatch: wsColorVar(c), checked: w.color === c, radio: true as const, run: () => st().recolorWorkspace(id, c)
  }));
  return [
    { id: 'ws-rename', label: t.ws.rename, icon: 'edit', run: () => st().setWsRenaming(id) },
    { id: 'ws-color', label: t.ws.color, swatch: wsColorVar(w.color), run: () => {}, submenu: colors },
    'sep',
    { id: 'ws-new-session', label: t.ws.newSessionHere, icon: 'sparkle', hint: kbd('⌘N'), run: here(() => st().setNewSessionOpen(true)) },
    { id: 'ws-new-terminal', label: t.ws.newTerminalHere, icon: 'terminal', hint: kbd('⌘T'), run: here(() => void newTerminalIn()) },
    ...(st().settings.wsActivities ? [newActivityItem('ws-new-activity', id, () => void st().newWsActivity(id))] : []),
    'sep',
    { id: 'ws-up', label: t.ws.moveUp, icon: 'arrowUp', disabled: i === 0, run: () => st().moveWorkspace(id, -1) },
    { id: 'ws-down', label: t.ws.moveDown, icon: 'arrowDown', disabled: i === wss.length - 1, run: () => st().moveWorkspace(id, 1) },
    ...moveToWindowItems(`place:${id}`),
    'sep',
    { id: 'ws-new', label: t.ws.newWorkspace, icon: 'plus', hint: kbd('⌘⌥T'), run: () => st().setWsSheet({}) },
    { id: 'ws-close', label: t.ws.close, icon: 'x', danger: true, disabled: last, ...(last ? { tip: t.ws.lastTip } : {}), run: () => askCloseWorkspace(id) }
  ];
}

/**
 * Next / Previous Workspace (the Go menu, the palette): the neighbouring workspace in the sidebar's order, wrapping
 * around, where it was left.
 */
export function stepWorkspace(dir: -1 | 1): void {
  const s = st();
  if (!s.ws?.on || s.popout) return;
  const wss = workspacesOf(s.ws);
  if (wss.length < 2) return;
  const here = workspaceOf(s.ws, s.ws.active);
  const i = wss.findIndex((w) => w.id === here);
  const n = wss.length;
  s.goToWorkspace(wss[(i + dir + n) % n]!.id);
}

/** ⌥⌘1…9 and the Go menu's list: workspace `n` (0-based, activities aside), where it was left. */
export function goToWorkspaceAt(n: number): void {
  const s = st();
  const w = s.ws?.on && !s.popout ? workspacesOf(s.ws)[n] : undefined;
  if (w) s.goToWorkspace(w.id);
}

/**
 * Close Workspace…: an empty workspace closes at once; one with something in it asks first. The last one stays (what it
 * holds would have nowhere to go), so nothing is asked about it.
 */
export function askCloseWorkspace(id: string): void {
  const s = st();
  const ws = s.workspacesNow();
  if (!ws || !s.project || workspacesOf(ws).length <= 1) return;
  const card = cardOf(ws, id, s.terminals, s.resumables, s.project.root, s.openFiles.map((f) => f.path), s.revFiles.map((f) => f.key));
  if (card.empty) void s.closeWorkspace(id, 'move');
  else s.setWsCloseAsk(id);
}

/**
 * An activity's menu (right-click on its head, Shift+F10): New Session/Terminal Here, Rename Activity…, Color ›, Move
 * to Workspace › (the other workspaces; a full one disabled), Move to Window › (into the workspace in front there),
 * Close Activity….
 */
export function wsActivityMenu(id: string): MenuItem[] {
  const ws = st().ws;
  const a = ws?.list.find((w) => w.id === id);
  if (!ws || !a?.parent) return [];
  // "Here": the activity comes to the front first, so what starts belongs to it.
  const here = (fn: () => void) => () => { st().switchWorkspace(id); fn(); };
  const others = workspacesOf(ws).filter((w) => w.id !== a.parent);
  const sub: MenuItem[] = others.map((w) => {
    const full = activitiesOf(ws, w.id).length >= MAX_ACTIVITIES;
    return { id: `wsa-move:${w.id}`, label: w.name, icon: 'workspace', ...(full ? { disabled: true, tip: t.wsAct.full(w.name) } : {}), run: () => st().moveWsActivity(id, w.id) };
  });
  const colors: MenuItem[] = WS_COLOR_ORDER.map((c) => ({
    id: `wsa-color:${c}`, label: t.ws.colors[c - 1]!, swatch: wsColorVar(c), checked: a.color === c, radio: true as const, run: () => st().recolorWorkspace(id, c)
  }));
  return [
    { id: 'wsa-new-session', label: t.ws.newSessionHere, icon: 'sparkle', hint: kbd('⌘N'), run: here(() => st().setNewSessionOpen(true)) },
    { id: 'wsa-new-terminal', label: t.ws.newTerminalHere, icon: 'terminal', hint: kbd('⌘T'), run: here(() => void newTerminalIn()) },
    'sep',
    { id: 'wsa-rename', label: t.wsAct.rename, icon: 'edit', run: () => st().setWsRenaming(id) },
    { id: 'wsa-color', label: t.ws.color, swatch: wsColorVar(a.color), run: () => {}, submenu: colors },
    { id: 'wsa-move', label: t.wsAct.moveToWs, icon: 'workspace', disabled: !others.length, run: () => {}, submenu: sub },
    ...moveToWindowItems(`place:${id}`),
    'sep',
    { id: 'wsa-close', label: t.wsAct.close, icon: 'x', danger: true, run: () => askCloseWsActivity(id) }
  ];
}

/** The palette's Rename Workspace…: the workspace in front's name in edit, from one of its activities too. */
export function renameWorkspaceInFront(): void {
  const s = st();
  if (!s.ws) return;
  s.setActivity('sessions');
  s.setWsRenaming(workspaceOf(s.ws, s.ws.active));
}

/** The palette's Close Workspace…: about the workspace in front, from one of its activities too. */
export function closeWorkspaceInFront(): void {
  const s = st();
  if (!s.ws) return;
  s.setActivity('sessions');
  askCloseWorkspace(workspaceOf(s.ws, s.ws.active));
}

/** File › New Activity… and the palette's command: a new activity in the workspace in front (its own tabs or one of its activities). */
export function newWsActivityHere(): void {
  const s = st();
  if (s.ws?.on && !s.popout) s.newWsActivity(workspaceOf(s.ws, s.ws.active));
}

/** View › Activities Inside Workspaces and the palette's command: the setting, the same for every project. */
export function toggleWsActivities(): void {
  void window.atelier.settings.set({ wsActivities: !st().settings.wsActivities }).catch(() => {});
}

/** The palette's activity commands: New Activity… while activities are on, their switch while the window's workspaces are on. */
export function wsActivityCommands(): { key: string; label: string; hint: string; icon: IconName; run: () => void }[] {
  const s = st();
  if (!s.ws?.on || s.popout) return [];
  return [
    ...(s.settings.wsActivities ? [{ key: 'ws-new-act', label: t.wsAct.newActivity, hint: '', icon: 'wsActivity' as const, run: () => setTimeout(newWsActivityHere, 0) }] : []),
    { key: 'ws-acts-toggle', label: t.wsAct.toggleCmd, hint: s.settings.wsActivities ? t.paletteOn : '', icon: 'wsActivity', run: toggleWsActivities }
  ];
}

/** Close Activity…: an empty activity closes at once; one with something in it asks first. */
export function askCloseWsActivity(id: string): void {
  const s = st();
  const ws = s.workspacesNow();
  if (!ws || !s.project) return;
  const card = wsActivityCard(ws, id, s.terminals, s.resumables, s.project.root, s.openFiles.map((f) => f.path), s.revFiles.map((f) => f.key));
  if (card.empty) void s.closeWsActivity(id, 'move');
  else s.setWsActCloseAsk(id);
}

/**
 * Move to › for a row or a tab while activities are on: every workspace and, under each, its activities, a check on
 * where it is now; then New Activity… (in its workspace, with it inside) and New Workspace…. Off: Move to Workspace ›,
 * the other workspaces. None while workspaces are off, none for project views.
 */
export function moveToWorkspaceItems(key: TabKey): MenuItem[] {
  const s = st();
  if (!s.ws?.on || s.popout || !workspaceKey(key)) return [];
  // A row of a place not in front (open in the sidebar): its own place.
  const own = key.startsWith('t:') ? memberOf(s.ws, key.slice(2)) : s.ws.active;
  if (s.settings.wsActivities) {
    const ws = s.ws;
    const place = (w: Workspace, indent: boolean): MenuItem => {
      const at = w.id === own;
      return {
        id: `move-ws:${w.id}`, label: w.name, icon: at ? 'check' : indent ? 'wsActivity' : 'workspace', checked: at, radio: true,
        ...(indent ? { indent: true as const } : {}), run: () => st().moveToWorkspace(key, w.id)
      };
    };
    const home = workspaceOf(ws, own);
    const sub: MenuItem[] = [
      ...workspacesOf(ws).flatMap((w) => [place(w, false), ...activitiesOf(ws, w.id).map((a) => place(a, true))]),
      'sep',
      newActivityItem('move-ws-new-act', home, () => void st().newWsActivity(home, key)),
      { id: 'move-ws-new', label: t.ws.newWorkspace, icon: 'plus', run: () => st().setWsSheet({ move: key }) }
    ];
    return [{ id: 'move-workspace', label: t.wsAct.moveTo, icon: 'workspace', run: () => {}, submenu: sub }];
  }
  const others = s.ws.list.filter((w) => w.id !== own);
  const sub: MenuItem[] = [
    ...others.map((w): MenuItem => ({ id: `move-ws:${w.id}`, label: w.name, run: () => st().moveToWorkspace(key, w.id) })),
    ...(others.length ? ['sep' as const] : []),
    { id: 'move-ws-new', label: t.ws.newWorkspace, icon: 'plus', run: () => st().setWsSheet({ move: key }) }
  ];
  return [{ id: 'move-workspace', label: t.ws.moveTo, icon: 'workspace', run: () => {}, submenu: sub }];
}
