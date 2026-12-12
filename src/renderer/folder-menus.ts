// A window's folders as Files shows them, one section each: the section's menu, and adding and removing a folder from
// anywhere (the File menu, the palette, Files' head, the window chip).
import type { FolderInfo } from '@shared/folders';
import { toNative } from '@shared/paths';
import { copyText } from './clipboard';
import { inUse, useOf } from './folder-use';
import { t } from './i18n/en';
import { tf } from './folders-copy';
import type { MenuItem } from './menu-model';
import { projectColorItems } from './project-color-menu';
import { useApp } from './store';
import { wsColorVar } from './workspace-view';
import { WS_COLOR_ORDER } from './workspaces';

const st = () => useApp.getState();
const f = tf;

/** A section of Files: the window's own folder (`primary`, its color the project's) or one of its extra folders. */
export interface SectionOf { path: string; name: string; color: number | null; primary: boolean; missing?: boolean }

/** Find in Folder…: Find in Files searching this folder alone (its store loads on first use). */
async function findIn(path: string): Promise<void> {
  const { openFindInFolder } = await import('./search/open');
  openFindInFolder(path);
}

/** A section's menu (its "…" button, and right-click on its head). A missing folder keeps Copy Path and Remove. */
export function folderSectionMenu(s: SectionOf): MenuItem[] {
  const copy: MenuItem = { id: 'copy-path', label: t.menu.copyPath, run: () => void copyText(toNative(s.path)) };
  const remove: MenuItem[] = s.primary ? [] : ['sep', { id: 'remove-folder', label: f.remove, icon: 'x', danger: true, run: () => void removeFolderFromWindow(s.path) }];
  if (s.missing) return [copy, ...remove];
  const colors: MenuItem[] = s.primary
    ? projectColorItems()
    : WS_COLOR_ORDER.map((c) => ({
      id: `folder-color:${c}`, label: t.ws.colors[c - 1]!, swatch: wsColorVar(c), checked: s.color === c, radio: true as const,
      run: () => void window.atelier.folders.color(s.path, c)
    }));
  return [
    { id: 'new-file', label: t.menu.newFile, icon: 'plus', run: () => st().startTreeEdit({ mode: 'new-file', dir: s.path }) },
    { id: 'new-folder', label: t.menu.newFolder, icon: 'files', run: () => st().startTreeEdit({ mode: 'new-folder', dir: s.path }) },
    'sep',
    { id: 'find-in-folder', label: f.findIn, icon: 'search', run: () => void findIn(s.path) },
    { id: 'reveal-finder', label: t.menu.revealInFinder, icon: 'folderOpen', run: () => void (s.primary ? window.atelier.revealProject() : window.atelier.reveal(s.path)) },
    copy,
    'sep',
    ...(s.primary ? [] : [{ id: 'own-window', label: f.ownWindow, icon: 'window' as const, run: () => void window.atelier.folders.openOwn(s.path) }]),
    { id: 'folder-color', label: f.color, ...(s.color ? { swatch: wsColorVar(s.color) } : {}), run: () => {}, submenu: colors },
    ...remove
  ];
}

/**
 * Add Folder to Window…: main's open panel picks it. From Files its section comes into view; from anywhere else a
 * toast says it was added. A refusal says why; Cancel says nothing. The folder added, or null.
 */
export async function addFolderToWindow(o: { fromFiles: boolean }): Promise<FolderInfo | null> {
  const r = await window.atelier.folders.add();
  if (!r || 'canceled' in r) return null;
  if (!r.ok) { st().showToast(f.refused[r.reason], undefined, 'info'); return null; }
  if (r.absorbed.length) st().showToast(f.absorbed(r.folder.name, r.absorbed.join('”, “')), undefined, 'info');
  else if (!o.fromFiles) st().showToast(f.added(r.folder.name), undefined, 'info');
  if (o.fromFiles) st().revealFolder(r.folder.path);
  return r.folder;
}

/** Whether something uses the window's extra folder now (sessions, terminals, workspaces, open files). */
export function folderInUse(path: string): boolean {
  const s = st();
  const folder = s.folders.find((x) => x.path === path);
  return !!folder && inUse(useOf(s, folder));
}

/**
 * Remove Folder from Window: nothing uses it, gone at once and a toast's Undo adds it back with its color; something
 * does, a sheet asks what to do with that first.
 */
export async function removeFolderFromWindow(path: string): Promise<void> {
  if (folderInUse(path)) { st().setFolderRemove(path); return; }
  const name = st().folders.find((x) => x.path === path)?.name ?? path;
  const r = await window.atelier.folders.remove(path);
  if (!r?.ok) return;
  st().showToast(f.removed(name), { label: t.comments.undo, run: () => void window.atelier.folders.undo(r.undo) }, 'info');
}
