import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { DEFAULT_SIDEBAR_VIEWS, type SidebarViews } from '@shared/sidebar-views';
import { useApp } from './store';
import { single } from './split';
import { emptyViews, spaceOfActivity } from './spaces';
import { drawnIn, secondFrontOf, secondVisible, sidebarFallback, viewShown } from './side-views';
import { setTerminalFocuser } from './terminal/focus';
import { leaveDocker } from './docker/install';
import { leaveDatabases } from './databases/install';
import { openCommitDrawer } from './git/actions';

// Where each side view lives: a view key, ⌘⇧M, the tab strip's toggle and the jumps that open a view reach the
// container that holds it (the Sidebar or the Second sidebar), and the default arrangement behaves as it always has.

const g = globalThis as { window?: unknown; localStorage?: unknown };
let had: unknown;
let hadStorage: unknown;
const saved = new Map<string, string>();
beforeAll(() => {
  had = g.window;
  hadStorage = g.localStorage;
  g.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) };
  g.window = { addEventListener: () => {}, atelier: {} };
});
afterAll(() => { g.window = had; g.localStorage = hadStorage; });

const term = (id: string, createdAt: number): TerminalInfo => ({
  id, projectRoot: '/p', cwd: '/p', title: id, name: null, color: '#B794F6', foreground: 'zsh', createdAt, session: null
});
const st = () => useApp.getState();
const API = { kind: 'container', id: 'aaaaaaaaaaaa' } as const;
/** The arrangement as a settings change brings it (from this window or another). */
const arrange = (sidebarViews: SidebarViews, more: { showServices?: boolean } = {}) => st().setSettings({ ...st().settings, sidebarViews, ...more });
const SCM_SECOND: SidebarViews = { sidebar: ['sessions', 'files', 'search', 'services'], second: ['changes', 'mentioned', 'scm'] };

beforeEach(() => {
  saved.clear();
  useApp.setState({
    project: { root: '/p', name: 'p', realRoot: '/p' }, popout: null, poppedOut: [], terminals: [], selectedId: null, activeTab: 'term', tabOrder: [],
    hidden: [], pins: [], openFiles: [], preview: null, pendingAnchor: null, split: single(), ws: null, review: null, servicesOpen: false,
    dbTabs: [], dbPreview: null, dockerTabs: [], dockerPreview: null, redisTabs: [], autoTabs: [], autoPreview: null,
    space: 'sessions', spaceViews: emptyViews(), activity: 'sessions', sessionsActivity: 'sessions',
    sidebarHidden: false, showChanges: true, secondFront: null, treeReveal: null, treeEdit: null, scmSwitcherOpen: false, dismissAllAsk: false,
    settings: { ...st().settings, previewTabs: true, showServices: false, sidebarViews: DEFAULT_SIDEBAR_VIEWS }
  });
  st().setTerminals([term('a', 1), term('b', 2)]);
  st().select('a');
});

describe('default: every view key behaves as before', () => {
  test('a view key shows the Sidebar on that view', () => {
    useApp.setState({ sidebarHidden: true });
    st().setActivity('files');
    expect([st().activity, st().sidebarHidden]).toEqual(['files', false]);
    expect(st().secondFront).toBe(null);
  });

  test('⌘⇧M flips Changes', () => {
    st().toggleChanges();
    expect(st().showChanges).toBe(false);
    expect(saved.get('atelier.showChanges')).toBe('0');
    st().toggleChanges();
    expect(st().showChanges).toBe(true);
    expect(saved.get('atelier.showChanges')).toBe('1');
    expect(st().activity).toBe('sessions');
  });

  test('⌘⇧M from Docker brings Sessions forward with Changes shown, never hides it', () => {
    st().openDocker(API);
    st().toggleChanges();
    expect([st().space, st().showChanges]).toEqual(['sessions', true]);
    useApp.setState({ showChanges: false });
    st().openDocker(API);
    st().toggleChanges();
    expect([st().space, st().showChanges]).toEqual(['sessions', true]);
  });
});

describe('a view in the Second sidebar', () => {
  beforeEach(() => arrange(SCM_SECOND));

  test('its key puts it in front there, and leaves the Sidebar alone', () => {
    useApp.setState({ activity: 'files', sidebarHidden: true });
    st().setActivity('scm');
    expect([st().secondFront, st().showChanges]).toEqual(['scm', true]);
    expect([st().activity, st().sidebarHidden]).toEqual(['files', true]);
  });

  test('with the Second sidebar hidden, its key shows it (remembered)', () => {
    useApp.setState({ showChanges: false });
    st().setActivity('scm');
    expect([st().secondFront, st().showChanges]).toEqual(['scm', true]);
    expect(saved.get('atelier.showChanges')).toBe('1');
  });

  test('from Docker, its key brings Sessions forward; the Sidebar shows a Sessions view', () => {
    st().setActivity('files');
    st().openDocker(API);
    expect(st().activity).toBe('docker');
    st().setActivity('scm');
    expect(st().space).toBe('sessions');
    expect(spaceOfActivity(st().activity)).toBe('sessions');
    expect(st().activity).toBe('files');
    expect([st().secondFront, st().showChanges]).toEqual(['scm', true]);
  });

  test('keepHidden changes the view in front, not whether the Second sidebar shows', () => {
    useApp.setState({ showChanges: false });
    st().setActivity('scm', { keepHidden: true });
    expect([st().secondFront, st().showChanges]).toEqual(['scm', false]);
    expect(saved.get('atelier.showChanges')).toBe(undefined);
  });
});

describe('⌘⇧M follows Changes', () => {
  test('in the Second sidebar behind another view: Changes comes in front; again, the Second sidebar hides', () => {
    arrange(SCM_SECOND);
    useApp.setState({ secondFront: 'scm' });
    st().toggleChanges();
    expect([st().secondFront, st().showChanges]).toEqual(['changes', true]);
    st().toggleChanges();
    expect([st().secondFront, st().showChanges]).toEqual(['changes', false]);
    st().toggleChanges();
    expect([st().secondFront, st().showChanges]).toEqual(['changes', true]);
  });

  test('in the Sidebar: Changes shows there; again, the Sidebar hides', () => {
    arrange({ sidebar: ['sessions', 'files', 'search', 'services', 'scm', 'changes', 'mentioned'], second: [] });
    useApp.setState({ sidebarHidden: true });
    st().toggleChanges();
    expect([st().activity, st().sidebarHidden]).toEqual(['changes', false]);
    expect(st().showChanges).toBe(true);
    st().toggleChanges();
    expect([st().activity, st().sidebarHidden]).toEqual(['changes', true]);
    expect(st().showChanges).toBe(true);
    st().toggleChanges();
    expect([st().activity, st().sidebarHidden]).toEqual(['changes', false]);
  });

  test('in the Sidebar from Docker: Sessions comes forward on Changes', () => {
    arrange({ sidebar: ['sessions', 'files', 'search', 'services', 'scm', 'changes', 'mentioned'], second: [] });
    st().openDocker(API);
    st().toggleChanges();
    expect([st().space, st().activity, st().sidebarHidden]).toEqual(['sessions', 'changes', false]);
  });
});

describe('Files arriving in the Second sidebar reveals the file in front', () => {
  test('the same reveal as the Sidebar path', () => {
    st().openFile('/p/src/a.ts', 'src/a.ts', null, 'margin');
    st().setActivity('files');
    const inSidebar = st().treeReveal;
    expect(inSidebar).toMatchObject({ path: '/p/src/a.ts', quiet: true });

    st().setActivity('sessions');
    useApp.setState({ treeReveal: null });
    arrange({ sidebar: ['sessions', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'files'] });
    st().setActivity('files');
    expect(st().secondFront).toBe('files');
    expect(st().treeReveal).toMatchObject({ path: '/p/src/a.ts', quiet: true });
    expect(Object.keys(st().treeReveal!).sort()).toEqual(Object.keys(inSidebar!).sort());
  });

  test('already in front and shown: no new reveal; shown again: a new one; reveal: false: none', () => {
    arrange({ sidebar: ['sessions', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'files'] });
    st().openFile('/p/src/a.ts', 'src/a.ts', null, 'margin');
    st().setActivity('files');
    const first = st().treeReveal;
    expect(first?.path).toBe('/p/src/a.ts');
    st().setActivity('files');
    expect(st().treeReveal).toBe(first);
    useApp.setState({ showChanges: false });
    st().setActivity('files');
    expect(st().treeReveal?.path).toBe('/p/src/a.ts');
    expect(st().treeReveal).not.toBe(first);
    st().setActivity('changes');
    st().setActivity('files', { reveal: false });
    expect(st().treeReveal).toBe(null);
  });
});

describe('the tab strip toggle', () => {
  test('flips the Second sidebar as it is, the view in front kept', () => {
    arrange(SCM_SECOND);
    useApp.setState({ secondFront: 'scm' });
    st().toggleSecond();
    expect([st().secondFront, st().showChanges]).toEqual(['scm', false]);
    expect(saved.get('atelier.showChanges')).toBe('0');
    st().toggleSecond();
    expect([st().secondFront, st().showChanges]).toEqual(['scm', true]);
  });

  test('from Docker it brings Sessions forward, shown', () => {
    useApp.setState({ showChanges: false });
    st().openDocker(API);
    st().toggleSecond();
    expect([st().space, st().showChanges]).toEqual(['sessions', true]);
    st().openDocker(API);
    st().toggleSecond();
    expect([st().space, st().showChanges]).toEqual(['sessions', true]);
  });

  test('with nothing drawn in the Second sidebar it does nothing', () => {
    arrange({ sidebar: ['sessions', 'files', 'search', 'services', 'scm', 'changes', 'mentioned'], second: [] });
    st().toggleSecond();
    expect(st().showChanges).toBe(true);
    st().openDocker(API);
    st().toggleSecond();
    expect([st().space, st().showChanges]).toEqual(['docker', true]);
  });
});

describe('secondFrontOf falls back', () => {
  test('a front that is not drawn: the first drawn view', () => {
    arrange({ sidebar: ['sessions', 'files', 'search'], second: ['services', 'changes', 'mentioned', 'scm'] });
    useApp.setState({ secondFront: 'services' });
    expect(drawnIn(st(), 'second')).toEqual(['changes', 'scm']);
    expect(secondFrontOf(st())).toBe('changes');
    expect(viewShown(st(), 'changes')).toBe(true);
    expect(viewShown(st(), 'services')).toBe(false);
  });

  test('nothing drawn there: null, and the Second sidebar is not visible', () => {
    arrange({ sidebar: ['sessions', 'files', 'search', 'scm', 'changes', 'mentioned'], second: ['services'] });
    expect(secondFrontOf(st())).toBe(null);
    expect(st().showChanges).toBe(true);
    expect(secondVisible(st())).toBe(false);
  });

  test('visible only in Sessions, shown, outside a pop-out', () => {
    expect(secondVisible(st())).toBe(true);
    useApp.setState({ showChanges: false });
    expect(secondVisible(st())).toBe(false);
    useApp.setState({ showChanges: true, popout: { key: 'f:/p/a.ts' } });
    expect(secondVisible(st())).toBe(false);
    useApp.setState({ popout: null });
    expect(secondVisible(st())).toBe(true);
    st().openDocker(API);
    expect(secondVisible(st())).toBe(false);
  });
});

describe('arrangement change from another window', () => {
  test('the Sidebar on a view that left it falls back to its first view; nothing else changes', () => {
    st().setActivity('scm');
    useApp.setState({ secondFront: 'changes' });
    arrange(SCM_SECOND);
    expect(st().activity).toBe(sidebarFallback(st()));
    expect(st().activity).toBe('sessions');
    expect([st().sidebarHidden, st().showChanges, st().secondFront]).toEqual([false, true, 'changes']);
    useApp.setState({ sidebarHidden: true, showChanges: false });
    st().setActivity('search', { keepHidden: true });
    arrange({ sidebar: ['files', 'services', 'scm'], second: ['sessions', 'search', 'changes', 'mentioned'] });
    expect(st().activity).toBe('files');
    expect([st().sidebarHidden, st().showChanges, st().secondFront]).toEqual([true, false, 'changes']);
  });

  test('a view still in the Sidebar stays in front', () => {
    st().setActivity('files');
    arrange(SCM_SECOND);
    expect(st().activity).toBe('files');
  });

  test('a space in front stays', () => {
    st().openDocker(API);
    arrange({ sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'sessions'] });
    expect(st().activity).toBe('docker');
  });
});

describe('a space turned off while in front', () => {
  test('Docker set to Never: the Sidebar shows its first view; Sessions in the Second sidebar stays behind its front', () => {
    arrange({ sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'sessions'] });
    st().openDocker(API);
    leaveDocker();
    expect([st().space, st().activity, st().secondFront]).toEqual(['sessions', 'files', null]);
  });

  test('Databases set to Never: the same', () => {
    arrange({ sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'sessions'] });
    useApp.setState({ space: 'databases', activity: 'databases' });
    leaveDatabases();
    expect([st().space, st().activity, st().secondFront]).toEqual(['sessions', 'files', null]);
  });
});

test('Git › Commit… (⌥⌘K) from Docker brings Sessions forward, Changes on screen, though Changes was already "shown"', () => {
  useApp.setState({ settings: { ...st().settings, gitActions: 'on' }, showChanges: true });
  st().openDocker(API);
  expect(secondVisible(st())).toBe(false);
  openCommitDrawer();
  expect([st().space, st().showChanges, st().gitDrawer.open]).toEqual(['sessions', true, true]);
  expect(viewShown(st(), 'changes')).toBe(true);
});

test('switchSpace back to Sessions with a view that left the Sidebar meanwhile: the Sidebar shows its first view', () => {
  st().openDocker(API);
  expect(st().sessionsActivity).toBe('sessions');
  arrange({ sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'sessions'] });
  st().switchSpace('sessions');
  expect(st().activity).toBe('files');
  expect(st().activity).toBe(sidebarFallback(st()));
});

describe('pop-out unchanged', () => {
  beforeEach(() => {
    arrange(SCM_SECOND);
    useApp.setState({ popout: { key: 'f:/p/a.ts' } });
  });

  test('a view key sets the activity only', () => {
    st().setActivity('scm');
    expect(st().activity).toBe('scm');
    expect([st().secondFront, st().showChanges, st().sidebarHidden]).toEqual([null, true, false]);
  });

  test('⌘⇧M and the toggle flip the saved preference only', () => {
    st().toggleChanges();
    expect([st().activity, st().secondFront, st().showChanges]).toEqual(['sessions', null, false]);
    st().toggleSecond();
    expect([st().activity, st().secondFront, st().showChanges]).toEqual(['sessions', null, true]);
  });
});

describe('jumps that set activity directly use the arrangement', () => {
  test('a tree edit and Reveal in Files put Files in front in the Second sidebar', () => {
    arrange({ sidebar: ['sessions', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'files'] });
    useApp.setState({ showChanges: false });
    st().startTreeEdit({ mode: 'new-file', dir: '/p' });
    expect([st().secondFront, st().showChanges, st().activity]).toEqual(['files', true, 'sessions']);
    expect(st().treeEdit).toEqual({ mode: 'new-file', dir: '/p' });
    useApp.setState({ secondFront: 'changes', showChanges: false });
    st().openDocker(API);
    st().revealInTree('/p/src');
    expect([st().space, st().secondFront, st().showChanges, st().activity]).toEqual(['sessions', 'files', true, 'sessions']);
    expect(st().treeReveal?.path).toBe('/p/src');
  });

  test('the branch switcher puts Source Control in front in the Second sidebar', () => {
    arrange(SCM_SECOND);
    useApp.setState({ sidebarHidden: true });
    st().setScmSwitcherOpen(true);
    expect([st().secondFront, st().showChanges, st().scmSwitcherOpen]).toEqual(['scm', true, true]);
    expect([st().activity, st().sidebarHidden]).toEqual(['sessions', true]);
  });

  test('Dismiss All puts Sessions in front in the Second sidebar', () => {
    arrange({ sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'sessions'] });
    expect(st().activity).toBe('files');
    st().askDismissAll();
    expect([st().secondFront, st().showChanges, st().dismissAllAsk]).toEqual(['sessions', true, true]);
    expect(st().activity).toBe('files');
  });

  test('in the default arrangement they show their view in the Sidebar, as before', () => {
    useApp.setState({ sidebarHidden: true });
    st().setScmSwitcherOpen(true);
    expect([st().activity, st().sidebarHidden, st().secondFront]).toEqual(['scm', false, null]);
    st().askDismissAll();
    expect(st().activity).toBe('sessions');
    st().revealInTree('/p/src');
    expect(st().activity).toBe('files');
    st().startTreeEdit({ mode: 'rename', path: '/p/src' });
    expect(st().activity).toBe('files');
  });
});

describe('hiding a container puts away only what its own views draw', () => {
  // What a view draws in place: Sessions' row question, row rename, Dismiss All and workspace name; Files' tree edit;
  // Source Control's branch switcher.
  const pending = {
    restartAsk: { id: 'a', at: 'row' as const }, renaming: { id: 'a', at: 'row' as const }, dismissAllAsk: true, wsRenaming: 'w1',
    treeEdit: { mode: 'new-file' as const, dir: '/p' }, scmSwitcherOpen: true
  };
  const gone = { restartAsk: null, renaming: null, dismissAllAsk: false, wsRenaming: null, treeEdit: null, scmSwitcherOpen: false };
  const doc = globalThis as { document?: unknown };
  /** The keyboard inside the element `selector` matches (closest), or nowhere in particular. */
  const focusIn = (selector: string | null) => {
    doc.document = { activeElement: { closest: (sel: string) => (selector !== null && sel.includes(selector) ? {} : null) }, querySelector: () => null };
  };
  let focused: string[];
  beforeEach(() => {
    focused = [];
    setTerminalFocuser((id) => void focused.push(id));
    useApp.setState({ restartAsk: null, renaming: null, wsRenaming: null });
  });
  afterEach(() => {
    delete doc.document;
    setTerminalFocuser(() => {});
  });

  test('Files in the Second sidebar: ⌘B hiding the Sidebar leaves the tree edit there', () => {
    arrange({ sidebar: ['sessions', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'files'] });
    st().startTreeEdit({ mode: 'new-file', dir: '/p' });
    st().toggleSidebar();
    expect(st().sidebarHidden).toBe(true);
    expect(st().treeEdit).toEqual({ mode: 'new-file', dir: '/p' });
  });

  test('Files in the Second sidebar: its toggle hiding it puts the tree edit away, and the keyboard goes to the work area', () => {
    arrange({ sidebar: ['sessions', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'files'] });
    st().startTreeEdit({ mode: 'new-file', dir: '/p' });
    focusIn('.body > .second-sidebar');
    st().toggleSecond();
    expect(st().showChanges).toBe(false);
    expect(st().treeEdit).toBe(null);
    expect(focused).toEqual(['a']);
  });

  test('Sessions in the Second sidebar: ⌘⇧M hiding it (Changes in front there) puts Sessions\' questions away; the Sidebar\'s stay', () => {
    arrange({ sidebar: ['files', 'search', 'services', 'scm'], second: ['changes', 'mentioned', 'sessions'] });
    useApp.setState({ ...pending, secondFront: 'changes' });
    focusIn('.body > .sidebar');
    st().toggleChanges();
    expect(st().showChanges).toBe(false);
    expect(st()).toMatchObject({ restartAsk: null, renaming: null, dismissAllAsk: false, wsRenaming: null });
    expect(st()).toMatchObject({ treeEdit: pending.treeEdit, scmSwitcherOpen: true });
    expect(focused).toEqual([]);
    // Hiding the Sidebar now puts away Files' and Source Control's, and leaves Sessions' alone.
    useApp.setState(pending);
    st().toggleSidebar();
    expect(st()).toMatchObject({ sidebarHidden: true, treeEdit: null, scmSwitcherOpen: false });
    expect(st()).toMatchObject({ restartAsk: pending.restartAsk, renaming: pending.renaming, dismissAllAsk: true, wsRenaming: 'w1' });
  });

  test('default arrangement: hiding the Sidebar puts all of them away, as before; hiding Changes none', () => {
    useApp.setState(pending);
    st().toggleChanges();
    expect(st().showChanges).toBe(false);
    expect(st()).toMatchObject(pending);
    st().toggleSidebar();
    expect(st()).toMatchObject({ sidebarHidden: true, ...gone });
    useApp.setState({ sidebarHidden: false, ...pending });
    st().clickActivity('sessions');
    expect(st()).toMatchObject({ sidebarHidden: true, ...gone });
  });

  test('the keyboard in the Sidebar or nowhere stays put when the Second sidebar hides', () => {
    focusIn(null);
    st().toggleSecond();
    expect(st().showChanges).toBe(false);
    expect(focused).toEqual([]);
  });
});

describe('moving a view', () => {
  const setSpy = vi.fn();
  beforeEach(() => {
    setSpy.mockReset();
    useApp.setState({ toast: null });
    setSpy.mockResolvedValue(undefined);
    (g.window as { atelier: unknown }).atelier = { settings: { set: setSpy } };
  });
  afterEach(() => { (g.window as { atelier: unknown }).atelier = {}; });

  test('Source Control to the Second sidebar: saved, in front, shown, and Undo saves the old arrangement', () => {
    useApp.setState({ showChanges: false, activity: 'scm' });
    st().moveView('scm', 'second');
    expect(setSpy).toHaveBeenCalledWith({ sidebarViews: SCM_SECOND });
    expect(st().secondFront).toBe('scm');
    expect(st().showChanges).toBe(true);
    expect(st().activity).toBe(sidebarFallback(st()));
    expect(st().activity).not.toBe('scm');
    expect(st().toast?.text).toBe('Moved Source Control to the second sidebar');
    setSpy.mockClear();
    st().toast!.action!.run();
    expect(setSpy).toHaveBeenCalledWith({ sidebarViews: DEFAULT_SIDEBAR_VIEWS });
    expect(drawnIn(st(), 'sidebar')).toContain('scm');
  });

  test('refused when it would leave the Sidebar with nothing but Services', () => {
    arrange({ sidebar: ['sessions', 'services'], second: ['files', 'search', 'scm', 'changes', 'mentioned'] });
    st().moveView('sessions', 'second');
    expect(setSpy).not.toHaveBeenCalled();
    expect(st().toast?.text).toBe('The sidebar needs at least one view besides Services');
    expect(st().toast?.action).toBeUndefined();
  });

  test('a refusal replaces the Undo toast on screen at once', () => {
    arrange({ sidebar: ['sessions', 'files', 'services'], second: ['search', 'scm', 'changes', 'mentioned'] });
    st().moveView('files', 'second');
    expect(st().toast?.action?.label).toBe('Undo');
    st().moveView('sessions', 'second');
    expect(st().toast?.text).toBe('The sidebar needs at least one view besides Services');
    expect(st().toast?.action).toBeUndefined();
  });

  test('Undo puts the old arrangement back only while the move\'s is still there', () => {
    st().moveView('scm', 'second');
    const undo = st().toast!.action!;
    // Another window moved Files meanwhile: this Undo would throw that away, so it does nothing.
    arrange({ sidebar: ['sessions', 'search', 'services'], second: ['changes', 'mentioned', 'scm', 'files'] });
    setSpy.mockClear();
    undo.run();
    expect(setSpy).not.toHaveBeenCalled();
    expect(drawnIn(st(), 'second')).toEqual(['changes', 'scm', 'files']);
    // The same for a reset's Undo.
    st().resetSideViews();
    const undoReset = st().toast!.action!;
    st().moveView('files', 'second');
    setSpy.mockClear();
    undoReset.run();
    expect(setSpy).not.toHaveBeenCalled();
  });

  test('a later arrangement takes the Undo toast away (its Undo could no longer apply); other settings leave it', () => {
    st().moveView('scm', 'second');
    expect(st().toast?.action?.label).toBe('Undo');
    st().shiftView('files', -1);
    expect(st().toast).toBe(null);
    // A reset's toast, and an arrangement from another window.
    st().resetSideViews();
    expect(st().toast?.text).toBe('Sidebar layout reset');
    arrange(SCM_SECOND);
    expect(st().toast).toBe(null);
    // Another setting changing: the toast and its Undo stay, and the Undo still puts the arrangement back.
    st().moveView('files', 'second');
    const toast = st().toast;
    st().setSettings({ ...st().settings, showHiddenFiles: !st().settings.showHiddenFiles });
    expect(st().toast).toBe(toast);
    setSpy.mockClear();
    toast!.action!.run();
    expect(setSpy).toHaveBeenCalledWith({ sidebarViews: SCM_SECOND });
  });

  test('from Settings (inPlace): saved with its Undo, nothing brought forward, Docker kept in front', () => {
    useApp.setState({ showChanges: false });
    st().openDocker(API);
    st().moveView('scm', 'second', { inPlace: true });
    expect(setSpy).toHaveBeenCalledWith({ sidebarViews: SCM_SECOND });
    expect([st().space, st().activity, st().showChanges, st().secondFront]).toEqual(['docker', 'docker', false, null]);
    expect(st().toast?.text).toBe('Moved Source Control to the second sidebar');
    expect(st().toast?.action?.label).toBe('Undo');
    // In Sessions too: the Sidebar's view, if it left, gives way to the Sidebar's first; nothing else changes.
    st().switchSpace('sessions');
    useApp.setState({ activity: 'search', showChanges: true, secondFront: 'changes' });
    st().moveView('search', 'second', { inPlace: true });
    expect([st().activity, st().secondFront, st().sidebarHidden]).toEqual(['sessions', 'changes', false]);
  });

  test('from the context menu while another space is in front: Sessions comes forward, the view in front where it landed', () => {
    st().openDocker(API);
    st().moveView('scm', 'second');
    expect([st().space, st().secondFront, st().showChanges]).toEqual(['sessions', 'scm', true]);
    expect(spaceOfActivity(st().activity)).toBe('sessions');
  });

  test('the arrival pop names the view that moved, and goes', () => {
    vi.useFakeTimers();
    try {
      st().shiftView('files', -1);
      expect(st().sideMoved).toBe('files');
      vi.advanceTimersByTime(600);
      expect(st().sideMoved).toBe(null);
    } finally {
      vi.useRealTimers();
    }
  });

  test('into the empty Second sidebar: in front and on screen', () => {
    arrange({ sidebar: ['sessions', 'files', 'search', 'services', 'scm', 'changes', 'mentioned'], second: [] });
    expect(secondVisible(st())).toBe(false);
    st().moveView('changes', 'second');
    expect(st().secondFront).toBe('changes');
    expect(st().showChanges).toBe(true);
    expect(secondVisible(st())).toBe(true);
  });

  test('to the Sidebar: it is the activity and the Sidebar shows', () => {
    arrange(SCM_SECOND);
    useApp.setState({ sidebarHidden: true });
    st().moveView('scm', 'sidebar');
    expect([st().activity, st().sidebarHidden]).toEqual(['scm', false]);
    expect(st().toast?.text).toBe('Moved Source Control to the sidebar');
  });

  test('shiftView steps over the Services that is not drawn', () => {
    st().shiftView('search', 1);
    expect(setSpy).toHaveBeenCalledWith({ sidebarViews: { sidebar: ['sessions', 'files', 'services', 'scm', 'search'], second: ['changes', 'mentioned'] } });
    setSpy.mockClear();
    st().shiftView('search', 1);
    expect(setSpy).not.toHaveBeenCalled();
  });

  test('Move Left on the second tab, none picked yet: the tab in front stays', () => {
    arrange(SCM_SECOND);
    expect([st().secondFront, secondFrontOf(st())]).toEqual([null, 'changes']);
    st().shiftView('scm', -1);
    expect(st().settings.sidebarViews.second).toEqual(['scm', 'changes', 'mentioned']);
    expect(secondFrontOf(st())).toBe('changes');
    expect(st().toast).toBe(null);
  });

  test('resetSideViews saves the default arrangement, with Undo', () => {
    arrange(SCM_SECOND);
    st().resetSideViews();
    expect(setSpy).toHaveBeenCalledWith({ sidebarViews: DEFAULT_SIDEBAR_VIEWS });
    expect(st().toast?.action?.label).toBe('Undo');
    setSpy.mockClear();
    st().toast!.action!.run();
    expect(setSpy).toHaveBeenCalledWith({ sidebarViews: SCM_SECOND });
  });
});

describe('dragging a view', () => {
  const setSpy = vi.fn();
  beforeEach(() => {
    setSpy.mockReset();
    useApp.setState({ toast: null, sideMoved: null, viewDrag: null });
    setSpy.mockResolvedValue(undefined);
    (g.window as { atelier: unknown }).atelier = { settings: { set: setSpy } };
  });
  afterEach(() => { (g.window as { atelier: unknown }).atelier = {}; });

  test('setViewDrag round-trips and changes nothing else', () => {
    const before = { l: st().settings.sidebarViews, front: st().secondFront, shown: st().showChanges, hidden: st().sidebarHidden, act: st().activity };
    st().setViewDrag({ view: 'scm', target: { dock: 'second', before: null }, refused: false });
    expect(st().viewDrag).toEqual({ view: 'scm', target: { dock: 'second', before: null }, refused: false });
    expect({ l: st().settings.sidebarViews, front: st().secondFront, shown: st().showChanges, hidden: st().sidebarHidden, act: st().activity }).toEqual(before);
    st().setViewDrag(null);
    expect(st().viewDrag).toBe(null);
    expect(setSpy).not.toHaveBeenCalled();
  });

  test('dropped across containers: the same path as moveView, with its Undo', () => {
    useApp.setState({ showChanges: false, activity: 'scm' });
    st().dropView('scm', { dock: 'second', before: 'changes' });
    expect(setSpy).toHaveBeenCalledWith({ sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services'], second: ['scm', 'changes', 'mentioned'] } });
    expect(st().secondFront).toBe('scm');
    expect(st().showChanges).toBe(true);
    expect(st().toast?.text).toBe('Moved Source Control to the second sidebar');
    expect(st().toast?.action?.label).toBe('Undo');
  });

  test('dropped inside the Sidebar: reordered, fronts and toast untouched, the icon pops', () => {
    useApp.setState({ activity: 'files', secondFront: 'changes' });
    st().dropView('scm', { dock: 'sidebar', before: 'files' });
    const sidebar = st().settings.sidebarViews.sidebar;
    expect(sidebar.indexOf('scm')).toBe(sidebar.indexOf('files') - 1);
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(st().activity).toBe('files');
    expect(st().secondFront).toBe('changes');
    expect(st().showChanges).toBe(true);
    expect(st().toast).toBe(null);
    expect(st().sideMoved).toBe('scm');
  });

  test('dropped inside the Second sidebar before its first tab, none picked yet: the tab in front stays', () => {
    arrange(SCM_SECOND);
    expect(secondFrontOf(st())).toBe('changes');
    st().dropView('scm', { dock: 'second', before: 'changes' });
    expect(st().settings.sidebarViews.second).toEqual(['scm', 'changes', 'mentioned']);
    expect(secondFrontOf(st())).toBe('changes');
    expect(st().toast).toBe(null);
  });

  test('dropped on its own place: nothing saved, no toast', () => {
    st().dropView('files', { dock: 'sidebar', before: 'files' });
    const l = st().settings.sidebarViews.sidebar;
    st().dropView('files', { dock: 'sidebar', before: l[l.indexOf('files') + 1] ?? null });
    expect(setSpy).not.toHaveBeenCalled();
    expect(st().toast).toBe(null);
  });

  test('a refused drop saves nothing and its toast replaces the one on screen', () => {
    arrange({ sidebar: ['sessions', 'files', 'services'], second: ['search', 'scm', 'changes', 'mentioned'] });
    st().dropView('files', { dock: 'second', before: null });
    expect(st().toast?.action?.label).toBe('Undo');
    setSpy.mockClear();
    st().dropView('sessions', { dock: 'second', before: null });
    expect(setSpy).not.toHaveBeenCalled();
    expect(st().toast?.text).toBe('The sidebar needs at least one view besides Services');
    expect(st().toast?.action).toBeUndefined();
  });
});
