import { afterEach, describe, expect, test, vi } from 'vitest';
import { NOT_LIVE } from '@shared/chat/live';

const { live, mode } = vi.hoisted(() => ({ live: { bridge: 'on' as string | null }, mode: vi.fn(async () => true) }));
vi.mock('./use-chat', () => ({ chatNow: () => (live.bridge ? { live: { ...NOT_LIVE, bridge: live.bridge } } : null) }));
vi.mock('./sending', () => ({ sending: { mode } }));
const { chatItems } = await import('./actions');

const selected = { id: 't', title: 'Totals', session: {} };
const labels = (front = true) => chatItems(selected, front, '⌘⌥J').map((i) => i.label);
afterEach(() => { live.bridge = 'on'; mode.mockClear(); });

describe('the palette’s entries for the chat', () => {
  test('the other face, and on the chat what it shows and how much Claude does without asking', () => {
    expect(labels()).toEqual(['Show terminal', 'Show in the chat: Calm', 'Show in the chat: Normal', 'Show in the chat: Everything', 'Mode: Ask first', 'Mode: Accept edits', 'Mode: Plan', 'Mode: Auto']);
    expect(labels(false)).toEqual(['Show chat']);
    expect([chatItems(null, true, ''), chatItems({ ...selected, session: null }, true, '')]).toEqual([[], []]);
    chatItems(selected, true, '').find((i) => i.label === 'Mode: Plan')!.run();
    expect(mode.mock.calls).toEqual([['t', 'plan']]);
  });

  test('no mode where it is only changed in the terminal, or nothing is known of it yet', () => {
    for (const bridge of ['away', 'old', 'managed', 'failed', 'restart', null]) {
      live.bridge = bridge;
      expect(labels().filter((l) => l.startsWith('Mode'))).toEqual([]);
    }
  });
});
