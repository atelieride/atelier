// A move across project windows, as main decides it before anything moves: the parcel a page sends checked against a
// strict schema (names, colors, ids, keys, splits: what a page could only make up is refused), then the plan — the
// one folder the move adds to the target, whether the target is asked first, and the refusals. Pure: no Electron.
import { z } from 'zod';
import type { AddRefusal } from '@shared/folders';
import {
  PANES_MAX, PLACE_KEYS_MAX, PLACE_NAME_MAX, PLACES_MAX, parcelFiles, parcelPlaces, parcelTerminals,
  type MoveRefusal, type Parcel, type ParcelPlace
} from '@shared/move-parcel';
import { isInside, toCanonical, trimTrailingSep } from '@shared/paths';
import { PROJECT_COLOR_COUNT } from '@shared/project-color';
import { basename } from './cpath';
import { absPathSchema } from './path-schemas';
import type { Scope } from './window-scope';

const KEY_MAX = 4200;
/** A whole parcel's size as JSON: far past any real one. */
const PARCEL_MAX_BYTES = 1_000_000;
const TREE_MAX_BYTES = 8_000;

const jsonSize = (v: unknown): number => { try { return JSON.stringify(v ?? null).length; } catch { return Infinity; } };
const filePath = absPathSchema(1, KEY_MAX - 2);
const isTermKey = (k: string) => /^t:[A-Za-z0-9_.:-]{1,128}$/.test(k);
const isFileKey = (k: string) => k.startsWith('f:') && !k.includes('\0') && filePath.safeParse(k.slice(2)).success;

const keySchema = z.string().max(KEY_MAX).refine((k) => isTermKey(k) || isFileKey(k), 'key');
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const layoutSchema = z.object({
  v: z.literal(3),
  panes: z.array(z.object({ tabs: z.array(keySchema).max(PLACE_KEYS_MAX), front: keySchema.nullable() }).strict()).min(2).max(PANES_MAX),
  tree: z.unknown().refine((t) => jsonSize(t) <= TREE_MAX_BYTES, 'tree'),
  focus: z.number().int().min(0).max(PANES_MAX - 1)
}).strict();

const placeSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(PLACE_NAME_MAX),
  color: z.number().int().min(1).max(PROJECT_COLOR_COUNT),
  folder: absPathSchema(1, 4096).nullable(),
  order: z.array(keySchema).max(PLACE_KEYS_MAX),
  active: keySchema.nullable(),
  layout: layoutSchema.nullable(),
  open: z.boolean().optional(),
  parent: idSchema.optional()
}).strict().superRefine((w, ctx) => {
  const order = new Set(w.order);
  if (order.size !== w.order.length) ctx.addIssue({ code: 'custom', message: 'order' });
  if (w.active !== null && !order.has(w.active)) ctx.addIssue({ code: 'custom', message: 'active' });
  // A split names only tabs its place holds, each once, and a front among its pane's tabs.
  const named = w.layout?.panes.flatMap((p) => p.tabs) ?? [];
  if (named.some((k) => !order.has(k)) || new Set(named).size !== named.length) ctx.addIssue({ code: 'custom', message: 'layout' });
  if (w.layout?.panes.some((p) => p.front !== null && !p.tabs.includes(p.front))) ctx.addIssue({ code: 'custom', message: 'front' });
});

const membersSchema = z.record(z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/), idSchema).refine((m) => Object.keys(m).length <= PLACES_MAX * PLACE_KEYS_MAX, 'members');

/** A parcel as a page may send it (see shared/move-parcel.ts). */
export const parcelSchema: z.ZodType<Parcel> = z.object({
  kind: z.enum(['workspace', 'activity', 'tab']),
  places: z.array(placeSchema).max(PLACES_MAX + 1),
  members: membersSchema,
  parked: z.object({ list: z.array(placeSchema).max(PLACES_MAX), members: membersSchema, joined: z.array(keySchema).max(PLACE_KEYS_MAX * PLACES_MAX) }).strict().optional(),
  folder: absPathSchema(1, 4096).nullable(),
  pins: z.array(z.string().max(128)).max(PLACES_MAX * PLACE_KEYS_MAX)
}).strict().superRefine((p, ctx) => {
  const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (jsonSize(p) > PARCEL_MAX_BYTES) return bad('size');
  const [head, ...rest] = p.places;
  if (p.kind === 'tab') {
    if (p.places.length || Object.keys(p.members).length || p.parked) bad('tab');
    if (p.pins.length > 1) bad('pins');
    return;
  }
  if (!head) return bad('places');
  if (p.kind === 'activity' && (rest.length || p.parked || head.parent !== undefined || head.folder !== null)) return bad('activity');
  if (p.kind === 'workspace' && (head.parent !== undefined || rest.some((w) => w.parent !== head.id || w.folder !== null))) return bad('workspace');
  const all = parcelPlaces(p as Parcel);
  const ids = new Set(all.map((w) => w.id));
  if (ids.size !== all.length) return bad('ids');
  if (p.parked && p.parked.list.some((w) => w.parent !== head.id || w.folder !== null)) return bad('parked');
  const placeIds = new Set(p.places.map((w) => w.id));
  const parkedIds = new Set(p.parked?.list.map((w) => w.id) ?? []);
  if (Object.values(p.members).some((id) => !placeIds.has(id))) return bad('members');
  if (Object.values(p.parked?.members ?? {}).some((id) => !parkedIds.has(id))) return bad('parked members');
  // Every terminal a tab names is one the parcel carries; pins only of those.
  const carried = new Set(parcelTerminals(p as Parcel));
  const named = all.flatMap((w: ParcelPlace) => w.order).filter((k) => k.startsWith('t:')).map((k) => k.slice(2));
  if (named.some((id) => !carried.has(id))) return bad('terminals');
  if (p.pins.some((id) => !carried.has(id))) return bad('pins');
  if (p.parked && p.parked.joined.some((k) => !head.order.includes(k))) bad('joined');
});

/** A terminal of the source window, as the plan needs it. `repo`: the repository's working tree holding its cwd. */
export interface PlanTerminal { title: string; cwd: string; session: boolean; repo: string | null }

export interface PlanInput {
  parcel: Parcel;
  /** The request's key: `t:<id>` for a session's tab, `place:<id>` for a workspace or an activity. */
  key: string;
  source: { primary: string; scope: Scope };
  target: { primary: string; scope: Scope };
  /** One of the source window's terminals, null when it isn't one. */
  terminal(id: string): PlanTerminal | null;
  /** A file the source may read: in one of its folders, or granted to it. */
  readable(path: string): boolean;
  /** That tab lives in one of the source's pop-outs now. */
  popped(key: string): boolean;
  /** Why the target couldn't take the folder (its own check, on real paths), null when it can. */
  canAdd?(folder: string): AddRefusal | null;
}

/** What moves, and the folder it adds; or why not (no reason: it can't, nothing to tell). */
export type Plan = { ok: true; add: string | null; ask: boolean; terminals: string[]; files: string[] } | { ok: false; why?: MoveRefusal };

const cmp = (p: string) => trimTrailingSep(toCanonical(p));
const holds = (folder: string, p: string) => isInside(cmp(folder), cmp(p));
const nameOf = (p: string) => basename(cmp(p)) || p;

export function planMove(i: PlanInput): Plan {
  const p = i.parcel;
  const terminals = parcelTerminals(p, i.key);
  const files = parcelFiles(p);
  const terms = new Map<string, PlanTerminal>();
  for (const id of terminals) {
    const t = i.terminal(id);
    if (!t) return { ok: false };
    terms.set(id, t);
  }
  if (files.some((f) => !i.readable(f))) return { ok: false };
  if ([...terminals.map((id) => `t:${id}`), ...files.map((f) => `f:${f}`)].some((k) => i.popped(k))) return { ok: false, why: { reason: 'popout' } };
  const src = i.source;
  // A workspace or an activity: its workspace's folder. A session: that folder when it works there, else its
  // repository's working tree, else the folder it works in.
  const wsFolder = p.folder ?? src.primary;
  let folder = wsFolder;
  if (p.kind === 'tab') {
    const t = terms.get(i.key.slice(2));
    if (!i.key.startsWith('t:') || !t) return { ok: false };
    folder = holds(wsFolder, t.cwd) ? wsFolder : t.repo && src.scope.inside(src.primary, t.repo) !== null ? t.repo : t.cwd;
  }
  // Only a folder the source has: inside one of its folders.
  if (src.scope.inside(src.primary, folder) === null) return { ok: false };
  const tgt = i.target;
  const add = tgt.scope.inside(tgt.primary, folder) !== null ? null : folder;
  if (add !== null) {
    const why = holds(add, tgt.primary) ? 'holds-primary' : i.canAdd?.(add) ?? null;
    if (why === 'holds-primary') return { ok: false, why: { reason: 'holds-primary', folder: nameOf(add) } };
    if (why) return { ok: false };
  }
  // One folder at most: a Claude session working anywhere else in the source would land in a window without its folder.
  for (const t of terms.values()) {
    if (!t.session || tgt.scope.inside(tgt.primary, t.cwd) !== null || (add !== null && holds(add, t.cwd))) continue;
    return { ok: false, why: { reason: 'session-folder', session: t.title, folder: nameOf(src.scope.rootFor(src.primary, t.cwd)) } };
  }
  return { ok: true, add, ask: add !== null || p.kind !== 'tab', terminals, files };
}
