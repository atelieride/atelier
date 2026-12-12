// The parcel a page sends to move a Claude session, a workspace or an activity to another window, as main accepts it:
// a strict schema (ids, names, colors, keys only of terminals and files it carries, splits naming only its own tabs).
// What a page could only make up is refused before anything moves. Pure: zod and shared modules only (ipc-schemas.ts
// reaches it).
import { z } from 'zod';
import {
  PANES_MAX, PLACE_KEYS_MAX, PLACE_NAME_MAX, PLACES_MAX, parcelPlaces, parcelTerminals, type Parcel, type ParcelPlace
} from '@shared/move-parcel';
import { PROJECT_COLOR_COUNT } from '@shared/project-color';
import { absPathSchema } from './path-schemas';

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
  if (p.kind === 'workspace' && (head.parent !== undefined || head.folder !== p.folder || rest.some((w) => w.parent !== head.id || w.folder !== null))) return bad('workspace');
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
