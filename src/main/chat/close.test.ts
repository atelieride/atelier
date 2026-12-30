import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatBox, ESC, T } from '../../../tests/support/chat-box';
import { closeMenu } from './close';

const START = Date.parse('2026-12-29T18:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

type Box = ReturnType<typeof chatBox>;
const closed = async (c: Box) => { const p = closeMenu(c.hand, T); await vi.runAllTimersAsync(); return p; };
/** The keys typed, wherever they went. */
const keys = (c: Box) => c.claude.got.filter((g) => !['hold', 'read', 'empty', 'fill', 'expect', 'free', 'commands'].includes(g));
/** Nothing is left behind: no check held, no terminal kept. */
const letGo = (c: Box) => expect([c.claude.held, c.lock.hold(T), c.lock.release(T)]).toEqual([false, null, undefined]);
/** Something of its own is open: told of, or while it works, which nobody is told of. */
const open = (levels = 1, at: string | null = null): Box => {
  const c = chatBox();
  if (at === null) c.claude.opens('dialog open'); else { c.claude.works(at); c.claude.over = true; }
  c.claude.levels = levels;
  return c;
};

describe('a panel closed from the chat', () => {
  it('goes with an Esc, and no key more', async () => {
    const c = open();
    await vi.advanceTimersByTimeAsync(10);
    expect(await closed(c)).toEqual({ ok: true });
    expect([keys(c), c.claude.over]).toEqual([[ESC], false]);
    letGo(c);
  });

  it('with as many as it has levels, each on a look of its own, with the checks held', async () => {
    const c = open(3);
    await vi.advanceTimersByTimeAsync(10);
    expect(await closed(c)).toEqual({ ok: true });
    expect([keys(c), c.claude.over]).toEqual([[ESC, ESC, ESC], false]);
    expect(c.claude.got.flatMap((g, i, all) => (g === ESC ? [all.slice(i - 2, i)] : []))).toEqual(Array(3).fill(['hold', 'read']));
  });

  it('not while the checks can’t be held, nor on a view of its own that has no box', async () => {
    const c = open(), d = open(1, 'Add a test');
    await vi.advanceTimersByTimeAsync(10);
    c.claude.before('hold', () => {});
    c.claude.instead('hold', () => ({ why: 'x' }));
    expect(await closed(c)).toEqual({ ok: false, why: 'silent' });
    d.claude.instead('read', () => ({ why: 'no_composer' }));
    expect(await closed(d)).toEqual({ ok: false, why: 'menu' });
    expect([keys(c), keys(d)]).toEqual([[], []]);
    letGo(c);
  });

  it('while Claude works, who goes on: the next Esc would stop it', async () => {
    for (const levels of [1, 2]) {
      const c = open(levels, 'Add a test');
      expect(await closed(c)).toEqual({ ok: true });
      expect([keys(c).length, c.claude.over, c.claude.at]).toEqual([levels, false, 'Add a test']);
      letGo(c);
    }
  });

  it('is seen to be gone as soon as it is', async () => {
    const c = open(), from = Date.now();
    await vi.advanceTimersByTimeAsync(10);
    const took = closeMenu(c.hand, T).then(() => Date.now() - from);
    await vi.runAllTimersAsync();
    expect(await took).toBeLessThan(200);
  });

  it('that isn’t open any more has no key: neither has the box, nor Claude’s work', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    expect(await closed(c)).toEqual({ ok: true });
    // One that goes by itself, for a key typed there just before.
    const d = open();
    setTimeout(() => { d.claude.over = false; d.claude.is('idle'); }, 60);
    expect(await closed(d)).toEqual({ ok: true });
    expect([keys(c), keys(d), c.claude.at]).toEqual([[], [], 'Add a test']);
  });

  it('never presses anything on what Claude asks', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.opens('permission prompt');
    await vi.advanceTimersByTimeAsync(600);
    expect(await closed(c)).toEqual({ ok: false, why: 'request' });
    // Nor on a panel that one has come under: its next key would be for that.
    const d = open(1, 'Add a test');
    d.claude.is('waiting', 'permission prompt');
    expect(await closed(d)).toEqual({ ok: false, why: 'request' });
    expect([keys(c), keys(d)]).toEqual([[], []]);
    letGo(d);
  });

  it('that stays open is left, after a few', async () => {
    const c = open(99);
    await vi.advanceTimersByTimeAsync(10);
    expect(await closed(c)).toEqual({ ok: false, why: 'menu' });
    expect(keys(c)).toHaveLength(4);
    letGo(c);
  });

  it('isn’t where something else has the terminal, or nobody could tell', async () => {
    const other = open(), gone = open(), late = open(1, 'Add a test'), silent = chatBox();
    await vi.advanceTimersByTimeAsync(10);
    const asked = closeMenu(other.hand, T);
    other.session('s2');
    await vi.runAllTimersAsync();
    expect(await asked).toEqual({ ok: false, why: 'gone' });
    gone.cut();
    expect(await closed(gone)).toEqual({ ok: false, why: 'gone' });
    late.schedules.push({ id: 'p', terminalId: T, sessionId: 's1', projectRoot: '/p', title: 'Shop', text: 'Go on', at: START, ifBusy: 'wait', createdAt: START, status: 'armed', armedUntil: Date.now() });
    expect(await closed(late)).toEqual({ ok: false, why: 'schedule' });
    // A program that has the whole terminal, as an editor opened from there.
    silent.claude.instead('read', () => ({ why: 'silent' }));
    expect(await closed(silent)).toEqual({ ok: false, why: 'silent' });
    for (const c of [other, gone, late, silent]) expect(keys(c)).toEqual([]);
  });

  it('waits for what is being typed there', async () => {
    const c = open();
    await vi.advanceTimersByTimeAsync(10);
    c.lock.hold(T);
    const done = closeMenu(c.hand, T);
    await vi.advanceTimersByTimeAsync(300);
    expect(keys(c)).toEqual([]);
    c.lock.release(T);
    await vi.runAllTimersAsync();
    expect([await done, keys(c)]).toEqual([{ ok: true }, [ESC]]);
  });
});
