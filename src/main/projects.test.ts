import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { setTestDefaultPlatform } from '@shared/platform';
import { addRecent, forgetRecent, loadUiState, placeOfWindow, rememberWindow, saveUiState, saveUiStateLogged, recentForWelcome, windowPlace, type UiState } from './projects';

test('missing or corrupt state → empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atl-p-'));
  expect(loadUiState(join(dir, 'no.json'))).toEqual({ openProjects: [], recent: [] });
  writeFileSync(join(dir, 'bad.json'), '{');
  expect(loadUiState(join(dir, 'bad.json'))).toEqual({ openProjects: [], recent: [] });
});
test('recents: on top, no duplicates, at most 10', () => {
  let s = { openProjects: [] as string[], recent: [] as string[] };
  for (let i = 0; i < 12; i++) s = addRecent(s, `/p${i}`);
  s = addRecent(s, '/p5');
  expect(s.recent[0]).toBe('/p5');
  expect(s.recent.length).toBe(10);
  expect(new Set(s.recent).size).toBe(10);
});
test('saves and reads back', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'atl-p-')), 'ui.json');
  saveUiState(f, { openProjects: ['/a'], recent: ['/a'] });
  expect(loadUiState(f)).toEqual({ openProjects: ['/a'], recent: ['/a'] });
});

test('Windows: recents and open projects saved by an older build in the C:\\ form read back canonical, once', () => {
  setTestDefaultPlatform('win32');
  try {
    const f = join(mkdtempSync(join(tmpdir(), 'atl-p-')), 'ui.json');
    writeFileSync(f, JSON.stringify({ openProjects: ['c:\\dev\\p'], recent: ['C:/dev/p', 'C:\\dev\\p', 'C:\\dev\\q'] }));
    const s = loadUiState(f);
    expect(s.openProjects).toEqual(['C:/dev/p']);
    expect(s.recent).toEqual(['C:/dev/p', 'C:/dev/q']);
  } finally {
    setTestDefaultPlatform('darwin');
  }
});

test('quitInfoShown read only when true', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'atl-p-')), 'ui.json');
  writeFileSync(f, JSON.stringify({ openProjects: [], recent: [], quitInfoShown: true }));
  expect(loadUiState(f).quitInfoShown).toBe(true);
  writeFileSync(f, JSON.stringify({ openProjects: [], recent: [], quitInfoShown: 'yes' }));
  expect(loadUiState(f).quitInfoShown).toBeUndefined();
});

test('trayInfoShown read only when true', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'atl-p-')), 'ui.json');
  writeFileSync(f, JSON.stringify({ openProjects: [], recent: [], trayInfoShown: true }));
  expect(loadUiState(f).trayInfoShown).toBe(true);
  writeFileSync(f, JSON.stringify({ openProjects: [], recent: [], trayInfoShown: 1 }));
  expect(loadUiState(f).trayInfoShown).toBeUndefined();
});

test('pop-outs: valid entries only, round-tripped; none → no key, read or written', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'atl-p-')), 'ui.json');
  const ok = { root: '/a', key: 't:abc', bounds: { x: 10, y: 20, width: 600, height: 400 } };
  writeFileSync(f, JSON.stringify({ openProjects: ['/a'], recent: ['/a'], popouts: [ok, { root: 'rel', key: 't:x', bounds: ok.bounds }, { root: '/a', key: 'services', bounds: ok.bounds }, 'junk'] }));
  expect(loadUiState(f).popouts).toEqual([ok]);
  // Missing or with nothing valid: no key at all (the state reads as before pop-outs existed).
  writeFileSync(f, JSON.stringify({ openProjects: [], recent: [], popouts: ['junk'] }));
  expect(loadUiState(f)).toEqual({ openProjects: [], recent: [] });
  // Round trip.
  saveUiState(f, { openProjects: ['/a'], recent: ['/a'], popouts: [ok] });
  expect(loadUiState(f)).toEqual({ openProjects: ['/a'], recent: ['/a'], popouts: [ok] });
  // An empty list is not written back as a key.
  saveUiState(f, { openProjects: [], recent: [], popouts: [] });
  expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ openProjects: [], recent: [] });
});

test('homes: moved terminals\' projects, valid entries only; none → no key', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'atl-p-')), 'ui.json');
  writeFileSync(f, JSON.stringify({ openProjects: [], recent: [], homes: { t1: '/b', t2: 'rel', t3: 4 } }));
  expect(loadUiState(f).homes).toEqual({ t1: '/b' });
  writeFileSync(f, JSON.stringify({ openProjects: [], recent: [], homes: { t2: 'rel' } }));
  expect(loadUiState(f)).toEqual({ openProjects: [], recent: [] });
  saveUiState(f, { openProjects: [], recent: [], homes: { t1: '/b' } });
  expect(loadUiState(f)).toEqual({ openProjects: [], recent: [], homes: { t1: '/b' } });
  saveUiState(f, { openProjects: [], recent: [], homes: {} });
  expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ openProjects: [], recent: [] });
});

test('folders: each window\'s extra folders, valid entries only; none → no key', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'atl-p-')), 'ui.json');
  writeFileSync(f, JSON.stringify({ openProjects: [], recent: [], folders: { '/a': [{ path: '/x', color: 2 }, { path: 'rel', color: 2 }], rel: [] } }));
  expect(loadUiState(f).folders).toEqual({ '/a': [{ path: '/x', color: 2 }] });
  writeFileSync(f, JSON.stringify({ openProjects: [], recent: [], folders: { '/a': [{ path: '/a/in', color: 2 }] } }));
  expect(loadUiState(f)).toEqual({ openProjects: [], recent: [] });
  saveUiState(f, { openProjects: [], recent: [], folders: { '/a': [{ path: '/x', color: 2 }] } });
  expect(loadUiState(f)).toEqual({ openProjects: [], recent: [], folders: { '/a': [{ path: '/x', color: 2 }] } });
  saveUiState(f, { openProjects: [], recent: [], folders: {} });
  expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ openProjects: [], recent: [] });
});

test('folders are forgotten with their project: neither open nor recent any more', () => {
  const folders = { '/a': [{ path: '/x', color: 2 }], '/b': [{ path: '/y', color: 3 }] };
  const state: UiState = { openProjects: ['/b'], recent: ['/a', '/b'], folders };
  expect(forgetRecent(state, '/a').folders).toEqual({ '/b': folders['/b'] });
  expect(forgetRecent(state, '/b').folders).toEqual(folders);
  let s: UiState = { openProjects: [], recent: ['/a'], folders };
  for (let i = 0; i < 10; i++) s = addRecent(s, `/p${i}`);
  expect(s.folders).toEqual({});
});

test('recents for the welcome screen: only existing folders, in order, at most 6', () => {
  const state = { openProjects: [], recent: ['/a', '/gone', '/b', '/c', '/d', '/e', '/f', '/g'] };
  expect(recentForWelcome(state, (p) => p !== '/gone')).toEqual(['/a', '/b', '/c', '/d', '/e', '/f']);
});

test('forgetting a recent (the welcome window\'s ×): only that folder goes, the others keep their order; unknown → unchanged', () => {
  const state: UiState = { openProjects: ['/b'], recent: ['/a', '/b', '/c'] };
  expect(forgetRecent(state, '/b')).toEqual({ openProjects: ['/b'], recent: ['/a', '/c'] });
  expect(forgetRecent(state, '/x')).toBe(state);
});

test('project windows: their bounds round-trip, invalid entries dropped; none → no key', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'atl-p-')), 'ui.json');
  const b = { x: 40, y: 60, width: 1200, height: 760 };
  writeFileSync(f, JSON.stringify({ openProjects: ['/a'], recent: ['/a'], windows: { '/a': b, rel: b, '/b': { ...b, width: 0 }, '/c': 'junk' } }));
  expect(loadUiState(f).windows).toEqual({ '/a': b });
  saveUiState(f, loadUiState(f));
  expect(loadUiState(f).windows).toEqual({ '/a': b });
  saveUiState(f, { openProjects: [], recent: [] });
  expect(JSON.parse(readFileSync(f, 'utf8'))).not.toHaveProperty('windows');
});

test('rememberWindow: one entry per project, only for projects still open or recent', () => {
  const b = (x: number) => ({ x, y: 0, width: 1000, height: 700 });
  let s: UiState = { openProjects: ['/a'], recent: ['/a', '/b'], windows: { '/gone': b(9) } };
  s = rememberWindow(s, '/a', b(1));
  s = rememberWindow(s, '/b', b(2));
  s = rememberWindow(s, '/a', b(3));
  expect(s.windows).toEqual({ '/a': b(3), '/b': b(2) });
});

const fakeWin = (o: { normal: { x: number; y: number; width: number; height: number }; maximized?: boolean; fullScreen?: boolean; minimized?: boolean; bounds?: { x: number; y: number; width: number; height: number } }) => ({
  isDestroyed: () => false, isMinimized: () => !!o.minimized, isFullScreen: () => !!o.fullScreen, isMaximized: () => !!o.maximized,
  getNormalBounds: () => o.normal, getBounds: () => o.bounds ?? o.normal
});

test('a maximized window is remembered as maximized, with the bounds it goes back to; full screen keeps the last place', () => {
  const areas = [{ x: 0, y: 0, width: 1920, height: 1040 }];
  const normal = { x: 100, y: 80, width: 1200, height: 800 };
  // Windows: a maximized window's bounds overhang the screen by its 8 px borders.
  const win = fakeWin({ normal, maximized: true, bounds: { x: -8, y: -8, width: 1936, height: 1056 } });
  expect(placeOfWindow(win, areas)).toEqual({ ...normal, maximized: true });
  expect(placeOfWindow(fakeWin({ normal }), areas)).toEqual(normal);
  const before = { x: 10, y: 10, width: 900, height: 600, maximized: true as const };
  expect(placeOfWindow(fakeWin({ normal, fullScreen: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }), areas, before)).toEqual({ ...before, fullScreen: true });
  // Out of full screen again: it no longer comes back in it.
  expect(placeOfWindow(fakeWin({ normal }), areas, { ...normal, fullScreen: true })).toEqual(normal);
  // Round trip through ui-state.json.
  const f = join(mkdtempSync(join(tmpdir(), 'atl-p-')), 'ui.json');
  saveUiState(f, rememberWindow({ openProjects: ['/a'], recent: [] }, '/a', { ...normal, maximized: true }));
  expect(loadUiState(f).windows).toEqual({ '/a': { ...normal, maximized: true } });
  writeFileSync(f, JSON.stringify({ openProjects: ['/a'], recent: [], windows: { '/a': { ...normal, maximized: 'yes' } } }));
  expect(loadUiState(f).windows).toEqual({ '/a': normal });
  saveUiState(f, rememberWindow({ openProjects: ['/a'], recent: [] }, '/a', { ...normal, maximized: true, fullScreen: true }));
  expect(loadUiState(f).windows).toEqual({ '/a': { ...normal, maximized: true, fullScreen: true } });
  writeFileSync(f, JSON.stringify({ openProjects: ['/a'], recent: [], windows: { '/a': { ...normal, fullScreen: 1 } } }));
  expect(loadUiState(f).windows).toEqual({ '/a': normal });
});

// Three displays side by side: a laptop under the menu bar, then two external screens.
const laptop = { x: 0, y: 25, width: 1728, height: 1092 };
const middle = { x: 1728, y: 0, width: 2560, height: 1415 };
const right = { x: 4288, y: 0, width: 2560, height: 1415 };
const three = [laptop, middle, right];

test('a window zoomed on another display is remembered on that display, though its normal bounds still name its opening place', () => {
  // macOS: Electron updates a window's normal bounds only when the app places it, never on a drag by the user, so a
  // window opened on the laptop, dragged to the middle screen and zoomed there still reports the laptop place.
  const opening = { x: 64, y: 80, width: 1600, height: 980 };
  const zoomed = fakeWin({ normal: opening, maximized: true, bounds: middle });
  expect(placeOfWindow(zoomed, three)).toEqual({ x: 1792, y: 55, width: 1600, height: 980, maximized: true });
  // A normal window's bounds are where it is: kept as they are.
  const there = { x: 2000, y: 200, width: 1600, height: 980 };
  expect(placeOfWindow(fakeWin({ normal: there }), three)).toEqual(there);
  // Normal bounds on no display left: clamped into the display the window is on.
  expect(placeOfWindow(fakeWin({ normal: { x: -5000, y: 80, width: 1600, height: 980 }, maximized: true, bounds: right }), three))
    .toEqual({ x: 4288, y: 80, width: 1600, height: 980, maximized: true });
});

test('a window in full screen on another display keeps its last place, moved onto that display, and comes back in full screen', () => {
  const fullRight = fakeWin({ normal: { x: 64, y: 80, width: 1600, height: 980 }, fullScreen: true, bounds: { x: 4288, y: 0, width: 2560, height: 1440 } });
  expect(placeOfWindow(fullRight, three, { x: 100, y: 125, width: 1200, height: 800, maximized: true }))
    .toEqual({ x: 4388, y: 100, width: 1200, height: 800, maximized: true, fullScreen: true });
  // Never placed before: its normal bounds, moved there too.
  expect(placeOfWindow(fullRight, three)).toEqual({ x: 4352, y: 55, width: 1600, height: 980, fullScreen: true });
  // Reopened there, in full screen, maximized when it was before full screen.
  const saved = { x: 4388, y: 100, width: 1200, height: 800, maximized: true as const, fullScreen: true as const };
  expect(windowPlace(null, saved, three)).toEqual(saved);
});

test('where a project window opens: the welcome window it replaces (its normal bounds, maximized too), else its saved place', () => {
  const areas = [{ x: 0, y: 0, width: 1920, height: 1040 }];
  const normal = { x: 100, y: 80, width: 1200, height: 800 };
  const welcome = fakeWin({ normal, maximized: true, bounds: { x: -8, y: -8, width: 1936, height: 1056 } });
  expect(windowPlace(welcome, undefined, areas)).toEqual({ ...normal, maximized: true });
  expect(windowPlace(fakeWin({ normal }), undefined, areas)).toEqual(normal);
  // A minimized or full-screen welcome window: the saved place (maximized as it was).
  expect(windowPlace(fakeWin({ normal, minimized: true }), { x: 10, y: 10, width: 900, height: 600, maximized: true }, areas)).toEqual({ x: 10, y: 10, width: 900, height: 600, maximized: true });
  expect(windowPlace(fakeWin({ normal, fullScreen: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }), { x: 10, y: 10, width: 900, height: 600 }, areas)).toEqual({ x: 10, y: 10, width: 900, height: 600 });
  expect(windowPlace(null, { x: 10, y: 10, width: 900, height: 600 }, areas)).toEqual({ x: 10, y: 10, width: 900, height: 600 });
  expect(windowPlace(null, undefined, areas)).toBeUndefined();
});

test('saving the UI state never throws (a close handler goes on): the failure is logged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atl-p-'));
  // A folder in place of the file: the atomic write fails.
  mkdirSync(join(dir, 'ui.json'));
  const logged: string[] = [];
  expect(saveUiStateLogged(join(dir, 'ui.json'), { openProjects: [], recent: [] }, (m) => logged.push(m))).toBe(false);
  expect(logged).toEqual([expect.stringContaining('ui.json')]);
  expect(saveUiStateLogged(join(dir, 'ok', 'ui.json'), { openProjects: ['/a'], recent: [] }, (m) => logged.push(m))).toBe(true);
  expect(loadUiState(join(dir, 'ok', 'ui.json')).openProjects).toEqual(['/a']);
});
