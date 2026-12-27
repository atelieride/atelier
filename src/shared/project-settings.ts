// What a project has of its own: the Claude account and the model its new sessions start with, whether they get their own
// worktree and what sets one up, the theme its windows wear. Kept by project root in the settings, never read from a file of the project. Pure.
import { ACCOUNT_ID } from './claude-accounts';
import { cleanSetUp, OWN_WORKTREE, type OwnWorktree } from './own-worktree';
import { isAbsPath } from './paths';
import type { ClaudeModel, Settings } from './settings';
import { THEME_IDS, type ThemeId } from './themes';

/** An entry left out is the app's. */
export interface ProjectSettings {
  account?: string; theme?: ThemeId; model?: ClaudeModel; worktree?: OwnWorktree;
  /** Run in a new worktree before Claude (cleanSetUp's form). The app has none: every project needs another. */
  setUp?: string;
}
export type Projects = Record<string, ProjectSettings>;

/** The most projects with something of their own; past it, the ones changed longest ago go. */
export const PROJECTS_MAX = 300;
const MAX_ROOT = 1024;

const MODELS: readonly ClaudeModel[] = ['default', 'opus', 'sonnet', 'haiku'];
const VALID: { [K in keyof Required<ProjectSettings>]: (v: unknown) => boolean } = {
  account: (v) => typeof v === 'string' && ACCOUNT_ID.test(v),
  theme: (v) => THEME_IDS.includes(v as ThemeId),
  model: (v) => MODELS.includes(v as ClaudeModel),
  worktree: (v) => OWN_WORKTREE.includes(v as OwnWorktree),
  setUp: (v) => typeof v === 'string' && v !== '' && cleanSetUp(v) === v
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isRoot = (v: string): boolean => isAbsPath(v) && v.length <= MAX_ROOT && !v.includes('\u0000');
const isValid = ([k, v]: [string, unknown]): boolean => Object.hasOwn(VALID, k) && VALID[k as keyof ProjectSettings](v);

/** Whether `v` is a change a window may ask for: known roots and entries only (an empty project: back to the app's). */
export function isProjects(v: unknown): v is Projects {
  if (!isObj(v)) return false;
  const all = Object.entries(v);
  return all.length <= PROJECTS_MAX && all.every(([root, p]) => isRoot(root) && isObj(p) && Object.entries(p).every(isValid));
}

/** From the file (whatever it holds) to valid projects: those with something valid of their own, the latest kept. */
export function normalizeProjects(raw: unknown): Projects {
  if (!isObj(raw)) return {};
  const ok = Object.entries(raw).flatMap(([root, p]): [string, ProjectSettings][] => {
    const own = isRoot(root) && isObj(p) ? Object.entries(p).filter(isValid) : [];
    return own.length > 0 ? [[root, Object.fromEntries(own)]] : [];
  });
  return Object.fromEntries(ok.slice(-PROJECTS_MAX));
}

/**
 * `projects` with each one of `patch` as it says, whole, and moved to the end as the latest. The others stay: every
 * window writes its own project from its own copy of the settings, which may be older than the file.
 */
export function mergeProjects(projects: Projects, patch: Projects): Projects {
  return { ...Object.fromEntries(Object.entries(projects).filter(([root]) => !Object.hasOwn(patch, root))), ...patch };
}

/** Without the accounts that aren't there any more: a new one that takes the id back is not theirs. */
export function pruneProjects(projects: Projects, accounts: readonly string[]): Projects {
  if (Object.values(projects).every((p) => p.account === undefined || accounts.includes(p.account))) return projects;
  return normalizeProjects(Object.fromEntries(Object.entries(projects).map(([root, { account, ...rest }]) =>
    [root, account !== undefined && accounts.includes(account) ? { account, ...rest } : rest])));
}

const resolved = new WeakMap<Settings, Map<string, Settings>>();

/** The settings as they are in a project: the app's, with what the project has of its own on top. */
export function settingsFor(s: Settings, root: string | null | undefined): Settings {
  const own = root ? s.projects[root] : undefined;
  if (!root || !own) return s;
  let known = resolved.get(s);
  if (!known) resolved.set(s, known = new Map());
  let r = known.get(root);
  if (!r) {
    known.set(root, r = {
      ...s,
      ...(own.theme ? { theme: own.theme } : {}),
      ...(own.model ? { claudeModel: own.model } : {}),
      ...(own.worktree ? { sessionWorktree: own.worktree } : {}),
      ...(own.account ? { claudeAccounts: { ...s.claudeAccounts, newSession: own.account } } : {})
    });
  }
  return r;
}

/** What sets up a new worktree of the project, '' for nothing. */
export const setUpOf = (s: Settings, root: string | null | undefined): string => (root ? s.projects[root]?.setUp : undefined) ?? '';
