import { describe, expect, test, vi } from 'vitest';
import type { BaseWindow, MenuItemConstructorOptions } from 'electron';
import type { MenuState } from '@shared/api';
import type { ProfileKey } from '@shared/profiles';

vi.mock('electron', () => ({ app: { name: 'Atelier', isPackaged: true }, Menu: { buildFromTemplate: vi.fn() } }));
const { menuTemplate } = await import('./menu');

type Call = string;
const WIN = { fake: 'window' } as unknown as BaseWindow;

// The template as plain data: every Electron field the menu sets, and, for each click, the actions it calls (with
// the command and whether the window the shortcut came from is passed on). The click runs with Electron's arguments.
function serialize(items: MenuItemConstructorOptions[], calls: Call[]): unknown[] {
  return items.map((item) => {
    const out: Record<string, unknown> = {};
    for (const k of ['id', 'type', 'role', 'label', 'accelerator', 'enabled', 'checked', 'visible'] as const) {
      if (item[k] !== undefined) out[k] = item[k];
    }
    if (item.click) {
      calls.length = 0;
      (item.click as (...a: unknown[]) => void)({ menuItem: true }, WIN, {});
      out.click = calls.join(' + ');
    }
    if (item.submenu) out.submenu = serialize(item.submenu as MenuItemConstructorOptions[], calls);
    return out;
  });
}

// JSON with one item per line (a submenu opens its own block), so a menu change reads as a one-line diff.
function format(states: Record<string, unknown[]>): string {
  const items = (list: unknown[], pad: string): string => list.map((it) => {
    const { submenu, ...rest } = it as { submenu?: unknown[] };
    const head = JSON.stringify(rest);
    return submenu ? `${pad}${head.slice(0, -1)}${head === '{}' ? '' : ', '}"submenu": [\n${items(submenu, pad + '  ')}\n${pad}]}` : `${pad}${head}`;
  }).join(',\n');
  const body = Object.entries(states).map(([k, v]) => `  ${JSON.stringify(k)}: [\n${items(v, '    ')}\n  ]`).join(',\n');
  return `{\n${body}\n}\n`;
}

function snapshot(profiles: { key: ProfileKey; label: string }[] | null, isPackaged: boolean): unknown[] {
  const calls: Call[] = [];
  const actions = {
    openFolder: () => { calls.push('openFolder()'); },
    newWindow: () => { calls.push('newWindow()'); },
    restartDaemon: () => { calls.push('restartDaemon()'); },
    // "(win)": the window the shortcut came from is passed on (the command goes to it, not the frontmost one).
    command: (cmd: string, win?: BaseWindow) => { calls.push(`command(${cmd}${win === WIN ? ', win' : ''})`); },
    checkForUpdates: (win?: BaseWindow) => { calls.push(`checkForUpdates(${win === WIN ? 'win' : ''})`); }
  };
  return serialize(menuTemplate(actions, profiles, { appName: 'Atelier', isPackaged }, [], ON), calls);
}

const PROFILES: { key: ProfileKey; label: string }[] = [{ key: 'atelier', label: 'Atelier' }, { key: '/bin/bash', label: 'bash' }];
/** A project window with repositories and Git actions on (the snapshot's state; the Git menu's tests vary it). */
const ON: MenuState = { gitUndo: false, hasRepos: true, gitWrites: true, messages: true, services: true, automations: true };

// The native menu as it was before it was built from src/shared/menu-spec.ts: the refactor
// must not change a label, a key, a role, a state or what a click sends. The fixture is the reference; regenerate it
// (vitest -u) only for a deliberate menu change, and read its diff.
test('the native menu template: unchanged in every state that shapes it', async () => {
  const states = {
    'packaged, profiles': snapshot(PROFILES, true),
    'packaged, no profiles (older atelierd)': snapshot(null, true),
    'packaged, profiles supported but none': snapshot([], true),
    'development, profiles': snapshot(PROFILES, false)
  };
  await expect(format(states)).toMatchFileSnapshot('./menu.template.json');
});

// Workspaces: Go lists the front window's workspaces with ⌘⌥1…9, the active one
// checked; New Workspace… and Next/Previous Workspace show only then.
test('Go lists the workspaces with their keys; File › New Workspace… only while they are on', () => {
  const sent: string[] = [];
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command: (c: string) => { sent.push(c); } };
  const names = Array.from({ length: 10 }, (_, i) => `W${i + 1}`);
  const menu = (state: MenuState) => menuTemplate(actions, null, { appName: 'Atelier', isPackaged: true }, [], state);
  const sub = (m: MenuItemConstructorOptions[], label: string) => m.find((x) => x.label === label)!.submenu as MenuItemConstructorOptions[];
  const on = menu({ ...ON, workspaces: { names, active: 1 } });
  const listed = sub(on, 'Go').filter((i) => names.includes(i.label ?? ''));
  expect(listed.map((i) => [i.label, i.accelerator ?? null, i.type, i.checked])).toEqual(names.map((n, i) => [n, i < 9 ? `CmdOrCtrl+Alt+${i + 1}` : null, 'radio', i === 1]));
  (listed[2]!.click as () => void)();
  expect(sent).toEqual(['workspace-2']);
  expect(sub(on, 'File').find((i) => i.label === 'New Workspace…')!.visible).not.toBe(false);
  expect(sub(on, 'Go').find((i) => i.label === 'Next Workspace')!.visible).not.toBe(false);
  const off = menu(ON);
  expect(sub(off, 'Go').some((i) => names.includes(i.label ?? ''))).toBe(false);
  // The toggle: enabled in a project window only (not the welcome window, not a pop-out).
  expect(sub(off, 'View').find((i) => i.label === 'Toggle Workspaces for This Project')!.enabled).toBe(false);
  expect(sub(menu({ ...ON, project: true }), 'View').find((i) => i.label === 'Toggle Workspaces for This Project')!.enabled).toBe(true);
  // On in every project (Settings): the project's own switch is set aside.
  expect(sub(menu({ ...ON, project: true, wsEverywhere: true }), 'View').find((i) => i.label === 'Toggle Workspaces for This Project')!.enabled).toBe(false);
  expect(sub(off, 'File').find((i) => i.label === 'New Workspace…')!.visible).toBe(false);
  expect(sub(off, 'Go').find((i) => i.label === 'Next Workspace')!.visible).toBe(false);
});

// Pair iPhone…: its sheet lives in a project's window; the welcome window and pop-outs have none to show.
test('Pair iPhone… is enabled in a project window only', () => {
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command() {} };
  const pair = (state: MenuState) => (menuTemplate(actions, null, { appName: 'Atelier', isPackaged: true }, [], state)[0]!.submenu as MenuItemConstructorOptions[]).find((i) => i.label === 'Pair iPhone…')!;
  expect(pair(ON).enabled).toBe(false);
  expect(pair({ ...ON, project: true }).enabled).toBe(true);
});

// A window's extra folders: File › Add Folder to Window… in a project window; Remove Folder from Window › lists the
// extra folders the window told main about, each sending its path (main checks it is one of the window's).
test('File › Add Folder to Window… in a project window; Remove Folder from Window › one entry per extra folder', () => {
  const sent: string[] = [];
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command: (c: string) => { sent.push(c); } };
  const file = (state: MenuState) => menuTemplate(actions, null, { appName: 'Atelier', isPackaged: true }, [], state)[1]!.submenu as MenuItemConstructorOptions[];
  const at = (state: MenuState, label: string) => file(state).find((i) => i.label === label)!;
  expect(at(ON, 'Add Folder to Window…').enabled).toBe(false);
  const project = { ...ON, project: true };
  expect(at(project, 'Add Folder to Window…').enabled).toBe(true);
  (at(project, 'Add Folder to Window…').click as () => void)();
  expect(sent).toEqual(['add-folder']);
  expect(at(project, 'Remove Folder from Window')).toMatchObject({ enabled: false, submenu: [] });
  const two = at({ ...project, folders: [{ path: '/w/n8n', name: 'n8n' }, { path: '/w/api', name: 'api' }] }, 'Remove Folder from Window');
  expect(two.enabled).toBe(true);
  const sub = two.submenu as MenuItemConstructorOptions[];
  expect(sub.map((x) => x.label)).toEqual(['n8n', 'api']);
  (sub[1]!.click as () => void)();
  expect(sent).toEqual(['add-folder', 'remove-folder:/w/api']);
});

// Services (tmux) and Automations (2026-11-02): off by default; View lists them only once turned on in Settings (main
// adds the views to the front window's state). Hidden, not left out: the key still reaches the window, which refuses.
test('View › Services and View › Automations show only while turned on in Settings', () => {
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command() {} };
  const view = (state: MenuState) => (menuTemplate(actions, null, { appName: 'Atelier', isPackaged: true }, [], state).find((x) => x.label === 'View')!.submenu as MenuItemConstructorOptions[]);
  const shown = (state: MenuState, label: string) => view(state).find((i) => i.label === label)!.visible !== false;
  const base: MenuState = { gitUndo: false, hasRepos: true, gitWrites: true, messages: true };
  expect([shown(base, 'Services'), shown(base, 'Automations')]).toEqual([false, false]);
  expect([shown({ ...base, services: true }, 'Services'), shown({ ...base, services: true }, 'Automations')]).toEqual([true, false]);
  expect([shown({ ...base, automations: true }, 'Services'), shown({ ...base, automations: true }, 'Automations')]).toEqual([false, true]);
});

// Word wrap: a checkbox in View, checked from the settings main adds to the state.
// Electron flips a checkbox before its click runs: the click puts it back, the rebuild after the settings change shows
// the truth (a click no window takes leaves the check as the setting is).
test('View › Word Wrap: a checkbox checked while wrap is on; a click sends the command and never flips the check itself', () => {
  const sent: string[] = [];
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command: (c: string) => { sent.push(c); } };
  const wrap = (state: MenuState) => (menuTemplate(actions, null, { appName: 'Atelier', isPackaged: true }, [], state).find((x) => x.label === 'View')!.submenu as MenuItemConstructorOptions[]).find((i) => i.label === 'Word Wrap')!;
  const base: MenuState = { gitUndo: false, hasRepos: true, gitWrites: true, messages: true };
  expect(wrap(base)).toMatchObject({ type: 'checkbox', checked: false });
  expect(wrap({ ...base, wordWrap: true })).toMatchObject({ type: 'checkbox', checked: true });
  expect(wrap(base).accelerator).toBeUndefined();
  const flipped = { checked: true };
  (wrap(base).click as (...a: unknown[]) => void)(flipped, WIN, {});
  expect(flipped.checked).toBe(false);
  expect(sent).toEqual(['toggle-word-wrap']);
  const on = { checked: false };
  (wrap({ ...base, wordWrap: true }).click as (...a: unknown[]) => void)(on, WIN, {});
  expect(on.checked).toBe(true);
});

// Voice mode: View lists Talk to Session, Stop Talking and Mute Microphone only where voice mode is on and can run (main adds
// that from the settings and the speech helper); Stop and Mute are enabled only while it is live, Mute checked while muted.
test('View › voice mode: hidden while off, enabled by phase, Mute checked while muted, each sending its command', () => {
  const sent: string[] = [];
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command: (c: string) => { sent.push(c); } };
  const voice = (state: MenuState) => {
    const v = menuTemplate(actions, null, { appName: 'Atelier', isPackaged: true }, [], state).find((x) => x.label === 'View')!.submenu as MenuItemConstructorOptions[];
    return ['Talk to Session', 'Stop Talking', 'Mute Microphone'].map((l) => v.find((i) => i.label === l)!);
  };
  const row = (i: MenuItemConstructorOptions) => [i.visible !== false, i.enabled !== false, i.type === 'checkbox' ? !!i.checked : null];
  expect(voice(ON).map(row)).toEqual([[false, true, null], [false, false, null], [false, false, false]]);
  expect(voice({ ...ON, voice: true }).map(row)).toEqual([[true, true, null], [true, false, null], [true, false, false]]);
  expect(voice({ ...ON, voice: true, voiceLive: true }).map(row)).toEqual([[true, true, null], [true, true, null], [true, true, false]]);
  expect(voice({ ...ON, voice: true, voiceLive: true, voiceMuted: true }).map(row)).toEqual([[true, true, null], [true, true, null], [true, true, true]]);
  expect(voice(ON)[0]!.accelerator).toBe('CmdOrCtrl+Alt+V');
  const [talk, stop, mute] = voice({ ...ON, voice: true, voiceLive: true });
  for (const i of [talk!, stop!]) (i.click as (...a: unknown[]) => void)({}, WIN, {});
  (mute!.click as (...a: unknown[]) => void)({ checked: true }, WIN, {});
  expect(sent).toEqual(['talk-to-session', 'stop-talking', 'voice-mute']);
});

// The chat: one row in View, only while the setting is on (main adds that, on a Mac); without it the menu is what it was.
test('View › Toggle Chat: only while the chat is on in the settings, right before Session Panel, sending its command', () => {
  const sent: string[] = [];
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command: (c: string) => { sent.push(c); } };
  const view = (state: MenuState) => menuTemplate(actions, null, { appName: 'Atelier', isPackaged: true }, [], state).find((x) => x.label === 'View')!.submenu as MenuItemConstructorOptions[];
  const chat = (state: MenuState) => view(state).find((i) => i.label === 'Toggle Chat')!;
  expect(chat(ON).visible).toBe(false);
  // Hidden, it takes no key from what is in front.
  expect(chat(ON)).not.toHaveProperty('accelerator');
  expect(chat({ ...ON, chat: true })).toMatchObject({ accelerator: 'CmdOrCtrl+Alt+J' });
  expect(chat({ ...ON, chat: true }).visible).not.toBe(false);
  const labels = view(ON).map((i) => i.label);
  expect(labels[labels.indexOf('Toggle Chat') + 1]).toBe('Session Panel');
  (chat({ ...ON, chat: true }).click as (...a: unknown[]) => void)({}, WIN, {});
  expect(sent).toEqual(['toggle-chat']);
});

// What the chat mentions: a row of View, only while that view is there (main says so: the chat and its own switch on).
test('View › Mentioned in Chat: only while the view is on, beside the row of the chat itself, sending its command', () => {
  const sent: string[] = [];
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command: (c: string) => { sent.push(c); } };
  const view = (state: MenuState) => menuTemplate(actions, null, { appName: 'Atelier', isPackaged: true }, [], state).find((x) => x.label === 'View')!.submenu as MenuItemConstructorOptions[];
  const row = (state: MenuState) => view(state).find((i) => i.label === 'Mentioned in Chat')!;
  expect([row(ON).visible, row({ ...ON, chat: true }).visible]).toEqual([false, false]);
  expect(row({ ...ON, chat: true, mentioned: true }).visible).not.toBe(false);
  const labels = view(ON).map((i) => i.label);
  expect(labels[labels.indexOf('Toggle Chat') - 1]).toBe('Mentioned in Chat');
  (row({ ...ON, chat: true, mentioned: true }).click as (...a: unknown[]) => void)({}, WIN, {});
  expect(sent).toEqual(['view-mentioned']);
});

test('buildMenu builds the template with the app name and packaging of the running app', async () => {
  const { Menu, app } = await import('electron');
  const { buildMenu } = await import('./menu');
  const actions = { openFolder() {}, newWindow() {}, command() {}, restartDaemon() {}, checkForUpdates() {} };
  buildMenu(actions, null);
  // Clicks are fresh closures on each build: compare the data (JSON drops functions).
  const built = vi.mocked(Menu.buildFromTemplate).mock.calls[0]![0];
  expect(JSON.stringify(built)).toBe(JSON.stringify(menuTemplate(actions, null, { appName: app.name, isPackaged: app.isPackaged })));
  expect(built[0]!.label).toBe('Atelier');
});

test('File › New Session with Account: one entry per account, only with two or more', () => {
  const sent: string[] = [];
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command: (c: string) => { sent.push(c); } };
  const file = (accounts: { id: string; label: string }[]) => menuTemplate(actions, PROFILES, { appName: 'Atelier', isPackaged: true }, accounts)[1]!.submenu as MenuItemConstructorOptions[];
  const two = file([{ id: 'default', label: 'Claude' }, { id: 'ops', label: 'Ops' }]);
  const i = two.findIndex((x) => x.label === 'New Session with Account');
  expect(two[i - 1]!.label).toBe('New Claude Session');
  expect(two[i]!.visible).not.toBe(false);
  const sub = two[i]!.submenu as MenuItemConstructorOptions[];
  expect(sub.map((x) => x.label)).toEqual(['Claude', 'Ops']);
  (sub[1]!.click as () => void)();
  expect(sent).toEqual(['new-session-account:ops']);
  // One account (everyone who never added one): no new row at all.
  expect(file([{ id: 'default', label: 'Claude' }]).find((x) => x.label === 'New Session with Account')).toMatchObject({ visible: false, submenu: [] });
  expect(menuTemplate(actions, PROFILES, { appName: 'Atelier', isPackaged: true })[1]!.submenu).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'New Session with Account', visible: false })]));
});

test('File › New Terminal with Profile: one entry per profile; with an older atelierd it and Reload stay, disabled', () => {
  const sent: string[] = [];
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command: (c: string) => { sent.push(c); } };
  const file = (profiles: typeof PROFILES | null) => menuTemplate(actions, profiles, { appName: 'Atelier', isPackaged: true })[1]!.submenu as MenuItemConstructorOptions[];
  const on = file(PROFILES);
  const prof = on.find((i) => i.label === 'New Terminal with Profile')!;
  const reload = on.find((i) => i.label === 'Reload Shell Environment')!;
  expect(prof.enabled).toBe(true);
  const sub = prof.submenu as MenuItemConstructorOptions[];
  expect(sub.map((x) => x.label)).toEqual(['Atelier', 'bash']);
  (sub[1]!.click as () => void)();
  expect(sent).toEqual(['new-terminal-profile:/bin/bash']);
  expect(reload.enabled).toBe(true);
  (reload.click as () => void)();
  expect(sent.at(-1)).toBe('reload-shell-env');

  const off = file(null);
  expect(off.find((i) => i.label === 'New Terminal with Profile')).toMatchObject({ enabled: false, submenu: [] });
  expect(off.find((i) => i.label === 'Reload Shell Environment')!.enabled).toBe(false);
});

describe('the Git menu: it follows the front window', () => {
  const sent: string[] = [];
  const actions = { openFolder() {}, newWindow() {}, restartDaemon() {}, checkForUpdates() {}, command: (c: string) => { sent.push(c); } };
  const template = (state?: MenuState) => menuTemplate(actions, PROFILES, { appName: 'Atelier', isPackaged: true }, [], state);
  const git = (state?: MenuState) => template(state).find((m) => m.label === 'Git')!;
  const items = (state?: MenuState) => git(state).submenu as MenuItemConstructorOptions[];
  /** What macOS draws: the visible rows, separators as '-'. */
  const shown = (state: MenuState) => items(state).filter((i) => i.visible !== false).map((i) => (i.type === 'separator' ? '-' : i.label));

  test('Undo Last Commit: enabled only while the front window says main offers an Undo', () => {
    sent.length = 0;
    const undo = (state?: MenuState) => items(state).find((i) => i.label === 'Undo Last Commit')!;
    expect(undo()).toMatchObject({ id: 'git-undo-commit', enabled: false });
    expect(undo(ON).enabled).toBe(false);
    expect(undo({ ...ON, gitUndo: true }).enabled).toBe(true);
    (undo({ ...ON, gitUndo: true }).click as () => void)();
    expect(sent).toEqual(['git-undo-commit']);
  });

  test('every item, in order, with Fetch and Fetch All moved from View (same commands)', () => {
    expect(shown(ON)).toEqual([
      'Commit…', 'Commit All Repositories…', 'Write Commit Message with Claude', 'Undo Last Commit', '-',
      'Push', 'Pull', 'Sync', 'Sync All Repositories', '-',
      'Fetch', 'Fetch All Repositories', '-',
      'New Branch…', 'Switch to Branch…', 'Stash Changes…'
    ]);
    sent.length = 0;
    for (const i of items(ON)) (i.click as (() => void) | undefined)?.();
    expect(sent).toEqual(['git-commit', 'git-commit-all', 'git-write-message', 'git-undo-commit', 'git-push', 'git-pull', 'git-sync', 'git-sync-all',
      'fetch', 'fetch-all', 'git-new-branch', 'git-switch-branch', 'git-stash']);
    const view = (template(ON).find((m) => m.label === 'View')!.submenu as MenuItemConstructorOptions[]).map((i) => i.label);
    expect(view).not.toContain('Fetch');
    expect(view).not.toContain('Fetch All Repositories');
  });

  test('hidden while the project has no repository (and before any window said)', () => {
    expect(git().visible).toBe(false);
    expect(git({ ...ON, hasRepos: false }).visible).toBe(false);
    expect(git(ON).visible).not.toBe(false);
  });

  test('Read-only: only the Fetch items, no stray separator', () => {
    expect(shown({ ...ON, gitWrites: false })).toEqual(['Fetch', 'Fetch All Repositories']);
    // Still in the menu (hidden), so a stale key press reaches the renderer, which refuses it there too.
    expect(items({ ...ON, gitWrites: false }).find((i) => i.label === 'Commit…')).toMatchObject({ visible: false });
  });

  test('messages with Claude Off: no Write Commit Message with Claude', () => {
    expect(shown({ ...ON, messages: false })).not.toContain('Write Commit Message with Claude');
    expect(shown({ ...ON, messages: false })).toContain('Commit…');
  });
});
