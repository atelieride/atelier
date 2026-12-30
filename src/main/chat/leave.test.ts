import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatBox, ESC, T } from '../../../tests/support/chat-box';
import { leave } from './leave';

beforeEach(() => { vi.useFakeTimers({ now: Date.parse('2026-12-29T18:00:00.000Z') }); });
afterEach(() => { vi.useRealTimers(); });

const ended = async (c: ReturnType<typeof chatBox>, works = () => c.lives.of(T).status === 'busy') => { const done = leave(c.hand, T, works); await vi.runAllTimersAsync(); return done; };
/** The keys typed that do something. */
const keys = (c: ReturnType<typeof chatBox>) => c.claude.got.filter((g) => ['Enter', ESC].includes(g));

describe('Claude Code ended from the chat', () => {
  it('leaves by its own command, typed once it is known that it can be', async () => {
    const c = chatBox();
    expect(await ended(c)).toMatchObject({ ok: true });
    expect([c.claude.went, c.claude.got[0], keys(c), c.lock.hold(T)]).toEqual([['/exit'], 'hold', ['Enter'], null]);
  });

  it('isn’t while it works: that would cut its turn short. Nothing is typed, and what is in its box stays', async () => {
    const c = chatBox();
    c.claude.text = 'And the footer';
    c.claude.works('Count the files');
    expect(await ended(c)).toEqual({ ok: false, why: 'working' });
    expect([c.claude.went, keys(c), c.claude.text, c.claude.got.includes('empty')]).toEqual([[], [], 'And the footer', false]);
    // Agents alone go on behind: it asks what is to become of them.
    const agents = chatBox();
    agents.claude.exits = null;
    agents.claude.is('busy');
    expect(await ended(agents, () => false)).toMatchObject({ ok: true });
    expect(agents.claude.line).toEqual(['/exit']);
  });

  it('nor over a request or a menu, nor where a scheduled prompt is about to go', async () => {
    for (const [what, why] of [['permission prompt', 'request'], ['dialog open', 'menu']] as const) {
      const c = chatBox();
      c.claude.opens(what);
      await vi.advanceTimersByTimeAsync(500);
      expect([what, await ended(c), c.claude.answered, c.claude.went]).toEqual([what, { ok: false, why }, [], []]);
    }
    const c = chatBox();
    c.schedules.push({ terminalId: T, status: 'pending', fired: true } as unknown as (typeof c.schedules)[number]);
    expect(await ended(c)).toEqual({ ok: false, why: 'schedule' });
    expect(keys(c)).toEqual([]);
  });

  it('what a person had in its box goes with it, and is given to the chat; what nobody could give back keeps it there', async () => {
    const c = chatBox();
    c.claude.text = 'And the footer';
    expect(await ended(c)).toMatchObject({ ok: true, left: 'And the footer' });
    // Its bridge may answer for a moment still: put back there, it would be lost.
    const slow = chatBox(), { exits } = slow.claude;
    slow.claude.text = 'And the footer';
    slow.claude.exits = () => { setTimeout(() => exits!(), 500); };
    expect(await ended(slow)).toMatchObject({ ok: true, left: 'And the footer' });
    expect(slow.claude.text).toBe('');
    // Where something opened meanwhile it stays, and its box can't be reached any more.
    const opened = chatBox();
    opened.claude.text = 'And the footer';
    opened.claude.instead('expect', () => { opened.claude.over = true; return { why: 'dialog' }; });
    expect(await ended(opened)).toMatchObject({ ok: false, left: 'And the footer' });
    expect(opened.claude.went).toEqual([]);
    const picture = chatBox();
    picture.claude.text = '[Image #1] What is this?';
    expect(await ended(picture)).toEqual({ ok: false, why: 'draft' });
    expect([picture.claude.text, keys(picture)]).toEqual(['[Image #1] What is this?', []]);
  });
});
