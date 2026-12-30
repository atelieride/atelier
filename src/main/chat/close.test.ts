import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import drawn from '../../../tests/fixtures/claude-panels.txt?raw';
import { chatBox, ESC, T } from '../../../tests/support/chat-box';
import { closeMenu } from './close';

const START = Date.parse('2026-12-29T18:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

type Box = ReturnType<typeof chatBox>;
/** What it has open over its box, by its version, its drawing and what that is. */
const panels = drawn.split(/^=== /m).slice(1).map((its) => its.split(/\r?\n/)).filter(([name]) => /config|model|status|usage|help|theme|btw|permissions|resume|the request/.test(name!)).map(([name, ...rows]) => [name!, rows] as const);
/** What Claude Code draws when it asks something, by what that is. */
const asked = Object.fromEntries(Object.entries(import.meta.glob<string>('../../../tests/fixtures/claude-2.1.358/screens/{agent,bash,edit,plan,question,several,narrow-bash,narrow-plan,narrow-question}.txt', { query: '?raw', import: 'default', eager: true }))
  .map(([file, text]): [string, string[]] => [/([\w-]+)\.txt$/.exec(file)![1]!, text.split(/\r?\n/)]));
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

  it('nor on one that is on the screen and nobody told of', async () => {
    for (const [name, lines] of Object.entries(asked)) {
      const c = open(1, 'Add a test');
      c.claude.screen = () => lines;
      expect([name, await closed(c), keys(c)]).toEqual([name, { ok: false, why: 'request' }, []]);
      letGo(c);
    }
    // Its panels are none, whatever they speak of, nor is one that came over a request.
    for (const [name, lines] of panels) {
      const c = open(1, 'Add a test'), asks = /the request/.test(name);
      c.claude.screen = () => lines;
      expect([name, await closed(c)]).toEqual([name, asks ? { ok: false, why: 'request' } : { ok: true }]);
      if (asks) letGo(c);
    }
    const narrow = open(1, 'Add a test');
    narrow.claude.screen = () => ['─'.repeat(24), 'Help  General', 'ctrl+g to edit in Vim', '←/→ to switch · esc to', 'close'];
    expect(await closed(narrow)).toEqual({ ok: true });
    // One that asks whether to do what it was told isn't either: Esc is its way out. Claude's words over it may be any.
    for (const question of [['Switch model?', 'Your next response will be slower this once.', '', '❯ 1. Yes, switch to Sonnet 5.6', '  2. No, go back', '', 'Enter to confirm · Esc to cancel'], ['Settings', '', 'Auto-compact   true', 'Esc to close']]) {
      const c = open(1, 'Add a test');
      c.claude.screen = () => ['⏺ Do you want to proceed with it?', '', '─'.repeat(80), ...question];
      expect([question[0], await closed(c)]).toEqual([question[0], { ok: true }]);
    }
    // Nor is anything pressed where nobody can see it, or where nothing is to be seen.
    for (const blind of [(c: Box) => c.unreadable(), (c: Box) => { c.claude.screen = () => ['', '  ']; }]) {
      const c = open(1, 'Add a test');
      blind(c);
      expect([await closed(c), keys(c)]).toEqual([{ ok: false, why: 'silent' }, []]);
      letGo(c);
    }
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
