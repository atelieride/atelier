// What a session's conversation names, as a window lists it: asked of main while somebody looks, each file found once, those
// written in many ways as one row. Nothing in it moves by itself: what is new waits until the person asks for it, or comes
// back. Outside React: the tab draws its number, the view its rows.
import type { ChatApi } from '@shared/api';
import { SECTIONS, idOf, pageOf, titled, type Mention, type Mentioned, type Section, type Written } from '@shared/chat/mentions';
import type { ChatEvent } from '@shared/chat/types';
import { toCanonical } from '@shared/paths';
import { Names, type Found } from './resolve';

/** Something the conversation names. `path` or `url`: what it opens, as it was named last. */
export interface Row {
  id: string;
  in: Section;
  name: string;
  /** Its folder, or its site. */
  under: string;
  path?: string;
  url?: string;
  line: number | null;
  /** A file from elsewhere: nobody looked whether it is there. */
  away: boolean;
  /** A file that isn't there any more. */
  gone: boolean;
  /** This computer serves it. */
  here: boolean;
  count: number;
  /** The last ones, the last first. */
  mentions: readonly Mention[];
}

/** `steps`: files Claude worked with and nobody named. `waiting`: so many more are new. `count`: all but those of the steps; 0 until it is known. */
export interface Listed {
  state: 'reading' | 'ready' | 'none' | 'unreadable';
  rows: readonly Row[];
  steps: readonly Row[];
  waiting: number;
  count: number;
  /** There are older ones that aren't listed. */
  more: boolean;
}

export interface ListDeps {
  api: Pick<ChatApi, 'mentioned' | 'mentionedClose'>;
  on(cb: (e: ChatEvent) => void): () => void;
  /** The project's file by that name; null: there is none. */
  resolve(path: string): Promise<Found | null>;
  /** Whether it says by itself that it is out of the window's folders: nobody looks for that one. */
  away(path: string): boolean;
  /** A path as the window tells it. */
  here(path: string): string;
  /** The task its session was started from. */
  task(): { url: string; title: string } | null;
}

/** Nothing is shown of a conversation that is read for the first time before this: most are read by then. So with what comes to an empty list, whose files are still looked for. */
const SHOWN_MS = 300;
/** Files found one after the other are shown together. */
const DRAW_MS = 30;
/** No conversation there: asked again after this. */
const AGAIN_MS = 2000;
/** After the project changed the last ones that weren't there are looked for, this often at most. */
const LOOK_MS = 3000, MOST_LOOKED = 100;
const MOST_MENTIONS = 50;

const NOTHING: Listed = { state: 'reading', rows: [], steps: [], waiting: 0, count: 0, more: false };

/** A row in the making. */
interface Made { row: Omit<Row, 'line' | 'count' | 'mentions'>; mentions: Mention[]; count: number; step?: number; last: number; named: boolean }

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export class Mentions {
  private now: Listed = NOTHING;
  private readonly cbs = new Set<() => void>();
  private readonly looks = { count: 0, list: 0 };
  /** One for each time somebody began to look. */
  private turn = 0;
  private off: () => void = () => {};
  private asking = false;
  private news = false;
  private key: string | null = null;
  private next: string | undefined;
  private written = new Map<string, Written>();
  /** All of it as it is told anew, until that is complete: what is listed stays meanwhile. */
  private coming: Map<string, Written> | null = null;
  private state: 'reading' | 'ready' | 'none' | 'unreadable' = 'reading';
  private done = false;
  private more = false;
  private names: Names;
  /** When it began to be read; and whether all of it was, once. */
  private since = 0;
  private settled = false;
  /** Since when the first ones come to a list that had none: until their files are found none of them is new. */
  private filling: number | null = null;
  /** The rows as they came on screen. */
  private order: string[] = [];
  private stepOrder: string[] = [];
  /** How each is written. */
  private paths = new Map<string, string[]>();
  private readonly timers = new Map<'draw' | 'again' | 'look' | 'show', ReturnType<typeof setTimeout>>();

  constructor(readonly terminalId: string, private readonly d: ListDeps) { this.names = this.fresh(); }

  readonly get = (): Listed => this.now;
  readonly subscribe = (cb: () => void): (() => void) => { this.cbs.add(cb); return () => { this.cbs.delete(cb); }; };

  /** Somebody looks at its number, or at the list: until they leave, it is kept as it is. A list that comes on screen is in order. */
  look(at: 'count' | 'list'): () => void {
    const first = this.looks.count + this.looks.list === 0;
    this.looks[at]++;
    if (first) this.begin();
    if (at === 'list' && this.looks.list === 1) this.arrange();
    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.looks[at]--;
      if (this.looks.count + this.looks.list === 0) this.end();
    };
  }

  /** In order again, with all that is new. The files that were there are looked at again. */
  arrange(): void {
    this.names.look([...this.paths.values()].flat());
    this.draw(true);
  }

  /** The project has changed: a file that wasn't there may be. */
  changed(): void {
    if (this.looks.count + this.looks.list > 0) this.after('look', LOOK_MS, () => this.names.look(this.missing().slice(0, MOST_LOOKED)));
  }

  /** It may not be there any more. */
  check(row: Pick<Row, 'id'>): void { this.names.look(this.paths.get(row.id) ?? []); }

  private fresh(): Names { return new Names((path) => this.d.resolve(path), () => { if (this.names.quiet) this.draw(); else this.after('draw', DRAW_MS, () => this.draw()); }); }

  private after(what: 'draw' | 'again' | 'look' | 'show', ms: number, run: () => void): void {
    if (!this.timers.has(what)) this.timers.set(what, setTimeout(() => { this.timers.delete(what); run(); }, ms));
  }

  private begin(): void {
    this.turn++;
    this.asking = this.news = false;
    if (!this.settled) this.since = Date.now();
    this.off = this.d.on((e) => { if (e.e === 'mentioned' && e.terminalId === this.terminalId) void this.ask(); });
    void this.ask();
  }

  private end(): void {
    this.turn++;
    this.off();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.d.api.mentionedClose(this.terminalId);
  }

  private async ask(): Promise<void> {
    if (this.asking) { this.news = true; return; }
    this.asking = true;
    const mine = this.turn;
    for (let more = true; more;) {
      this.news = false;
      const a = await this.d.api.mentioned(this.terminalId, this.next).catch(() => null);
      if (mine !== this.turn) return;
      this.take(a);
      more = this.news || (a !== null && !a.done);
    }
    this.asking = false;
  }

  private take(a: Mentioned | null): void {
    if (!a) {
      this.another(null);
      this.state = 'none';
      this.after('again', AGAIN_MS, () => void this.ask());
      this.draw();
      return;
    }
    if (a.key !== this.key) this.another(a.key);
    this.next = a.next;
    this.state = a.unreadable ? 'unreadable' : 'ready';
    if (!a.unreadable) {
      if (a.all) { this.coming = new Map(); if (!this.settled) this.written = this.coming; }
      const its = this.coming ?? this.written;
      for (const w of a.rows) if (w.count > 0 || w.step !== undefined || w.made) its.set(w.id, w); else its.delete(w.id);
      if (a.done && this.coming) { this.written = this.coming; this.coming = null; }
      this.more = a.more === true;
    }
    this.done = a.done;
    this.draw();
  }

  /** Nothing of the one before is this one's. */
  private another(key: string | null): void {
    this.key = key;
    this.next = undefined;
    this.written = new Map();
    this.coming = null;
    this.order = [];
    this.stepOrder = [];
    this.paths.clear();
    this.names = this.fresh();
    this.settled = this.more = false;
    this.filling = null;
    this.since = Date.now();
  }

  /** Files that aren't there, those named last first. */
  private missing(): string[] { return this.byLast().filter((p) => { const k = this.names.get(p); return k !== undefined && (!k.at || k.gone); }); }

  /** The names to look for, those named last first, then those of the steps. */
  private byLast(): string[] {
    const files = [...this.written.values()].flatMap((w) => (w.target.t === 'file' && !this.d.away(w.target.path) ? [{ path: w.target.path, n: w.mentions[0]?.n ?? -1, step: w.step ?? -1 }] : []));
    return files.sort((a, b) => b.n - a.n || b.step - a.step).map((f) => f.path);
  }

  /** The rows there are, whatever is shown of them. */
  private make(): Map<string, Made> {
    const all = new Map<string, Made>(), { away, here } = this.d;
    this.paths = new Map();
    const put = (w: Pick<Written, 'mentions' | 'count' | 'step' | 'made'>, row: Made['row'], path?: string) => {
      const had = all.get(row.id), last = Math.max(w.mentions[0]?.n ?? 0, w.made?.n ?? 0);
      if (path !== undefined) this.paths.set(row.id, [...this.paths.get(row.id) ?? [], path]);
      if (!had) { all.set(row.id, { row, mentions: w.mentions, count: w.count, last, named: w.count > 0 || !!w.made, ...(w.step === undefined ? {} : { step: w.step }) }); return; }
      had.mentions = [...had.mentions, ...w.mentions].sort((a, b) => b.n - a.n).slice(0, MOST_MENTIONS);
      had.count += w.count;
      had.last = Math.max(had.last, last);
      had.named ||= w.count > 0;
      if (w.step !== undefined) had.step = Math.max(had.step ?? 0, w.step);
    };
    const fileRow = (path: string, is: { away?: boolean; gone?: boolean } = {}): Made['row'] => {
      const told = toCanonical(here(path)).replace(/^\.\//, ''), name = nameOf(told);
      return { id: `file:${toCanonical(path)}`, in: 'files', name, under: told.slice(0, -name.length).replace(/(.)\/$/, '$1'), path, away: is.away === true, gone: is.gone === true, here: false };
    };
    const alone: Written[] = [], ofSteps: { id: string; row: Made['row'] }[] = [];
    for (const w of this.written.values()) {
      if (w.target.t === 'page') { const row = this.pageRow(w); if (row) put(w, row); continue; }
      const { path, sure } = w.target;
      let row: Made['row'] | null = null;
      if (away(path)) row = fileRow(path, { away: true });
      else {
        const known = this.names.get(path);
        if (!known) continue;
        row = known.at ? fileRow(known.at.path, { gone: known.gone }) : sure ? fileRow(path, { gone: true }) : null;
      }
      if (!row) { alone.push(w); continue; }
      if (w.step !== undefined) ofSteps.push({ id: row.id, row });
      // A name that leads nowhere, of a file a step had elsewhere, is that one's.
      if (row.gone && w.step === undefined && !row.path!.startsWith('/')) { alone.push(w); continue; }
      put(w, row, row.away ? undefined : path);
    }
    for (const w of alone) {
      const { path, sure } = w.target as Extract<Written['target'], { t: 'file' }>, end = `/${toCanonical(path).replace(/^\.\//, '')}`;
      const its = [...new Map(ofSteps.filter((s) => s.id.endsWith(end)).map((s) => [s.id, s.row])).values()];
      if (its.length === 1) put(w, its[0]!, path); else if (sure) put(w, fileRow(path, { gone: true }), path);
    }
    const task = this.d.task(), id = task && idOf({ t: 'page', url: task.url });
    if (task && id) {
      const had = all.get(id), site = pageOf(task.url)!.host;
      all.delete(id);
      all.set(id, { mentions: [], count: 0, last: 0, ...had, named: true, row: { id, in: 'tasks', name: task.title, under: site, url: had?.row.url ?? task.url, away: false, gone: false, here: false } });
    }
    return all;
  }

  private pageRow(w: Written): Made['row'] | null {
    if (w.target.t !== 'page') return null;
    const url = w.mentions[0]?.url ?? w.target.url, page = pageOf(url);
    if (!page) return null;
    const label = w.made?.title ?? w.mentions.find((m) => m.label !== null)?.label ?? null;
    return { id: w.id, in: page.in, ...titled(page, label), url, away: false, gone: false, here: page.here };
  }

  /** What is shown, as it is now. `anew`: in order again. */
  private draw(anew = false): void {
    this.names.want(this.byLast());
    const { state } = this, made = this.make(), by = (of: (m: Made) => number) => (a: Made, b: Made) => of(b) - of(a) || a.row.id.localeCompare(b.row.id);
    const found = state === 'ready' && this.done && this.names.quiet;
    // The last of what is found as it is first read isn't new either.
    anew ||= !this.settled;
    if (found) this.settled = true;
    const named = [...made.values()].filter((m) => m.named), steps = [...made.values()].filter((m) => !m.named);
    const reading = !this.settled && state !== 'none';
    const none = !this.order.some((id) => made.get(id)?.named), filling = this.filling !== null;
    this.filling = found || reading ? null : this.filling ?? (none ? Date.now() : null);
    const since = reading && state !== 'unreadable' ? this.since : this.filling, wait = since === null ? 0 : since + SHOWN_MS - Date.now();
    if (wait > 0) this.after('show', wait, () => this.draw());
    // Nothing to move: what there is comes at once.
    if (anew || none || filling) {
      this.order = named.sort(by((m) => m.last)).map((m) => m.row.id);
      if (anew) this.stepOrder = steps.sort(by((m) => m.step ?? 0)).map((m) => m.row.id);
    } else this.order = this.order.filter((id) => made.get(id)?.named);
    const listed = new Set(this.order), had = new Set(this.stepOrder);
    // One that is named now stays where it is until the list is in order again.
    this.stepOrder = [...this.stepOrder.filter((id) => made.has(id) && !listed.has(id)), ...steps.sort(by((m) => m.step ?? 0)).map((m) => m.row.id).filter((id) => !had.has(id))];
    const shown = wait <= 0, rows = shown ? this.order.map((id) => rowOf(made.get(id)!)) : [];
    const now: Listed = {
      state: reading && state !== 'unreadable' ? 'reading' : state,
      rows: same(this.now.rows, rows.sort((a, b) => SECTIONS.indexOf(a.in) - SECTIONS.indexOf(b.in))),
      steps: same(this.now.steps, shown || !reading ? this.stepOrder.map((id) => rowOf({ ...made.get(id)!, mentions: [], count: 0 })) : []),
      waiting: named.length - this.order.length, count: this.settled && shown ? named.length : 0, more: this.more
    };
    const keys = Object.keys(now) as (keyof Listed)[];
    if (keys.every((k) => now[k] === this.now[k])) return;
    this.now = now;
    for (const cb of [...this.cbs]) cb();
  }
}

const rowOf = ({ row, mentions, count }: Made): Row => ({ ...row, line: row.path === undefined ? null : mentions[0]?.line ?? null, count, mentions });

/** The rows of before, as far as they say the same: whoever draws one has nothing to do then. */
function same(was: readonly Row[], now: Row[]): readonly Row[] {
  const before = new Map(was.map((r) => [r.id, r]));
  const rows = now.map((r) => { const b = before.get(r.id); return b && alike(b, r) ? b : r; });
  return rows.length === was.length && rows.every((r, i) => r === was[i]) ? was : rows;
}
const alike = ({ mentions: a, ...x }: Row, { mentions: b, ...y }: Row): boolean =>
  (Object.keys(y) as (keyof typeof y)[]).every((k) => x[k] === y[k]) && a.length === b.length && a.every((m, i) => m.n === b[i]!.n && m.at === b[i]!.at);
