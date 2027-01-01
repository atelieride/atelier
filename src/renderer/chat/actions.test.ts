import { afterEach, describe, expect, test, vi } from 'vitest';
import { NOT_LIVE } from '@shared/chat/live';

const { live, mode, resume } = vi.hoisted(() => ({ live: { bridge: 'on' as string | null }, mode: vi.fn(async () => true), resume: vi.fn(async () => {}) }));
vi.mock('./use-chat', () => ({ chatNow: () => (live.bridge ? { live: { ...NOT_LIVE, bridge: live.bridge } } : null) }));
vi.mock('./sending', () => ({ sending: { mode } }));
vi.mock('./resume', () => ({ resume }));
const { chatItems } = await import('./actions');

const selected = { id: 't', title: 'Totals', session: {} };
const labels = (front = true) => chatItems(selected, front, '⌘⌥J').map((i) => i.label);
afterEach(() => { live.bridge = 'on'; mode.mockClear(); });

describe('the palette’s entries for the chat', () => {
  test('the other face, and on the chat what it shows and how much Claude does without asking', () => {
    expect(labels()).toEqual(['Show terminal', 'Find in conversation', 'Show in the chat: Calm', 'Show in the chat: Normal', 'Show in the chat: Everything', 'Wide chat', 'Mode: Ask first', 'Mode: Accept edits', 'Mode: Plan', 'Mode: Auto']);
    expect(labels(false)).toEqual(['Show chat']);
    expect([chatItems(null, true, ''), chatItems({ ...selected, session: null }, true, '')]).toEqual([[], []]);
    chatItems(selected, true, '').find((i) => i.label === 'Mode: Plan')!.run();
    expect(mode.mock.calls).toEqual([['t', 'plan']]);
  });

  test('of a session that is over: the other face too, and it can go on', () => {
    live.bridge = 'away';
    const over = { ...selected, session: null, over: { sessionId: 's1', title: 'Totals', cwd: '/p' } }, of = (o: Parameters<typeof chatItems>[0], front: boolean) => chatItems(o, front, '⌘⌥J');
    expect([of(over, true), of(over, false)].map((all) => all.map((i) => i.label))).toEqual([
      ['Show terminal', 'Resume this conversation', 'Find in conversation', 'Show in the chat: Calm', 'Show in the chat: Normal', 'Show in the chat: Everything', 'Wide chat'], ['Show chat', 'Resume this conversation']
    ]);
    of(over, true)[1]!.run();
    expect(resume.mock.calls).toEqual([['t']]);
    // It is being started again; or it goes on elsewhere.
    expect(of({ ...over, over: { ...over.over, comes: true } }, true).map((i) => i.label)).not.toContain('Resume this conversation');
    expect(of({ ...over, over: null }, true)).toEqual([]);
  });

  test('no mode where it is only changed in the terminal, or nothing is known of it yet', () => {
    for (const bridge of ['away', 'old', 'managed', 'failed', 'restart', null]) {
      live.bridge = bridge;
      expect(labels().filter((l) => l.startsWith('Mode'))).toEqual([]);
    }
  });
});
