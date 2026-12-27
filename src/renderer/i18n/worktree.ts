// The words of a session's own worktree and of Land, apart from en.ts so they load with them (lazy) and stay out of the
// live demo's first paint. The setting's and the menus' words stay in en.ts.
import { WORKTREES_DIR } from '@shared/own-worktree';

const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
/** `a`, `a and b`, `a, b and 3 more`. */
const listed = (names: readonly string[]) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ').replace(/, ([^,]*)$/, ' and $1'));

export const tw = {
  own: 'Own worktree',
  section: 'Worktree',
  /** Around the branch's and the base's names. */
  newBranch: 'New branch ',
  from: ' from ',
  shared: 'In the project’s checkout, with the other sessions',
  setUp: 'Set-up…',
  setUpTip: 'What runs in a new worktree before Claude',
  setUpThen: 'Then ',
  noSetUp: 'Nothing to set it up with',
  /** After ⇧↵: starts it the other way, this once. */
  without: 'without it',
  with: 'with it',
  repo: 'Repository',
  /** On, with a repository here and none it can come from. */
  nowhere: 'No worktree can be made here',
  none: {
    reading: 'Atelier is still looking for the repositories in this folder. Try again in a moment.',
    'no-base': 'The repository has no default branch to start from: main, master, or the one origin/HEAD points to.',
    outside: 'The repository’s main checkout isn’t in this window, and a worktree is made from there.',
    'read-only': 'Atelier’s git is read-only (Settings › Source control).',
    error: 'git couldn’t tell where a worktree could start. Try again in a moment.'
  },
  notIgnored: (repo: string) => `${WORKTREES_DIR} isn’t ignored in ${repo}: git will list it there as a new folder.`,
  making: (branch: string) => `Making the worktree ${branch}…`,

  // Land
  land: 'Land',
  landTitle: (branch: string) => `Land ${branch}`,
  removeTitle: (branch: string) => `Remove worktree ${branch}`,
  reading: 'Trying the merge apart…',
  commits: (n: number) => `${n} ${n === 1 ? 'commit' : 'commits'}`,
  files,
  more: (n: number) => `and ${n} more`,
  clean: (base: string) => `Nothing in the way: it merges into ${base} as it is`,
  cleanNote: (base: string, where: string) => `The merge goes into ${base} in ${where}. Nothing is pushed.`,
  landing: 'Landing…',
  moved: 'Something changed since you looked. This is how it is now.',
  conflicts: (n: number, base: string) => `${base} changed the same lines in ${files(n)}`,
  conflictsNote: (who: string, base: string) => `${who} merges ${base} into its own branch, in the worktree: it keeps what both sides meant, runs the tests and commits. ${base} stays as it is until you land.`,
  newSession: 'A new session',
  handTo: (who: string) => `Hand It to ${who}`,
  handToNew: 'Hand It to a New Session',
  notNow: (who: string, why: string) => `${who}: ${why}`,
  sessionName: (branch: string) => `Merge ${branch}`,
  stop: {
    uncommitted: (n: number) => `${files(n)} not committed in the worktree would stay behind`,
    state: (state: string, name: string) => `A ${state} is under way in ${name}: finish it first`,
    away: (base: string) => `${base} isn’t checked out in any folder, so there is nowhere to merge it`,
    outside: (base: string, path: string) => `${base} is checked out in ${path}, outside this window`,
    overwrites: (base: string) => `${base}’s own changes, not committed, are in files this merge touches`,
    ignored: (base: string) => `Files git ignores in ${base}’s checkout are where this merge puts its own: move them away first`,
    staged: (base: string) => `${base} has staged changes: the merge would commit them too`
  },
  commitThem: 'Commit Them…',
  no: {
    gone: 'That worktree isn’t there any more.',
    'read-only': 'Atelier’s git is read-only (Settings › Source control).',
    detached: 'No branch is checked out in that worktree, so there is nothing to land.',
    'no-base': 'The repository has no default branch to land into.',
    'on-base': 'That is the default branch itself.',
    'old-git': 'Land tries the merge apart first, which needs git 2.38 or newer.',
    error: 'git couldn’t tell whether it merges. Try again in a moment.'
  },
  landed: (base: string, sha: string | null) => `Landed in ${base}${sha ? ` · ${sha.slice(0, 7)}` : ''}`,
  landedToast: (branch: string, base: string) => `${branch} landed in ${base}`,
  /** Nothing left to land: the branch that has it all has its very commits, or the same changes in others. */
  hasAll: (base: string, commits: boolean) => (commits ? `${base} has all of its commits` : `${base} has the same changes already, in commits of its own`),
  leaving: 'Looking at what would go with the worktree…',
  removeNote: (closes: string | null, branch: boolean) => `Removing it ${closes ? `closes ${closes} and ` : ''}deletes its folder${branch ? ' and its branch.' : '. Its branch stays.'}`,
  ignored: (names: readonly string[]) => `${listed(names)} ${names.length === 1 ? 'isn’t' : 'aren’t'} in git and will be deleted too`,
  hidden: (names: readonly string[]) => `Your changes to ${listed(names)}, which git was told not to look at, will be deleted too`,
  closesSessions: (names: readonly string[]) => (names.length <= 2 ? listed(names) : `${names.length} sessions`),
  closesTerminals: (n: number) => `${n} ${n === 1 ? 'terminal' : 'terminals'}`,
  busy: (who: readonly string[]) => `${listed(who)} ${who.length === 1 ? 'is' : 'are'} still at work`,
  runs: (what: string, where: string) => `${what} in ${where}`,
  stays: {
    uncommitted: (n: number) => `${files(n)} not committed in the worktree would be lost`,
    state: (state: string) => `A ${state} is under way in it: finish or abort it first`,
    linked: (path: string) => `${path} is a link to a folder outside, which Windows could empty with the worktree: delete the link first`,
    locked: 'git keeps this worktree: it is locked (git worktree unlock)',
    submodules: 'It has submodules checked out: git takes such a worktree away only from a terminal, with git worktree remove --force',
    alone: 'It is the only checkout of its repository',
    holds: (name: string) => `Another worktree, ${name}, is inside its folder: remove that one first`,
    used: (titles: readonly string[]) => `${listed(titles)}, in another window, ${titles.length === 1 ? 'is' : 'are'} in it: close ${titles.length === 1 ? 'it' : 'them'} first`
  },
  stillClosing: 'Something in the worktree is still closing. Try again in a moment.',
  remove: 'Remove Worktree',
  removing: 'Removing…',
  removed: (branch: string, too: boolean) => (too ? `${branch}: worktree and branch removed` : `${branch}: worktree removed, the branch is still there`),
  unsaved: (n: number) => `${files(n)} with unsaved changes ${n === 1 ? 'is' : 'are'} open in the worktree: save or close ${n === 1 ? 'it' : 'them'} first.`,
  keep: 'Keep It',
  cancel: 'Cancel',
  /** While it lands or goes: closing the sheet doesn’t stop it. */
  close: 'Close'
};
