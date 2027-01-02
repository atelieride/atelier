// The files Claude named, opened in the editor.
import { fileName } from '@shared/chat/step-words';
import { isAbsPath, toCanonical } from '@shared/paths';
import { relIn } from '../folder-rel';
import { tchat as tc } from '../i18n/chat';
import { useApp } from '../store';
import { awayFrom } from './markdown/named';

/** A path as it reads in this window: from the project, from one of its other folders by that one's name, or whole. */
export function pathHere(path: string): string {
  const { project, folders } = useApp.getState(), at = project && relIn(project, folders, path);
  return !at ? path : at.folder ? `${at.folder.name}/${at.rel}` : at.rel;
}

/** Whether a path leads to a file out of the window, as far as it says: whether it is there is known once it is opened. */
export const isAway = (path: string): boolean => awayFrom(path) && pathHere(path) === path;

/** The project's as it is; one in Claude's temp folder, or anywhere else, to be read only: main checks it, and says. */
async function find(path: string, cwd: string): Promise<{ path: string; rel: string } | null> {
  const { resolve, claudeTemp, outside } = window.atelier.files;
  const inside = await resolve(path, cwd).catch(() => null);
  if (inside || !(isAbsPath(path) || path.startsWith('~'))) return inside;
  const as = toCanonical(path);
  return await claudeTemp.open(as).catch(() => null) ?? await outside.open(as).catch(() => null);
}

/** `side`: in the pane beside. */
export async function openFileAt(path: string, cwd: string, line: number | null = null, mode?: 'diff' | 'side'): Promise<void> {
  const found = await find(path, cwd), s = useApp.getState();
  if (!found) { s.showToast(tc.fileGone(fileName(path))); return; }
  // It opens in the window: a past conversation's sheet, over it, makes way.
  s.readPast(null);
  if (mode === 'side') s.openFileToSide(found.path, found.rel, line);
  else s.openFile(found.path, found.rel, line, mode, { preview: true });
}
