// What this window's project has of its own (Project Settings…), and changing it.
import type { OwnWorktree } from '@shared/own-worktree';
import { settingsFor, setUpOf, type ProjectSettings } from '@shared/project-settings';
import { useApp, type AppState } from './store';

const NOTHING: ProjectSettings = {};

/** The project's own entries (a store selector): none without a project. */
export const ownOf = (s: { settings: { projects: Record<string, ProjectSettings> }; project: { root: string } | null }): ProjectSettings =>
  (s.project && s.settings.projects[s.project.root]) || NOTHING;

/** Saves the project's entries with `patch` on top; an entry given as undefined goes back to the app's. */
export function setOwn(patch: Partial<ProjectSettings>): void {
  const s = useApp.getState();
  if (!s.project) return;
  const own = Object.fromEntries(Object.entries({ ...ownOf(s), ...patch }).filter(([, v]) => v !== undefined));
  void window.atelier.settings.set({ projects: { [s.project.root]: own } });
}

/** Whether this window's project offers new sessions a worktree of their own, and Land with it. */
export const ownWorktreeOf = (s: AppState): OwnWorktree => settingsFor(s.settings, s.project?.root).sessionWorktree;

/** Whether Land… is offered here: with own worktrees, and a git Atelier may write to. */
export const landOffered = (s: AppState): boolean => s.settings.gitActions === 'on' && ownWorktreeOf(s) !== 'off';

/** What this window's project sets a new worktree up with ('' for nothing). */
export const setUpHere = (s: AppState): string => setUpOf(s.settings, s.project?.root);
