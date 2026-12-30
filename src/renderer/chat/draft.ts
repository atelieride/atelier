// What is written in the field of each session's chat and not sent yet: by terminal, the same for all the windows, and
// there again after a reload or a restart. Kept outside React, so that a key draws the field and nothing else.
import { MAX_PICTURES, type Picture } from '@shared/chat/pending';
import { LEAVES } from '../popout-move';
import { Each, useEach } from './each';
import { markOf, marksIn, nextNumber, type Paste } from './pastes';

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
  const words = (d: Draft) => (d.shell ? `!${d.text}` : d.text), its = words(b);
  const pastes = [...a.pastes];
  let text = '', at = 0;
  for (const { from, to, paste } of marksIn(its, b.pastes)) {
    // Its number is another one's here.
    const as = pastes.find((p) => p.text === paste.text && p.own === paste.own) ?? (pastes.some((p) => p.n === paste.n) ? { ...paste, n: nextNumber(words(a) + its, [...pastes, ...b.pastes]) } : paste);
    if (!pastes.includes(as)) pastes.push(as);
    text += its.slice(at, from) + markOf(as);
    at = to;
  }
  for (const p of b.pastes) if (p.open && !pastes.some((x) => x.open && x.text === p.text)) pastes.push(p);
  return { text: [words(a), text + its.slice(at)].filter(Boolean).join('\n'), shell: false, pastes, images: [...a.images, ...b.images] };
}

const KEY = 'atelier.chat.drafts';
/** Terminals come and go: this many drafts are saved, and of this many characters all together, the last ones written. */
const MOST = 200, ROOM = 1_000_000;
const SOON_MS = 500;

const same = (a: Draft, b: Draft): boolean => a.text === b.text && a.shell === b.shell && a.pastes === b.pastes && a.images === b.images;
const toSave = (d: Draft): Draft => ({ ...d, pastes: [...new Set([...marksIn(d.text, d.pastes).map((m) => m.paste), ...d.pastes.filter((p) => p.open && d.text.includes(p.text))])] });
/** But for how its pictures look, which takes the most room of all. */
const bare = (d: Draft): Draft => ({ ...d, images: d.images.map((i) => ({ ...i, thumb: null })) });

type Fields = Record<string, unknown>;
const list = (v: unknown): Fields[] => (Array.isArray(v) ? v.filter((x) => x !== null && typeof x === 'object') : []);
const str = (v: unknown): v is string => typeof v === 'string';

/** From what was saved, whatever it holds, the ones changed last at the end. Throws what isn't JSON. */
function parse(raw: string | null): Map<string, Draft> {
  const all = new Map<string, Draft>(), saved: unknown = JSON.parse(raw ?? 'null');
  for (const entry of Array.isArray(saved) ? saved : []) {
    const [id, d] = (Array.isArray(entry) ? entry : []) as [unknown, Fields | null | undefined];
    if (!str(id) || !d || !str(d.text)) continue;
    all.set(id, {
      text: d.text, shell: d.shell === true,
      pastes: list(d.pastes).flatMap(({ n, text, open, own }): Paste[] => (typeof n === 'number' && str(text) ? [{ n, text, ...(open === true ? { open } : {}), ...(own === true ? { own } : {}) }] : [])),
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
  private readonly due = new Map<string, Promise<unknown>>();

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null) { for (const [id, d] of this.read()) this.now.set(id, d); }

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

  /** Something is on its way into it. */
  expects(id: string, its: Promise<unknown>): void {
    const all: Promise<unknown> = Promise.allSettled([this.due.get(id), its]).then(() => { if (this.due.get(id) === all) this.due.delete(id); });
    this.due.set(id, all);
  }
  /** Until all of that is there, or can't be; null: nothing is on its way. */
  coming(id: string): Promise<unknown> | null { return this.due.get(id) ?? null; }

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
    let room = ROOM;
    const fits = (entry: [string, Draft]) => { const size = JSON.stringify(entry).length; if (size > room) return false; room -= size; return true; };
    const kept = [...all].reverse().flatMap(([id, d]) => { const its = [d, bare(d)].map((as): [string, Draft] => [id, as]).find(fits); return its ? [its] : []; }).slice(0, MOST).reverse();
    // One that has no room there holds in this window.
    try { this.storage?.setItem(KEY, JSON.stringify(kept)); } catch { return; }
    for (const id of this.mine) if (isEmpty(this.get(id)) || kept.some(([k]) => k === id)) this.mine.delete(id);
  }

  /** Another window wrote to the storage; null: all of it. */
  heard(key: string | null): void {
    if (key !== null && key !== KEY) return;
    const saved = this.read(), words = (d: Draft) => JSON.stringify(bare(d));
    for (const id of new Set([...this.now.ids(), ...saved.keys()])) {
      const is = saved.get(id) ?? EMPTY;
      if (!this.mine.has(id) && words(is) !== words(toSave(this.get(id)))) this.put(id, is);
    }
  }

  private put(id: string, d: Draft): void { this.now.set(id, isEmpty(d) && !d.shell && d.pastes.length === 0 ? undefined : d); }

  private read(): Map<string, Draft> {
    try { return parse(this.storage?.getItem(KEY) ?? null); } catch { return new Map(); }
  }
}

function windowStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
export const drafts = new Drafts(windowStorage());
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (e) => drafts.heard(e.key));
  for (const goes of ['pagehide', LEAVES]) window.addEventListener(goes, () => drafts.save());
}

export const useDraft = (id: string): Draft => useEach(drafts, id)!;
