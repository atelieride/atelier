import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatBox, ESC, SHIFT_TAB, T } from '../../../tests/support/chat-box';
import { changeMode } from './mode';

const START = Date.parse('2026-12-29T18:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

const settled = async <X,>(p: Promise<X>): Promise<X> => { await vi.runAllTimersAsync(); return p; };
type Box = ReturnType<typeof chatBox>;
const change = (c: Box, to: string | null) => settled(changeMode(c.hand, T, to));
const turns = (c: Box) => c.claude.got.filter((g) => g === SHIFT_TAB).length;
/** Nothing is left behind: no check held, no terminal kept. */
const letGo = (c: Box) => expect([c.claude.held, c.lock.hold(T), c.lock.release(T)]).toEqual([false, null, undefined]);

describe('the mode chosen in the chat', () => {
  it('is the one Claude Code is in then, from any other', async () => {
    const all = ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'];
    for (const [i, from] of all.entries()) {
      for (const [k, to] of all.entries()) {
        const c = chatBox();
        c.claude.modes = all;
        c.claude.starts(from);
        expect(await change(c, to)).toEqual({ ok: true });
        expect([c.claude.mode, turns(c)]).toEqual([to, (k - i + all.length) % all.length]);
        letGo(c);
      }
    }
  });

  it('is reached with every check waiting: what a mode on the way would allow isn’t', async () => {
    const c = chatBox();
    c.claude.modes = ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'];
    expect(await change(c, 'auto')).toEqual({ ok: true });
    expect([turns(c), c.claude.free, c.claude.held]).toEqual([4, [], false]);
  });

  it('that this session doesn’t have: the round ends where it began', async () => {
    const c = chatBox();
    c.claude.starts('acceptEdits');
    expect(await change(c, 'auto')).toEqual({ ok: false, why: 'not-offered', from: 'acceptEdits' });
    expect([c.claude.mode, turns(c)]).toEqual(['acceptEdits', 3]);
    letGo(c);
  });

  it('from one the key doesn’t come back to: it says where it was, and is in the first of the round', async () => {
    const c = chatBox();
    c.claude.starts('dontAsk');
    expect(await change(c, 'plan')).toEqual({ ok: true });
    c.claude.starts('dontAsk');
    expect(await change(c, 'auto')).toEqual({ ok: false, why: 'not-offered', from: 'dontAsk' });
    expect([c.claude.mode, c.lives.of(T).mode]).toEqual(['default', 'default']);
  });

  it('cut on its way: it says where it was, and stays in the one it had come to', async () => {
    const c = chatBox();
    c.claude.before('mode', () => c.claude.instead('hold', () => {}));
    expect(await change(c, 'plan')).toEqual({ ok: false, why: 'silent', from: 'default' });
    expect([c.claude.mode, c.lives.of(T).mode, turns(c)]).toEqual(['acceptEdits', 'acceptEdits', 1]);
  });

  it('or the next one, whichever Claude Code has there: one key, and no other', async () => {
    const c = chatBox();
    c.claude.modes = ['default', 'acceptEdits', 'plan', 'something new'];
    c.claude.text = 'My own draft';
    const were = [];
    for (let i = 0; i < 4; i++) { expect(await change(c, null)).toEqual({ ok: true }); were.push(c.claude.mode); }
    expect([were, turns(c), c.claude.text, c.claude.free]).toEqual([['acceptEdits', 'plan', 'something new', 'default'], 4, 'My own draft', []]);
    c.claude.opens('permission prompt');
    expect(await change(c, null)).toEqual({ ok: false, why: 'request', from: 'default' });
    expect([turns(c), c.claude.answered]).toEqual([4, []]);
  });

  it('from one that nobody told of', async () => {
    const c = chatBox();
    c.said({ t: 'now', status: 'idle', turn: null, step: null });
    expect(await change(c, 'plan')).toEqual({ ok: true });
    expect(c.claude.mode).toBe('plan');
    const d = chatBox();
    d.said({ t: 'now', status: 'idle', turn: null, step: null });
    expect(await change(d, 'auto')).toEqual({ ok: false, why: 'not-offered', from: null });
  });

  it('while Claude works too, and with a draft in the terminal’s box, which stays', async () => {
    for (const text of ['My own draft', '[Image #1] mine']) {
      const c = chatBox();
      c.claude.works('Add a test');
      c.claude.text = text;
      expect(await change(c, 'plan')).toEqual({ ok: true });
      expect([c.claude.mode, c.claude.text, c.claude.at]).toEqual(['plan', text, 'Add a test']);
    }
  });

  it('is waited for where Claude Code is slow to say it: left half way, it would be in a mode nobody chose', async () => {
    const c = chatBox();
    c.claude.modes = ['default', 'acceptEdits', 'plan', 'bypassPermissions'];
    c.claude.starts('plan');
    const held: boolean[] = [];
    for (const mode of ['bypassPermissions', 'default']) c.claude.instead('mode', () => { c.claude.mode = mode; setTimeout(() => { held.push(c.claude.held); c.said({ t: 'mode', mode }); }, 3500); });
    expect(await change(c, 'default')).toEqual({ ok: true });
    expect([turns(c), held]).toEqual([2, [true, true]]);
  });

  it('isn’t looked for past a key that Claude Code doesn’t answer: it says so, and lets go', async () => {
    const c = chatBox();
    c.claude.instead('mode', () => {});
    expect(await change(c, 'plan')).toEqual({ ok: false, why: 'silent', from: 'default' });
    expect(turns(c)).toBe(1);
    letGo(c);
    // Said twice, a mode is still one.
    const d = chatBox();
    d.claude.before('mode', () => { setTimeout(() => d.said({ t: 'mode', mode: 'acceptEdits' }), 6); });
    expect(await change(d, 'plan')).toEqual({ ok: true });
    expect([d.claude.mode, turns(d)]).toEqual(['plan', 2]);
  });

  it('isn’t while a request is open, nor with one that comes meanwhile: the key would answer it', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.opens('permission prompt');
    expect(await change(c, 'plan')).toEqual({ ok: false, why: 'request', from: 'default' });
    await vi.advanceTimersByTimeAsync(600);
    expect(await change(c, 'plan')).toEqual({ ok: false, why: 'request', from: 'default' });
    expect([turns(c), c.claude.answered]).toEqual([0, []]);
    const d = chatBox();
    d.claude.works('Add a test');
    d.claude.before('mode', () => d.claude.opens('permission prompt'));
    const at = Date.now();
    // It is in one on the way, then: the one it was in tells that.
    expect(await settled(changeMode(d.hand, T, 'plan').then((r) => [r, Date.now() - at < 500]))).toEqual([{ ok: false, why: 'request', from: 'default' }, true]);
    expect([turns(d), d.claude.answered, d.claude.mode]).toEqual([1, [], 'acceptEdits']);
  });

  it('nor past something Claude Code asks about it, which only the terminal can answer', async () => {
    const c = chatBox();
    c.claude.instead('mode', () => { c.claude.opens('dialog open'); });
    expect(await change(c, 'plan')).toEqual({ ok: false, why: 'menu', from: 'default' });
    expect(turns(c)).toBe(1);
  });

  it('gets there also where a view had the keys', async () => {
    const c = chatBox();
    c.claude.view = 'open';
    expect(await change(c, 'plan')).toEqual({ ok: true });
    expect([c.claude.mode, c.claude.got.filter((g) => g === ESC)]).toEqual(['plan', [ESC]]);
  });

  it('changes also while a person types there: their letters stay, and the key is none of theirs', async () => {
    for (const draft of ['', 'My own draft ']) {
      const c = chatBox();
      c.claude.text = draft;
      c.claude.before('sign', () => c.types('x'));
      expect(await change(c, 'plan')).toEqual({ ok: true });
      expect([c.claude.mode, turns(c), c.claude.text, c.claude.went]).toEqual(['plan', 2, `${draft}x`, []]);
      letGo(c);
    }
  });

  it('and what was in the box, where it couldn’t be put back there, is the chat’s', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    c.claude.before('sign', () => { c.types('x'); for (let i = 0; i < 4; i++) c.claude.instead('fill', () => ({ why: 'unanswered' })); });
    expect(await change(c, 'plan')).toEqual({ ok: true, left: 'My own draftx' });
    expect(c.claude.mode).toBe('plan');
  });

  it('leaves nothing that who follows the keys takes for a draft; and one that is there is one still', async () => {
    for (const draft of ['', 'My own draft']) {
      const c = chatBox();
      if (draft) { c.types(draft); await vi.advanceTimersByTimeAsync(2000); }
      expect(await change(c, 'plan')).toEqual({ ok: true });
      expect([c.claude.text, c.counts()]).toEqual([draft, draft !== '']);
    }
  });

  it('isn’t another session’s', async () => {
    const c = chatBox();
    c.claude.before('mode', () => c.session('s2'));
    expect(await change(c, 'plan')).toEqual({ ok: false, why: 'gone', from: 'default' });
    expect(turns(c)).toBe(1);
  });
});
