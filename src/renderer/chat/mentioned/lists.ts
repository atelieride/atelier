// The lists of this window: one for each session that was looked at, kept for whoever comes back to it.
import { isAbsPath } from '@shared/paths';
import { taskLinkUrl } from '../../task-links';
import { relIn } from '../../folder-rel';
import { useApp } from '../../store';
import { isAway, pathHere } from '../files';
import { Mentions } from './list';

const MOST = 10;
const lists = new Map<string, Mentions>();
let heard = false;

/** The folder a session's names are read from. */
export function cwdOf(terminalId: string): string {
  const s = useApp.getState(), t = s.terminals.find((x) => x.id === terminalId);
  return t?.session?.cwd ?? t?.over?.cwd ?? t?.cwd ?? s.project?.root ?? '/';
}

/** The folder a file is looked for from: main looks in the one it is told, and a whole path is of one of the window's, whatever folder the session works in. */
export function folderOf(path: string, terminalId: string): string {
  const { project, folders } = useApp.getState(), at = project && relIn(project, folders, path);
  return at ? at.folder?.path ?? project.root : cwdOf(terminalId);
}

/** Whether a file is in no folder of the window: its path says so by itself, or is a whole one, of what is a file for certain. */
export const isElsewhere = (path: string, sure: boolean): boolean => isAway(path) || (sure && isAbsPath(path) && pathHere(path) === path);

export function mentionsOf(terminalId: string): Mentions {
  if (!heard) {
    heard = true;
    // The project's changes are read again a moment after its files change.
    useApp.subscribe((s, was) => { if (s.repos !== was.repos) for (const l of lists.values()) l.changed(); });
  }
  const list = lists.get(terminalId) ?? new Mentions(terminalId, {
    api: window.atelier.chat, on: window.atelier.on.chat, away: isElsewhere, here: pathHere,
    resolve: (path) => window.atelier.files.resolve(path, folderOf(path, terminalId)),
    task: () => { const link = useApp.getState().taskLinks[terminalId]; return link ? { url: taskLinkUrl(link), title: link.title } : null; }
  });
  // The one looked at last is the last to go.
  lists.delete(terminalId);
  lists.set(terminalId, list);
  if (lists.size > MOST) lists.delete(lists.keys().next().value!);
  return list;
}
