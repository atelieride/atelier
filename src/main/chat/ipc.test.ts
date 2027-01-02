import { EventEmitter } from 'node:events';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Answer } from '@shared/chat/asks';
import type { TerminalInfo } from '@shared/protocol';
import { installChatIpc } from './ipc';

vi.mock('electron', () => ({}));

const hub = { open: vi.fn(async () => null), close: vi.fn(), older: vi.fn(async () => null), newer: vi.fn(async () => null), around: vi.fn(async () => null), whole: vi.fn(async () => null), image: vi.fn(async () => null), marks: vi.fn(async () => null), mentioned: vi.fn(async () => null), mentionedClose: vi.fn(), find: vi.fn(async () => null) };
const SAID = { ok: true, waits: null } as const, DONE = { ok: true } as const, WRITTEN = { text: 'One', as: 'words' as const, images: [] };
const does = {
  say: vi.fn(async () => SAID), send: vi.fn(), stop: vi.fn(async () => DONE), takeBack: vi.fn(async () => ({ ok: true as const, message: WRITTEN })), mode: vi.fn(async () => DONE), closeMenu: vi.fn(async () => DONE), leave: vi.fn(async () => DONE),
  answer: vi.fn(async () => DONE), unwait: vi.fn(async () => DONE), commands: vi.fn(async () => null), draft: vi.fn(async () => null), keep: vi.fn(async () => ({ path: '/tmp/a.png' }))
};
/** The one that window 1 was given to read. */
const PAST = 'past:1:0b9f8a7c-1111-4222-8333-444455556666';
const past = { find: vi.fn(async () => ({ id: PAST, cwd: '/p/shop', branch: null, at: 1 })), is: (wcId: number, project: string, id: string) => wcId === 1 && project === '/p/shop' && id === PAST, gone: vi.fn() };
const calls = new Map<string, (e: never, arg: unknown) => unknown>();
let trusted: boolean, on: boolean;
/** A window of the page: 1 shows the shop, 2 another project, 3 none. */
const page = (id: number) => { const sender = Object.assign(new EventEmitter(), { id }); return { sender, e: { sender } as never }; };
const ask = (channel: string, e: never, arg: unknown) => calls.get(channel)!(e, arg);

beforeEach(() => {
  trusted = on = true;
  calls.clear();
  vi.clearAllMocks();
  const put = (channel: string, fn: (e: never, arg: unknown) => unknown) => { calls.set(channel, fn); };
  installChatIpc({ chats: hub, does, past }, {
    isOn: () => on,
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
  await ask('chat:newer', e, { terminalId: 't1', key: 'k', after: 'turn-3' });
  await ask('chat:around', e, { terminalId: 't1', key: 'k', turn: 'turn-2' });
  await ask('chat:around', e, { terminalId: 't1', key: 'k', turn: 'turn-2', row: 'toolu_1' });
  expect([hub.newer.mock.calls, hub.around.mock.calls]).toEqual([[[1, 't1', 'k', 'turn-3']], [[1, 't1', 'k', 'turn-2', undefined], [1, 't1', 'k', 'turn-2', 'toolu_1']]]);
  await ask('chat:whole', e, { terminalId: 't1', key: 'k', item: 'toolu_1' });
  await ask('chat:image', e, { terminalId: 't1', key: 'k', image: 'line-1:0' });
  for (const search of [SEARCH, { ...SEARCH, among: 'work', before: 'turn-7', cut: ['toolu_1'], place: 'turn-2' }]) {
    await ask('chat:find', e, { terminalId: 't1', key: 'k', search });
    expect(hub.find.mock.lastCall).toEqual([1, 't1', 'k', search]);
  }
  await ask('chat:marks', e, { terminalId: 't1', key: 'k' });
  await ask('chat:marks', e, { terminalId: 't1', key: 'k', next: '1:20' });
  expect(hub.marks.mock.calls).toEqual([[1, 't1', 'k', undefined], [1, 't1', 'k', '1:20']]);
  await ask('chat:mentioned', e, { terminalId: 't1' });
  await ask('chat:mentioned', e, { terminalId: 't1', next: '' });
  await ask('chat:mentioned', e, { terminalId: 't1', next: '1.5 2.3' });
  ask('chat:mentioned-close', e, { terminalId: 't1' });
  expect([hub.mentioned.mock.calls, hub.mentionedClose.mock.calls]).toEqual([[[1, 't1', undefined], [1, 't1', ''], [1, 't1', '1.5 2.3']], [[1, 't1']]]);
  ask('chat:close', e, { terminalId: 't1' });
  expect([hub.open, hub.older, hub.whole, hub.image, hub.close].map((f) => (f.mock.calls as unknown[][])[0])).toEqual([[1, 't1', undefined], [1, 't1', 'k', 'turn-1'], [1, 't1', 'k', 'toolu_1'], [1, 't1', 'k', 'line-1:0'], [1, 't1']]);
});

test("another project's window, one with no project, another page: nothing is asked", () => {
  expect(() => ask('chat:open', page(2).e, { terminalId: 't1' })).toThrow('another project');
  expect(() => ask('chat:mentioned', page(2).e, { terminalId: 't1' })).toThrow('another project');
  expect(() => ask('chat:open', page(3).e, { terminalId: 't1' })).toThrow('unauthorized');
  trusted = false;
  // What such a page sends isn't even looked at.
  for (const c of ['chat:open', 'chat:older', 'chat:newer', 'chat:around', 'chat:whole', 'chat:image', 'chat:marks', 'chat:mentioned', 'chat:find', ...ACTS.map(([channel]) => channel)]) if (c !== 'chat:send-waiting') expect(() => ask(c, page(1).e, 7), c).toThrow('unauthorized');
  ask('chat:close', page(1).e, { terminalId: 't1' });
  ask('chat:mentioned-close', page(1).e, { terminalId: 't1' });
  ask('chat:send-waiting', page(1).e, { terminalId: 't1' });
  for (const f of [...Object.values(hub), ...Object.values(does)]) expect(f).not.toHaveBeenCalled();
});

const SEARCH = { id: 's1', words: 'the total', among: 'all', cut: [] };
const PICTURE = { path: '/tmp/a b.png', name: 'a b.png', thumb: 'data:image/webp;base64,AAAA' }, BYTES = new Uint8Array([1, 2, 3]);
/** What can be done in a terminal: its channel, what it is asked with, what is done, and what comes of it. */
const ACTS = [
  ['chat:send', { message: { text: 'One\n\u001b[2J', as: 'words', images: [PICTURE] } }, 'say', [{ text: 'One\n\u001b[2J', as: 'words', images: [PICTURE] }], SAID],
  ['chat:send', { message: { text: 'One', pasted: [{ from: 0, to: 1 }, { from: 1, to: 3 }], as: 'words', images: [] } }, 'say', [{ text: 'One', pasted: [{ from: 0, to: 1 }, { from: 1, to: 3 }], as: 'words', images: [] }], SAID],
  ['chat:send-waiting', {}, 'send', [undefined], undefined],
  ['chat:send-waiting', { key: 'k' }, 'send', ['k'], undefined],
  ['chat:stop', { how: 'send' }, 'stop', ['send'], DONE],
  ['chat:take-back', { key: 'k' }, 'takeBack', ['k'], { ok: true, message: WRITTEN }],
  ['chat:mode', { to: 'plan' }, 'mode', ['plan'], DONE],
  ['chat:mode', { to: null }, 'mode', [null], DONE],
  ['chat:close-menu', {}, 'closeMenu', [], DONE],
  ['chat:leave', {}, 'leave', [], DONE],
  ...([
    { a: 'once' }, { a: 'always', offer: { words: 'npm run *', kept: 'local' } }, { a: 'always', offer: { words: '', kept: null, edits: true } }, { a: 'no', words: '' }, { a: 'no', words: 'Use npx\n\u001b[2J' }, { a: 'answers', answers: [['A', 'B'], []] }, { a: 'decide' },
    { a: 'plan', then: 'auto' }, { a: 'change', words: 'Shorter' }
  ] as Answer[]).map((answer) => ['chat:answer', { n: 7, answer }, 'answer', [7, answer], DONE] as const),
  ['chat:unwait', {}, 'unwait', [], DONE],
  ['chat:commands', {}, 'commands', [], null],
  ['chat:draft', { take: true }, 'draft', [true], null]
] as const;

test('what a person does in a terminal of the window’s project is done there', async () => {
  const { e } = page(1);
  for (const [channel, arg, name, args, came] of ACTS) {
    expect([channel, await ask(channel, e, { terminalId: 't1', ...arg })]).toEqual([channel, came]);
    expect([channel, does[name].mock.lastCall]).toEqual([channel, ['t1', ...args]]);
  }
  expect(await ask('chat:keep-picture', e, { terminalId: 't1', bytes: BYTES })).toEqual({ path: '/tmp/a.png' });
  expect(does.keep.mock.lastCall).toEqual([BYTES]);
});

test('nothing is done in another project’s terminal, in one that is gone, or with the chat off', async () => {
  const all = [...ACTS, ['chat:keep-picture', { bytes: BYTES }] as const];
  for (const [channel, arg] of all) {
    if (channel === 'chat:send-waiting') { ask(channel, page(2).e, { terminalId: 't1', ...arg }); ask(channel, page(1).e, { terminalId: 'gone', ...arg }); continue; }
    expect(() => ask(channel, page(2).e, { terminalId: 't1', ...arg }), channel).toThrow('another project');
    expect(() => ask(channel, page(3).e, { terminalId: 't1', ...arg }), channel).toThrow('unauthorized');
    expect([channel, await ask(channel, page(1).e, { terminalId: 'gone', ...arg })]).toEqual([channel, null]);
  }
  on = false;
  for (const [channel, arg] of all) expect([channel, await ask(channel, page(1).e, { terminalId: 't1', ...arg }) ?? null]).toEqual([channel, null]);
  for (const f of Object.values(does)) expect(f).not.toHaveBeenCalled();
});

test('strict about what is to be done', () => {
  const { e } = page(1), message = { text: 'One', as: 'words', images: [] }, picture = (more: object) => ({ message: { ...message, images: [{ ...PICTURE, ...more }] } });
  for (const [channel, arg] of [
    ['chat:send', {}], ['chat:send', { message: { ...message, as: 'song' } }], ['chat:send', { message: { ...message, text: 'x'.repeat(400_001) } }], ['chat:send', { message, more: 1 }],
    ['chat:send', { message: { ...message, images: Array.from({ length: 21 }, () => PICTURE) } }],
    ['chat:send', picture({ path: 'a.png' })], ['chat:send', picture({ path: '/tmp/a\r.png' })], ['chat:send', picture({ thumb: 'https://example.com/a.png' })], ['chat:send', picture({ thumb: `data:image/png;base64,${'A'.repeat(100_000)}` })],
    // A small one is a picture, and nothing else that such an address can hold.
    ...['data:text/html;base64,AAAA', 'data:image/svg+xml;base64,AAAA', 'data:image/svg+xml,<svg/>', 'data:image/png,AAAA', 'data:image/png;base64,AAAA" x="', 'data:image/png;base64,AAAA\n#', ' data:image/png;base64,AAAA'].map((thumb) => ['chat:send', picture({ thumb })] as const),
    // What was pasted is somewhere in it, one after the other.
    ...[[{ from: 0, to: 4 }], [{ from: -1, to: 2 }], [{ from: 1, to: 1 }], [{ from: 2, to: 3 }, { from: 0, to: 1 }], [{ from: 0, to: 2 }, { from: 1, to: 3 }], [{ from: 0.5, to: 2 }], [{ from: 0 }]].map((pasted) => ['chat:send', { message: { ...message, pasted } }] as const),
    ['chat:send', { message: { ...message, text: 'x'.repeat(201), pasted: Array.from({ length: 201 }, (_, from) => ({ from, to: from + 1 })) } }],
    ['chat:stop', {}], ['chat:stop', { how: 'kill' }], ['chat:take-back', {}], ['chat:take-back', { key: '' }],
    // One that asks for nothing is shown, never chosen.
    ['chat:mode', { to: 'bypassPermissions' }], ['chat:mode', { to: 'dontAsk' }], ['chat:close-menu', { more: 1 }],
    // An answer says which request it is to, and all of what it does: nothing is taken for a yes.
    ...[{ a: 'yes' }, {}, { a: 'once', more: 1 }, { a: 'always' }, ...[0, 'npm run *', {}, { words: 'x' }, { words: 'x', kept: 'everywhere' }, { words: 'x', kept: null, edits: false }, { words: 'x', kept: null, more: 1 }].map((offer) => ({ a: 'always', offer })), { a: 'no' }, { a: 'no', words: 'x'.repeat(400_001) }, { a: 'answers', answers: [] },
      { a: 'answers', answers: [[1]] }, { a: 'answers', answers: [['x'.repeat(400_001)]] }, { a: 'answers', answers: Array.from({ length: 51 }, () => ['A']) }, { a: 'answers', answers: [Array.from({ length: 101 }, () => 'A')] },
      { a: 'plan' }, { a: 'plan', then: 'bypassPermissions' }, { a: 'plan', then: 'dontAsk' }, { a: 'change' }].map((answer) => ['chat:answer', { n: 7, answer }] as const),
    ['chat:answer', { answer: { a: 'once' } }], ['chat:answer', { n: '7', answer: { a: 'once' } }], ['chat:answer', { n: 1.5, answer: { a: 'once' } }], ['chat:answer', { n: 7 }], ['chat:answer', { n: 7, answer: { a: 'once' }, more: 1 }],
    ['chat:unwait', { more: 1 }], ['chat:commands', { more: 1 }], ['chat:draft', {}], ['chat:keep-picture', { bytes: [1, 2, 3] }]
  ] as const) expect(() => ask(channel, e, { terminalId: 't1', ...arg }), JSON.stringify(arg).slice(0, 80)).toThrow();
  expect(() => ask('chat:send-waiting', e, { terminalId: 't1', key: 5 })).not.toThrow();
  for (const f of Object.values(does)) expect(f).not.toHaveBeenCalled();
});

test('a past conversation is found in the window’s project, and only read: whoever asked for it opens it, and nothing is done there', async () => {
  const { sender, e } = page(1), its = { sessionId: '0b9f8a7c-1111-4222-8333-444455556666' };
  expect(await ask('chat:past', e, { ...its, account: 'work' })).toMatchObject({ id: PAST });
  await ask('chat:past', e, its);
  expect(past.find.mock.calls as unknown[][]).toEqual([[1, '/p/shop', its.sessionId, 'work'], [1, '/p/shop', its.sessionId, undefined]]);
  await ask('chat:open', e, { terminalId: PAST });
  expect(hub.open.mock.calls as unknown[][]).toEqual([[1, PAST, undefined]]);
  await ask('chat:mentioned', e, { terminalId: PAST });
  expect(hub.mentioned.mock.calls as unknown[][]).toEqual([[1, PAST, undefined]]);
  await ask('chat:whole', e, { terminalId: PAST, key: 'k', item: 'toolu_1' });
  expect(hub.whole).toHaveBeenCalledOnce();
  // By that name it is that window's only.
  expect(await ask('chat:open', page(2).e, { terminalId: PAST })).toBeNull();
  expect(hub.open).toHaveBeenCalledOnce();
  for (const [channel, arg] of ACTS) expect([channel, await ask(channel, e, { terminalId: PAST, ...arg }) ?? null]).toEqual([channel, null]);
  for (const f of Object.values(does)) expect(f).not.toHaveBeenCalled();
  // It goes with the window's page, read or not yet.
  sender.emit('did-navigate');
  expect(past.gone.mock.calls).toEqual([[1]]);
  const other = page(2);
  await ask('chat:past', other.e, its);
  other.sender.emit('destroyed');
  expect(past.gone.mock.calls).toEqual([[1], [2]]);

  past.find.mockClear();
  for (const arg of [{}, { sessionId: '../x' }, { sessionId: 's1' }, { ...its, account: '../x' }, { ...its, more: 1 }]) expect(() => ask('chat:past', e, arg), JSON.stringify(arg)).toThrow();
  expect(() => ask('chat:past', page(3).e, its)).toThrow('unauthorized');
  trusted = false;
  expect(() => ask('chat:past', page(1).e, 7)).toThrow('unauthorized');
  expect(past.find).not.toHaveBeenCalled();
});

test('a terminal that has just closed has no conversation, and no error', async () => {
  expect(await ask('chat:open', page(1).e, { terminalId: 'gone' })).toBeNull();
  expect(await ask('chat:mentioned', page(1).e, { terminalId: 'gone' })).toBeNull();
  expect(hub.mentioned).not.toHaveBeenCalled();
  expect(hub.open).not.toHaveBeenCalled();
});

test('strict about what is asked', () => {
  const { e } = page(1), id = 'x'.repeat(201);
  for (const [channel, arg] of [
    ['chat:open', { terminalId: '' }], ['chat:open', { terminalId: 't1', more: 1 }], ['chat:open', { terminalId: 't1', from: '' }], ['chat:open', undefined],
    ['chat:older', { terminalId: 't1', key: 'k', before: id }], ['chat:older', { terminalId: 't1', before: 'a' }],
    ['chat:newer', { terminalId: 't1', key: 'k', after: id }], ['chat:newer', { terminalId: 't1', key: 'k', before: 'a' }], ['chat:around', { terminalId: 't1', key: 'k', turn: id }], ['chat:around', { terminalId: 't1', key: 'k', turn: 'a', row: id }], ['chat:around', { terminalId: 't1', key: 'k', row: 'a' }],
    ['chat:whole', { terminalId: 't1', key: 'k', item: '' }], ['chat:image', { terminalId: 't1', key: 'k', image: 3 }],
    ...[{ id: '' }, { words: '' }, { words: 'x'.repeat(1001) }, { among: 'theirs' }, { before: '' }, { before: null }, { place: '' }, { cut: [id] }, { cut: Array.from({ length: 5001 }, () => 'a') }, { more: 1 }]
      .map((o) => ['chat:find', { terminalId: 't1', key: 'k', search: { ...SEARCH, ...o } }] as const),
    ['chat:find', { terminalId: 't1', search: SEARCH }], ['chat:find', { terminalId: 't1', key: 'k' }],
    ['chat:mentioned', {}], ['chat:mentioned', { terminalId: 't1', next: 1 }], ['chat:mentioned', { terminalId: 't1', next: 'x'.repeat(4001) }], ['chat:mentioned', { terminalId: 't1', key: 'k' }],
    ['chat:marks', { terminalId: 't1' }], ['chat:marks', { terminalId: 't1', key: 'k', next: '' }], ['chat:marks', { terminalId: 't1', key: 'k', next: null }], ['chat:marks', { terminalId: 't1', key: 'k', from: '1' }]
  ] as const) expect(() => ask(channel, e, arg), JSON.stringify(arg)).toThrow();
  expect(() => ask('chat:close', e, { terminalId: 5 })).not.toThrow();
  expect(hub.close).not.toHaveBeenCalled();
});

test('a page that goes, loads again or crashes shows none any more; it is watched once', async () => {
  const { sender, e } = page(1);
  await ask('chat:mentioned', e, { terminalId: 't1' });
  await ask('chat:open', e, { terminalId: 't1' });
  for (const [n, ev] of ['did-navigate', 'render-process-gone', 'destroyed'].entries()) {
    sender.emit(ev);
    expect(hub.close.mock.calls).toEqual(Array.from({ length: n + 1 }, () => [1]));
  }
});
