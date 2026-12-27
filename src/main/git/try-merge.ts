// A merge tried apart, for Land: git's own, in a folder of its own.
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { parseRawDiff } from '@shared/git-history';
import { join } from '../cpath';
import { OID } from './compare';
import { DIFF_GUARDS, MERGE_DRIVERS_ARGS, gitEnv, runGit, withConfig } from './exec';

/** What the merge would change in the first commit's checkout: a file it adds, takes away or writes again, and its mode and blob then. */
export interface MergeChange { rel: string; does: 'add' | 'remove' | 'write'; to: string }
/** The files both sides changed in the same lines; with none, what the merge changes. */
export interface TriedMerge { conflicts: string[]; changes: MergeChange[] }

/** A diff's files with their modes and blobs, a rename as the two it is. */
const RAW = ['--no-renames', '--raw', '--no-abbrev', '-z'];
const changesOf = (raw: string): MergeChange[] =>
  parseRawDiff(raw, '').map((c) => ({ rel: c.rel, does: c.kind === 'A' ? 'add' : c.kind === 'D' ? 'remove' : 'write', to: `${c.newMode} ${c.newOid}` }));

/** Everything staged in `root` is what the merge under way there put in: nobody has staged anything of their own since. */
export async function onlyMerged(root: string, changes: readonly MergeChange[]): Promise<boolean> {
  const merged = new Map(changes.map((c) => [c.rel, c.to]));
  return changesOf(await runGit(root, ['diff', ...DIFF_GUARDS, '--cached', ...RAW, '--'])).every((c) => merged.get(c.rel) === c.to);
}

/** A path in GIT_ALTERNATE_OBJECT_DIRECTORIES: quoted when it holds the separator or a quote. */
const alternate = (p: string): string => (/[:;"\\]/.test(p) ? `"${p.replace(/["\\]/g, '\\$&')}"` : p);

/**
 * The merge drivers configured (`merge.<name>.driver`), each one made to fail: they are programs, free to write where
 * they like. A file one of them would merge reads as a conflict, which a merge for real then solves with it. `true`
 * (keep ours), which does nothing, stays.
 */
async function withoutDrivers(repo: string): Promise<[string, string][]> {
  const set = await runGit(repo, [...MERGE_DRIVERS_ARGS]).catch(() => '');
  return set.split('\0').map((x) => [x.slice(0, x.indexOf('\n')), x.slice(x.indexOf('\n') + 1)] as const)
    .filter(([key, command]) => key !== '' && command.trim() !== 'true').map(([key]) => [key, 'false']);
}

interface Ran { code: number; out: string; err: string }
const git = (repo: string, args: string[], env: NodeJS.ProcessEnv): Promise<Ran> => new Promise((resolve, reject) => {
  execFile('git', ['-C', repo, ...args], { env, windowsHide: true, timeout: 60_000, maxBuffer: 20 * 1024 * 1024, encoding: 'utf8' }, (err, out, stderr) => {
    if (err && typeof err.code !== 'number') { reject(new Error(`git ${args[0]}: ${err.message}`)); return; }
    resolve({ code: err ? Number(err.code) : 0, out, err: stderr });
  });
});

/**
 * Merges two commits apart (`git merge-tree`): the files that conflict, or what the merge changes from `ours`; null when
 * this git is older than 2.38 and can't. It touches no file, no ref and no index, runs no merge driver, and the objects
 * it makes go to a folder of its own that is removed after: nothing of it stays in the repository.
 */
export async function tryMerge(repo: string, ours: string, theirs: string): Promise<TriedMerge | null> {
  if (!OID.test(ours) || !OID.test(theirs)) throw new Error('git merge-tree: two commit ids are needed');
  const common = (await runGit(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
  const own = await mkdtemp(join(tmpdir(), 'atl-merge-'));
  try {
    const env = withConfig({ ...gitEnv(), GIT_OBJECT_DIRECTORY: own, GIT_ALTERNATE_OBJECT_DIRECTORIES: alternate(join(common, 'objects')) }, await withoutDrivers(repo));
    const tried = await git(repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs], env);
    const [tree = '', ...files] = tried.out.split('\0');
    // 0 clean, 1 conflicts (the tree, then a name for each); an older git knows neither option nor form.
    if (tried.code === 1) return { conflicts: [...new Set(files.filter(Boolean))], changes: [] };
    if (tried.code === 129 || /unknown (?:option|rev)|usage: git merge-tree/.test(tried.err)) return null;
    if (tried.code !== 0 || !OID.test(tree.trim())) throw new Error(`git merge-tree: ${tried.err.trim() || tried.code}`);
    // Read before the folder goes: the merged tree is only there.
    const diff = await git(repo, ['diff', ...DIFF_GUARDS, ...RAW, ours, tree.trim(), '--'], env);
    if (diff.code !== 0) throw new Error(`git diff: ${diff.err.trim() || diff.code}`);
    return { conflicts: [], changes: changesOf(diff.out) };
  } finally {
    await rm(own, { recursive: true, force: true }).catch(() => { /* the system empties its temp folder */ });
  }
}
