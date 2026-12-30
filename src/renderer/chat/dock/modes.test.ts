import { describe, expect, test } from 'vitest';
import { NOT_LIVE, type LiveState } from '@shared/chat/live';
import type { TerminalInfo } from '@shared/protocol';
import { modeLook, modeNow } from './modes';

const term = (permissionMode?: string, o: { asleep?: boolean } = {}) => ({ session: { sessionId: 's', permissionMode }, ...(o.asleep ? { asleep: { since: 1 } } : {}) }) as unknown as TerminalInfo;
const live = (o: Partial<LiveState> = {}): LiveState => ({ ...NOT_LIVE, bridge: 'on', ...o });

describe('the mode a session is in', () => {
  test('is the one Claude Code says, not the one of Claude’s last step', () => {
    expect(modeNow(term('default'), live({ mode: 'plan' }))).toBe('plan');
    expect(modeNow(term('acceptEdits'), live({ mode: null }))).toBe('acceptEdits');
  });

  test('with nobody to say it is the one of Claude’s last step, and before that nothing', () => {
    for (const bridge of ['away', 'old', 'managed', 'failed', 'restart'] as const) expect(modeNow(term('auto'), live({ bridge, mode: 'plan' }))).toBe('auto');
    expect([modeNow(term(), live()), modeNow({ session: null } as unknown as TerminalInfo, live())]).toEqual([null, null]);
  });

  test('isn’t known of one that sleeps: it may wake in another', () => {
    expect(modeNow(term('plan', { asleep: true }), NOT_LIVE)).toBeNull();
  });
});

describe('how it is told', () => {
  test('each by a name that says what it does, and one line on that', () => {
    const all = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'].map(modeLook);
    expect(all.map((m) => m.name)).toEqual(['Ask first', 'Accept edits', 'Plan', 'Auto', 'Bypass']);
    expect(new Set(all.map((m) => m.does)).size).toBe(5);
    expect(new Set(all.map((m) => m.glyph)).size).toBe(5);
  });

  test('one that isn’t known here goes by its own name', () => {
    expect([modeLook('dontAsk'), modeLook('somethingNew')].map(({ name, does }) => [name, does])).toEqual([['Don\'t ask', null], ['somethingNew', null]]);
  });
});
