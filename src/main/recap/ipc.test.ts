import type { IpcMainInvokeEvent } from 'electron';
import { expect, test, vi } from 'vitest';
import { IPC } from '@shared/api';
import type { Away } from '@shared/recap/types';
import { RECAP_MAX_MS } from '@shared/recap/limits';
import { installRecapIpc } from './ipc';

const NOW = 1_800_000_000_000;
function setup(o: { project?: string | null; trusted?: boolean; away?: Away | null } = {}) {
  const handlers = new Map<string, (e: IpcMainInvokeEvent, arg: unknown) => unknown>();
  const read = vi.fn(async (_p: string, since: number) => ({ since, at: NOW, sessions: [] }));
  installRecapIpc({ read }, {
    away: () => o.away ?? null, projectOf: () => (o.project === undefined ? '/p' : o.project), isTrusted: () => o.trusted ?? true, handle: (ch, fn) => { handlers.set(ch, fn); }, now: () => NOW
  });
  return { read, call: (ch: string, arg?: unknown) => handlers.get(ch)!({ sender: { id: 3 } } as unknown as IpcMainInvokeEvent, arg) };
}

test('a window asks about its own project, no further back than some days', async () => {
  const s = setup();
  await s.call(IPC.claudeRecap, { since: NOW - 1000 });
  expect(s.read).toHaveBeenLastCalledWith('/p', NOW - 1000);
  await s.call(IPC.claudeRecap, { since: 0 });
  expect(s.read).toHaveBeenLastCalledWith('/p', NOW - RECAP_MAX_MS);
  expect(s.call(IPC.claudeRecapAway)).toBeNull();
  expect(setup({ away: { from: NOW - 1000, to: NOW } }).call(IPC.claudeRecapAway)).toEqual({ from: NOW - 1000, to: NOW });
  // Away for longer than it goes back: it says since when it can.
  expect(setup({ away: { from: 1, to: NOW } }).call(IPC.claudeRecapAway)).toEqual({ from: NOW - RECAP_MAX_MS, to: NOW });
});

test('an untrusted page, a window without a project and a malformed question are refused', () => {
  for (const o of [{ trusted: false }, { project: null }]) {
    const s = setup(o);
    expect(() => s.call(IPC.claudeRecap, { since: 1 })).toThrow('unauthorized sender');
    expect(() => s.call(IPC.claudeRecapAway)).toThrow('unauthorized sender');
    expect(s.read).not.toHaveBeenCalled();
  }
  const s = setup();
  for (const bad of [{}, { since: 'x' }, { since: -1 }, { since: 1, project: '/other' }]) expect(() => s.call(IPC.claudeRecap, bad)).toThrow();
});
