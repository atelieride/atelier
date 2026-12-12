import { existsSync, realpathSync, statSync, watch, type FSWatcher } from 'node:fs';
import { join, relative, sep, toOut } from './cpath';
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { runGit } from './git/exec';
import { IgnoreCache, LS_IGNORED_ARGS } from './git/ignore-cache';
import { gitSnapshotKey } from './git/snapshot-key';
import { LastSent } from './last-sent';
import { IPC } from '@shared/api';
import { shouldPrune } from '@shared/attribution';
import type { MergeInfo, RepoCompare, RepoStatus } from '@shared/git';
import type { ScmEvent } from '@shared/scm';
import { headTarget } from './git-head';
import { SINGLE_ROOT, type Scope } from './window-scope';
import { REPO_SEARCH_MAX_FOLDERS, discoverRepos, hiddenCommons, hiddenPaths, listWorkingTrees, relistPlan, treeCommon, type RepoList, type WorkingTree } from './git/repos';
import { StatusScheduler, buildFileIndex, buildFolderIndex, readHeadContent, readRepoFolders, readRepoStatus, type RepoFolders } from './git/service';
import { gitReadLimiter, type ReadLevel } from './git/read-limiter';
import { testMs } from './dev-env';
import { Debouncer, classifyChange, gitChangeScope, gitDirOf, insideKind, locate, needsRediscovery, repoOf, scmChange, worktreeListChange } from './git/watch';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { distinctNames } from '@shared/repo-names';
import { mergeAgainst, probeDefaultRef, readCompare, readContentAt } from './git/compare';
import { MergeSummaries } from './git/merge-cache';
import { KeepSet } from './git/keep-set';
import { filesReadSchema, gitBaseSchema } from './ipc-schemas';
import type { DaemonClient } from './daemon-client';
import { isBelow, isInside } from '@shared/paths';
import { underHidden } from '@shared/hidden-repos';

/** The debouncer's key for "events were dropped": no path is ever this (a NUL can't be in a file name). */
const RESCAN = '\0rescan';
/** A `.git` entry itself (folder or file): what a clone, `git init`, a submodule or a worktree creates first. */
const DOT_GIT = /(^|[\\/])\.git$/;
/** A window coming to the front looks for repositories again when the last look is older than this. */
const FOCUS_RESCAN_MS = 60_000;
/** After a scan that stopped at its cap, changes wait this long before the folders are looked through again. */
const CAPPED_RESCAN_MS = 30_000;
/** What a .gitignore or .git/info/exclude says: a change there changes the folders git ignores. */
const IGNORE_RULES = /(^|[\\/])\.gitignore$|(^|[\\/])\.git[\\/]info[\\/]exclude$/;
/**
 * A repository's answer about its folders is read again after this long even with no event heard (rules the watcher
 * can't see: a global excludes file).
 */
const REPO_FOLDERS_MS = 120_000;

/** What git-dir changes ask for: fresh statuses of these working trees, new listings for these common dirs. */
interface GitDirChanges { repos: Set<string>; relist: Set<string> }

/** The status reader, its answer held back `ms` once read (tests only: devEnv). */
const slowRead = (ms: number | undefined) => (ms ? async (repo: string) => { const st = await readRepoStatus(repo); await new Promise((r) => setTimeout(r, ms)); return st; } : readRepoStatus);

interface Project {
  key: string; index?: { at: number; files: Promise<{ path: string; rel: string }[]> }; root: string;
  /**
   * What each repository said about its folders (the folder pickers'), kept for a while: dropped as soon as the watcher
   * hears a path come or go in it, or one of its .gitignore files change (a folder just made must be there when a picker
   * opens next). The other repositories' answers stay: with hundreds, a picker would wait on every one of them.
   */
  repoFolders: Map<string, { at: number; folders: Promise<RepoFolders | null> }>;
  /** Repos found by the folder scan (⌘K's file index and Source Control's switcher build on them). */
  discovered: string[];
  /** Every working tree shown: the discovered repos plus their linked worktrees inside the project. */
  repos: string[];
  trees: Map<string, WorkingTree>;
  /** What each working tree's branch has to merge, for repos with linked worktrees. */
  merge: Map<string, MergeInfo | null>;
  relisting: Promise<void> | null; relistAgain: boolean;
  /** What the next listing asks git about again, live and bulk (gathered while one is running). */
  relistLive: Set<string> | 'all'; relistBulk: Set<string> | 'all';
  /** Git's last answers about each discovered repo's worktrees: a listing asks again only about the stale ones. */
  lists: Map<string, RepoList>;
  /** The folder scan running, whether another one was asked meanwhile, when the last one ended (0: none yet). */
  discovering: Promise<void> | null; discoverAgain: ReadLevel | null; discoveredAt: number;
  /** A rescan held back after a scan that stopped at its cap. */
  rescanTimer: NodeJS.Timeout | null;
  /** Paths the OS reported come or gone (rename events), since the last batch: only those may be new folders. */
  renamed: Set<string>;
  /** The last scan stopped at its folder cap. */
  capped: boolean;
  /**
   * Its working trees were listed once: until then a status never prunes, and counts as the last HEAD seen only for a
   * repo with none seen yet.
   */
  listed: boolean;
  /**
   * Every working tree found when the window opened has had its first status (the folders looked through, the
   * worktrees listed): from then on its statuses say what is changed. Before, an empty list only means "not read yet".
   */
  ready: boolean;
  status: Map<string, RepoStatus>; watcher: FSWatcher | null; debounce: Debouncer; windows: Set<WebContents>;
  /**
   * Common dirs outside the project, watched on their own: the project is (or holds) a linked worktree of a repository
   * elsewhere, whose refs, HEAD and index live there (a commit or a push changes no file of the project).
   */
  outside: Map<string, { watcher: FSWatcher; debounce: Debouncer }>;
  /**
   * The repositories the user hid, by path inside the root; the same as real paths; their git common dirs. Never
   * scanned, listed, read or watched: their events are dropped, but for files changed in there (open editors).
   */
  hidden: string[]; hiddenAt: string[]; hiddenCommons: Set<string>
}

/**
 * How a status prunes attributions: whether it does, the nested repos it leaves alone, and the files Atelier's own ops
 * hold, pruned as if still dirty.
 */
export interface StatusPrune { prune: boolean; exclude: string[]; keep?: string[] }

export class GitHub {
  private projects = new Map<string, Project>();
  /** What git ignores per repo, and the last snapshot each project's windows got. */
  // What git ignores changed (a path un-ignored, or a skipped change that is no longer ignored): a fresh status.
  private readonly ignores = new IgnoreCache((repo, level) => gitReadLimiter.run(level, () => runGit(repo, LS_IGNORED_ARGS, { timeoutMs: 10000, maxBytes: 4 * 1024 * 1024 })),
    Date.now, (repo) => this.scheduler.request(repo));
  private readonly sent = new LastSent();
  // e2e: a status read as slow as on a Windows PC (seconds), to prove nothing on screen waits for it.
  private scheduler = new StatusScheduler(slowRead(testMs('ATELIER_TEST_STATUS_DELAY_MS')));
  /** What each working tree's branch has to merge, recomputed only when HEAD or the default branch moved. */
  private merges = new MergeSummaries(probeDefaultRef, mergeAgainst);
  /** HEAD of each repo at its last complete status. */
  private heads = new Map<string, string | null>();
  /**
   * Each repo's compare against the default branch, kept while its status reads the same and its refs didn't move
   * (`refsGen`, per common dir: the default branch can move with no change to the status, after a fetch).
   */
  private readonly compares = new Map<string, { key: string; compare: Promise<RepoCompare> }>();
  private readonly refsGen = new Map<string, number>();
  /** Files whose attributions survive prunes while an Atelier op holds them. */
  private readonly kept = new KeepSet();
  /** Working trees whose next read from that time on is sent whatever the dedup says (requestStatus). */
  private readonly forced = new Map<string, number>();
  /** Every new status of a repo, with whether it prunes attributions (the app-side Bash ones follow the same rule). */
  onStatus: (st: RepoStatus, o: StatusPrune) => void = () => {};
  /** Source Control: refs, a HEAD or a fetch changed in a .git folder of the project. */
  onScm: (projectRoot: string, e: ScmEvent, worktree: boolean) => void = () => {};
  /** A project's last window closed. */
  onProjectClosed: (projectRoot: string) => void = () => {};
  /**
   * Files of a project changed on disk (its real root), or may have (events were dropped). `ignoredOnly`: every file
   * that changed is one git ignores (a build's output). `last`: when the watcher heard the last of them (Date.now()),
   * which is earlier than this call by the watcher's quiet wait. Changes inside .git alone are not file changes.
   */
  onFilesChanged: (root: string, ignoredOnly: boolean, last: number) => void = () => {};

  /** How many folder levels below a project repositories are looked for, and how many folders one scan reads at most. */
  private readonly depth: () => number;
  private readonly maxFolders: () => number;
  /** The repositories a project hides (its key), by path inside its real root. */
  private readonly hiddenOf: (key: string) => readonly string[];
  /** The window folders a file read for its diff may lie in. */
  private readonly scope: Scope;

  constructor(private readonly client: DaemonClient, o: { depth?: () => number; maxFolders?: () => number; hidden?: (key: string) => readonly string[]; scope?: Scope } = {}) {
    this.scope = o.scope ?? SINGLE_ROOT;
    this.depth = o.depth ?? (() => DEFAULT_SETTINGS.repoSearchDepth);
    this.maxFolders = o.maxFolders ?? (() => REPO_SEARCH_MAX_FOLDERS);
    this.hiddenOf = o.hidden ?? (() => []);
    this.scheduler.onResult((st) => {
      // Files that became clean lose their attribution, but only once HEAD moved (commit, checkout): a brief clean
      // state with the same HEAD (stash, stash pop, reset) must not wipe them. An incomplete status (error,
      // truncated list) neither prunes nor counts as the last HEAD seen.
      // A project still listing its worktrees can't exclude them yet: its repo's prune waits for the next status, which
      // compares with the HEAD seen before. A repo with no HEAD seen yet takes this one as it (there is nothing to hold
      // back): otherwise a commit made before the listing ends would never count as a move.
      const waiting = [...this.projects.values()].some((p) => !p.listed && p.repos.includes(st.root));
      const seen = this.heads.get(st.root);
      const prune = !waiting && shouldPrune(seen, st);
      if ((!waiting || seen === undefined) && !st.error && st.truncated === 0) this.heads.set(st.root, st.oid);
      const nested = new Set<string>();
      const keep = this.kept.paths(st.root);
      // A read asked for after an Atelier write (started at or after the ask): sent even if nothing changed.
      const asked = this.forced.get(st.root);
      const force = asked !== undefined && st.checkedAt >= asked;
      if (force) this.forced.delete(st.root);
      for (const p of this.projects.values()) {
        if (!p.repos.includes(st.root)) continue;
        // A worktree whose folder is gone though no event said so (macOS drops events under a flood of writes).
        const tree = p.trees.get(st.root);
        if (st.error && tree?.worktreeOf && !existsSync(st.root)) this.relist(p, { stale: this.reposOfCommons(p, new Set([tree.common])), level: 'live' });
        p.status.set(st.root, st);
        this.broadcast(p, force);
        this.refreshMerge(p, st);
        // Not for nested repos (they have their own status) and not for what was written after the read started. Nor
        // for hidden ones inside it: what was attributed there stays, for when they are shown again.
        const exclude = [...p.repos, ...p.hiddenAt].filter((r) => r !== st.root && isBelow(st.root, r));
        for (const r of exclude) nested.add(r);
        if (!prune) continue;
        const dirty = KeepSet.withKept(st.changes.map((c) => c.path), keep);
        void this.client.request({ t: 'attrPrune', root: st.root, dirty, exclude, before: st.checkedAt }).catch(() => {});
      }
      this.onStatus(st, { prune, exclude: [...nested], keep });
    });
  }

  /**
   * Keeps the attributions of `paths` (absolute, or relative to the working tree `root`) through every prune of that
   * root until the answered release is called (any number of times). Several holders may keep the same file.
   */
  keep(root: string, paths: string[]): () => void {
    return this.kept.hold(root, paths);
  }

  open(root: string, wc: WebContents): void {
    let p = this.projects.get(root);
    if (!p) {
      // Real paths everywhere, like those of git and attributions (e.g. /var → /private/var).
      let real = root;
      try { real = toOut(realpathSync(root)); } catch { /* folder gone */ }
      const proj: Project = {
        key: root, root: real, discovered: [], repos: [], trees: new Map(), merge: new Map(), relisting: null, relistAgain: false, listed: false,
        relistLive: new Set(), relistBulk: new Set(), lists: new Map(), discovering: null, discoverAgain: null, discoveredAt: 0, capped: false,
        rescanTimer: null, renamed: new Set(), repoFolders: new Map(), ready: false,
        status: new Map(), watcher: null, windows: new Set(), debounce: new Debouncer(300, (keys, last) => this.onChanges(proj, keys, last), 1500), outside: new Map(),
        hidden: [], hiddenAt: [], hiddenCommons: new Set()
      };
      this.readHidden(proj);
      try {
        // Ignored paths (node_modules, .git objects) are dropped right away: during an npm install there are thousands.
        // A `.git` itself (a clone's first entry, a submodule's or a worktree's .git file) still counts: repositories
        // may have come. No name: the OS dropped events (Windows' change buffer overflows under an install or a
        // build): every working tree is read again, or what changed meanwhile would stay unseen until some later event.
        proj.watcher = watch(real, { recursive: true }, (ev, file) => {
          if (!file) { proj.repoFolders.clear(); proj.debounce.add(RESCAN); return; }
          const rel = String(file);
          // Inside a hidden repository only files count (an open editor hears of them): its git at work is no news.
          if (underHidden(rel, proj.hidden) && classifyChange(real, rel) !== 'file') return;
          if (classifyChange(real, rel) !== 'ignore' || DOT_GIT.test(rel)) {
            // Maybe a folder made or gone, or what git ignores changed: what the repositories around it said about their
            // folders goes at once, not after the batch's wait (a picker opened right after reads them again).
            if (ev === 'rename' || IGNORE_RULES.test(rel)) this.dropFolders(proj, join(real, rel));
            if (ev === 'rename') proj.renamed.add(rel);
            proj.debounce.add(rel);
          }
        });
        proj.watcher.on('error', () => { /* folder gone: the status stays the last known one */ });
      } catch { /* without a watcher it only updates on hook events */ }
      p = proj;
      this.projects.set(root, p);
      this.rediscover(proj);
    }
    p.windows.add(wc);
    wc.once('destroyed', () => this.close(root, wc));
  }

  /** The repos of a project a window has open (real paths); none otherwise. */
  reposOf(root: string): string[] {
    return this.projects.get(root)?.repos ?? [];
  }

  /**
   * A project's real root, its working trees and discovered repos, their last statuses and its windows (Source Control
   * builds on them), and how the folder scan went: still running, or stopped at its folder cap.
   */
  info(root: string): { root: string; repos: string[]; discovered: string[]; status: ReadonlyMap<string, RepoStatus>; windows: ReadonlySet<WebContents>; trees?: readonly WorkingTree[]; capped: boolean; searching: boolean; maxFolders: number; hiddenAt: readonly string[] } | null {
    const p = this.projects.get(root);
    // The working trees once listed: Source Control's switcher shows the same ones as Changes. `hiddenAt`: the folders
    // the user hid, as real paths (the working trees read before git lists them leave those out too).
    return p ? {
      root: p.root, repos: p.repos, discovered: p.discovered, status: p.status, windows: p.windows, ...(p.listed && p.trees.size ? { trees: [...p.trees.values()] } : {}),
      capped: p.capped, searching: p.discovering !== null, maxFolders: this.maxFolders(), hiddenAt: p.hiddenAt
    } : null;
  }

  /**
   * The statuses a project's windows show, as they get them: in the project's order, each repository named as its
   * group is and linked to the one it is a worktree of. Null for a project no window has open.
   */
  statuses(root: string): RepoStatus[] | null {
    const p = this.projects.get(root);
    return p ? this.snapshot(p) : null;
  }

  /**
   * Whether a project's statuses say what is changed: its window open, its folders looked through, its worktrees
   * listed and each of them read once. Right after a window opens (or Atelier starts) they are still empty, which a
   * paired phone must not read as "nothing changed". Once ready it stays so while the window is open: a repository
   * found later joins with its first status, as it does in the window's own Changes.
   */
  ready(root: string): boolean {
    const p = this.projects.get(root);
    if (!p) return false;
    if (!p.ready && p.discoveredAt > 0 && p.listed && p.repos.every((r) => p.status.has(r))) p.ready = true;
    return p.ready;
  }

  /**
   * The working trees a project's windows show (those with a status), each with the repository it is a linked worktree
   * of: the statuses alone don't carry that link. None for a project no window has open.
   */
  workingTrees(root: string): { root: string; worktreeOf: string | null }[] {
    const p = this.projects.get(root);
    if (!p) return [];
    return p.repos.filter((r) => p.status.has(r)).map((r) => ({ root: r, worktreeOf: p.trees.get(r)?.worktreeOf ?? null }));
  }

  /** The project's hidden repositories, read again from the store (with their common dirs, from the files git keeps). */
  private readHidden(p: Project): void {
    p.hidden = [...this.hiddenOf(p.key)];
    p.hiddenAt = hiddenPaths(p.root, p.hidden);
    p.hiddenCommons = hiddenCommons(p.hiddenAt);
  }

  /**
   * A working tree the user hid: inside a hidden folder, or sharing a hidden repository's object store (`common` when
   * known, else the last listing's, else read from the files git keeps: a scan that started before the hide may bring
   * a working tree no listing knows).
   */
  private isHidden(p: Project, root: string, common?: string): boolean {
    if (p.hiddenAt.some((h) => isInside(h, root))) return true;
    if (p.hiddenCommons.size === 0) return false;
    return p.hiddenCommons.has(common ?? p.trees.get(root)?.common ?? p.lists.get(root)?.common ?? treeCommon(root));
  }

  /**
   * The project's hidden repositories changed (hidden or shown again). The ones hidden leave at once, with every
   * working tree inside or sharing them: the windows get the snapshot without them before anything is read again.
   * Then the folders are looked through again (what was shown again comes back).
   */
  hiddenChanged(key: string): void {
    const p = this.projects.get(key);
    if (!p) return;
    this.readHidden(p);
    const gone = new Set([...p.repos, ...p.discovered].filter((r) => this.isHidden(p, r)));
    if (gone.size) {
      p.discovered = p.discovered.filter((r) => !gone.has(r));
      p.repos = p.repos.filter((r) => !gone.has(r));
      for (const r of gone) { p.trees.delete(r); p.lists.delete(r); p.status.delete(r); p.merge.delete(r); this.merges.forget(r); this.forgetRepo(r); }
      p.index = undefined;
    }
    // Every window hears of it, also when nothing left (a folder shown again that is gone): their hidden lists read
    // again with their entries.
    this.broadcast(p, true);
    if (gone.size) this.relist(p, { stale: new Set(), level: 'live' });
    this.rediscover(p, 'live');
  }

  /** The search depth changed: every open project looks for its repositories again (what it adds read as bulk). */
  settingsChanged(): void {
    for (const p of this.projects.values()) this.rediscover(p, 'bulk');
  }

  /** A window of the project came to the front: its repositories are looked for again if the last look is old. */
  focused(root: string): void {
    const p = this.projects.get(root);
    if (p && p.discoveredAt > 0 && Date.now() - p.discoveredAt > FOCUS_RESCAN_MS) this.rediscover(p, 'bulk');
  }

  /**
   * A change on disk may have brought or taken repositories: a scan now, except right after one that stopped at its cap
   * (git at work in a repository the scan never reached would rescan every folder, each time): then once that while is
   * over.
   */
  private rescanFor(p: Project): void {
    const wait = p.capped ? p.discoveredAt + CAPPED_RESCAN_MS - Date.now() : 0;
    if (wait <= 0) { this.rediscover(p, 'live'); return; }
    p.rescanTimer ??= setTimeout(() => { p.rescanTimer = null; if (this.projects.get(p.key) === p) this.rediscover(p, 'live'); }, wait);
  }

  /**
   * Looks for the project's repositories again (one scan at a time; asked during one, once more after it, at the most
   * urgent level asked). The first scan shows them at once and reads them all as bulk; a later one adds the new ones at
   * `level`, drops the gone ones, and reads nothing about the repositories that stayed.
   */
  private rediscover(p: Project, level: ReadLevel = 'live'): void {
    if (p.discovering) { p.discoverAgain = p.discoverAgain === 'live' || level === 'live' ? 'live' : 'bulk'; return; }
    const first = p.discoveredAt === 0;
    this.readHidden(p);
    p.discovering = discoverRepos(p.root, { depth: this.depth(), maxFolders: this.maxFolders(), hidden: p.hidden }).then(({ repos: found, capped }) => {
      if (this.projects.get(p.key) !== p) return;
      // Hidden while the scan ran: left out all the same.
      const repos = found.filter((r) => !this.isHidden(p, r));
      p.discoveredAt = Date.now();
      const cappedNow = p.capped !== capped;
      p.capped = capped;
      const before = new Set(p.discovered);
      const added = repos.filter((r) => !before.has(r));
      if (!first && added.length === 0 && repos.length === before.size) {
        // The same repositories, but the scan stopped (or no longer stops) at its cap: the windows ask again.
        if (cappedNow) this.broadcast(p, true);
        return;
      }
      p.discovered = repos;
      p.index = undefined;
      // Statuses first (Changes fills from them), then the worktrees, then what git ignores: the limiter keeps that
      // order within a level.
      if (first) {
        // The repos show at once; their linked worktrees join as soon as git lists them.
        p.repos = [...repos];
        for (const r of repos) this.scheduler.request(r, { bulk: true });
        this.relist(p, { stale: 'all', level: 'bulk' });
      } else {
        this.relist(p, { stale: new Set(added), level });
        for (const r of added) void this.ignores.refresh(r, false, level);
      }
    }, () => { /* folder gone: what was found stays */ }).finally(() => {
      p.discovering = null;
      const again = p.discoverAgain;
      p.discoverAgain = null;
      if (again && this.projects.get(p.key) === p) this.rediscover(p, again);
    });
  }

  /** The discovered repos whose git common dir is one of `commons` (what a refs or worktree change can move). */
  private reposOfCommons(p: Project, commons: ReadonlySet<string>): Set<string> {
    return new Set(p.discovered.filter((r) => commons.has(p.lists.get(r)?.common ?? p.trees.get(r)?.common ?? '')));
  }

  /**
   * Lists the project's working trees again (a worktree added or removed, a repository found or gone): git is asked
   * only about the `stale` repos; new trees get a status, gone ones leave. Asked during a listing, the next one covers
   * every stale repo asked meanwhile.
   */
  private relist(p: Project, o: { stale: ReadonlySet<string> | 'all'; level: ReadLevel }): void {
    const merge = (a: Set<string> | 'all', b: ReadonlySet<string> | 'all') => (a === 'all' || b === 'all' ? 'all' : new Set([...a, ...b]));
    if (o.level === 'live') p.relistLive = merge(p.relistLive, o.stale); else p.relistBulk = merge(p.relistBulk, o.stale);
    if (p.relisting) { p.relistAgain = true; return; }
    // Each repo at the level it was asked at: a pending full bulk listing stays bulk next to one live repo.
    const { stale, level } = relistPlan(p.relistLive, p.relistBulk);
    p.relistLive = new Set();
    p.relistBulk = new Set();
    p.relisting = listWorkingTrees(p.root, p.discovered, [...p.trees.values()], { lists: p.lists, stale, level, hidden: p.hiddenAt }).then((listed) => {
      if (this.projects.get(p.key) !== p) return;
      // Hidden while git listed them: left out all the same.
      const trees = listed.filter((t) => !this.isHidden(p, t.root, t.common));
      const before = new Set(p.repos);
      const first = !p.listed;
      p.listed = true;
      p.trees = new Map(trees.map((t) => [t.root, t]));
      p.repos = trees.map((t) => t.root);
      // The repositories git was asked about: their worktrees' merge summaries may have moved.
      const asked = stale === 'all' ? null : new Set([...stale].map((r) => p.trees.get(r)?.common));
      // The first listing: every repo again, so a prune held back meanwhile happens with its worktrees excluded.
      for (const r of p.repos) {
        const moved = this.sharesCommon(p, r) && (!asked || asked.has(p.trees.get(r)?.common));
        // A new worktree of a repo asked about live is read live too.
        const owner = p.trees.get(r)?.worktreeOf ?? r;
        if (first || !before.has(r) || moved) this.scheduler.request(r, { bulk: first || (level(r) === 'bulk' && level(owner) === 'bulk') });
      }
      for (const r of before) if (!p.trees.has(r)) { p.status.delete(r); p.merge.delete(r); this.merges.forget(r); this.forgetRepo(r); }
      // A repo whose last worktree went has no merge summary any more.
      for (const r of p.repos) if (p.merge.has(r) && !this.sharesCommon(p, r)) { p.merge.delete(r); this.merges.forget(r); }
      this.watchOutside(p);
      // Working trees came or went: the windows hear of it now (Source Control's entries), not with their first status.
      const changed = p.repos.length !== before.size || p.repos.some((r) => !before.has(r));
      this.broadcast(p, changed);
      // What git ignores, once the statuses of the first listing are asked for: they come first.
      if (first) this.refreshIgnores(p);
    }, () => {
      // Listed again on the next change; meanwhile statuses prune as before.
      if (!p.listed) { p.listed = true; for (const r of p.repos) this.scheduler.request(r, { bulk: true }); this.refreshIgnores(p); }
    }).finally(() => {
      p.relisting = null;
      if (p.relistAgain && this.projects.get(p.key) === p) { p.relistAgain = false; this.relist(p, { stale: new Set(), level: 'bulk' }); }
    });
  }

  /** A project's first listing is done: what git ignores in each discovered repo is listed, behind everything else. */
  private refreshIgnores(p: Project): void {
    for (const r of p.discovered) void this.ignores.refresh(r, false, 'bulk');
  }

  /** Refs moved in a common dir (a commit, a fetch): the compares of its working trees are worked out again. */
  private refsMoved(common: string): void {
    this.refsGen.set(common, (this.refsGen.get(common) ?? 0) + 1);
  }

  /** A working tree no open project shows any more: what was kept about it goes (renames would pile it up). */
  private forgetRepo(root: string): void {
    if ([...this.projects.values()].some((p) => p.repos.includes(root))) return;
    this.compares.delete(root);
    this.heads.delete(root);
    this.forced.delete(root);
    this.scheduler.forget(root);
    this.ignores.forget(root);
  }

  /** Watches the common dirs of the project's working trees that lie outside it; lets go of the ones no tree has now. */
  private watchOutside(p: Project): void {
    const commons = new Set([...p.trees.values()].map((t) => t.common).filter((c) => !isInside(p.root, c)));
    for (const [common, w] of p.outside) if (!commons.has(common)) { w.watcher.close(); w.debounce.dispose(); p.outside.delete(common); }
    for (const common of commons) {
      if (p.outside.has(common)) continue;
      const debounce = new Debouncer(300, (files) => this.onOutside(p, common, files), 1500);
      try {
        const watcher = watch(common, { recursive: true }, (_ev, file) => {
          if (!file) p.debounce.add(RESCAN);
          else if (classifyChange(p.root, `.git/${String(file)}`) !== 'ignore') debounce.add(String(file));
        });
        watcher.on('error', () => { /* gone: statuses stay the last known ones until the next listing */ });
        p.outside.set(common, { watcher, debounce });
      } catch { debounce.dispose(); /* not watchable: statuses follow file changes only */ }
    }
  }

  /** Paths changed in a common dir outside the project (relative to it). */
  private onOutside(p: Project, common: string, files: Set<string>): void {
    if (this.projects.get(p.key) !== p) return;
    const out: GitDirChanges = { repos: new Set(), relist: new Set() };
    for (const file of files) {
      const at = locate(`.git/${file}`);
      // A submodule of that repository has its own git dir under it.
      if (at) this.gitDirChanged(p, join(common, ...at.gitDir.split('/').slice(1)), `.git/${file}`, out);
    }
    for (const r of out.repos) this.scheduler.request(r);
    if (out.relist.size) this.relist(p, { stale: this.reposOfCommons(p, out.relist), level: 'live' });
  }

  /** A git dir (resolved to its real path) that is a hidden repository's: a submodule's, in its parent's .git. */
  private hiddenGitDir(p: Project, gitDir: string): boolean {
    if (p.hiddenCommons.size === 0) return false;
    try { return p.hiddenCommons.has(toOut(realpathSync(gitDir))); } catch { return p.hiddenCommons.has(gitDir); }
  }

  /**
   * A path changed in the git dir `gitDir` (a real path; `rel` the path as locate reads it): the working trees it moves
   * get a fresh status — refs and fetches every tree of that common dir, a linked worktree's admin files that worktree,
   * the main HEAD and index the main checkout — merge summaries are worked out again when refs moved, the worktrees are
   * listed again when one may have come or gone (for the repositories of that common dir only), and Source Control
   * hears of it.
   */
  private gitDirChanged(p: Project, gitDir: string, rel: string, out: GitDirChanges): void {
    const at = locate(rel);
    if (!at || insideKind(at.inside) === 'ignore') return;
    let dir = gitDir;
    try { dir = toOut(realpathSync(gitDir)); } catch { /* gone meanwhile */ }
    // A hidden repository whose git dir lives elsewhere (a submodule's, in its parent's .git): nothing to hear.
    if (p.hiddenCommons.has(dir)) return;
    if (worktreeListChange(rel)) out.relist.add(dir);
    const scope = gitChangeScope(rel);
    const trees = [...p.trees.values()].filter((t) => t.common === dir);
    if (scope === 'all') {
      // Refs moved (a commit, a branch deleted with its worktree): the worktrees are listed again too, so a removal
      // whose own events were lost is caught at the next one.
      this.merges.invalidate(dir);
      this.refsMoved(dir);
      out.relist.add(dir);
      for (const t of trees) out.repos.add(t.root);
    } else if (scope === 'linked') {
      const own = join(dir, 'worktrees', at.inside[1] ?? '');
      // A worktree's own admin folder when known, else every linked one (a tree whose .git file is unreadable).
      for (const t of trees) if (t.gitDir ? t.gitDir === own : t.worktreeOf || t.hidden) out.repos.add(t.root);
    } else if (scope === 'own') {
      for (const t of p.trees.values()) if (t.gitDir === dir) out.repos.add(t.root);
    }
    const scm = scmChange(rel);
    if (scm) this.onScm(p.key, { common: dir, what: scm.what }, scm.worktree);
  }

  /** Whether a working tree belongs to a repo with linked worktrees (its branch's merge summary is shown). */
  private sharesCommon(p: Project, root: string): boolean {
    const common = p.trees.get(root)?.common;
    if (!common) return false;
    let n = 0;
    for (const t of p.trees.values()) if (t.common === common && ++n > 1) return true;
    return false;
  }

  /** After a status: what the branch has to merge, for repos with linked worktrees; broadcast once known. */
  private refreshMerge(p: Project, st: RepoStatus): void {
    const common = p.trees.get(st.root)?.common;
    if (!common || !this.sharesCommon(p, st.root)) { p.merge.delete(st.root); return; }
    void this.merges.summary(common, st.root, st).then(({ info }) => {
      if (p.status.get(st.root) !== st) return;
      const prev = p.merge.get(st.root);
      p.merge.set(st.root, info);
      if (JSON.stringify(prev ?? null) !== JSON.stringify(info)) this.broadcast(p);
    });
  }

  /**
   * The statuses a window gets: each working tree's, with its worktree link and merge summary. Repositories sharing a
   * folder name are named by the end of their path that tells them apart (linked worktrees show under their own
   * repository, by their folder).
   */
  private snapshot(p: Project): RepoStatus[] {
    const names = distinctNames(p.repos.filter((r) => !p.trees.get(r)?.worktreeOf), p.root);
    return p.repos.map((r) => p.status.get(r)).filter((s): s is RepoStatus => !!s)
      .map((s) => ({ ...s, name: names.get(s.root) ?? s.name, worktreeOf: p.trees.get(s.root)?.worktreeOf ?? null, merge: p.merge.get(s.root) ?? null }));
  }

  /** A fresh status of every repo of every open project (the attribution baseline after (re)connecting to atelierd). */
  refreshAll(): void {
    for (const p of this.projects.values()) for (const r of p.repos) this.scheduler.request(r, { bulk: true });
  }

  /**
   * A fresh status of one working tree (after an Atelier git write in it), whichever projects show it: soon, the user
   * is waiting on that click (the spacing between reads is for bursts of file events). The first read that starts from
   * now on is sent even when equal to the last snapshot: the windows show what the write left until it comes.
   */
  requestStatus(root: string): void {
    if (![...this.projects.values()].some((p) => p.repos.includes(root))) return;
    if (!this.forced.has(root)) this.forced.set(root, Date.now());
    this.scheduler.request(root, { soon: true });
  }

  /** The windows of every project that shows this working tree (a git write's events go to them). */
  windowsShowing(root: string): WebContents[] {
    const out = new Set<WebContents>();
    for (const p of this.projects.values()) if (p.repos.includes(root)) for (const wc of p.windows) out.add(wc);
    return [...out];
  }

  /** A file touched by Claude (hook): update its repo right away, without waiting for the watcher. */
  touched(path: string): void {
    for (const p of this.projects.values()) {
      if (p.hiddenAt.some((h) => isInside(h, path))) continue;
      const r = repoOf(p.repos, path);
      if (r) this.scheduler.request(r);
    }
  }

  /** `last`: when the watcher heard the last of these changes. */
  private onChanges(p: Project, rels: Set<string>, last = Date.now()): void {
    let rescan = false;
    let dropped = false;
    const renamed = p.renamed;
    p.renamed = new Set();
    if (rels.has(RESCAN)) {
      rels.delete(RESCAN);
      // Anything may have changed: every status, the worktrees and the repositories themselves, behind live work.
      for (const r of p.repos) this.scheduler.request(r, { bulk: true });
      // Refs may have moved unseen too: History, the switcher and merge summaries read again, the worktrees listed.
      for (const common of new Set([...p.trees.values()].map((t) => t.common))) {
        this.merges.invalidate(common);
        this.refsMoved(common);
        this.onScm(p.key, { common, what: 'refs' }, true);
      }
      this.relist(p, { stale: 'all', level: 'bulk' });
      dropped = true;
      // Files too: the root itself reported means every open folder is listed again.
      for (const wc of p.windows) if (!wc.isDestroyed()) wc.send(IPC.evFsChanged, [p.root]);
    }
    const out: GitDirChanges = { repos: new Set(), relist: new Set() };
    const { repos } = out;
    const files: string[] = [];
    /** A changed file git does not ignore (or one outside any repository). */
    let plainFile = false;
    // Discovered repositories still waiting for their listing count as known: their own git at work is no news.
    const known = new Set([...p.repos, ...p.discovered].map((r) => relative(p.root, r).split(sep).join('/')));
    const depth = this.depth();
    const probe = {
      isRepoDir: (rel: string) => existsSync(join(p.root, rel, '.git')),
      isDir: (rel: string) => { try { return statSync(join(p.root, rel)).isDirectory(); } catch { return false; } }
    };
    for (const rel of rels) {
      // Inside a hidden repository: a file for the open editors and the search, nothing for git.
      if (underHidden(rel, p.hidden)) {
        if (classifyChange(p.root, rel) === 'file') { files.push(join(p.root, rel)); plainFile = true; }
        continue;
      }
      // A repository cloned, renamed, moved or deleted: the folders are looked through again.
      if (!rescan && !dropped && needsRediscovery(rel, known, depth, probe, renamed.has(rel))) rescan = true;
      const kind = classifyChange(p.root, rel);
      if (kind === 'ignore') continue;
      const abs = join(p.root, rel);
      // A linked worktree's HEAD, index and refs live in its main repo's .git, a submodule's in .git/modules: a commit
      // inside one changes no file of its folder.
      const gitDir = kind === 'git' ? gitDirOf(rel) : null;
      // A hidden submodule's git dir, inside its parent's .git: its git at work is no news, not even for the parent.
      if (gitDir && this.hiddenGitDir(p, join(p.root, gitDir))) continue;
      if (gitDir) this.gitDirChanged(p, join(p.root, gitDir), rel, out);
      const r = repoOf(p.repos, abs);
      if (r) {
        const relInRepo = relative(r, abs).split(sep).join('/');
        // A .gitignore changed: what git ignores changed.
        if (relInRepo === '.gitignore' || relInRepo.endsWith('/.gitignore')) void this.ignores.refresh(r, true);
        // A change git ignores (build output, logs) needs no status; an open editor tab still hears of it below.
        const skip = kind === 'file' && this.ignores.ignored(r, relInRepo);
        if (!skip) repos.add(r);
        if (kind === 'file' && !skip) plainFile = true;
        // A new ignored folder (a first build) is learnt at the next listing: at most one per minute. Not before the
        // project's first listing: the listings of what git ignores follow it, behind the statuses.
        if (kind === 'file' && p.listed && this.ignores.stale(r)) void this.ignores.refresh(r);
      } else if (kind === 'file') plainFile = true;
      if (kind === 'file') files.push(abs);
    }
    for (const r of repos) this.scheduler.request(r);
    if (out.relist.size) this.relist(p, { stale: this.reposOfCommons(p, out.relist), level: 'live' });
    // Dropped events: everything is read again behind live work, the folders too. A change that may bring
    // repositories: a scan now (or once a capped scan's while is over).
    if (dropped) this.rediscover(p, 'bulk');
    else if (rescan) this.rescanFor(p);
    if (files.length) for (const wc of p.windows) if (!wc.isDestroyed()) wc.send(IPC.evFsChanged, files);
    // Dropped events: any file may have changed.
    if (dropped || files.length) this.onFilesChanged(p.root, !dropped && !plainFile, last);
  }

  private broadcast(p: Project, force = false): void {
    const repos = this.snapshot(p);
    // The same snapshot again changes nothing in the windows, unless a window waits for that read.
    if (!this.sent.changed(`git:${p.key}`, gitSnapshotKey(repos)) && !force) return;
    for (const wc of p.windows) if (!wc.isDestroyed()) wc.send(IPC.evGit, repos);
  }

  private close(root: string, wc: WebContents): void {
    const p = this.projects.get(root);
    if (!p) return;
    p.windows.delete(wc);
    // Gone with its last window: reopened, its first snapshot must reach the new window even if equal to the old one.
    if (p.windows.size === 0) {
      p.watcher?.close(); p.debounce.dispose();
      if (p.rescanTimer) { clearTimeout(p.rescanTimer); p.rescanTimer = null; }
      for (const w of p.outside.values()) { w.watcher.close(); w.debounce.dispose(); }
      p.outside.clear();
      this.projects.delete(root); this.sent.forget(`git:${p.key}`); this.onProjectClosed(root);
    }
  }

  installIpc(projectOf: (wcId: number) => string | null, isTrusted: (e: IpcMainInvokeEvent) => boolean): void {
    const proj = (e: IpcMainInvokeEvent) => {
      const r = projectOf(e.sender.id);
      if (!r || !isTrusted(e)) throw new Error('unauthorized sender');
      return this.projects.get(r) ?? null;
    };
    // File index for ⌘K: recomputed at most every 15 s.
    ipcMain.handle(IPC.filesIndex, (e) => {
      const p = proj(e);
      if (!p) return [];
      // The discovered repos only: a linked worktree's files are copies of its repo's (⌘K would list each twice).
      if (!p.index || Date.now() - p.index.at > 15000) p.index = { at: Date.now(), files: buildFileIndex(p.root, p.discovered, p.hiddenAt) };
      return p.index.files;
    });
    // Folders for the folder pickers (New Workspace, Session in Folder…, Save As, automations): empty ones too.
    ipcMain.handle(IPC.filesFolders, (e) => {
      const p = proj(e);
      return p ? this.folderIndex(p.key) : [];
    });
    ipcMain.handle(IPC.gitStatus, (e) => {
      const p = proj(e);
      return p ? this.snapshot(p) : [];
    });
    ipcMain.handle(IPC.gitHead, async (e, arg) => {
      const p = proj(e);
      const path = filesReadSchema.parse(arg);
      const target = p ? headTarget(p.root, p.repos, path, this.scope) : null;
      if (!target) return { original: null };
      return { original: await readHeadContent(target.repo, target.rel) };
    });
    // Review: the base side at HEAD or at a merge base (a full commit id, checked by the schema).
    ipcMain.handle(IPC.gitBase, async (e, arg) => {
      const p = proj(e);
      const { path, rev } = gitBaseSchema.parse(arg);
      const target = p ? headTarget(p.root, p.repos, path, this.scope) : null;
      if (!target) return { original: null };
      return { original: await readContentAt(target.repo, rev, target.rel) };
    });
    // Each repo against its default branch, from its last status (repos without one yet are skipped).
    ipcMain.handle(IPC.gitCompare, async (e) => {
      const p = proj(e);
      return p ? this.compare(p.key) : [];
    });
  }

  /**
   * The project's folders for the folder pickers: each repository's answer as kept (read again once dropped or old,
   * among the git reads someone waits for), the folders outside the repositories walked now.
   */
  folderIndex(root: string): Promise<{ path: string; rel: string }[]> {
    const p = this.projects.get(root);
    if (!p) return Promise.resolve([]);
    const read = (repo: string): Promise<RepoFolders | null> => {
      const kept = p.repoFolders.get(repo);
      if (kept && Date.now() - kept.at < REPO_FOLDERS_MS) return kept.folders;
      const folders = gitReadLimiter.run('live', () => readRepoFolders(repo)).catch(() => null);
      p.repoFolders.set(repo, { at: Date.now(), folders });
      return folders;
    };
    return buildFolderIndex(p.root, p.discovered, p.hiddenAt, read);
  }

  /** A path came or went, or ignore rules changed, at `abs`: the answers of the repositories around it go. */
  private dropFolders(p: Project, abs: string): void {
    for (const repo of p.repoFolders.keys()) if (isInside(repo, abs)) p.repoFolders.delete(repo);
  }

  /**
   * Each repo against its default branch, from its last status (repos without one yet are skipped). Worked out once per
   * status: Review asks after every status, and with hundreds of repositories only the ones that changed are read.
   */
  compare(root: string): Promise<RepoCompare[]> {
    const p = this.projects.get(root);
    if (!p) return Promise.resolve([]);
    return Promise.all(p.repos.map((r) => p.status.get(r)).filter((s): s is RepoStatus => !!s).map((s) => {
      const key = `${this.refsGen.get(p.trees.get(s.root)?.common ?? '') ?? 0}\0${gitSnapshotKey(s)}`;
      const kept = this.compares.get(s.root);
      if (kept?.key === key) return kept.compare;
      const compare = gitReadLimiter.run('live', () => readCompare(s.root, s));
      this.compares.set(s.root, { key, compare });
      // A failed read is not kept: the next ask tries again.
      compare.catch(() => { if (this.compares.get(s.root)?.compare === compare) this.compares.delete(s.root); });
      return compare;
    }));
  }
}
