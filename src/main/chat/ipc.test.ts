import { EventEmitter } from 'node:events';
import { beforeEach, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { installChatIpc } from './ipc';

vi.mock('electron', () => ({}));

const hub = { open: vi.fn(async () => null), close: vi.fn(), older: vi.fn(async () => null), whole: vi.fn(async () => null), image: vi.fn(async () => null) };
const calls = new Map<string, (e: never, arg: unknown) => unknown>();
let trusted: boolean;
/** A window of the page: 1 shows the shop, 2 another project, 3 none. */
const page = (id: number) => { const sender = Object.assign(new EventEmitter(), { id }); return { sender, e: { sender } as never }; };
const ask = (channel: string, e: never, arg: unknown) => calls.get(channel)!(e, arg);

beforeEach(() => {
  trusted = true;
  calls.clear();
  vi.clearAllMocks();
  const put = (channel: string, fn: (e: never, arg: unknown) => unknown) => { calls.set(channel, fn); };
  installChatIpc(hub, {
    projectOf: (id) => ({ 1: '/p/shop', 2: '/p/docs' })[id] ?? null, isTrusted: () => trusted, handle: put as never, on: put as never,
    terminal: (id) => (id === 't1' ? { projectRoot: '/p/shop' } as TerminalInfo : undefined)
  });
});

test('a window asks about the conversations of its own project, and each question reaches the one it is about', async () => {
  const { e } = page(1);
  await ask('chat:open', e, { terminalId: 't1' });
  await ask('chat:open', e, { terminalId: 't1', from: 'turn-9' });
  expect(hub.open.mock.lastCall).toEqual([1, 't1', 'turn-9']);
  await ask('chat:older', e, { terminalId: 't1', key: 'k', before: 'turn-1' });
  await ask('chat:whole', e, { terminalId: 't1', key: 'k', item: 'toolu_1' });
  await ask('chat:image', e, { terminalId: 't1', key: 'k', image: 'line-1:0' });
  ask('chat:close', e, { terminalId: 't1' });
  expect([hub.open, hub.older, hub.whole, hub.image, hub.close].map((f) => (f.mock.calls as unknown[][])[0])).toEqual([[1, 't1', undefined], [1, 't1', 'k', 'turn-1'], [1, 't1', 'k', 'toolu_1'], [1, 't1', 'k', 'line-1:0'], [1, 't1']]);
});

test("another project's window, one with no project, another page: nothing is asked", () => {
  expect(() => ask('chat:open', page(2).e, { terminalId: 't1' })).toThrow('another project');
  expect(() => ask('chat:open', page(3).e, { terminalId: 't1' })).toThrow('unauthorized');
  trusted = false;
  // What such a page sends isn't even looked at.
  for (const c of ['chat:open', 'chat:older', 'chat:whole', 'chat:image']) expect(() => ask(c, page(1).e, 7), c).toThrow('unauthorized');
  ask('chat:close', page(1).e, { terminalId: 't1' });
  for (const f of Object.values(hub)) expect(f).not.toHaveBeenCalled();
});

test('a terminal that has just closed has no conversation, and no error', async () => {
  expect(await ask('chat:open', page(1).e, { terminalId: 'gone' })).toBeNull();
  expect(hub.open).not.toHaveBeenCalled();
});

test('strict about what is asked', () => {
  const { e } = page(1), id = 'x'.repeat(201);
  for (const [channel, arg] of [
    ['chat:open', { terminalId: '' }], ['chat:open', { terminalId: 't1', more: 1 }], ['chat:open', { terminalId: 't1', from: '' }], ['chat:open', undefined],
    ['chat:older', { terminalId: 't1', key: 'k', before: id }], ['chat:older', { terminalId: 't1', before: 'a' }],
    ['chat:whole', { terminalId: 't1', key: 'k', item: '' }], ['chat:image', { terminalId: 't1', key: 'k', image: 3 }]
  ] as const) expect(() => ask(channel, e, arg), JSON.stringify(arg)).toThrow();
  expect(() => ask('chat:close', e, { terminalId: 5 })).not.toThrow();
  expect(hub.close).not.toHaveBeenCalled();
});

test('a page that goes, loads again or crashes shows none any more; it is watched once', async () => {
  const { sender, e } = page(1);
  await ask('chat:open', e, { terminalId: 't1' });
  await ask('chat:open', e, { terminalId: 't1' });
  for (const [n, ev] of ['did-navigate', 'render-process-gone', 'destroyed'].entries()) {
    sender.emit(ev);
    expect(hub.close.mock.calls).toEqual(Array.from({ length: n + 1 }, () => [1]));
  }
});
