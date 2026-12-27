// A session in its own worktree: its branch's name, its folder and the command that sets it up; and Land, which brings a
// worktree's branch back: what main says of it, and the prompt that hands a merge with conflicts to Claude. Pure.
import { validBranchName } from './git-write';

/** Settings: no trace of it, a switch in New Session that starts off, or one that starts on. */
export type OwnWorktree = 'off' | 'offer' | 'on';
export const OWN_WORKTREE: readonly OwnWorktree[] = ['off', 'offer', 'on'];

/** A repository a session's worktree can come from: the branch it starts at, and whether git ignores the folder worktrees go in. */
export interface WorktreeBase { root: string; name: string; base: string; ignored: boolean }
/** Why none of the repositories here can: still being looked for, no default branch, their main checkout outside the window… */
export type NoWorktree = 'reading' | 'no-base' | 'outside' | 'read-only' | 'error';
/** With none, `why`; null where there is no repository at all. */
export interface WorktreeBases { bases: WorktreeBase[]; why: NoWorktree | null }

/** A worktree made for a session: `cwd`, where the session starts in it. */
export interface MadeWorktree { path: string; cwd: string; branch: string; base: string }

/** What stands in the way of a merge that has no conflicts. */
export type LandStop =
  /** The worktree has changes that would stay behind. */
  | { why: 'uncommitted'; files: string[] }
  /** A merge, a rebase… is under way there (`root`: the worktree or the base branch's checkout). */
  | { why: 'state'; root: string; state: string }
  /** The base branch is checked out nowhere, or in a folder this window doesn't have. */
  | { why: 'away' } | { why: 'outside'; path: string }
  /** The base branch's checkout has changes the merge would overwrite, files git ignores in its way, or staged ones. */
  | { why: 'overwrites' | 'ignored' | 'staged'; root: string; files: string[] };

export interface LandPlan {
  branch: string;
  base: string;
  /** The working tree that has the base branch checked out (null with 'away' and 'outside'). */
  into: string | null;
  /** The two commits this was read at: only they land. */
  at: { branch: string; base: string };
  commits: number;
  files: number;
  /** The files both sides changed in the same lines: Claude's to solve, whatever `stop` would be. */
  conflicts: string[];
  stop: LandStop | null;
}

/** Why a worktree can't be taken away. */
export type WorktreeStay =
  /** Changes nobody committed would go with it. */
  | { why: 'uncommitted'; files: string[] }
  /** A merge, a rebase… is under way in it. */
  | { why: 'state'; state: string }
  /** git keeps it: locked, with submodules of its own, or the only checkout there is. */
  | { why: 'locked' } | { why: 'submodules' } | { why: 'alone' }
  /** Windows: a link in it leads to a folder outside, which would be emptied with it. */
  | { why: 'linked'; path: string }
  /** Another worktree is inside its folder. */
  | { why: 'holds'; path: string }
  /** Terminals of other windows are at work in it. */
  | { why: 'used'; titles: string[] };

/** What taking a worktree away would do, once nothing of its branch is left to merge. */
export interface WorktreeLeave {
  /** The branch that has it all: main, or origin/main when it got there first. */
  base: string;
  /** Its branch goes too: `base` has its very commits. False: the same changes came in other ones (a squash). */
  branch: boolean;
  stays: WorktreeStay | null;
  /** Files git ignores that would go for good: not what a set-up makes again, nor copies of the main checkout's. */
  ignored: string[];
  /** Files changed there that git was told not to look at (`--skip-worktree`, `--assume-unchanged`): it doesn't list them. */
  hidden: string[];
  /** This window's terminals that are in it now, wherever they started. */
  terminals: string[];
}

export type LandCheck =
  | { ok: true; plan: LandPlan }
  | { ok: false; reason: 'nothing'; leave: WorktreeLeave }
  | { ok: false; reason: 'gone' | 'read-only' | 'detached' | 'no-base' | 'on-base' | 'old-git' | 'error' };

const BRANCH_MAX = 60;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The branch of a session: its name as one (`Billing tests` → billing-tests), or the day with none that can be. */
export function sessionBranch(name: string, now: Date): string {
  const slug = name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^a-z0-9._/-]+/g, '-').replace(/-{2,}/g, '-')
    .replace(/(^|\/)[-.]+/g, '$1').replace(/[-.]+(?=\/|$)/g, '').replace(/\/{2,}/g, '/').slice(0, BRANCH_MAX).replace(/^\/+|[-./]+$/g, '');
  return slug && validBranchName(slug) ? slug : `session-${MONTHS[now.getMonth()]}-${now.getDate()}`;
}

/** The names to try, the plain one first. */
export const branchTries = (branch: string): string[] => [branch, ...Array.from({ length: 98 }, (_, i) => `${branch}-${i + 2}`)];

/** A branch as a folder name: anything but letters, digits, `.`, `_`, `-` becomes one `-`; never hidden, never empty. */
export function worktreeSlug(branch: string): string {
  const slug = branch.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  return slug || 'worktree';
}

/** Where a repository's worktrees go: the convention Claude Code's --worktree uses. */
export const WORKTREES_DIR = '.claude/worktrees';
export const defaultWorktreePath = (base: string, branch: string): string => `${base}/${WORKTREES_DIR}/${worktreeSlug(branch)}`;

// What installs and builds make again: folders whose name no one gives to work of their own (never `tmp`, `out`, `vendor`,
// `.claude`: notes, plans and whole repositories are kept there), and files no one writes by hand.
const MADE_AGAIN = new Set(['node_modules', 'bower_components', 'Pods', '.venv', 'venv', '__pycache__', '.gradle', 'target', 'dist', 'build', 'coverage', 'DerivedData', '.next', '.nuxt', '.svelte-kit', '.astro', '.angular',
  '.turbo', '.parcel-cache', '.vite', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.nyc_output', '.dart_tool', '.expo', '.DS_Store', 'Thumbs.db', 'test-results', 'playwright-report']);
/** An ignored path (a folder ends with `/`) that an install, a build or a run would make again, or the approvals Claude keeps. */
export const madeAgain = (rel: string): boolean => rel.split('/').some((x) => MADE_AGAIN.has(x)) || /\.(?:log|pyc|class|o|tsbuildinfo)$/.test(rel) || rel.endsWith('.claude/settings.local.json');

/** The longest set-up command. */
export const SET_UP_MAX = 1000;
/** A set-up command as it is kept: one line, no control character (each would be a key pressed in the terminal). */
export const cleanSetUp = (command: string): string => command.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').trim().slice(0, SET_UP_MAX).trim();

const list = (files: readonly string[], max = 20): string =>
  files.slice(0, max).map((f) => `- ${f}`).join('\n') + (files.length > max ? `\n- and ${files.length - max} more` : '');

/** What Claude is asked when both sides changed the same lines: in the worktree, on its branch, nothing pushed. */
export function mergePrompt(p: Pick<LandPlan, 'branch' | 'base' | 'conflicts'>): string {
  return `Merge the branch \`${p.base}\` into this worktree's branch, \`${p.branch}\`: both changed the same lines in\n\n${list(p.conflicts)}\n\n`
    + 'Solve the conflicts so that what each side meant still holds, run the tests that cover these files, then commit the merge. '
    + `Work only in this worktree: don't touch the checkout of \`${p.base}\`, and don't push.`;
}
