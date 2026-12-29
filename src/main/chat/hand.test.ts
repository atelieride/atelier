import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatBox, T } from '../../../tests/support/chat-box';
import { isDue, type Held } from './hand';

const START = Date.parse('2026-12-29T18:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

const prompt = (o: Partial<ScheduledPrompt>): ScheduledPrompt => ({ id: 'p', terminalId: T, sessionId: 's1', projectRoot: '/p', title: 'Shop', text: 'Go on', at: START, ifBusy: 'wait', createdAt: START, status: 'pending', ...o });
/** What a promise has come to once nothing moves any more. */
const settled = async <X,>(p: Promise<X>): Promise<X> => { await vi.runAllTimersAsync(); return p; };

describe('the chat’s hand on a terminal', () => {
  it('has it to itself while it works there, with the permission checks held; then lets both go', async () => {
    const c = chatBox();
    const seen: unknown[] = [];
    expect(await settled(c.hand.with(T, async (h) => {
      seen.push(c.claude.held, c.lock.hold(T));
      return h.look();
    }))).toEqual({ ok: true, text: '' });
    expect(seen).toEqual([true, expect.any(String)]);
    expect([c.claude.got, c.claude.held, c.lock.hold(T)]).toEqual([['hold', 'read', 'free'], false, null]);
  });

  it('lets both go whatever becomes of its work', async () => {
    const c = chatBox();
    const failed = c.hand.with(T, () => Promise.reject(new Error('no'))).catch((e: Error) => e.message);
    expect(await settled(failed)).toBe('no');
    expect([c.claude.held, c.lock.hold(T)]).toEqual([false, null]);
  });

  it('waits for who is typing there, a phone or the voice, for five seconds at most', async () => {
    const c = chatBox();
    c.lock.hold(T);
    const one = c.hand.with(T, () => Promise.resolve('done'));
    await vi.advanceTimersByTimeAsync(4000);
    expect(c.claude.got).toEqual([]);
    c.lock.release(T);
    expect(await settled(one)).toBe('done');
    c.lock.hold(T);
    expect(await settled(c.hand.with(T, () => Promise.resolve('done')))).toEqual({ ok: false, why: 'busy' });
    // What isn't its own to let go stays held.
    expect(c.lock.hold(T)).not.toBeNull();
    expect(c.claude.got).toEqual(['hold', 'free']);
  });

  it('does one thing at a time, in the order it was asked; a terminal waits for no other', async () => {
    const c = chatBox(), done: string[] = [];
    const slow = (name: string, ms: number) => async () => { done.push(`${name} begins`); await new Promise((r) => { setTimeout(r, ms); }); done.push(`${name} ends`); };
    // However long those before it take: only who isn't the chat is waited for no more than so long.
    void c.hand.with(T, slow('one', 3000));
    void c.hand.with(T, slow('two', 3000));
    void c.hand.with(T, slow('three', 10));
    await vi.advanceTimersByTimeAsync(100);
    expect([await c.hand.with('t2', slow('of another', 0)), done]).toEqual([{ ok: false, why: 'gone' }, ['one begins']]);
    await vi.runAllTimersAsync();
    expect(done).toEqual(['one begins', 'one ends', 'two begins', 'two ends', 'three begins', 'three ends']);
  });

  it('does nothing where the bridge doesn’t answer, or isn’t there', async () => {
    const c = chatBox(), run = vi.fn();
    c.claude.instead('hold', () => {});
    expect(await settled(c.hand.with(T, run))).toEqual({ ok: false, why: 'silent' });
    expect(c.claude.got).toEqual(['hold', 'free']);
    c.cut();
    expect(await settled(c.hand.with(T, run))).toEqual({ ok: false, why: 'gone' });
    expect([run.mock.calls, c.lock.hold(T)]).toEqual([[], null]);
  });
});

describe('what it sees there before it types', () => {
  const look = (c: ReturnType<typeof chatBox>) => settled(c.hand.with(T, (h) => h.look()));

  it('what opens while it looks', async () => {
    const c = chatBox();
    c.claude.before('read', () => c.claude.opens('permission prompt'));
    expect(await look(c)).toEqual({ ok: false, why: 'request' });
    c.claude.over = false;
    c.claude.is('idle');
    c.claude.before('read', () => { c.claude.is('waiting', 'input needed'); c.claude.over = true; });
    expect(await look(c)).toEqual({ ok: false, why: 'request' });
    // A whole page of Claude Code's has no box at all.
    c.claude.over = false;
    c.claude.is('busy');
    c.claude.instead('read', () => ({ why: 'no_composer' }));
    expect(await look(c)).toEqual({ ok: false, why: 'menu' });
  });

  it('a request; a menu, told or only seen; what is about to open counts as open', async () => {
    const c = chatBox();
    c.claude.opens('permission prompt');
    expect(c.claude.over).toBe(false);
    expect(await look(c)).toEqual({ ok: false, why: 'request' });
    c.claude.is('waiting', 'dialog open');
    expect(await look(c)).toEqual({ ok: false, why: 'menu' });
    // One opened while Claude works isn't told: the box says it.
    c.claude.is('busy');
    expect(await look(c)).toEqual({ ok: false, why: 'menu' });
    c.claude.over = false;
    expect(await look(c)).toEqual({ ok: true, text: '' });
  });

  it('a scheduled prompt that is being typed', async () => {
    const c = chatBox();
    c.schedules.push(prompt({ status: 'armed', armedUntil: START }));
    expect(await look(c)).toEqual({ ok: false, why: 'schedule' });
    expect(c.claude.got).not.toContain('read');
  });

  it('another session where the one it was asked for was, or none', async () => {
    const c = chatBox();
    let h!: Held;
    expect(await settled(c.hand.with(T, (held) => { h = held; c.session('s2'); return held.look(); }))).toEqual({ ok: false, why: 'gone' });
    expect(h.shut()).toBe('gone');
    c.session(null);
    expect(await settled(c.hand.with(T, (held) => held.look()))).toEqual({ ok: false, why: 'gone' });
    // Also when it became another while it waited for its turn.
    c.session('s1');
    void c.hand.with(T, async () => { await new Promise((r) => { setTimeout(r, 100); }); c.session('s2'); });
    expect(await settled(c.hand.with(T, (held) => held.look()))).toEqual({ ok: false, why: 'gone' });
  });

  it('types nothing there when it may not, and says why', async () => {
    const c = chatBox();
    expect(await settled(c.hand.with(T, (h) => Promise.resolve([h.type('a'), (c.claude.is('waiting', 'permission prompt'), h.type('1')), (c.claude.is('idle'), h.type('b')), (c.session('s2'), h.type('c'))])))).toEqual([null, 'request', null, 'gone']);
    expect(c.claude.got).toEqual(['hold', 'a', 'b', 'free']);
  });

  it('hears what the bridge says from then on, once each, also what came before it asked', async () => {
    const c = chatBox();
    const heard = await settled(c.hand.with(T, async (h) => {
      const ear = h.listen();
      c.claude.is('busy');
      c.claude.is('idle');
      const states = [await ear.first((m) => m.t === 'state', 100), await ear.first((m) => m.t === 'state', 100), await ear.first((m) => m.t === 'state', 100)];
      setTimeout(() => { c.claude.is('busy'); }, 50);
      states.push(await ear.first((m) => m.t === 'state', 100));
      // What was passed over isn't given any more.
      c.claude.is('waiting');
      c.claude.is('idle');
      states.push(await ear.first((m) => m.t === 'state' && m.status === 'idle', 100), await ear.first((m) => m.t === 'state', 100));
      ear.end();
      c.claude.is('idle');
      return [...states, await ear.first((m) => m.t === 'state', 100)];
    }));
    expect(heard).toEqual([{ t: 'state', status: 'busy' }, { t: 'state', status: 'idle' }, null, { t: 'state', status: 'busy' }, { t: 'state', status: 'idle' }, null, null]);
  });
});

describe('when a scheduled prompt has the terminal', () => {
  const due = (o: Partial<ScheduledPrompt>, atRest = true, id = T) => isDue([prompt(o)], id, START, atRest);

  it('from a second before it is typed, until a moment after its Enter', () => {
    expect([due({ status: 'armed', armedUntil: START + 1001 }), due({ status: 'armed', armedUntil: START + 1000 }), due({ status: 'armed', armedUntil: START - 1500 })]).toEqual([false, true, true]);
    expect([due({ status: 'sent', doneAt: START - 299 }), due({ status: 'sent', doneAt: START - 300 })]).toEqual([true, false]);
  });

  it('one a person sends now goes as soon as Claude is at rest', () => {
    expect([due({ fired: true }), due({ fired: true }, false), due({}), due({ status: 'missed', fired: true })]).toEqual([true, false, false, false]);
  });

  it('never of another terminal', () => { expect(due({ status: 'armed', armedUntil: START }, true, 't2')).toBe(false); });
});
