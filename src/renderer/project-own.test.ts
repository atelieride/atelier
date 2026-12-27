import { afterEach, beforeEach, expect, test } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings';
import { projectChipMenu } from './project-color-menu';
import { ownOf, setOwn } from './project-own';
import { useApp } from './store';

const root = '/work/shop';
const g = globalThis as { window?: unknown };
const sent: unknown[] = [];
const at = (projects: Settings['projects'], project: { root: string; name: string; realRoot: string } | null = { root, name: 'shop', realRoot: root }) =>
  useApp.setState({ project, settings: { ...DEFAULT_SETTINGS, projects }, settingsLoaded: true });

beforeEach(() => { g.window = { atelier: { settings: { set: (p: unknown) => { sent.push(p); return Promise.resolve(null); } } } }; });
afterEach(() => {
  delete g.window;
  sent.length = 0;
  useApp.setState({ project: null, settings: DEFAULT_SETTINGS, settingsLoaded: false, projectSettingsOpen: false });
});

test('what a project has of its own: nothing with none, the same object each time (a selector)', () => {
  at({ '/work/blog': { theme: 'ember' } });
  expect(ownOf(useApp.getState())).toEqual({});
  expect(ownOf(useApp.getState())).toBe(ownOf(useApp.getState()));
  at({ [root]: { theme: 'ember' } });
  expect(ownOf(useApp.getState())).toEqual({ theme: 'ember' });
  at({ [root]: { theme: 'ember' } }, null);
  expect(ownOf(useApp.getState())).toEqual({});
});

test('a change sends this project whole, never the window\'s copy of the others; an entry given back leaves it', () => {
  at({ '/work/blog': { model: 'haiku' }, [root]: { theme: 'ember', model: 'opus' } });
  setOwn({ account: 'work' });
  setOwn({ theme: undefined });
  setOwn({ theme: undefined, model: undefined });
  expect(sent).toEqual([
    { projects: { [root]: { theme: 'ember', model: 'opus', account: 'work' } } },
    { projects: { [root]: { model: 'opus' } } },
    { projects: { [root]: {} } }
  ]);
  at({}, null);
  setOwn({ theme: 'ember' });
  expect(sent).toHaveLength(3);
});

test('Project Settings… is in the project chip\'s menu, and closes what is over the window', () => {
  at({});
  useApp.setState({ settingsOpen: 'claude' });
  const item = projectChipMenu().find((i) => i !== 'sep' && i.id === 'project-settings');
  if (!item || item === 'sep') throw new Error('no Project Settings… in the menu');
  item.run();
  expect(useApp.getState()).toMatchObject({ projectSettingsOpen: true, settingsOpen: null });
});

test('one sheet at a time: Project Settings and the ones reached from it, or over it, take each other\'s place', () => {
  const s = () => useApp.getState();
  const others = { settings: [() => s().setSettingsOpen('appearance'), () => s().settingsOpen], theme: [() => s().setThemeSheet(true), () => s().themeSheet], font: [() => s().setFontSheet(true), () => s().fontSheet],
    session: [() => s().setNewSessionOpen(true), () => s().newSessionOpen], folder: [() => s().setFolderSheet({ kind: 'session' }), () => s().folderSheet] } as const;
  for (const [name, [open, isOpen]] of Object.entries(others)) {
    s().setProjectSettingsOpen(true);
    open();
    expect([name, s().projectSettingsOpen, !!isOpen()]).toEqual([name, false, true]);
    s().setProjectSettingsOpen(true);
    expect([name, s().projectSettingsOpen, !!isOpen()]).toEqual([name, true, false]);
  }
  s().setProjectSettingsOpen(false);
});
