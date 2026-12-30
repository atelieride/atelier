import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { useApp } from '../store';
import { addToChat } from './mount';

// The ways into the chat's field load when they are first wanted.

const its = vi.hoisted(() => ({ gone: true, add: vi.fn() }));
vi.mock('./adding', () => { if (its.gone) throw new Error('its file is gone'); return { add: its.add, send: () => {} }; });

const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
beforeEach(() => {
  const kept = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
  g.window = { atelier: { chat: { offered: true } } };
  useApp.setState({ toast: null, chatPeeks: [], settings: { ...DEFAULT_SETTINGS, chatView: true }, terminals: [{ id: 't1', session: { state: 'idle' } } as TerminalInfo] });
  useApp.getState().setFace('t1', 'chat');
});
afterEach(() => { delete g.window; delete g.localStorage; });

test('one that can’t load shows the terminal, which has everything, and says so; the next time it is tried again', async () => {
  expect(addToChat('t1', 'A line', 'line')).toBe(true);
  await vi.waitFor(() => expect([useApp.getState().chatFaces, useApp.getState().toast?.text]).toEqual([[], 'The chat stopped working. The terminal has the whole session.']));
  its.gone = false;
  useApp.getState().setFace('t1', 'chat');
  expect(addToChat('t1', 'A line', 'line')).toBe(true);
  await vi.waitFor(() => expect(its.add.mock.calls).toEqual([['t1', 'A line', 'line']]));
});
