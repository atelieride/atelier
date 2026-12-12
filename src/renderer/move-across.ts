// Moving a Claude session's tab, a workspace or an activity to another project's window, from both ends: the parcel
// this window sends (pending until the answer), the question another window asks here, what arrives (with Move Back)
// and what leaves. Loaded with the first such move or question: a window that never moves one pays nothing for it.
import { parcelPlaces, parcelTerminals, type MoveAsk, type MoveChoice, type Parcel } from '@shared/move-parcel';
import type { AdoptRequest, MoveResult } from '@shared/popout';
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
import { MAX_ACTIVITIES, MAX_WORKSPACES, activitiesOf, newWorkspaceId, workspaceOf, workspacesOf, type WorkspacesState } from './workspaces';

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

/**
 * Sends it (pending meanwhile: nothing else moves from here, its terminals keep their pins and places); once the other
 * window took it, it leaves this one. A refusal, or a failure, says why; Cancel there says nothing. True: it moved.
 */
async function send(key: string, to: string, back?: string): Promise<boolean> {
  const s = st();
  if (s.movingAcross) { s.showToast(tm.refusal({ reason: 'pending' }), undefined, 'info'); return false; }
  const built = build(s, key);
  if (!built) return false;
  if ('why' in built) { s.showToast(tm.refusal(built.why), undefined, 'info'); return false; }
  const name = nameOf(s, key);
  const terminals = parcelTerminals(built.parcel, key);
  useApp.setState({ movingAcross: key });
  setTravelling(terminals);
  let r: MoveResult;
  try {
    r = await window.atelier.projectWindows.moveTab({ to, key, parcel: built.parcel, ...(back ? { back } : {}) });
  } catch {
    r = { ok: false, reason: 'failed' };
  }
  useApp.setState({ movingAcross: null });
  setTravelling([]);
  if (r.ok) {
    // A pop-out is closed by main; in a project window the places and pins go now (the terminals went with the list).
    if (!st().popout) leave(key, built.parcel, terminals);
    return true;
  }
  if (r.reason !== 'canceled') st().showToast(r.reason === 'why' ? tm.refusal(r.why) : tm.failed(name), undefined, 'info');
  return false;
}

function leave(key: string, parcel: Parcel, terminals: string[]): void {
  if (!key.startsWith('place:')) { leaveMoved(null, [], terminals); return; }
  const id = key.slice(6);
  leaveMoved((ws) => dropPlaces(ws, id, newWorkspaceId), parcel.places.map((w) => w.id), terminals);
}

/** Move to Window › for a Claude session's tab or a place. */
export async function moveAcross(key: string, to: string): Promise<void> {
  await send(key, to);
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
export function adoptParcel(r: AdoptRequest): void {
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
  if (!st().ws?.on) st().setWorkspacesOn(true);
  const live = st().workspacesNow();
  if (!live?.on) { answer(false); return; }
  const res = adoptPlaces(live, parcel, { sourcePrimary: r.from.root, into: null, newId: newWorkspaceId });
  if ('limit' in res) { answer(false); return; }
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
