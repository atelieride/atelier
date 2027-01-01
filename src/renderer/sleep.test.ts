import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { useApp } from './store';
import { tabMenu } from './menus';
import { sleepNotice } from './sleep-notice';
import { t } from './i18n/en';
import { DEFAULT_SETTINGS } from '@shared/settings';

// Which gestures wake a sleeping session, and what its menus offer.

const wake = vi.fn(async (_id: string) => {});
const sleep = vi.fn(async (_id: string) => {});
const sleepIdle = vi.fn(async () => 2);
const base = { projectRoot: '/p', cwd: '/p', name: null, color: '#4FC3D9', createdAt: 0, foreground: 'claude' };
const session = { sessionId: '0b5c8f0e-1111-4222-8333-944455556666', state: 'done' as const, title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, lastMessageAt: 1 };
const term = (id: string, over: Partial<TerminalInfo> = {}): TerminalInfo => ({ ...base, id, title: id, session, ...over });
const asleep = (id: string, over: object = {}) => term(id, { asleep: { since: 1, ...over } });
const items = (id: string) => tabMenu(`t:${id}`).flatMap((x) => (x === 'sep' ? [] : [x]));
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { atelier: { terminals: { wake, sleep, sleepIdle, markSeen: async () => {} }, platform: 'darwin' } };
  vi.clearAllMocks();
  useApp.setState({ terminals: [asleep('a'), term('b')], tabOrder: ['t:a', 't:b'], activeTab: 'term', selectedId: 'b', toast: null, restarts: {}, daemon: { ...useApp.getState().daemon, sleepAvailable: true }, keptText: {} });
});
afterEach(() => { delete (globalThis as unknown as { window?: unknown }).window; });

test('chosen (its row, the palette, a notification, a click on its tab), a sleeping session wakes', () => {
  useApp.getState().select('a');
  expect(wake.mock.calls).toEqual([['a']]);
  useApp.getState().activate('t:a', { wake: true });
  expect(wake).toHaveBeenCalledTimes(2);
  // One awake is only shown.
  useApp.getState().select('b');
  expect(wake).toHaveBeenCalledTimes(2);
});

test('passed by (⌃Tab, the tab beside it closed), it shows its last screen and sleeps on', () => {
  useApp.getState().activate('t:a');
  expect(useApp.getState().selectedId).toBe('a');
  expect(wake).not.toHaveBeenCalled();
});

test('on its way back it is not asked again', () => {
  useApp.setState({ terminals: [asleep('a', { waking: true })] });
  useApp.getState().select('a');
  expect(wake).not.toHaveBeenCalled();
});

test('one that did not wake keeps the screen that says why when it is chosen; asked to, it tries again', () => {
  useApp.setState({ terminals: [asleep('a', { failed: true })] });
  useApp.getState().select('a');
  useApp.getState().activate('t:a', { wake: true });
  expect(wake).not.toHaveBeenCalled();
  useApp.getState().wakeSession('a');
  expect(wake.mock.calls).toEqual([['a']]);
});

test('one whose chat is in front is chosen to be read: it sleeps on until it is asked for, or its terminal is what is chosen', () => {
  (window.atelier as unknown as { chat: unknown }).chat = { offered: true };
  useApp.setState({ settings: { ...DEFAULT_SETTINGS, chatView: true }, chatFaces: ['a'] });
  useApp.getState().select('a');
  useApp.getState().activate('t:a', { wake: true });
  expect(useApp.getState().selectedId).toBe('a');
  expect(wake).not.toHaveBeenCalled();
  useApp.getState().wakeSession('a');
  expect(wake.mock.calls).toEqual([['a']]);
  // Its terminal in front, or no chat at all: as ever.
  useApp.setState({ chatFaces: [] });
  useApp.getState().select('a');
  useApp.setState({ settings: DEFAULT_SETTINGS, chatFaces: ['a'] });
  useApp.getState().select('a');
  expect(wake).toHaveBeenCalledTimes(3);
  useApp.setState({ chatFaces: [] });
});

test('main says it when a wake fails: nothing more here', async () => {
  wake.mockRejectedValueOnce(new Error("Error invoking remote method 'term:wake': Error: unknown terminal"));
  useApp.getState().select('a');
  await flush();
  expect(useApp.getState().toast).toBeNull();
});

test('what main says of a wake: the text typed for it can be copied, a reason read in the logs, a screen opened', () => {
  const notice = (n: Parameters<typeof sleepNotice>[0]) => { sleepNotice(n); return useApp.getState().toast!; };
  let toast = notice({ kind: 'wake-failed', id: 'a', title: 'Login', reason: 'no shell' });
  expect(toast.text).toBe("“Login” didn't wake: no shell");
  expect(toast.action?.label).toBe(t.confirm.openLogs);
  toast = notice({ kind: 'wake-failed', id: 'a', title: 'Login', text: 'go on' });
  expect(toast.text).toBe("“Login” didn't wake. What you typed is kept for its next try.");
  expect(toast.action?.label).toBe('Copy Text');
  toast = notice({ kind: 'not-typed', id: 'a', title: 'Login', text: 'go on' });
  expect(toast.text).toBe("What you typed didn't reach “Login”");
  expect(toast.action?.label).toBe('Copy Text');
  toast = notice({ kind: 'wake-failed', id: 'a', title: 'Login' });
  expect(toast.text).toBe("“Login” didn't wake: its screen says why");
  toast.action!.run();
  expect(useApp.getState().selectedId).toBe('a');
});

test('one that did not wake on screen: its pill says it and has what was typed to copy, no toast over it', () => {
  useApp.setState({ selectedId: 'a' });
  sleepNotice({ kind: 'wake-failed', id: 'a', title: 'Login', text: 'go on' });
  expect(useApp.getState().toast).toBeNull();
  expect(useApp.getState().keptText).toEqual({ a: 'go on' });
  // The next failure, with nothing typed for it.
  sleepNotice({ kind: 'wake-failed', id: 'a', title: 'Login' });
  expect(useApp.getState().keptText).toEqual({});
  expect(useApp.getState().toast).toBeNull();
  // A reason nothing on screen says.
  sleepNotice({ kind: 'wake-failed', id: 'a', title: 'Login', reason: 'no shell' });
  expect(useApp.getState().toast?.text).toBe("“Login” didn't wake: no shell");
});

test('its menu: Sleep Session on one awake, Wake Session on a sleeping one (which has no restart of its own)', () => {
  expect(items('b').map((x) => x.id)).toEqual(expect.arrayContaining(['restart-session', 'sleep-session']));
  const ids = items('a').map((x) => x.id);
  expect(ids).toContain('wake-session');
  expect(ids).not.toContain('sleep-session');
  expect(ids).not.toContain('restart-session');
  items('a').find((x) => x.id === 'wake-session')!.run();
  expect(wake).toHaveBeenCalledWith('a');
});

test('an atelierd that cannot: the item says what it needs', () => {
  useApp.setState({ daemon: { ...useApp.getState().daemon, sleepAvailable: false } });
  expect(items('b').find((x) => x.id === 'sleep-session')).toMatchObject({ disabled: true, tip: t.sleep.needsRestart });
});

test('Sleep Session: refused, a toast says why; idle ones all together, how many went', async () => {
  useApp.getState().sleepSession('b');
  expect(sleep).toHaveBeenCalledWith('b');
  sleep.mockRejectedValueOnce(new Error("Error invoking remote method 'term:sleep': Error: draft"));
  useApp.getState().sleepSession('b');
  await flush();
  expect(useApp.getState().toast?.text).toBe(t.sleep.refused.draft);
  useApp.getState().sleepIdle();
  await flush();
  expect(useApp.getState().toast?.text).toBe(t.sleep.slept(2));
  sleepIdle.mockResolvedValueOnce(0);
  useApp.getState().sleepIdle();
  await flush();
  expect(useApp.getState().toast?.text).toBe(t.sleep.noneIdle);
});

test('Restart Session on a sleeping one is its wake', () => {
  useApp.getState().restartSession('a');
  expect(wake).toHaveBeenCalledWith('a');
  expect(useApp.getState().restarts).toEqual({});
});
