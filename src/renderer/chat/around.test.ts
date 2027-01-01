import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Ended, Moded, NotSent, Said } from '@shared/chat/pending';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { useApp } from '../store';
import { command, leave, nextMode, stays } from './around';
import { drafts } from './draft';
import { peeks } from './peek';
import { sending } from './sending';

const chats = vi.hoisted(() => ({ now: null as { live: { bridge: string } } | null }));
vi.mock('./use-chat', () => ({ chatNow: () => chats.now }));

// What is done to a session from around its chat: through main, which looks first; and nothing of it is written in the field.

const chat = {
  offered: true, send: vi.fn(async (): Promise<Said> => ({ ok: true, waits: null })), takeBack: vi.fn(async () => null),
  mode: vi.fn(async (): Promise<Moded | null> => ({ ok: true })), leave: vi.fn(async (): Promise<Ended | null> => ({ ok: true }))
};
const input = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as { window?: unknown }).window = { atelier: { terminals: { input }, chat } };
  useApp.setState({ toast: null, chatPeeks: [], settings: { ...DEFAULT_SETTINGS, chatView: true } });
});
/** Its chat is on screen. */
const here = (id: string) => peeks.hears(id, { waits: null, drawn: false, pending: [], changes: false, ended: false });
afterEach(() => { expect(input).not.toHaveBeenCalled(); peeks.leaves('a'); vi.restoreAllMocks(); delete (globalThis as { window?: unknown }).window; });

test('a command goes as one, and the field is as it was', async () => {
  drafts.set('a', { text: 'Half a message' });
  command('a', '/compact');
  await vi.waitFor(() => expect(chat.send.mock.calls).toEqual([['a', { text: '/compact', as: 'command', images: [] }]]));
  expect(drafts.get('a').text).toBe('Half a message');
});

test('the next mode; where nobody tells which that is, its terminal comes up and shows it', async () => {
  const opened = vi.spyOn(peeks, 'open');
  here('a');
  chats.now = { live: { bridge: 'on' } };
  nextMode('a');
  await vi.waitFor(() => expect([chat.mode.mock.calls, opened.mock.calls]).toEqual([[['a', null]], []]));
  chats.now = { live: { bridge: 'old' } };
  nextMode('a');
  await vi.waitFor(() => expect([chat.mode.mock.calls.length, opened.mock.calls]).toEqual([2, [['a']]]));
  // Behind another tab nobody would see it, and it would be up for no reason once that chat is back.
  peeks.leaves('a');
  nextMode('a');
  await vi.waitFor(() => expect([chat.mode.mock.calls.length, opened.mock.calls]).toEqual([3, [['a']]]));
});

test('Claude Code ends: it does, it can’t just now, or it won’t, and then why is said', async () => {
  const did = vi.spyOn(peeks, 'acted'), said = () => useApp.getState().toast?.text ?? null;
  // What it asks first comes up for whoever asked for this just now.
  expect([await leave('a', true), chat.leave.mock.calls, did.mock.calls]).toEqual(['ends', [['a']], [['a']]]);
  expect([await leave('a', false), did.mock.calls.length]).toEqual(['ends', 1]);
  const comes = async (r: Ended | null) => { chat.leave.mockResolvedValueOnce(r); useApp.setState({ toast: null }); return [await leave('a', false), said()]; };
  // What it waits for is over by itself, or by an answer.
  for (const why of ['working', 'request', 'menu', 'schedule', 'busy'] as const) expect([why, await comes({ ok: false, why })]).toEqual([why, ['later', null]]);
  // Whether it went is seen in a moment.
  for (const why of ['gone', 'unsure'] as const) expect([why, await comes({ ok: false, why })]).toEqual([why, ['ends', null]]);
  for (const [why, words] of [['draft', /^Not restarted: the terminal holds a text/], ['silent', 'Not restarted: Claude Code didn’t answer'], ['typed', /^Not restarted: it is typed in the terminal/]] as [NotSent, RegExp | string][]) {
    const [is, told] = await comes({ ok: false, why });
    expect([why, is]).toEqual([why, 'no']);
    expect(told).toMatch(words);
  }
  expect(await comes(null)).toEqual(['no', 'Not restarted: try again']);
  chat.leave.mockRejectedValueOnce(new Error('gone'));
  expect(await leave('a', false)).toBe('no');
  expect(sending.notices.get('a')).toBeUndefined();
});

test('one that stays is said, and its terminal is a click away', () => {
  const opened = vi.spyOn(peeks, 'open'), select = vi.fn();
  useApp.setState({ select });
  stays('a');
  const { toast } = useApp.getState();
  expect([toast?.text, toast?.action?.label, opened.mock.calls]).toEqual(["Claude didn't quit, so the session wasn't restarted", 'Show Terminal', []]);
  toast!.action!.run();
  // Whatever is in front by then.
  expect([select.mock.calls, opened.mock.calls]).toEqual([[['a']], [['a']]]);
});
