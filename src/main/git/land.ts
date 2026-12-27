// What Land would do with a worktree's branch (own-worktree.ts), and what taking the worktree away would: read-only,
// through runGit's closed list, and a merge tried apart (tryMerge). GitOps asks it for the sheet, and again right before
// it writes.
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { lstat, readdir, readFile, readlink, realpath } from 'node:fs/promises';
import type { RepoFacts } from '@shared/git-write';
import { type LandCheck, type LandStop, madeAgain, type WorktreeLeave, type WorktreeStay } from '@shared/own-worktree';
import { isBelow } from '@shared/paths';
import { currentPlatform } from '@shared/platform';
import type { ScmWorktree } from '@shared/scm';
import { join, toOut } from '../cpath';
import { mergeAgainst, oidOf, probeDefault, probeDefaultRef, within } from './compare';
import { runGit } from './exec';
import type { StatusChange } from './parse';
import { type MergeChange, tryMerge } from './try-merge';

export interface LandReads {
  facts(root: string): Promise<RepoFacts>;
  status(root: string): Promise<StatusChange[]>;
  worktrees(root: string): Promise<ScmWorktree[]>;
  /** What leads out of a worktree and would be emptied with it (linkOut). */
  linkOut(root: string): Promise<string | null>;
  /** The working tree as the window lists it, null when it doesn't have it. */
  listed(root: string): Promise<string | null>;
  /** The terminals that are in it now, wherever they started; `own`: this window's. */
  inside(root: string): Promise<{ id: string; title: string; own: boolean }[]>;
}

/** The repository's default branch as a local one, with its commit: where a session's worktree starts and what it lands into. */
export async function localBase(root: string): Promise<{ base: string; oid: string } | null> {
  const def = await probeDefault(root).catch(() => null);
  const oid = def && await oidOf(root, `refs/heads/${def.base}`);
  return def && oid ? { base: def.base, oid } : null;
}

/** What a merge stopped half-way there was merging. */
export const mergingNow = (root: string): Promise<string | null> => oidOf(root, 'MERGE_HEAD');

const names = (changes: readonly StatusChange[]): string[] => changes.map((c) => c.rel).sort();
const kindOf = (path: string) => lstat(path).then((s) => (s.isDirectory() ? 'folder' : 'file'), () => null);

/**
 * What is on the disk where the merge puts its new files. git keeps from writing over a file it would show as new; one it
 * ignores (a build's output, a local .env) it replaces without a word.
 */
async function writtenOver(into: string, changes: readonly MergeChange[]): Promise<string[]> {
  // A file the merge takes away is git's own: a new one may take its place, or its name in another case.
  const goes = new Set(changes.filter((c) => c.does === 'remove').map((c) => c.rel.toLowerCase()));
  const folders = new Map<string, Promise<'folder' | 'file' | null>>();
  const kept = async (rel: string): Promise<string | null> => {
    for (let i = rel.indexOf('/'); i >= 0; i = rel.indexOf('/', i + 1)) {
      const dir = rel.slice(0, i);
      if (!folders.has(dir)) folders.set(dir, kindOf(join(into, dir)));
      const kind = await folders.get(dir);
      if (kind !== 'folder') return kind === null || goes.has(dir.toLowerCase()) ? null : dir;
    }
    const kind = await kindOf(join(into, rel));
    if (kind !== 'folder') return kind === null || goes.has(rel.toLowerCase()) ? null : rel;
    const files = await readdir(join(into, rel), { recursive: true, withFileTypes: true });
    return files.some((f) => !f.isDirectory() && !goes.has(join(f.parentPath, f.name).slice(into.length + 1).toLowerCase())) ? rel : null;
  };
  const found = await Promise.all(changes.filter((c) => c.does === 'add').map((c) => kept(c.rel)));
  return found.filter((x) => x !== null);
}

/** Why a merge that changes these can't go into the base's checkout now. */
async function inTheWay(base: string, changes: readonly MergeChange[], at: string, r: LandReads): Promise<{ into: string | null; stop: LandStop | null }> {
  const holder = (await r.worktrees(at)).find((w) => w.branch === base && !w.prunable);
  if (!holder) return { into: null, stop: { why: 'away' } };
  const into = await r.listed(holder.path);
  if (!into) return { into: null, stop: { why: 'outside', path: holder.path } };
  const { state } = await r.facts(into);
  if (state) return { into, stop: { why: 'state', root: into, state } };
  const files = new Set(changes.map((c) => c.rel));
  const own = await r.status(into);
  const over = await writtenOver(into, changes);
  const seen = new Set(own.map((c) => c.rel));
  const clash = new Set([...names(own.filter((c) => files.has(c.rel) || (c.origRel !== undefined && files.has(c.origRel)))), ...over.filter((f) => seen.has(f))]);
  if (clash.size > 0) return { into, stop: { why: 'overwrites', root: into, files: [...clash].sort() } };
  if (over.length > 0) return { into, stop: { why: 'ignored', root: into, files: over.sort() } };
  const staged = own.filter((c) => c.stage !== 'none');
  return { into, stop: staged.length > 0 ? { why: 'staged', root: into, files: names(staged) } : null };
}

/** The branch that already has what a worktree's has: the default one here, or the remote's (a pull request merged there). */
async function hasItAll(root: string): Promise<Pick<WorktreeLeave, 'base' | 'branch'> | null> {
  const def = await probeDefaultRef(root);
  if (!def) return null;
  const sides = [...(def.local ? [{ ref: def.base, base: def.base, oid: def.local }] : []), def];
  const found = await Promise.all(sides.map(async (d) => ({ base: d.ref, merge: await mergeAgainst(root, d) })));
  const at = found.find((x) => x.merge?.commits === 0) ?? found.find((x) => x.merge?.merged);
  return at ? { base: at.base, branch: at.merge!.commits === 0 } : null;
}

/** What git has of a worktree's files: a letter for how it looks at each (`ls-files -v`), its mode, its blob. */
interface Tracked { rel: string; tag: string; mode: string; oid: string }
async function trackedIn(root: string): Promise<Tracked[]> {
  const out = await runGit(root, ['ls-files', '-v', '-s', '-z'], { maxBytes: 256 * 1024 * 1024, timeoutMs: 60_000 });
  return out.split('\0').filter(Boolean).map((l) => {
    const tab = l.indexOf('\t');
    const [tag = '', mode = '', oid = ''] = l.slice(0, tab).split(' ');
    return { rel: l.slice(tab + 1), tag, mode, oid };
  });
}

/** Its submodules are checked out, or a repository committed as a link is there: git never takes such a worktree away by itself. */
async function hasSubmodules(root: string): Promise<boolean> {
  try {
    const dir = (await runGit(root, ['rev-parse', '--path-format=absolute', '--git-dir'])).trim();
    if (await kindOf(join(dir, 'modules')) === 'folder') return true;
    const links = (await trackedIn(root)).filter((f) => f.mode === '160000');
    return (await Promise.all(links.map((f) => kindOf(join(root, f.rel, '.git'))))).some((k) => k !== null);
  } catch {
    return false;
  }
}

/** A file as git would keep it: its blob's id, whichever line ends it has on the disk. */
async function isBlob(path: string, oid: string): Promise<boolean> {
  const s = await lstat(path).catch(() => null);
  if (!s || s.isDirectory()) return true;
  const data = s.isSymbolicLink() ? Buffer.from(await readlink(path)) : await readFile(path);
  const is = (b: Buffer) => createHash(oid.length === 64 ? 'sha256' : 'sha1').update(`blob ${b.length}\0`).update(b).digest('hex') === oid;
  return is(data) || (data.includes('\r\n') && is(Buffer.from(data.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')));
}

/** Files changed there that git doesn't list: it was told to take them as they were (a small letter) or to skip them (S). */
async function hiddenEdits(root: string): Promise<string[]> {
  const told = (await trackedIn(root)).filter((f) => f.mode !== '160000' && (f.tag === 'S' || /[a-z]/.test(f.tag)));
  const same = await Promise.all(told.map((f) => isBlob(join(root, f.rel), f.oid)));
  return told.filter((_, i) => !same[i]).map((f) => f.rel).sort();
}

/** The paths git ignores there; a folder, once for all that is in it, ends with `/`. */
const ignoredIn = async (root: string): Promise<string[]> =>
  (await runGit(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory', '-z'])).split('\0').filter(Boolean);

/** How deep an ignored folder is looked into: what an install put there (a scope's packages too), not what is in each. */
const LOOK = 2;
/** The first thing in a folder, or in the ones in it, that is `what`; its path. */
async function firstIn(dir: string, what: (at: string, x: Dirent) => boolean | Promise<boolean>, left = LOOK): Promise<string | null> {
  const all = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const x of all) if (await what(join(dir, x.name), x)) return join(dir, x.name);
  if (left === 0) return null;
  return (await Promise.all(all.filter((x) => x.isDirectory()).map((x) => firstIn(join(dir, x.name), what, left - 1)))).find((x) => x !== null) ?? null;
}

/**
 * Windows: a link to a folder outside the worktree, among what git ignores there. Git before 2.54 goes through such a
 * link as it takes the worktree away and empties the other side, a `node_modules` that leads to the main checkout's; a
 * later one stops at it, and leaves the folder there saying all went well.
 */
export async function linkOut(root: string): Promise<string | null> {
  if (currentPlatform() !== 'win32') return null;
  const out = async (path: string): Promise<boolean> => {
    const to = await realpath(path).then(toOut, () => null);
    return to !== null && !isBelow(root, to);
  };
  for (const rel of await ignoredIn(root)) {
    const path = join(root, rel.replace(/\/$/, ''));
    const s = await lstat(path).catch(() => null);
    const found = s?.isSymbolicLink() ? (await out(path) ? path : null) : s?.isDirectory() ? await firstIn(path, (at, x) => x.isSymbolicLink() && out(at)) : null;
    if (found) return found.slice(root.length + 1);
  }
  return null;
}

/** Why git, or what is in it, keeps a worktree of `list` where it is; null: it can go. */
export async function whyItStays(root: string, list: readonly ScmWorktree[], r: Pick<LandReads, 'facts' | 'status' | 'linkOut'>): Promise<WorktreeStay | null> {
  if (list.find((w) => w.path === root)?.locked) return { why: 'locked' };
  if (!list.some((w) => w.path !== root && !w.bare && !w.prunable)) return { why: 'alone' };
  const inner = list.find((w) => !w.prunable && isBelow(root, w.path));
  if (inner) return { why: 'holds', path: inner.path };
  const left = await r.status(root);
  if (left.length > 0) return { why: 'uncommitted', files: names(left) };
  const { state } = await r.facts(root);
  if (state) return { why: 'state', state };
  if (await hasSubmodules(root)) return { why: 'submodules' };
  const path = await r.linkOut(root);
  return path === null ? null : { why: 'linked', path };
}

const SAME_MAX = 1024 * 1024;
/** The same file in both places, or a link to somewhere else: nothing is lost with it. */
async function copyOf(path: string, of: string | null): Promise<boolean> {
  const s = await lstat(path).catch(() => null);
  if (!s || s.isSymbolicLink()) return true;
  const o = of && await lstat(of).catch(() => null);
  if (!o || !o.isFile() || o.size !== s.size || s.size > SAME_MAX) return false;
  const [a, b] = await Promise.all([readFile(path), readFile(of)]);
  return a.equals(b);
}

/** Claude's folder in a worktree when all of it is what it keeps by itself: the approvals given, a place for worktrees with none. */
const onlyClaudes = async (dir: string): Promise<boolean> =>
  (await Promise.all((await readdir(dir)).map(async (x) => x === 'settings.local.json' || (x === 'worktrees' && (await readdir(join(dir, x))).length === 0)))).every(Boolean);

/** The files git ignores there that nothing would make again, and the main checkout has no copy of. */
async function ignoredFiles(root: string, main: string | null): Promise<string[]> {
  const all = await ignoredIn(root);
  const lost = await Promise.all(all.map(async (rel) => {
    const path = join(root, rel);
    // A repository in what an install made is somebody's work, whatever the folder's name.
    if (madeAgain(rel)) return rel.endsWith('/') && await firstIn(path, (_, x) => x.name === '.git') !== null;
    if (/(?:^|\/)\.claude\/$/.test(rel)) return !(await onlyClaudes(path));
    return rel.endsWith('/') || !(await copyOf(path, main && join(main, rel)));
  }));
  return all.filter((_, i) => lost[i]).sort();
}

async function readLeave(root: string, has: Pick<WorktreeLeave, 'base' | 'branch'>, r: LandReads): Promise<WorktreeLeave> {
  const list = await r.worktrees(root);
  const main = list[0] && !list[0].bare ? list[0].path : null;
  const [stays, ignored, hidden, inside] = await Promise.all([whyItStays(root, list, r), ignoredFiles(root, main), hiddenEdits(root), r.inside(root)]);
  const others = inside.filter((x) => !x.own).map((x) => x.title);
  return { ...has, stays: stays ?? (others.length > 0 ? { why: 'used', titles: others } : null), ignored, hidden, terminals: inside.filter((x) => x.own).map((x) => x.id) };
}

/** What there is to land, and the files its merge changes in the base's checkout. */
export interface LandRead { check: LandCheck; changes: readonly MergeChange[] }

const only = (check: LandCheck): LandRead => ({ check, changes: [] });

async function read(root: string, r: LandReads): Promise<LandRead> {
  const f = await r.facts(root);
  if (!f.branch || !f.head) return only({ ok: false, reason: 'detached' });
  const def = await probeDefault(root);
  if (!def) return only({ ok: false, reason: 'no-base' });
  if (f.branch === def.base) return only({ ok: false, reason: 'on-base' });
  const has = await hasItAll(root);
  if (has) return only({ ok: false, reason: 'nothing', leave: await readLeave(root, has, r) });
  const base = await localBase(root);
  if (!base) return only({ ok: false, reason: 'no-base' });
  const merge = await mergeAgainst(root, { ref: `refs/heads/${base.base}`, ...base });
  if (!merge) return only({ ok: false, reason: 'error' });
  const plan = { branch: f.branch, base: base.base, into: null, at: { branch: f.head, base: base.oid }, commits: merge.commits, files: merge.files.length + merge.truncated, conflicts: [], stop: null };
  if (f.state) return only({ ok: true, plan: { ...plan, stop: { why: 'state', root, state: f.state } } });
  const left = await r.status(root);
  if (left.length > 0) return only({ ok: true, plan: { ...plan, stop: { why: 'uncommitted', files: names(left) } } });
  const tried = await tryMerge(root, base.oid, f.head);
  if (!tried) return only({ ok: false, reason: 'old-git' });
  if (tried.conflicts.length > 0) return only({ ok: true, plan: { ...plan, conflicts: tried.conflicts } });
  return { check: { ok: true, plan: { ...plan, ...await inTheWay(base.base, tried.changes, root, r) } }, changes: tried.changes };
}

export const readLand = (root: string, r: LandReads): Promise<LandRead> => read(root, r).catch(() => only({ ok: false, reason: 'error' }));

/** A branch has all of `oid`: the default one here, or the remote's. */
export async function keptElsewhere(root: string, oid: string): Promise<boolean> {
  const def = await probeDefaultRef(root).catch(() => null);
  if (!def) return false;
  return (await Promise.all([def.oid, ...(def.local ? [def.local] : [])].map((of) => within(root, oid, of)))).some(Boolean);
}
