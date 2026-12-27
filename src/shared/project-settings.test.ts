import { expect, test } from 'vitest';
import { DEFAULT_SETTINGS, applyPatch, normalizeSettings, type Settings } from './settings';
import { PROJECTS_MAX, isProjects, normalizeProjects, settingsFor, setUpOf } from './project-settings';

const account = (id: string) => ({ id, name: id, dir: `/Users/me/.claude-${id}`, color: 2 });
const with2: Settings = { ...DEFAULT_SETTINGS, claudeAccounts: { list: [DEFAULT_SETTINGS.claudeAccounts.list[0]!, account('work')], newSession: 'default', dismissed: [] } };

test('a project with nothing of its own has the app\'s settings, the very same object', () => {
  expect(settingsFor(with2, '/p')).toBe(with2);
  expect(settingsFor(with2, null)).toBe(with2);
  expect(settingsFor({ ...with2, projects: { '/other': { theme: 'ember' } } }, '/p')).toMatchObject({ theme: 'aurora' });
});

test('what a project has of its own goes on top, and the rest stays the app\'s', () => {
  const s: Settings = { ...with2, claudeModel: 'opus', projects: { '/p': { account: 'work', theme: 'ember' }, '/q': { model: 'default' } } };
  const p = settingsFor(s, '/p');
  expect([p.claudeAccounts.newSession, p.theme, p.claudeModel]).toEqual(['work', 'ember', 'opus']);
  expect(p.claudeAccounts.list).toBe(s.claudeAccounts.list);
  expect(settingsFor(s, '/q').claudeModel).toBe('default');
  // Asked again, the same object: a store selector may read it.
  expect(settingsFor(s, '/p')).toBe(p);
  expect(settingsFor(s, '/q')).not.toBe(p);
});

test('from the file: absolute folders with something valid of their own, the latest kept', () => {
  expect(normalizeProjects({ '/p': { theme: 'ember', model: 'gpt', account: 7, flags: ['--x'] }, '/empty': {}, '/bad': { theme: 'none' }, 'rel': { theme: 'ember' }, '/list': [] })).toEqual({ '/p': { theme: 'ember' } });
  expect(normalizeProjects(null)).toEqual({});
  const many = Object.fromEntries(Array.from({ length: PROJECTS_MAX + 2 }, (_, i) => [`/p${i}`, { model: 'opus' }]));
  expect(Object.keys(normalizeProjects(many))).toHaveLength(PROJECTS_MAX);
  expect(normalizeProjects(many)['/p0']).toBeUndefined();
});

test('a change from a window: known entries only; an empty one gives the project back to the app\'s', () => {
  expect(isProjects({ '/p': { theme: 'ember', account: 'work', model: 'default' } })).toBe(true);
  expect(isProjects({ '/p': {} })).toBe(true);
  for (const bad of [{ '/p': { theme: 'nope' } }, { '/p': { flags: [] } }, { p: {} }, { '/p': null }, [], null]) expect(isProjects(bad)).toBe(false);

  const a = applyPatch(with2, { projects: { '/p': { theme: 'ember', account: 'work' } } });
  // Another project's window, with a copy from before: its change drops nothing of the first's.
  const b = applyPatch(a, { projects: { '/q': { model: 'opus' } } });
  expect(b.projects).toEqual({ '/p': { theme: 'ember', account: 'work' }, '/q': { model: 'opus' } });
  expect(applyPatch(b, { projects: { '/p': { theme: 'ember' } } }).projects['/p']).toEqual({ theme: 'ember' });
  expect(applyPatch(b, { projects: { '/p': {} } }).projects).toEqual({ '/q': { model: 'opus' } });
});

test('its own worktrees, and the command that sets one up: a line typed by the user', () => {
  const s: Settings = { ...with2, projects: { '/p': { worktree: 'on', setUp: 'npm ci' }, '/q': { setUp: 'make deps' } } };
  expect([settingsFor(with2, '/p').sessionWorktree, settingsFor(s, '/p').sessionWorktree, settingsFor(s, '/q').sessionWorktree]).toEqual(['off', 'on', 'off']);
  expect([setUpOf(s, '/p'), setUpOf(s, '/q'), setUpOf(s, '/r'), setUpOf(s, null)]).toEqual(['npm ci', 'make deps', '', '']);
  expect(isProjects({ '/p': { worktree: 'offer', setUp: 'cp ../../../.env . && npm ci' } })).toBe(true);
  for (const setUp of ['', ' npm ci', 'npm ci\nrm x', 'npm\x1b ci', 'x'.repeat(1001), 7]) expect(isProjects({ '/p': { setUp } }), JSON.stringify(setUp).slice(0, 20)).toBe(false);
  expect(isProjects({ '/p': { worktree: 'yes' } })).toBe(false);
  expect(normalizeSettings({ sessionWorktree: 'on' }).sessionWorktree).toBe('on');
  expect(normalizeSettings({ sessionWorktree: true }).sessionWorktree).toBe('off');
});

test('an account removed leaves the projects that had it, so one that takes its id back isn\'t theirs', () => {
  const s = applyPatch(with2, { projects: { '/p': { account: 'work' }, '/q': { account: 'work', theme: 'ember' } } });
  const gone = applyPatch(s, { claudeAccounts: DEFAULT_SETTINGS.claudeAccounts });
  expect(gone.projects).toEqual({ '/q': { theme: 'ember' } });
  expect(normalizeSettings({ projects: { '/p': { account: 'work' } } }).projects).toEqual({});
});
