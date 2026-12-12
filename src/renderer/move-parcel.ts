// A Claude session's tab, a workspace or an activity leaving for another project's window: the parcel this window
// builds (its places, their t: and f: tabs and split, its terminals, pins), or why it can't go; and one arriving here,
// adopted with new ids at the end of the sidebar. Pure: the store gives the live workspaces and does the rest.
import type { MoveRefusal, Parcel, ParcelLayout, ParcelPlace } from '@shared/move-parcel';
import type { TabKey } from './tabs-model';
import { isUntitled } from './untitled';
import { MAX_ACTIVITIES, MAX_WORKSPACES, activitiesOf, forget, memberOf, workspaceOf, workspacesOf, type Parked, type Workspace, type WorkspacesState } from './workspaces';

/** What the source window knows besides its workspaces. */
export interface ParcelSource {
  terminals: readonly { id: string; title: string; session: unknown }[];
  starting(id: string): boolean;
  /** The file has unsaved changes. */
  dirty(path: string): boolean;
  /** A file's name as its tab shows it (an untitled buffer's too). */
  fileName(path: string): string;
  pins: readonly string[];
}

export type Built = { parcel: Parcel } | { why: MoveRefusal };

/** The tabs that travel: terminals of the parcel and files on disk. Anything else (a revision, a table) stays behind. */
const travels = (k: string, terms: ReadonlySet<string>) => (k.startsWith('t:') ? terms.has(k.slice(2)) : k.startsWith('f:'));

/** A saved split with only the tabs that travel; one pane (null) when a pane would be left empty or it isn't v3. */
function layoutOf(raw: unknown, order: ReadonlySet<string>): ParcelLayout | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { v?: unknown; panes?: unknown; tree?: unknown; focus?: unknown };
  if (o.v !== 3 || !Array.isArray(o.panes) || o.panes.length < 2 || typeof o.focus !== 'number') return null;
  const panes: ParcelLayout['panes'] = [];
  for (const p of o.panes as { tabs?: unknown; front?: unknown }[]) {
    if (!Array.isArray(p?.tabs)) return null;
    const tabs = (p.tabs as unknown[]).filter((k): k is string => typeof k === 'string' && order.has(k));
    if (!tabs.length) return null;
    panes.push({ tabs, front: typeof p.front === 'string' && tabs.includes(p.front) ? p.front : null });
  }
  return { v: 3, panes, tree: o.tree ?? null, focus: Math.min(Math.max(0, Math.trunc(o.focus)), panes.length - 1) };
}

function placeOf(w: Workspace, terms: ReadonlySet<string>, parent?: string): ParcelPlace {
  const order = w.order.filter((k) => travels(k, terms));
  const kept = new Set<string>(order);
  return {
    id: w.id, name: w.name, color: w.color, folder: w.parent === undefined ? w.folder : null, order,
    active: w.active && kept.has(w.active) ? w.active : null, layout: layoutOf(w.layout, kept),
    ...(w.open !== undefined ? { open: w.open } : {}), ...(parent ? { parent } : {})
  };
}

/** Why the parcel's terminals or files can't go now: a session still starting, a file with unsaved changes. */
function refusal(places: ParcelPlace[], terms: readonly string[], o: ParcelSource): MoveRefusal | null {
  for (const id of terms) {
    if (!o.starting(id)) continue;
    return { reason: 'starting', session: o.terminals.find((x) => x.id === id)?.title ?? id };
  }
  for (const k of places.flatMap((w) => w.order)) {
    if (!k.startsWith('f:')) continue;
    const path = k.slice(2);
    if (isUntitled(path) || o.dirty(path)) return { reason: 'unsaved', file: o.fileName(path) };
  }
  return null;
}

/** A workspace with its activities (those kept aside too), or one activity; null when there is no such place. */
export function placeParcel(ws: WorkspacesState, placeId: string, o: ParcelSource): Built | null {
  const entry = ws.list.find((w) => w.id === placeId);
  if (!entry) return null;
  const head = entry.parent === undefined;
  const own = head ? [entry, ...activitiesOf(ws, entry.id)] : [entry];
  const ids = new Set(own.map((w) => w.id));
  const members: Record<string, string> = {};
  for (const t of o.terminals) { const at = memberOf(ws, t.id); if (ids.has(at)) members[t.id] = at; }
  const parked = head ? parkedOf(ws.parked, entry.id, o) : undefined;
  const terms = new Set([...Object.keys(members), ...Object.keys(parked?.members ?? {})]);
  const places = own.map((w) => placeOf(w, terms, head && w !== entry ? entry.id : undefined));
  const all = [...places, ...(parked?.list ?? [])];
  const why = refusal(all, [...terms], o);
  if (why) return { why };
  const folder = head ? entry.folder : ws.list.find((w) => w.id === entry.parent)?.folder ?? null;
  return {
    parcel: {
      kind: head ? 'workspace' : 'activity', places, members, folder,
      pins: o.pins.filter((id) => terms.has(id)), ...(parked && (parked.list.length || parked.joined.length) ? { parked } : {})
    }
  };
}

/** A workspace's activities kept aside: as they travel, with their live terminals. */
function parkedOf(p: Parked | undefined, wsId: string, o: ParcelSource): Parcel['parked'] {
  if (!p) return undefined;
  const list = p.list.filter((w) => w.parent === wsId);
  const ids = new Set(list.map((w) => w.id));
  const members: Record<string, string> = {};
  for (const t of o.terminals) { const at = p.members[t.id]; if (at && ids.has(at)) members[t.id] = at; }
  const terms = new Set(Object.keys(members));
  return { list: list.map((w) => placeOf(w, terms, wsId)), members, joined: (p.joined[wsId] ?? []).filter((k) => travels(k, terms) && (!k.startsWith('f:') || !isUntitled(k.slice(2)))) };
}

/** A Claude session's tab: the folder of its workspace (none while workspaces are off) and its pin. */
export function tabParcel(ws: WorkspacesState | null, id: string, o: ParcelSource): Built | null {
  const t = o.terminals.find((x) => x.id === id);
  if (!t) return null;
  if (o.starting(id)) return { why: { reason: 'starting', session: t.title } };
  const folder = ws?.on ? ws.list.find((w) => w.id === workspaceOf(ws, memberOf(ws, id)))?.folder ?? null : null;
  return { parcel: { kind: 'tab', places: [], members: {}, folder, pins: o.pins.includes(id) ? [id] : [] } };
}

/**
 * Places arriving: new ids, appended (a workspace at the end of the list, an activity at the end of its workspace —
 * `into`, else the one in front), its terminals theirs, activities kept aside kept aside. A workspace whose folder was
 * the source's own gets that folder by name. `shown`: the place to bring forward.
 */
export function adoptPlaces(ws: WorkspacesState, parcel: Parcel, o: { sourcePrimary: string; into: string | null; newId: () => string }): { ws: WorkspacesState; shown: string } | { limit: 'workspaces' | 'activities' } {
  const ids = new Map<string, string>();
  const id = (old: string) => { let n = ids.get(old); if (!n) { n = o.newId(); ids.set(old, n); } return n; };
  const copy = (p: ParcelPlace, extra: Partial<Workspace>): Workspace => {
    const { parent: _p, ...rest } = p;
    return { ...rest, id: id(p.id), order: p.order as TabKey[], active: p.active as TabKey | null, ...extra };
  };
  let list: Workspace[];
  if (parcel.kind === 'activity') {
    const wsId = o.into && ws.list.some((w) => w.id === o.into && w.parent === undefined) ? o.into : workspaceOf(ws, ws.active);
    if (activitiesOf(ws, wsId).length >= MAX_ACTIVITIES) return { limit: 'activities' };
    list = [copy(parcel.places[0]!, { parent: wsId, folder: null })];
  } else {
    if (workspacesOf(ws).length >= MAX_WORKSPACES) return { limit: 'workspaces' };
    const [head, ...acts] = parcel.places;
    list = [copy(head!, { folder: head!.folder ?? o.sourcePrimary }), ...acts.map((a) => copy(a, { parent: id(head!.id), folder: null }))];
  }
  // Its terminals came with the list before the parcel, and joined the place in front meanwhile: they leave it.
  const moved = new Set(Object.keys(parcel.members).concat(Object.keys(parcel.parked?.members ?? {})).map((t) => `t:${t}`));
  if (moved.size) ws = forgetKeys(ws, moved);
  const members = { ...ws.members };
  for (const [t, at] of Object.entries(parcel.members)) members[t] = id(at);
  let parked = ws.parked;
  if (parcel.parked) {
    const head = id(parcel.places[0]!.id);
    const pl = parcel.parked;
    const base: Parked = parked ?? { list: [], members: {}, joined: {} };
    parked = {
      ...base,
      list: [...base.list, ...pl.list.map((p) => copy(p, { parent: head, folder: null }))],
      members: { ...base.members, ...Object.fromEntries(Object.entries(pl.members).map(([t, at]) => [t, id(at)])) },
      joined: { ...base.joined, [head]: pl.joined as TabKey[] }
    };
  }
  return { ws: { ...ws, list: [...ws.list, ...list], members, ...(parked ? { parked } : {}) }, shown: list[0]!.id };
}

const forgetKeys = (ws: WorkspacesState, keys: ReadonlySet<string>) => forget(ws, (k) => keys.has(k));

/**
 * The source once the move is done: place `id` gone — a workspace with its activities, those kept aside and every
 * membership in them; an activity alone. One of them in front: the workspace before it comes forward (an activity's
 * own workspace). The last workspace leaves one empty "Workspace 1" with the project's folder, as New Workspace makes.
 */
export function dropPlaces(ws: WorkspacesState, id: string, newId: () => string): WorkspacesState {
  const entry = ws.list.find((w) => w.id === id);
  if (!entry) return ws;
  const head = entry.parent === undefined;
  const gone = new Set(head ? [id, ...activitiesOf(ws, id).map((w) => w.id)] : [id]);
  const parkedGone = new Set(head ? (ws.parked?.list ?? []).filter((w) => w.parent === id).map((w) => w.id) : []);
  let list = ws.list.filter((w) => !gone.has(w.id)).map((w) => {
    if (w.place === undefined || !gone.has(w.place)) return w;
    const { place: _p, ...rest } = w;
    return rest;
  });
  const members = Object.fromEntries(Object.entries(ws.members).filter(([, at]) => !gone.has(at)));
  let active = ws.active;
  if (gone.has(active)) {
    const wss = workspacesOf(ws);
    const i = wss.findIndex((w) => w.id === id);
    active = !head ? entry.parent! : (wss[i === 0 ? 1 : i - 1]?.id ?? '');
  }
  if (!workspacesOf({ list }).length) {
    active = newId();
    list = [{ id: active, name: 'Workspace 1', color: 1, folder: null, order: [], active: null, layout: null }];
  }
  const { parked: p, ...base } = ws;
  let parked: Parked | undefined = p;
  if (p && head) {
    const { [id]: _j, ...joined } = p.joined;
    const own = p.own ? (({ [id]: _o, ...rest }) => rest)(p.own) : undefined;
    parked = {
      list: p.list.filter((w) => !parkedGone.has(w.id)), members: Object.fromEntries(Object.entries(p.members).filter(([, at]) => !parkedGone.has(at))),
      joined, ...(own && Object.keys(own).length ? { own } : {})
    };
  }
  return { ...base, list, members, active, ...(parked && (parked.list.length || Object.keys(parked.joined).length) ? { parked } : {}) };
}
