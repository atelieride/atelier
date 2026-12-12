import { afterEach, beforeEach, expect, test } from 'vitest';
import type { MenuItem } from './menu-model';
import { addFolderToWindow, folderSectionMenu, removeFolderFromWindow } from './folder-menus';
import { useApp } from './store';

// The Files sections' menu (and the window's add and remove): what each folder offers, and what choosing does.

const g = globalThis as { window?: unknown };
let calls: unknown[][];
let addAnswer: unknown;

beforeEach(() => {
  calls = [];
  addAnswer = { ok: true, folder: { path: '/w/n8n', realPath: '/w/n8n', name: 'n8n', color: 3 }, absorbed: [] };
  const log = (name: string, out: unknown = true) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(out); };
  g.window = {
    atelier: {
      folders: { add: () => { calls.push(['add']); return Promise.resolve(addAnswer); }, remove: log('remove', { ok: true, undo: 'tok' }), undo: log('undo'), color: log('color'), openOwn: log('openOwn') },
      reveal: log('reveal'), revealProject: log('revealProject'),
      clipboard: { write: log('copy') },
      settings: { set: log('settings') }
    }
  };
  useApp.setState({ project: { root: '/p', name: 'web', realRoot: '/p' }, folders: [{ path: '/w/n8n', realPath: '/w/n8n', name: 'n8n', color: 3 }], toast: null, treeEdit: null });
});
afterEach(() => { delete g.window; });

const labels = (items: MenuItem[]) => items.map((i) => (i === 'sep' ? '—' : i.label));
const item = (items: MenuItem[], id: string) => { const i = items.find((x) => x !== 'sep' && x.id === id); if (!i || i === 'sep') throw new Error(`no ${id}`); return i; };

test('an extra folder\'s section: new file and folder, find, reveal, copy, its own window, color, remove', () => {
  const items = folderSectionMenu({ path: '/w/n8n', name: 'n8n', color: 3, primary: false });
  expect(labels(items)).toEqual(['New File…', 'New Folder…', '—', 'Find in Folder…', 'Reveal in Finder', 'Copy Path', '—', 'Open in Its Own Window', 'Color', '—', 'Remove Folder from Window…']);
  const colors = item(items, 'folder-color').submenu!;
  expect(colors).toHaveLength(12);
  expect(colors.filter((c) => c !== 'sep' && c.checked).map((c) => c !== 'sep' && c.id)).toEqual(['folder-color:3']);
  item(colors, 'folder-color:9').run();
  item(items, 'own-window').run();
  item(items, 'reveal-finder').run();
  expect(calls).toEqual([['color', '/w/n8n', 9], ['openOwn', '/w/n8n'], ['reveal', '/w/n8n']]);
  item(items, 'new-file').run();
  expect(useApp.getState().treeEdit).toEqual({ mode: 'new-file', dir: '/w/n8n' });
});

test('the window\'s own folder: no remove, no other window; its color is the project\'s', () => {
  const items = folderSectionMenu({ path: '/p', name: 'web', color: null, primary: true });
  expect(labels(items)).toEqual(['New File…', 'New Folder…', '—', 'Find in Folder…', 'Reveal in Finder', 'Copy Path', '—', 'Color']);
  expect(item(items, 'folder-color').submenu!.every((c) => c === 'sep' || c.id.startsWith('project-color:'))).toBe(true);
  item(items, 'reveal-finder').run();
  expect(calls).toEqual([['revealProject']]);
});

test('a missing folder offers what still makes sense: copy its path, remove it', () => {
  const items = folderSectionMenu({ path: '/w/n8n', name: 'n8n', color: 3, primary: false, missing: true });
  expect(labels(items)).toEqual(['Copy Path', '—', 'Remove Folder from Window…']);
});

test('remove: gone with a toast whose Undo adds it back', async () => {
  await removeFolderFromWindow('/w/n8n');
  expect(calls).toEqual([['remove', '/w/n8n']]);
  const toast = useApp.getState().toast!;
  expect(toast.text).toBe('Removed “n8n” from this window');
  expect(toast.action?.label).toBe('Undo');
  toast.action!.run();
  expect(calls).toEqual([['remove', '/w/n8n'], ['undo', 'tok']]);
});

test('add: a toast only when it didn\'t come from Files; a refusal says why', async () => {
  await addFolderToWindow({ fromFiles: false });
  expect(useApp.getState().toast?.text).toBe('Added “n8n” to this window');
  useApp.setState({ toast: null });
  await addFolderToWindow({ fromFiles: true });
  expect(useApp.getState().toast).toBeNull();
  expect(useApp.getState().folderReveal?.path).toBe('/w/n8n');
  addAnswer = { ok: false, reason: 'holds-primary' };
  await addFolderToWindow({ fromFiles: true });
  expect(useApp.getState().toast?.text).toBe('Holds this window\'s folder: open it in its own window instead');
  addAnswer = { canceled: true };
  useApp.setState({ toast: null });
  await addFolderToWindow({ fromFiles: false });
  expect(useApp.getState().toast).toBeNull();
});

test('an add that takes in folders already in the window says so', async () => {
  addAnswer = { ok: true, folder: { path: '/w', realPath: '/w', name: 'w', color: 3 }, absorbed: ['n8n'] };
  await addFolderToWindow({ fromFiles: false });
  expect(useApp.getState().toast?.text).toBe('Adds “w”, which holds “n8n”');
});
