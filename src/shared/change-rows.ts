import type { FileChange, RepoStatus } from './git';
import { isUnsure, type Attribution, type OtherSession, type PickReason } from './attribution';

/**
 * Who touched a row's file. Unsure entries (`unclear`: the candidates' names; `maybe`) also carry what "Why unsure"
 * shows: `ids` (the candidates' terminal ids, sorted), `at` (the status read that saw the change) and the call
 * (`changedAt`, `command`, `callStart`, `callEnd`). `resolved`: the user said it was this session.
 */
export interface ChangeBy {
  terminalId: string; color: string; title: string; via?: 'bash' | 'tool'; tool?: string; unclear?: string[]; maybe?: true;
  ids?: string[]; at?: number; changedAt?: number; command?: string; callStart?: number; callEnd?: number; resolved?: true;
  cwd?: string;
  /** Picked among several sessions: why, and over which. */
  by?: PickReason; over?: OtherSession[];
}
export interface ChangeRow extends FileChange { repo: string; by: ChangeBy[] }

/**
 * A main repo's untracked entry that is a shown working tree's folder is that tree's group, not a file: Changes and a
 * paired phone's list leave it out alike. A repo with nothing to hide stays the very same object.
 */
export function hideWorktreeFolders<R extends Pick<RepoStatus, 'root' | 'changes'>>(repos: R[]): R[] {
  const roots = new Set(repos.map((r) => r.root));
  return repos.map((r) => {
    const keep = r.changes.filter((c) => !(c.kind === '?' && roots.has(c.path.replace(/\/+$/, ''))));
    return keep.length === r.changes.length ? r : { ...r, changes: keep };
  });
}

export function buildRows(repos: Pick<RepoStatus, 'root' | 'changes'>[], attributions: Attribution[]): ChangeRow[] {
  const byPath = new Map<string, Attribution[]>();
  for (const a of attributions) byPath.set(a.path, [...(byPath.get(a.path) ?? []), a]);
  return repos.flatMap((r) => r.changes.map((c) => {
    const list = (byPath.get(c.path) ?? []).sort((x, y) => x.at - y.at);
    // An unclear entry names every candidate still known for this file (sorted, for a stable tooltip).
    const names = (ids: string[]) => ids.map((id) => list.find((x) => x.terminalId === id)?.title).filter((n): n is string => !!n).sort((x, y) => x.localeCompare(y));
    return {
      ...c, repo: r.root,
      by: list.map((a) => ({
        terminalId: a.terminalId, color: a.color, title: a.title,
        ...(a.via ? { via: a.via } : {}), ...(a.tool ? { tool: a.tool } : {}), ...(a.unclear ? { unclear: names(a.unclear) } : {}),
        ...(a.maybe ? { maybe: true as const } : {}), ...(a.resolved ? { resolved: true as const } : {}),
        ...(isUnsure(a) ? { ids: [...(a.unclear ?? [a.terminalId])].sort(), at: a.at } : {}), ...(a.by ? { at: a.at } : {}),
        ...(a.changedAt !== undefined ? { changedAt: a.changedAt } : {}), ...(a.command ? { command: a.command } : {}),
        ...(a.callStart !== undefined ? { callStart: a.callStart } : {}), ...(a.callEnd !== undefined ? { callEnd: a.callEnd } : {}),
        ...(a.cwd ? { cwd: a.cwd } : {}), ...(a.by && a.over ? { by: a.by, over: a.over } : {})
      }))
    };
  }));
}
