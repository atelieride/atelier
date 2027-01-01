import { expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { drafts } from './chat/draft';
import { chatFront } from './chat/slice';
import { sendBlocked, sendRows, sendTextTo, shellReady } from './send-selection';
import { useApp } from './store';

const term = (id: string, extra: Partial<TerminalInfo> = {}) => ({ id, title: id, color: '#fff', foreground: 'zsh', session: undefined, ...extra }) as unknown as TerminalInfo;

test('destinations: plain terminals first (their program as the hint), then sessions, busy ones greyed with why', () => {
  const list = [term('claude-a', { session: {} as never, foreground: '2.1.42' }), term('shell', { foreground: '-zsh' }), term('repl', { foreground: '/usr/bin/python3' }), term('claude-b', { session: {} as never })];
  const rows = sendRows(list, {}, (id) => (id === 'claude-b' ? 'Claude is working' : null));
  expect(rows.map((r) => [r.id, r.kind, r.hint, r.off])).toEqual([
    ['shell', 'terminal', 'zsh', false],
    ['repl', 'terminal', 'python3', false],
    ['claude-a', 'session', '', false],
    ['claude-b', 'session', 'Claude is working', true]
  ]);
});

test('a session still starting counts as a session', () => {
  expect(sendRows([term('s')], { s: Date.now() }, () => null)[0]!.kind).toBe('session');
});

test('why the text can\'t go now: gone, a session not waiting for input, lines a terminal would run one by one', () => {
  expect(sendBlocked({ term: undefined, bracketed: true, sessionReason: null }, 'ls', false)).toBe('That terminal has closed.');
  expect(sendBlocked({ term: term('c', { session: {} as never }), bracketed: true, sessionReason: 'Claude is working' }, 'ls', false)).toBe('Claude is working');
  // Without bracketed paste every newline is an Enter: typing several lines would run them.
  expect(sendBlocked({ term: term('t'), bracketed: false, sessionReason: null }, 'a\nb', false)).toMatch(/run each line/);
  expect(sendBlocked({ term: term('t'), bracketed: false, sessionReason: null }, 'a\nb', true)).toBeNull();
  expect(sendBlocked({ term: term('t'), bracketed: false, sessionReason: null }, 'ls', false)).toBeNull();
  expect(sendBlocked({ term: term('t'), bracketed: true, sessionReason: null }, 'a\nb', false)).toBeNull();
});

test('a new terminal is ready for the text once its shell printed and went quiet, bracketed paste on (or after a while without)', () => {
  const base = { listed: true, foreground: 'zsh', bracketed: true, lastOutput: 1000, started: 0, now: 1300 };
  expect(shellReady(base)).toBe(true);
  expect(shellReady({ ...base, listed: false })).toBe(false);
  expect(shellReady({ ...base, lastOutput: 0 })).toBe(false);
  expect(shellReady({ ...base, now: 1100 })).toBe(false);
  // The shell config still runs something (a version manager…): wait.
  expect(shellReady({ ...base, foreground: 'node' })).toBe(false);
  expect(shellReady({ ...base, bracketed: false })).toBe(false);
  expect(shellReady({ ...base, bracketed: false, now: 2600 })).toBe(true);
});

test('to the shell under the chat of a session that is over: it is seen where it lands, and nothing of it is for Claude', async () => {
  const input = vi.fn(), g = globalThis as unknown as { window?: unknown };
  g.window = { atelier: { terminals: { input }, chat: { offered: true } } };
  vi.useFakeTimers();
  try {
    const over = { sessionId: 's1', title: 'Fix', cwd: '/p' };
    useApp.setState({ terminals: [term('a', { over })], chatFaces: ['a'], settings: { ...DEFAULT_SETTINGS, chatView: true } });
    expect(chatFront(useApp.getState(), 'a')).toBe(true);
    sendTextTo('a', 'npm test', false);
    expect([input.mock.calls, chatFront(useApp.getState(), 'a')]).toEqual([[['a', 'npm test']], false]);
    // To a session it goes in the field of its chat, which stays.
    useApp.setState({ terminals: [term('b', { session: { sessionId: 's2', state: 'idle' } as never })], chatFaces: ['b'] });
    sendTextTo('b', 'npm test', false);
    await vi.waitFor(() => expect(drafts.get('b').text).toBe('npm test'));
    expect([input.mock.calls.length, chatFront(useApp.getState(), 'b')]).toEqual([1, true]);
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
    useApp.setState({ terminals: [], chatFaces: [], settings: DEFAULT_SETTINGS });
    delete g.window;
  }
});
