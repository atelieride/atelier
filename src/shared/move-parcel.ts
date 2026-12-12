// Moving a Claude session, a workspace or an activity to another project's window: what travels (the parcel the
// source page builds, main checks and the target page adopts with new ids), why a move can be refused, and the target's
// question. Types and pure helpers only: the renderer imports this module (main keeps the zod schema).
import type { AddRefusal } from './folders';

/** A workspace's name and its activities' (the sidebar's limit). */
export const PLACE_NAME_MAX = 60;
/** Workspaces one window holds, and activities one workspace holds. */
export const PLACES_MAX = 20;
/** Tabs one place may carry (far more than a strip shows). */
export const PLACE_KEYS_MAX = 400;
/** Panes a split may have. */
export const PANES_MAX = 4;

/** A place's split as it travels: the split's own saved shape (v3), its tree checked again by the target. */
export interface ParcelLayout { v: 3; panes: { tabs: string[]; front: string | null }[]; tree: unknown; focus: number }

/** A workspace or an activity as it travels. Its order and split hold only `t:` and `f:` keys. */
export interface ParcelPlace {
  id: string;
  name: string;
  color: number;
  /** A workspace's folder (null: the source's own folder); always null on an activity. */
  folder: string | null;
  order: string[];
  active: string | null;
  layout: ParcelLayout | null;
  open?: boolean;
  /** An activity: its workspace's id in the parcel (absent for an activity moving alone). */
  parent?: string;
}

/** Activities kept aside while activities are off: they travel kept aside with their workspace. */
export interface ParcelParked {
  list: ParcelPlace[];
  /** Terminal id → the parked activity it was in. */
  members: Record<string, string>;
  /** The keys parking added to the workspace's own tabs. */
  joined: string[];
}

export interface Parcel {
  /** A workspace with its activities, one activity, or one Claude session's tab. */
  kind: 'workspace' | 'activity' | 'tab';
  /** A workspace first, then its activities; one activity alone; none for a tab. */
  places: ParcelPlace[];
  /** Terminal id → the place it belongs to (none for a tab: its key names it). */
  members: Record<string, string>;
  parked?: ParcelParked;
  /** The folder of the workspace these come from (null: the source's own folder). */
  folder: string | null;
  /** Terminals of the parcel pinned in the source. */
  pins: string[];
}

/** Why a move doesn't happen: shown in the source window, nothing moved. */
export type MoveRefusal =
  | { reason: 'session-folder'; session: string; folder: string }
  | { reason: 'starting'; session: string }
  | { reason: 'unsaved'; file: string }
  | { reason: 'popout' }
  | { reason: 'limit'; what: 'workspaces' | 'activities' }
  | { reason: 'holds-primary'; folder: string }
  /** The folder the move adds holds one of the target's extra folders: adding it would take that one in. */
  | { reason: 'absorbs'; folder: string; inner: string }
  /** The target can't take the folder the move adds (add's own refusal). */
  | { reason: 'add'; refusal: AddRefusal; folder: string }
  | { reason: 'pending' };

/** What the target's question says moves. */
export interface ParcelSummary { kind: Parcel['kind']; name: string; sessions: number; terminals: number; files: number; split: boolean }

/** The target window's question (main sends it; nothing moved yet, no time limit). */
export interface MoveAsk {
  id: number;
  /** The window it comes from: its folder and name. */
  from: { root: string; name: string };
  what: ParcelSummary;
  /** The folder the move adds to this window, null when it has it already. */
  add: { name: string; path: string } | null;
}

/** The target's answer. `limit`: it can't hold what comes (the question never shows). */
export type MoveChoice = 'move' | 'cancel' | 'limit-workspaces' | 'limit-activities';

/** A parcel's terminals: every place's members, those kept aside included. */
export function parcelTerminals(p: Parcel, key?: string): string[] {
  const ids = [...Object.keys(p.members), ...Object.keys(p.parked?.members ?? {})];
  if (p.kind === 'tab' && key?.startsWith('t:')) ids.push(key.slice(2));
  return [...new Set(ids)];
}

/** A parcel's files (their paths), once each. */
export function parcelFiles(p: Parcel): string[] {
  const keys = [...p.places, ...(p.parked?.list ?? [])].flatMap((w) => w.order);
  return [...new Set(keys.filter((k) => k.startsWith('f:')).map((k) => k.slice(2)))];
}

/** The places of a parcel by id, those kept aside included. */
export function parcelPlaces(p: Parcel): ParcelPlace[] {
  return [...p.places, ...(p.parked?.list ?? [])];
}
