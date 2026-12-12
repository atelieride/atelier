// What uses an extra folder of the window: removing one nothing uses is undoable at once, removing one in use asks what
// to do with what uses it first.
import type { FolderInfo } from '@shared/folders';
import type { TerminalInfo } from '@shared/protocol';
import { folderOf } from './folder-rel';
import type { Workspace } from './workspaces';

/** Ids of the terminals and places, and paths of the open files, that use the folder. */
export interface FolderUse { sessions: string[]; terminals: string[]; places: string[]; tabs: string[]; unsaved: string[] }

export interface FolderUseState {
  folders: readonly FolderInfo[];
  terminals: readonly TerminalInfo[];
  /** Terminals already on their way out: they use nothing any more. */
  closing: Readonly<Record<string, true>>;
  ws: { list: readonly Workspace[] } | null;
  openFiles: readonly { path: string }[];
  dirty: Readonly<Record<string, boolean>>;
}

/**
 * What uses `folder` now: Claude sessions and terminals working in it (where Claude or the shell is, not where it
 * started), workspaces starting there with their activities (kept while workspaces are off too: they start there once
 * turned on), and its files' open tabs, the unsaved ones apart. Another folder's things, the window's own included,
 * never count.
 */
export function useOf(s: FolderUseState, folder: FolderInfo): FolderUse {
  const here = (p: string) => folderOf(s.folders, p)?.path === folder.path;
  const live = s.terminals.filter((x) => !s.closing[x.id] && here(x.session?.cwd ?? x.cwd));
  const starting = (s.ws?.list ?? []).filter((w) => !w.parent && w.folder !== null && here(w.folder)).map((w) => w.id);
  const places = (s.ws?.list ?? []).filter((w) => starting.includes(w.id) || (w.parent !== undefined && starting.includes(w.parent))).map((w) => w.id);
  const tabs = s.openFiles.map((f) => f.path).filter(here);
  return {
    sessions: live.filter((x) => x.session).map((x) => x.id),
    terminals: live.filter((x) => !x.session).map((x) => x.id),
    places,
    tabs,
    unsaved: tabs.filter((p) => s.dirty[p])
  };
}

export const inUse = (u: FolderUse): boolean => u.sessions.length + u.terminals.length + u.places.length + u.tabs.length > 0;
