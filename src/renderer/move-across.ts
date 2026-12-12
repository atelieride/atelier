// Moving a tab, a Claude session's tab, a workspace or an activity to another project's window, from both ends. A file
// or a terminal goes with its view and buffer (frozen until the answer; the tab gone once the other window said yes)
// and arrives as a tab (or is refused when that window has the file with no way to merge two buffers). A session's tab
// or a place goes as a parcel: pending until the answer, the question the other window asks first, what arrives (with
// Move Back) and what leaves. Loaded with the first move or question: a window that never moves one pays nothing for
// it.
import type { FolderInfo } from '@shared/folders';
import { homeWindowFor } from '@shared/home-window';
import { parcelFiles, parcelPlaces, parcelTerminals, type MoveAsk, type MoveChoice, type Parcel } from '@shared/move-parcel';
import type { AdoptRequest, MovePart, MoveResult } from '@shared/popout';
import { t } from './i18n/en';
import { targets, windowLabels, type MoveKey } from './move-window';
import { tabMove } from './popout-move';
import { payloadOf } from './popout-payload';
import { dockTargetAt } from './dock-target';
import { isDirtyNow } from './editor/savers';
import { inUse, useOf } from './folder-use';
import { tm } from './move-copy';
import { adoptPlaces, dropPlaces, placeParcel, tabParcel, type Built, type ParcelSource } from './move-parcel';
import { isStarting } from './starting';
import { unplace } from './row-order';
import {
  appendToStrip, closeGone, closingKeys, setPins, setRowOrder, setTravelling, showView, useApp, wsLive, type AppState, type OpenFile
} from './store';
import type { TabKey } from './tabs-model';
import { MAX_ACTIVITIES, MAX_WORKSPACES, activitiesOf, inProjectFolder, newWorkspaceId, workspaceOf, workspacesOf, type WorkspacesState } from './workspaces';

// The target's question, drawn by App once a move asks it (one chunk with this module).
export { default as MoveSheet } from './components/MoveSheet';

const st = () => useApp.getState();
const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;

function sourceOf(s: AppState): ParcelSource {
  return {
    terminals: s.terminals,
    starting: (id) => { const x = s.terminals.find((y) => y.id === id); return !!x && isStarting(x, s.starting); },
    dirty: (p) => isDirtyNow(p, !!s.dirty[p]),
    fileName: (p) => baseName(s.openFiles.find((f) => f.path === p)?.rel ?? p),
    pins: s.pins
  };
}

/** The parcel for `t:<id>` (a session's tab) or `place:<id>` (a workspace or an activity); null when there is none. */
function build(s: AppState, key: string): Built | null {
  if (key.startsWith('place:')) {
    const ws = s.workspacesNow();
    return ws?.on ? placeParcel(ws, key.slice(6), sourceOf(s)) : null;
  }
  return key.startsWith('t:') ? tabParcel(s.workspacesNow(), key.slice(2), sourceOf(s)) : null;
}

/** What the place or the session is called, for the toasts. */
function nameOf(s: AppState, key: string): string {
  if (key.startsWith('t:')) return s.terminals.find((x) => x.id === key.slice(2))?.title ?? key.slice(2);
  return s.ws?.list.find((w) => w.id === key.slice(6))?.name ?? '';
}

/** Sends it to that window (Move to Window ›, Move Back's token). True: it moved. */
async function send(key: string, to: string, back?: string): Promise<boolean> {
  const s = st();
  if (s.movingAcross) { s.showToast(tm.refusal({ reason: 'pending' }), undefined, 'info'); return false; }
  const built = build(s, key);
  if (!built) return false;
  if ('why' in built) { s.showToast(tm.refusal(built.why), undefined, 'info'); return false; }
  return (await carry(key, built.parcel, (parcel) => window.atelier.projectWindows.moveTab({ to, key, parcel, ...(back ? { back } : {}) }))) === true;
}

/**
 * A Claude session's tab or a place released outside this window: to the project window under the pointer that takes
 * it (asked there first). Refused here (pending, starting, unsaved), the toast says why only when such a window was
 * there. False: none was, or it is neither (a plain tab: a pop-out, or main moves it); the caller does what it does
 * outside then.
 */
export async function dropAtCursor(key: string): Promise<boolean> {
  const s = st();
  const built = key.startsWith('place:') || s.terminals.find((x) => x.id === key.slice(2))?.session ? build(s, key) : null;
  if (!built) return false;
  const at = (parcel: Parcel | null) => window.atelier.projectWindows.moveAtCursor({ key, parcel });
  if (s.movingAcross || 'why' in built) {
    const there = (await at(null).catch(() => null)) !== null;
    if (there) s.showToast(tm.refusal('why' in built && !s.movingAcross ? built.why : { reason: 'pending' }), undefined, 'info');
    return there;
  }
  return (await carry(key, built.parcel, at)) !== null;
}

/**
 * Sends it with `move` (pending meanwhile: nothing else moves from here, its terminals keep their pins and places);
 * once the other window took it, it leaves this one. A refusal, or a failure, says why; Cancel there says nothing.
 * True: it moved; null: `move` found no window to send it to.
 */
async function carry(key: string, parcel: Parcel, move: (p: Parcel) => Promise<MoveResult | null>): Promise<boolean | null> {
  const name = nameOf(st(), key);
  const terminals = parcelTerminals(parcel, key);
  useApp.setState({ movingAcross: key });
  setTravelling(terminals);
  let r: MoveResult | null;
  try {
    r = await move(parcel);
  } catch {
    r = { ok: false, reason: 'failed' };
  }
  useApp.setState({ movingAcross: null });
  setTravelling([]);
  if (!r) return null;
  if (r.ok) {
    // A pop-out is closed by main; in a project window the places and pins go now (the terminals went with the list).
    if (!st().popout) leave(key, parcel, terminals);
    return true;
  }
  if (r.reason !== 'canceled') st().showToast(r.reason === 'why' ? tm.refusal(r.why) : tm.failed(name), undefined, 'info');
  return false;
}

/**
 * A tab dragged out of this window and released: a Claude session's to the project window under the pointer that takes
 * it, else a pop-out there (over such a window main moves a plain tab itself).
 */
export async function tabOut(key: TabKey, size?: { width: number; height: number }): Promise<void> {
  if (!(await dropAtCursor(key))) await st().popOut(key, 'cursor', size);
}

/** The window Remove › Move to … sends a folder's things to: its name, or null (the folder opens in a window of its own). */
export function homeOf(folder: FolderInfo): string | null {
  const s = st();
  const labels = windowLabels(s.projectWindows);
  const others = s.projectWindows.map((w, i) => ({ root: w.realRoot ?? w.root, label: labels[i]! })).filter((_, i) => s.projectWindows[i]!.root !== s.project?.root);
  return homeWindowFor(folder.realPath, others)?.label ?? null;
}

/**
 * Remove › Move to …: everything that uses the folder goes to the open window whose own folder holds it, else to the
 * folder opened in a window of its own, with no question there (it was asked here); then the folder leaves this window.
 * Each workspace starting there goes with its activities (workspaces off: they stay, and start in the window's folder
 * once it leaves), then the sessions, terminals and file tabs left. The reason it didn't (for the sheet), null once done;
 * what moved before a failure has left.
 */
export async function moveFolderOut(path: string): Promise<string | null> {
  const s = st();
  if (s.movingAcross) return tm.refusal({ reason: 'pending' });
  const folder = s.folders.find((f) => f.path === path);
  if (!folder) return null;
  const use = useOf(s, folder);
  const ws = s.workspacesNow();
  const src = sourceOf(s);
  const parts: MovePart[] = [];
  const carried = new Set<string>();
  for (const id of ws?.on ? use.places : []) {
    const b = ws!.list.find((w) => w.id === id)?.parent === undefined ? placeParcel(ws!, id, src) : null;
    if (!b) continue;
    if ('why' in b) return tm.refusal(b.why);
    parts.push({ key: `place:${id}`, parcel: b.parcel });
    for (const k of [...parcelTerminals(b.parcel, `place:${id}`).map((x) => `t:${x}`), ...parcelFiles(b.parcel).map((x) => `f:${x}`)]) carried.add(k);
  }
  for (const id of [...use.sessions, ...use.terminals].filter((x) => !carried.has(`t:${x}`))) {
    const b = tabParcel(ws, id, src);
    if (!b) continue;
    if ('why' in b) return tm.refusal(b.why);
    if (!use.sessions.includes(id) && s.poppedOut.includes(`t:${id}` as TabKey)) return tm.refusal({ reason: 'popout' });
    const payload = payloadOf(s, `t:${id}` as TabKey);
    parts.push(use.sessions.includes(id) ? { key: `t:${id}`, parcel: b.parcel } : { key: `t:${id}`, ...(payload ? { payload } : {}) });
  }
  for (const p of use.tabs.filter((x) => !carried.has(`f:${x}`))) {
    if (src.dirty(p)) return tm.refusal({ reason: 'unsaved', file: src.fileName(p) });
    if (s.poppedOut.includes(`f:${p}` as TabKey)) return tm.refusal({ reason: 'popout' });
    const payload = payloadOf(s, `f:${p}` as TabKey);
    parts.push({ key: `f:${p}`, ...(payload ? { payload } : {}) });
  }
  const home = homeOf(folder);
  useApp.setState({ movingAcross: `folder:${path}` });
  setTravelling(parts.flatMap((p) => (p.parcel ? parcelTerminals(p.parcel, p.key) : p.key.startsWith('t:') ? [p.key.slice(2)] : [])));
  const r = await window.atelier.folders.moveOut({ path, parts }).catch(() => null) ?? { moved: [], result: { ok: false, reason: 'failed' } as MoveResult };
  useApp.setState({ movingAcross: null });
  setTravelling([]);
  for (const key of r.moved) {
    const p = parts.find((x) => x.key === key);
    if (p?.parcel) leave(key, p.parcel, parcelTerminals(p.parcel, key));
    else if (key.startsWith('t:')) leaveMoved(null, [], [key.slice(2)]);
    else if (key.startsWith('f:')) st().dropMovedTab(key as TabKey);
  }
  if (!r.result.ok) return r.result.reason === 'why' ? tm.refusal(r.result.why) : tm.failed(folder.name);
  const after = st().ws;
  if (after && !after.on && use.places.length) useApp.setState({ ws: inProjectFolder(after, use.places) });
  st().showToast(tm.movedOut(folder.name, home), undefined, 'info');
  return null;
}

/** popout.tearStart's longest title (the IPC schema's). */
const TITLE_MAX = 300;

/**
 * A workspace's or an activity's head dragged: main follows the pointer (no ghost: there is no pop-out for it), and a
 * project window under it that takes it shows its hint. `end`: the drag ended; released over such a window, it moves
 * there (main reads where the pointer is), and main stops following.
 */
export async function placeDrag(id: string, end?: boolean): Promise<void> {
  if (!end) {
    const p = st().ws?.list.find((x) => x.id === id);
    if (p) void window.atelier.popout.tearStart({ key: `place:${id}`, title: p.name.slice(0, TITLE_MAX), icon: 'view', size: { width: 600, height: 400 } }).catch(() => {});
    return;
  }
  const moving = dropAtCursor(`place:${id}`);
  void window.atelier.popout.tearEnd().catch(() => {});
  await moving;
}

function leave(key: string, parcel: Parcel, terminals: string[]): void {
  if (!key.startsWith('place:')) { leaveMoved(null, [], terminals); return; }
  const id = key.slice(6);
  leaveMoved((ws) => dropPlaces(ws, id, newWorkspaceId), parcel.places.map((w) => w.id), terminals);
}

/** Move to Window ›: a Claude session's tab or a place as a parcel, any other tab with its view and buffer. */
export async function moveToWindow(key: MoveKey, root: string): Promise<void> {
  if (key.startsWith('place:') || st().terminals.find((x) => x.id === key.slice(2))?.session) await send(key, root);
  else await moveTab(key as TabKey, root);
}

/**
 * A file or a table leaves this window once the other window took it, a terminal with the list main sends; in a
 * pop-out main closes the window instead. No: a toast says why.
 */
async function moveTab(key: TabKey, root: string): Promise<void> {
  const name = targets().find((w) => w.root === root)?.label ?? root;
  let r: MoveResult;
  try {
    r = await tabMove(st(), key, (req) => window.atelier.projectWindows.moveTab({ to: root, key, ...req }), (x) => !x.ok);
  } catch {
    r = { ok: false, reason: 'failed' };
  }
  if (r.ok) { if (!st().popout && (key.startsWith('f:') || key.startsWith('db:'))) st().dropMovedTab(key); return; }
  if (r.reason !== 'canceled') st().showToast(r.reason === 'refused' ? t.moveWin.refused(baseName(key.slice(2)), name) : t.moveWin.failed);
}

const lf = (s: string) => s.replace(/\r\n/g, '\n');

/**
 * A tab another window sends: open it here; this window shows that file already — its own comes forward, unless the
 * buffer coming has unsaved changes (two buffers of one file can't merge: refused, the sender keeps it).
 */
export function adoptDecision(s: Pick<AppState, 'popout' | 'project' | 'openFiles' | 'poppedOut'>, r: AdoptRequest): 'open' | 'own' | 'refuse' {
  if (s.popout || !s.project) return 'refuse';
  // A table tab this window has in a pop-out: that window comes forward, never a second tab here (it has no buffer to merge).
  if (r.key.startsWith('db:')) return s.poppedOut.includes(r.key as TabKey) ? 'own' : 'open';
  if (!r.key.startsWith('f:')) return 'open';
  const path = r.key.slice(2);
  if (!s.openFiles.some((f) => f.path === path) && !s.poppedOut.includes(r.key as TabKey)) return 'open';
  const h = r.handoff;
  const changed = !!h && (h.saved === null || lf(h.state.doc) !== lf(h.saved));
  return changed ? 'refuse' : 'own';
}

/** Takes (or refuses) what another window sends, and answers main: a tab, or a parcel (adoptParcel). */
export function adopt(r: AdoptRequest): void {
  if (r.parcel) { adoptParcel(r); return; }
  const s = st();
  const answer = (ok: boolean, reason?: 'open-there') => void window.atelier.projectWindows.adopted({ id: r.id, ok, ...(reason ? { reason } : {}) }).catch(() => {});
  // Past its deadline the sender gave up and kept the tab: a second buffer of that file must never open here.
  if (Date.now() > r.deadline) { answer(false); return; }
  const decision = adoptDecision(s, r);
  if (decision === 'refuse') { answer(false, s.popout || !s.project ? undefined : 'open-there'); return; }
  const key = r.key as TabKey;
  // A terminal comes with the list main sent just before: one this window doesn't list never lands (main puts it back).
  if (key.startsWith('t:') && !s.terminals.some((x) => x.id === key.slice(2))) { answer(false); return; }
  const target = r.at ? dockTargetAt(r.at) : null;
  if (decision === 'own') {
    if (s.poppedOut.includes(key)) void window.atelier.popout.focus(key).catch(() => {});
    else s.applyDock({ key }, target);
  } else s.applyDock({ key: r.key, ...(r.payload ? { payload: r.payload } : {}), ...(r.handoff ? { handoff: r.handoff } : {}) }, target);
  answer(true);
}

/**
 * Another window would move something here: the question, unless this window can't hold it (then answered at once:
 * its 21st workspace, or an activity past what the workspace in front holds).
 */
export function askMove(a: MoveAsk): void {
  const s = st();
  const limit = limitFor(s, a.what.kind);
  if (limit) { answerMove(a.id, limit); return; }
  useApp.setState({ moveAsks: [...s.moveAsks.filter((x) => x.id !== a.id), a], menu: null, paletteOpen: false });
}

function limitFor(s: AppState, kind: Parcel['kind']): MoveChoice | null {
  const ws = s.ws;
  if (kind === 'tab' || !ws) return null;
  if (kind === 'workspace') return workspacesOf(ws).length >= MAX_WORKSPACES ? 'limit-workspaces' : null;
  return activitiesOf(ws, workspaceOf(ws, ws.active)).length >= MAX_ACTIVITIES ? 'limit-activities' : null;
}

/** The question's answer: it leaves the queue here, main moves (or not). */
export function answerMove(id: number, choice: MoveChoice): void {
  useApp.setState((s) => ({ moveAsks: s.moveAsks.filter((x) => x.id !== id) }));
  void window.atelier.projectWindows.answerMove({ id, choice }).catch(() => {});
}

/** The question goes away unanswered (either window closed or reloaded). */
export function endAsk(id: number): void {
  useApp.setState((s) => ({ moveAsks: s.moveAsks.filter((x) => x.id !== id) }));
}

/**
 * A parcel another window sends: its terminals came with the list just before (one missing: no). A session's tab joins
 * the strip; places take new ids at the end of the sidebar (workspaces turned on first if they were off) and the first
 * comes forward. Then a toast says where it came from, with Move Back while main keeps the way back.
 */
function adoptParcel(r: AdoptRequest): void {
  const answer = (ok: boolean) => void window.atelier.projectWindows.adopted({ id: r.id, ok }).catch(() => {});
  const s = st();
  const parcel = r.parcel;
  if (!parcel || !r.from || Date.now() > r.deadline || s.popout || !s.project) { answer(false); return; }
  const ids = parcelTerminals(parcel, r.key);
  if (!ids.every((id) => s.terminals.some((x) => x.id === id))) { answer(false); return; }
  if (parcel.kind === 'tab') {
    arriveMoved(null, null, [], parcel.pins);
    st().applyDock({ key: r.key as TabKey }, r.at ? dockTargetAt(r.at) : null);
    answer(true);
    welcome(r, r.key, nameOf(st(), r.key));
    return;
  }
  // Turned on for it, and off again when it can't come after all (the window as it was).
  const off = !st().ws?.on;
  const refuse = () => { if (off && st().ws?.on) st().setWorkspacesOn(false); answer(false); };
  if (off) st().setWorkspacesOn(true);
  const live = st().workspacesNow();
  if (!live?.on) { refuse(); return; }
  const res = adoptPlaces(live, parcel, { sourcePrimary: r.from.root, into: null, newId: newWorkspaceId });
  if ('limit' in res) { refuse(); return; }
  arriveMoved(res.ws, res.shown, r.files ?? [], parcel.pins);
  answer(true);
  welcome(r, `place:${res.shown}`, parcelPlaces(parcel)[0]!.name);
}

/** "Moved “n8n” here from app · Move Back": Move Back only on a move main gave a way back for. */
function welcome(r: AdoptRequest, key: string, name: string): void {
  const from = r.from!;
  const back = r.back;
  const added = r.added ?? null;
  st().showToast(tm.arrived(name, from.name), back ? { label: tm.moveBack, run: () => void moveBack(key, from.root, back, added) } : undefined, 'info');
}

/** Everything goes back where it came from, with no question; the folder the move added goes if nothing uses it now. */
async function moveBack(key: string, to: string, back: string, added: string | null): Promise<void> {
  if (!(await send(key, to, back)) || added === null) return;
  const s = st();
  const folder = s.folders.find((f) => f.path === added);
  if (folder && !inUse(useOf(s, folder))) void window.atelier.folders.remove(added).catch(() => {});
}

/**
 * What moved to another window leaves this one. `drop` gives the workspaces without the places `ids` (null: a session's
 * tab, which goes with the terminal list): one of them in front, the place `drop` brings forward comes first, as a
 * close does. The files only they held close, but one with unsaved changes stays, in the place in front; the moved
 * terminals' pins and row places go.
 */
function leaveMoved(drop: ((ws: WorkspacesState) => WorkspacesState) | null, ids: readonly string[], terminals: readonly string[]): void {
  let s = useApp.getState();
  if (drop && s.ws?.on) {
    const first = drop(wsLive(s)!);
    if (first.active !== s.ws!.active && s.ws!.list.some((w) => w.id === first.active)) { s.switchWorkspace(first.active); s = useApp.getState(); }
    const live = wsLive(s);
    if (live) {
      const after = drop(live);
      const closing = closingKeys(live, after, [...ids]);
      const kept = closing.filter((k) => k.startsWith('f:') && isDirtyNow(k.slice(2), !!s.dirty[k.slice(2)]));
      showView(s, after);
      closeGone(closing.filter((k) => !kept.includes(k)));
      appendToStrip(kept.filter((k) => !useApp.getState().tabOrder.includes(k)));
    }
  }
  const st = useApp.getState();
  setPins(st.pins.filter((id) => !terminals.includes(id)));
  setRowOrder(terminals.reduce((o, id) => unplace(o, id), st.rowOrder));
  st.applyTerminals(st.terminals);
}

/**
 * What another window moved here arrives: its files open (their tabs in its places), its pins join; with places, the
 * workspaces become `next` (the place in front unchanged) and `shown` comes forward.
 */
function arriveMoved(next: WorkspacesState | null, shown: string | null, files: readonly { path: string; rel: string }[], pins: readonly string[]): void {
  const s = useApp.getState();
  const have = new Set(s.openFiles.map((f) => f.path));
  const add: OpenFile[] = files.filter((f) => !have.has(f.path)).map((f) => ({ path: f.path, rel: f.rel, line: null, nonce: Date.now() + Math.random(), mode: 'margin' }));
  if (add.length) useApp.setState({ openFiles: [...s.openFiles, ...add] });
  setPins([...s.pins, ...pins.filter((id) => !s.pins.includes(id))]);
  if (next) {
    showView(useApp.getState(), next);
    if (shown) useApp.getState().switchWorkspace(shown);
  }
  const st = useApp.getState();
  st.applyTerminals(st.terminals);
}
