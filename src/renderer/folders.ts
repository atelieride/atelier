// Folders where a new session or terminal can start, and the label of a row that runs in a subfolder.

import type { FolderInfo } from '@shared/folders';
import { isBelow } from '@shared/paths';
import { folderLabel } from './folder-rel';

/**
 * A folder a picker offers. `root` and `group`, only for one of the window's extra folders: that folder as the window
 * keeps it and its name. Without them `rel` is relative to the window's own folder ('' is the window's folder itself).
 */
export interface FolderChoice { path: string; rel: string; label: string; hint: string; repo: boolean; root?: string; group?: string }

const SKIPPED = new Set(['.git', 'node_modules']);
const trim = (p: string) => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p);

function relUnder(p: string, root: string): string | null {
  const r = trim(root);
  if (p === r) return '';
  return isBelow(r, p) ? p.slice(r.length + 1) : null;
}

/**
 * Path of the folder relative to the project root, with a trailing slash ("api/", "apps/web/"); null for the root
 * itself, for folders outside it and when unknown. Claude reports the real path, so the real root counts too.
 */
export function relativeCwd(cwd: string | null | undefined, root: string | null | undefined, realRoot: string | null | undefined): string | null {
  if (!cwd || !root) return null;
  const c = trim(cwd);
  const rel = relUnder(c, root) ?? (realRoot ? relUnder(c, realRoot) : null);
  return rel ? `${rel}/` : null;
}

/**
 * What a row's folder chip says for a cwd: a subfolder of the project as relativeCwd says ("api/"), a place in one of
 * the window's extra folders by that folder's name ("n8n", "n8n/sub"); null for the project's own folder and elsewhere.
 */
export function cwdLabel(cwd: string | null | undefined, project: { root: string; realRoot: string } | null | undefined, folders: readonly FolderInfo[]): string | null {
  if (!cwd || !project) return null;
  return relativeCwd(cwd, project.root, project.realRoot) ?? folderLabel(folders, trim(cwd));
}

/** Keeps the end of a long label ("…/apps/web/"), cut at a folder boundary when one fits. */
export function truncateLeft(label: string, max: number): string {
  if (label.length <= max) return label;
  const tail = label.slice(label.length - (max - 1));
  const cut = tail.indexOf('/');
  return `…${cut >= 0 && cut < tail.length - 1 ? tail.slice(cut) : tail}`;
}

/**
 * The window's folders for the folder pickers, grouped by folder: the window's own first, then each extra folder (when
 * given; automations stay on the window's folder and give none) in the window's order. In each, its root first, then
 * git repos, then the other folders, from the folder index (`files.folders()`: empty folders too, no git-ignored or
 * build folders; an extra folder's entries carry its root) plus the repo roots. Index and repo paths are real paths;
 * the result uses the window's spelling of each folder. A missing extra folder offers nothing.
 */
export function folderChoices(o: {
  folders: { rel: string; root?: string }[]; repos: { root: string; branch: string | null }[]; root: string; realRoot: string; name: string;
  extras?: readonly FolderInfo[];
}): FolderChoice[] {
  const own = group(o.folders.filter((f) => f.root === undefined), o.repos, trim(o.root), o.realRoot, o.name);
  const extras = (o.extras ?? []).filter((x) => !x.missing).flatMap((x) =>
    group(o.folders.filter((f) => f.root === x.path), o.repos, trim(x.path), x.realPath, x.name).map((c) => ({ ...c, root: x.path, group: x.name })));
  return [...own, ...extras];
}

function group(folders: { rel: string }[], repos: { root: string; branch: string | null }[], root: string, realRoot: string, name: string): FolderChoice[] {
  const branches = new Map<string, string | null>();
  for (const r of repos) { const rel = relUnder(r.root, realRoot); if (rel !== null) branches.set(rel, r.branch); }
  const dirs = new Set<string>(branches.keys());
  for (const f of folders) {
    const parts = f.rel.split('/');
    for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  const kept = [...dirs].filter((rel) => rel !== '' && !rel.split('/').some((c) => SKIPPED.has(c)));
  const byRel = (a: string, b: string) => a.localeCompare(b);
  const inRepos = kept.filter((rel) => branches.has(rel)).sort(byRel);
  const others = kept.filter((rel) => !branches.has(rel)).sort(byRel);
  return [
    { path: root, rel: '', label: name, hint: './', repo: branches.has('') },
    ...inRepos.map((rel) => ({ path: `${root}/${rel}`, rel, label: `${rel}/`, hint: branches.get(rel) ?? 'repo', repo: true })),
    ...others.map((rel) => ({ path: `${root}/${rel}`, rel, label: `${rel}/`, hint: '', repo: false }))
  ];
}

/** How a picked folder reads: the window's as its label ("api/", the project's name), an extra's under its name. */
export const choiceName = (c: FolderChoice): string => (c.group ? (c.rel ? `${c.group}/${c.rel}` : c.group) : c.label);

/** What a picker's query matches: the window's folders by their path ("./" for its own), an extra's under its name. */
export const choiceKey = (c: FolderChoice): string => (c.group ? `${c.group}/${c.rel ? `${c.rel}/` : ''}` : c.rel ? `${c.rel}/` : './');
