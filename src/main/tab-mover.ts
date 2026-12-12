// Moving a tab, a Claude session, a workspace or an activity to another project's window:
// checks what the source may send, grants an outside file for the target (as the source has
// it), gives a terminal its new home, asks the target window to adopt the tab and closes a pop-out source once it did.
// A Claude session, a workspace or an activity travels as a parcel (shared/move-parcel.ts): when it adds a folder to
// the target, or is a place, the target is asked first (no time limit, one question per source window); only then are
// the folder added, the terminals rehomed and the parcel adopted, all undone when the target doesn't take it. Move Back
// is a move from the target with the token the adopt carried: no question.
// No Electron here: windows, grants, terminals, folders and connections are deps.
import { randomBytes } from 'node:crypto';
import { IPC } from '@shared/api';
import type { DbScope } from '@shared/databases';
import { parcelPlaces, type MoveAsk, type MoveChoice, type MoveRefusal, type Parcel, type ParcelSummary } from '@shared/move-parcel';
import { isAbsPath } from '@shared/paths';
import type { AdoptAnswer, AdoptRequest, MovePart, MoveRequest, MoveResult, PopoutPayload } from '@shared/popout';
import { isDbTabKey } from '@shared/tabs-state';
import { basename } from './cpath';
import type { Plan } from './move-plan';

/** A target window that never answers: the move fails and the source keeps everything. */
export const ADOPT_TIMEOUT_MS = 3000;
/** The target may take the tab only this long after it was asked (its deadline): never once the source gave up. */
export const ADOPT_WINDOW_MS = 2500;
/** How long Move Back stays possible after a move. */
export const BACK_MS = 60_000;

/** Where a move comes from: a project window or one of its pop-outs (its webContents id), and its project. */
export interface MoveSource { wcId: number; root: string; popout: boolean }
export interface MoverWindow { id: number; send(channel: string, payload?: unknown): void; reveal(): void }
type GrantMode = 'edit' | 'read';

export interface MoverDeps {
  /** The project's main window (never a pop-out or the welcome window), null when it has none. */
  projectWindow(root: string): MoverWindow | null;
  inside(root: string, path: string): boolean;
  /** How an outside file is granted to the project (null: it isn't). */
  grantMode(root: string, path: string): GrantMode | null;
  /** Granted for that project (in that mode) and watched like any outside file it shows; false when it can't be. */
  grant(root: string, path: string, mode: GrantMode): boolean;
  /** A grant made for a move that didn't happen: gone again. */
  revoke(root: string, path: string): void;
  /** The path as the project's tabs name it: relative inside it, else absolute. */
  relOf(root: string, path: string): string;
  /** A terminal as windows see it now (moved ones with their new project), null when atelierd doesn't list it. */
  terminal(id: string): { projectRoot: string; session: unknown; title?: string } | null;
  /** The terminal belongs to `to` now (it was `from`'s): its home saved, the lists sent again, `from`'s watchers dropped. */
  /** Terminals that change window together: one home for them all, told to the windows once. */
  rehome(ids: readonly string[], from: string, to: string): void;
  /** The key the pop-out with this webContents holds; closing it for good (no dock, no question); holding it still
   *  (no Move Back, close or drag) while the target decides. */
  popoutKey(wcId: number): string | null;
  closePopout(wcId: number): void;
  holdPopout(wcId: number, on: boolean): void;
  /** The project's tab lives in one of its pop-outs now (its buffer is there: only that window may send it). */
  poppedOut(root: string, key: string): boolean;
  setTimer(fn: () => void, ms: number): { clear(): void };
  /** Which projects a database connection shows in, null when main has none by that id. Absent: table tabs never move. */
  dbScope?(connId: string): DbScope | null;
  /**
   * A parcel's plan from `from`'s window to `to`'s (move-plan.ts over this app's terminals, folders and grants).
   * `own`: the key of the pop-out it comes from, the one tab of the parcel that may live in a pop-out.
   */
  plan(from: string, to: string, key: string, parcel: Parcel, own: string | null): Plan;
  /** The folder joins the window (its own checks once more); false when it can't. */
  addFolder(root: string, path: string): boolean;
  /** A folder a move added that the move gives back. */
  removeFolder(root: string, path: string): void;
  now(): number;
}

/** A Claude session's tab sent with no parcel (a drag released over another window): its workspace's folder unknown. */
const TAB_PARCEL: Parcel = { kind: 'tab', places: [], members: {}, folder: null, pins: [] };
const why = (w: MoveRefusal): MoveResult => ({ ok: false, reason: 'why', why: w });
const CANCELED: MoveResult = { ok: false, reason: 'canceled' };
const LIMITS: Partial<Record<MoveChoice, MoveRefusal>> = {
  'limit-workspaces': { reason: 'limit', what: 'workspaces' }, 'limit-activities': { reason: 'limit', what: 'activities' }
};

type Answer = Omit<AdoptAnswer, 'id'>;
/** A window's name as the menus show it: its folder's. */
const nameOf = (root: string) => basename(root) || root;
const FAILED: MoveResult = { ok: false, reason: 'failed' };

export class TabMover {
  private seq = 0;
  private readonly pending = new Map<number, { win: number; done(a: Answer): void }>();
  /** Questions open in target windows: the source's and the target's webContents, and how each ends. */
  private readonly asks = new Map<number, { source: number; target: number; done(c: MoveChoice | 'gone'): void }>();
  /** Source windows with a parcel move under way: one at a time each. */
  private readonly moving = new Set<number>();
  /** Move Back: token → the move it may undo (its windows' folders), until BACK_MS after it. */
  private readonly backs = new Map<string, { from: string; to: string; at: number }>();

  constructor(private readonly d: MoverDeps) {}

  /** What a drag may offer that window (the move's own checks, nothing asked or changed). */
  canMove(from: string, key: string, to: string): boolean {
    if (key.startsWith('place:')) return to !== from && this.d.projectWindow(to) !== null;
    if (this.isSession(from, key)) return to !== from && this.d.projectWindow(to) !== null && this.d.plan(from, to, key, TAB_PARCEL, null).ok;
    return this.check(from, key, to) === null;
  }

  async move(from: MoveSource, r: MoveRequest): Promise<MoveResult> {
    if (r.back !== undefined) return this.moveBack(from, r);
    if (r.key.startsWith('place:') || r.parcel || this.isSession(from.root, r.key)) return this.moveParcel(from, r, false);
    const bad = this.check(from.root, r.key, r.to);
    if (bad) return bad;
    if (from.popout ? this.d.popoutKey(from.wcId) !== r.key : this.d.poppedOut(from.root, r.key)) return FAILED;
    const target = this.d.projectWindow(r.to)!;
    const at = r.at ? { at: r.at } : {};
    if (from.popout) this.d.holdPopout(from.wcId, true);
    try {
      if (r.key.startsWith('f:')) {
        const path = r.key.slice(2);
        // Granted as the source has it (a read-only temp file stays read-only); not again when the target has it already,
        // unless only read-only while the source may edit it: the buffer (maybe with edits) stays editable.
        const mode: GrantMode = this.d.inside(from.root, path) ? 'edit' : this.d.grantMode(from.root, path)!;
        const had = this.d.inside(r.to, path) ? 'edit' : this.d.grantMode(r.to, path);
        const granting = had === null || (had === 'read' && mode === 'edit');
        if (granting && !this.d.grant(r.to, path, mode)) return FAILED;
        const payload: PopoutPayload = { kind: 'file', rel: this.d.relOf(r.to, path), mode: r.payload?.kind === 'file' ? r.payload.mode : 'margin' };
        const answer = await this.ask(target, { key: r.key, payload, ...(r.handoff ? { handoff: r.handoff } : {}), ...at });
        if (!answer.ok) {
          // The grant made for the move goes; one the target had before comes back as it was.
          if (granting) { this.d.revoke(r.to, path); if (had) this.d.grant(r.to, path, had); }
          return { ok: false, reason: answer.reason === 'open-there' ? 'refused' : 'failed' };
        }
      } else if (r.key.startsWith('db:')) {
        // A table tab: nothing to grant or rehome (the connection shows in both projects, check() said so); B opens it
        // from its payload, the window leaving it drops it once B said yes.
        if (r.payload?.kind !== 'db') return FAILED;
        const answer = await this.ask(target, { key: r.key, payload: r.payload, ...at });
        if (!answer.ok) return FAILED;
      } else {
        // The lists go out first (the source loses it, the target has it), then the target places it where it was
        // dropped; a target that didn't take it gives it back.
        const id = r.key.slice(2);
        this.d.rehome([id], from.root, r.to);
        const answer = await this.ask(target, { key: r.key, ...at });
        if (!answer.ok) { this.d.rehome([id], r.to, from.root); return FAILED; }
      }
    } finally {
      if (from.popout) this.d.holdPopout(from.wcId, false);
    }
    if (from.popout) this.d.closePopout(from.wcId);
    target.reveal();
    return { ok: true };
  }

  /** The target window's answer (only that window's, only once). */
  adopted(wcId: number, a: AdoptAnswer): void {
    const p = this.pending.get(a.id);
    if (!p || p.win !== wcId) return;
    p.done({ ok: a.ok, ...(a.reason ? { reason: a.reason } : {}) });
  }

  /** The target window's answer to its question (only the window asked, only once). */
  answerMove(wcId: number, a: { id: number; choice: MoveChoice }): void {
    const q = this.asks.get(a.id);
    if (q && q.target === wcId) q.done(a.choice);
  }

  /** A window closed: the questions it asked or was asked end (the target's goes away), nothing moves. */
  cancel(wcId: number): void {
    for (const q of [...this.asks.values()]) if (q.source === wcId || q.target === wcId) q.done('gone');
  }

  private isSession(from: string, key: string): boolean {
    if (!key.startsWith('t:')) return false;
    const t = this.d.terminal(key.slice(2));
    return !!t && t.projectRoot === from && !!t.session;
  }

  /** Move Back: from the window a move went to, to the one it came from, with the token its adopt carried; once. */
  private moveBack(from: MoveSource, r: MoveRequest): Promise<MoveResult> {
    this.prune();
    const b = this.backs.get(r.back!);
    if (!b || b.to !== from.root || b.from !== r.to || from.popout) return Promise.resolve(FAILED);
    this.backs.delete(r.back!);
    return this.moveParcel(from, { ...r, back: undefined }, true);
  }

  private prune(): void {
    const now = this.d.now();
    for (const [k, b] of this.backs) if (now - b.at > BACK_MS) this.backs.delete(k);
  }

  /**
   * Remove › Move to …: everything that uses a folder goes to `to` (a window holding that folder), with no question
   * there (the user chose it here) and no Move Back. Each part is planned first, so one refused moves none; then they go one by one, and one that fails
   * stops the rest (those before it stay moved). The keys that moved, and how it ended.
   */
  async moveAll(from: MoveSource, to: string, parts: readonly MovePart[]): Promise<{ moved: string[]; result: MoveResult }> {
    const none = (result: MoveResult) => ({ moved: [], result });
    if (from.popout || to === from.root || !this.d.projectWindow(to)) return none(FAILED);
    if (this.moving.has(from.wcId)) return none(why({ reason: 'pending' }));
    const parcelOf = (p: MovePart) => p.parcel ?? (this.isSession(from.root, p.key) ? TAB_PARCEL : null);
    for (const p of parts) {
      const parcel = parcelOf(p);
      const plan = parcel ? this.d.plan(from.root, to, p.key, parcel, null) : null;
      if (plan && !plan.ok) return none(plan.why ? why(plan.why) : FAILED);
      // The target holds the folder, so nothing it carries adds one: a part that would is no part of it (and would
      // skip the target's question).
      if (plan?.ok && plan.add !== null) return none(FAILED);
      const bad = parcel ? null : this.check(from.root, p.key, to);
      if (bad) return none(bad);
      if (!parcel && this.d.poppedOut(from.root, p.key)) return none(why({ reason: 'popout' }));
    }
    const moved: string[] = [];
    for (const p of parts) {
      const parcel = parcelOf(p);
      const r = parcel ? await this.moveParcel(from, { to, key: p.key, parcel }, true) : await this.move(from, { to, key: p.key, ...(p.payload ? { payload: p.payload } : {}) });
      if (!r.ok) return { moved, result: r };
      moved.push(p.key);
    }
    return { moved, result: { ok: true } };
  }

  /**
   * A Claude session, a workspace or an activity: planned, asked about in the target when the plan says so (`quiet`:
   * Move Back, or a folder's things moved out: never, and no way back), then the folder, the terminals and the adopt;
   * anything after the question that fails puts everything back.
   */
  private async moveParcel(from: MoveSource, r: MoveRequest, quiet: boolean): Promise<MoveResult> {
    const place = r.key.startsWith('place:');
    const parcel = r.parcel ?? (place ? null : TAB_PARCEL);
    if (!parcel || (place ? parcel.kind === 'tab' || from.popout : parcel.kind !== 'tab')) return FAILED;
    if (r.to === from.root || !this.d.projectWindow(r.to)) return FAILED;
    if (from.popout && this.d.popoutKey(from.wcId) !== r.key) return FAILED;
    if (this.moving.has(from.wcId)) return why({ reason: 'pending' });
    const own = from.popout ? r.key : null;
    let plan = this.d.plan(from.root, r.to, r.key, parcel, own);
    if (!plan.ok) return plan.why ? why(plan.why) : FAILED;
    this.moving.add(from.wcId);
    if (from.popout) this.d.holdPopout(from.wcId, true);
    try {
      if (plan.ask && !quiet) {
        const choice = await this.question(from, r.to, r.key, parcel, plan.add);
        if (choice !== 'move') return choice === 'cancel' || choice === 'gone' ? CANCELED : why(LIMITS[choice]!);
        // Anything may have changed while the question was open (a session resumed, a pop-out opened, a window closed).
        plan = this.d.plan(from.root, r.to, r.key, parcel, own);
        if (!plan.ok) return plan.why ? why(plan.why) : FAILED;
      }
      const target = this.d.projectWindow(r.to);
      if (!target) return FAILED;
      const added = plan.add;
      if (added !== null && !this.d.addFolder(r.to, added)) return FAILED;
      // Its files the target doesn't hold: granted as the source has them (as for a file tab).
      const granted: { path: string; had: GrantMode | null }[] = [];
      const rehomed: string[] = [];
      const undo = () => {
        if (rehomed.length) this.d.rehome(rehomed, r.to, from.root);
        for (const g of granted) { this.d.revoke(r.to, g.path); if (g.had) this.d.grant(r.to, g.path, g.had); }
        if (added !== null) this.d.removeFolder(r.to, added);
      };
      for (const path of plan.files) {
        if (this.d.inside(r.to, path)) continue;
        const mode: GrantMode = this.d.inside(from.root, path) ? 'edit' : this.d.grantMode(from.root, path) ?? 'read';
        const had = this.d.grantMode(r.to, path);
        if (had === mode || had === 'edit') continue;
        if (!this.d.grant(r.to, path, mode)) { undo(); return FAILED; }
        granted.push({ path, had });
      }
      if (plan.terminals.length) { this.d.rehome(plan.terminals, from.root, r.to); rehomed.push(...plan.terminals); }
      const token = quiet ? null : randomBytes(18).toString('base64url');
      const answer = await this.ask(target, {
        key: r.key, parcel, files: plan.files.map((path) => ({ path, rel: this.d.relOf(r.to, path) })),
        from: { root: from.root, name: nameOf(from.root) }, added, ...(token ? { back: token } : {}), ...(r.at ? { at: r.at } : {})
      });
      if (!answer.ok) { undo(); return FAILED; }
      if (token) { this.prune(); this.backs.set(token, { from: from.root, to: r.to, at: this.d.now() }); }
      if (from.popout) { this.d.holdPopout(from.wcId, false); this.d.closePopout(from.wcId); }
      target.reveal();
      return { ok: true };
    } finally {
      this.moving.delete(from.wcId);
      if (from.popout) this.d.holdPopout(from.wcId, false);
    }
  }

  /** The target's question: what moves and the folder it adds. No time limit; either window closing ends it. */
  private question(from: MoveSource, to: string, key: string, parcel: Parcel, add: string | null): Promise<MoveChoice | 'gone'> {
    const target = this.d.projectWindow(to)!;
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.asks.set(id, {
        source: from.wcId, target: target.id,
        done: (c) => {
          if (!this.asks.delete(id)) return;
          // Ended from here (a window closed): the target's question goes away.
          if (c === 'gone') this.d.projectWindow(to)?.send(IPC.evMoveAskEnd, { id });
          resolve(c);
        }
      });
      const ask: MoveAsk = { id, from: { root: from.root, name: nameOf(from.root) }, what: this.summary(key, parcel), add: add === null ? null : { name: nameOf(add), path: add } };
      target.send(IPC.evMoveAsk, ask);
    });
  }

  /** What the question says moves: the place's name (a session's title), its sessions, terminals and files, a split. */
  private summary(key: string, parcel: Parcel): ParcelSummary {
    const ids = parcel.kind === 'tab' ? [key.slice(2)] : [...Object.keys(parcel.members), ...Object.keys(parcel.parked?.members ?? {})];
    const sessions = ids.filter((id) => !!this.d.terminal(id)?.session).length;
    const files = new Set(parcelPlaces(parcel).flatMap((w) => w.order).filter((k) => k.startsWith('f:'))).size;
    const name = parcel.kind === 'tab' ? this.d.terminal(key.slice(2))?.title ?? '' : parcel.places[0]!.name;
    return { kind: parcel.kind, name, sessions, terminals: ids.length - sessions, files, split: parcelPlaces(parcel).some((w) => w.layout !== null) };
  }

  /** null when the tab may go to that window; else the refusal. */
  private check(from: string, key: string, to: string): MoveResult | null {
    if (to === from || !this.d.projectWindow(to)) return FAILED;
    if (key.startsWith('f:')) {
      // A file on disk the source may read (never an untitled buffer, never a path the page just names).
      const path = key.slice(2);
      return isAbsPath(path) && (this.d.inside(from, path) || this.d.grantMode(from, path) !== null) ? null : FAILED;
    }
    if (key.startsWith('t:') && key.length > 2) {
      const t = this.d.terminal(key.slice(2));
      return !t || t.projectRoot !== from || t.session ? FAILED : null;
    }
    if (isDbTabKey(key)) {
      // A table tab goes only where its connection shows too: one shown in every project.
      const scope = this.d.dbScope?.(key.slice(3).split('/')[0]!) ?? null;
      const sees = (root: string) => scope !== null && (scope.kind === 'all' || scope.root === root);
      return sees(from) && sees(to) ? null : FAILED;
    }
    return FAILED;
  }

  private ask(win: MoverWindow, r: Omit<AdoptRequest, 'id' | 'deadline'>): Promise<Answer> {
    const id = ++this.seq;
    return new Promise<Answer>((resolve) => {
      const timer = this.d.setTimer(() => done({ ok: false }), ADOPT_TIMEOUT_MS);
      const done = (a: Answer) => {
        if (!this.pending.delete(id)) return;
        timer.clear();
        resolve(a);
      };
      this.pending.set(id, { win: win.id, done });
      win.send(IPC.evAdopt, { id, ...r, deadline: Date.now() + ADOPT_WINDOW_MS } satisfies AdoptRequest);
    });
  }
}
