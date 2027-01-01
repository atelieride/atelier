// What is written in the field of each session's chat and not sent yet: by terminal, the same for all the windows, and
// there again after a reload or a restart. Kept outside React, so that a key draws the field and nothing else.
import { useCallback, useSyncExternalStore } from 'react';
import { MAX_PICTURES, type Pending, type Picture } from '@shared/chat/pending';
import { LEAVES } from '../popout-move';
import { Each, useEach } from './each';
import { carried, savedPastes, standingIn, whole, type Paste } from './pastes';

/** `shell`: a line for the shell. `pastes`: what was pasted in it, also what an undo can still bring back. */
export interface Draft { text: string; shell: boolean; pastes: readonly Paste[]; images: readonly Picture[] }
export const EMPTY: Draft = { text: '', shell: false, pastes: [], images: [] };
/** There is nothing to send. */
export const isEmpty = (d: Draft): boolean => d.text === '' && d.images.length === 0;

/** The same words and the same pictures, whatever is drawn of those by now. */
export const alike = (a: Draft, b: Draft): boolean =>
  a === b || (a.text === b.text && a.shell === b.shell && a.pastes === b.pastes && a.images.length === b.images.length && a.images.every((i, n) => i.path === b.images[n]!.path));

/** Both in one, each on lines of its own. */
export function joined(a: Draft, b: Draft): Draft {
  if (isEmpty(a)) return b;
  if (isEmpty(b)) return a;
  const words = (d: Draft) => (d.shell ? `!${d.text}` : d.text), { put, pastes } = carried({ text: words(b), pastes: b.pastes }, words(a), a.pastes);
  return { text: [words(a), put].filter(Boolean).join('\n'), shell: false, pastes, images: [...a.images, ...b.images] };
}

/** What was written and never went in, to be copied: what waited, then what the field has, every paste whole. */
export const unsent = (pending: readonly Pick<Pending, 'text' | 'as'>[], d: Draft): string =>
  [...pending, { text: whole(d.text, d.pastes).text, as: d.shell ? 'shell' : 'words' }].flatMap(({ text, as }) => (text?.trim() ? [as === 'shell' ? `!${text}` : text] : [])).join('\n\n');

const KEY = 'atelier.chat.drafts';
/** Terminals come and go: this many drafts are saved, and of about this many characters all together, the last ones written. */
const MOST = 200, ROOM = 1_000_000;
const SOON_MS = 500;

const same = (a: Draft, b: Draft): boolean => a.text === b.text && a.shell === b.shell && a.pastes === b.pastes && a.images === b.images;
const toSave = (d: Draft): Draft => ({ ...d, pastes: standingIn(d.text, d.pastes) });
/** But for how its pictures look, which takes the most room of all. */
export const bare = <T extends Pick<Draft, 'images'>>(d: T): T => ({ ...d, images: d.images.map((i) => ({ ...i, thumb: null })) });

const sum = <T>(all: readonly T[], of: (x: T) => number): number => all.reduce((n, x) => n + of(x), 0);
/** About as many characters as a draft takes there: its words, with a few for what is around them, and how its pictures look. */
const wordsOf = ({ text, pastes, images }: Draft): number => 100 + text.length + sum(pastes, (p) => 50 + p.text.length) + sum(images, (i) => 50 + i.path.length + i.name.length);
const looksOf = ({ images }: Draft): number => sum(images, (i) => i.thumb?.length ?? 0);

/**
 * What is saved of them, in their order: the words of the last ones first, then how their pictures look, all of one's or
 * none. Null for one that has no room, so that no window takes it for sent.
 */
function fitting(all: Map<string, Draft | null>): [id: string, d: Draft | null][] {
  let room = ROOM, saved = 0;
  const takes = (size: number): boolean => { if (size > room) return false; room -= size; return true; };
  return [...all].reverse()
    .map(([id, d]) => [id, d && saved < MOST && takes(wordsOf(d)) ? (saved++, d) : null] as const)
    .map(([id, d]): [string, Draft | null] => [id, d && (takes(looksOf(d)) ? d : bare(d))])
    .slice(0, 2 * MOST).reverse();
}

type Fields = Record<string, unknown>;
const list = (v: unknown): Fields[] => (Array.isArray(v) ? v.filter((x) => x !== null && typeof x === 'object') : []);
const str = (v: unknown): v is string => typeof v === 'string';

/** From what was saved, whatever it holds, the ones changed last at the end; null for one that had no room. Throws what isn't JSON. */
function parse(raw: string | null): Map<string, Draft | null> {
  const all = new Map<string, Draft | null>(), saved: unknown = JSON.parse(raw ?? 'null');
  for (const entry of Array.isArray(saved) ? saved : []) {
    const [id, d] = (Array.isArray(entry) ? entry : []) as [unknown, Fields | null | undefined];
    if (str(id) && d === null) all.set(id, null);
    if (!str(id) || !d || !str(d.text)) continue;
    all.set(id, {
      text: d.text, shell: d.shell === true, pastes: savedPastes(d.pastes),
      images: list(d.images).flatMap(({ path, name, thumb }) => (str(path) && str(name) ? [{ path, name, thumb: str(thumb) ? thumb : null }] : [])).slice(0, MAX_PICTURES)
    });
  }
  return all;
}

export class Drafts {
  private readonly now = new Each<Draft>();
  /** Changed here, and not saved yet: the one changed last at the end. */
  private readonly mine = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly due = new Map<string, Promise<boolean>>();
  /** How many things were ever on their way into one. */
  given = 0;
  /** The how manyth of them is being put there right now; null: whatever changes is written there. */
  lands: number | null = null;
  /** The message that is leaving one right now. */
  goes: Draft | null = null;

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null) { for (const [id, d] of this.read()) if (d) this.now.set(id, d); }

  readonly get = (id: string): Draft => this.now.get(id) ?? EMPTY;
  all(): Draft[] { return this.now.ids().map(this.get); }
  on(id: string, cb: () => void): () => void { return this.now.on(id, cb); }

  set(id: string, to: Partial<Draft>): void {
    const was = this.get(id), next = { ...was, ...to };
    if (same(was, next)) return;
    this.put(id, next);
    this.mine.delete(id);
    this.mine.add(id);
    this.timer ??= setTimeout(() => this.save(), SOON_MS);
  }

  /** A message leaves it, and that is what stays there. */
  leaves(id: string, its: Draft, stays: Draft): void {
    this.goes = its;
    try { this.set(id, stays); } finally { this.goes = null; }
  }

  /** Something is on its way into it. `put`: puts it there once it has come, and tells whether all of it has. */
  expects<T>(id: string, its: Promise<T>, put: (its: T) => boolean): void {
    const n = ++this.given;
    const there = its.then((come) => { this.lands = n; try { return put(come); } finally { this.lands = null; } }).catch(() => false);
    const all: Promise<boolean> = Promise.all([this.due.get(id) ?? true, there]).then((are) => { if (this.due.get(id) === all) this.due.delete(id); return are.every(Boolean); });
    this.due.set(id, all);
  }
  /** Until all of that is there, or can't be: whether it is. Null: nothing is on its way. */
  coming(id: string): Promise<boolean> | null { return this.due.get(id) ?? null; }

  /** A session resumed in another terminal has there what was being written to it. */
  move(from: string, to: string): void {
    if (!isEmpty(this.get(to))) return;
    this.set(to, this.get(from));
    this.set(from, EMPTY);
  }

  /** Each change is made to what is saved now: another window may have written its own there. */
  save(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.mine.size === 0) return;
    const all = this.read();
    for (const id of this.mine) {
      const d = this.get(id);
      all.delete(id);
      if (!isEmpty(d)) all.set(id, toSave(d));
    }
    // One that had no room holds in the windows it is in: there may be some by now.
    for (const [id, d] of all) if (d === null && !isEmpty(this.get(id))) all.set(id, toSave(this.get(id)));
    const saved = fitting(all), told = new Set(saved.map(([id]) => id));
    try { this.storage?.setItem(KEY, JSON.stringify(saved)); } catch { return; }
    for (const id of this.mine) if (isEmpty(this.get(id)) || told.has(id)) this.mine.delete(id);
  }

  /** Another window wrote to the storage; null: all of it. */
  heard(key: string | null): void {
    if (key !== null && key !== KEY) return;
    const saved = this.read(), words = (d: Draft) => JSON.stringify(bare(d));
    for (const id of new Set([...this.now.ids(), ...saved.keys()])) {
      const is = saved.has(id) ? saved.get(id) : EMPTY;
      if (is && !this.mine.has(id) && words(is) !== words(toSave(this.get(id)))) this.put(id, is);
    }
  }

  private put(id: string, d: Draft): void { this.now.set(id, isEmpty(d) && !d.shell && d.pastes.length === 0 ? undefined : d); }

  private read(): Map<string, Draft | null> {
    try { return parse(this.storage?.getItem(KEY) ?? null); } catch { return new Map(); }
  }
}

export function windowStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
export const drafts = new Drafts(windowStorage());
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => drafts.heard(e.key));
  for (const goes of ['pagehide', LEAVES]) window.addEventListener(goes, () => drafts.save());
}

export const useDraft = (id: string): Draft => useEach(drafts, id)!;
/** Whether no word is in it; whoever asks isn't drawn at each key. */
export const useNoWords = (id: string): boolean => useSyncExternalStore(useCallback((cb) => drafts.on(id, cb), [id]), () => { const d = drafts.get(id); return d.text === '' && !d.shell; });
