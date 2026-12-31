import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatBox, ESC, T } from '../../../tests/support/chat-box';
import type { Hand, Held } from './hand';
import { isCalledOff, isWaiting, unwait } from './limit';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const settled = async <X,>(p: Promise<X>): Promise<X> => { await vi.runAllTimersAsync(); return p; };

const RULE = '─'.repeat(110), WAITS = ['  ⚠ Usage limit reached · limit resets 4:41pm', '    Continuing automatically at 4:41pm · esc to cancel'], MODE = '  ⏸ manual mode on · ? for shortcuts · ← for agents';
const box = (...below: string[]) => ['❯ Add a test', '  ⎿  You\'ve hit your 5-hour limit · resets 4:41pm (Europe/Rome)', RULE, '❯ ', RULE, ...below, MODE];

/** A Claude that waits for its limit to be over: it is told below its box, until an Esc while that is empty. */
function atLimit() {
  const c = chatBox(), { claude } = c, screen = claude.screen.bind(claude), key = claude.key.bind(claude), at = { below: WAITS, stays: false, then: () => {} };
  claude.screen = () => [...screen(), ...at.below];
  claude.key = (data) => { if (data === ESC && claude.text === '' && !claude.over && !at.stays) setTimeout(() => { at.below = []; at.then(); }, 20); key(data); };
  /** The keys typed, but for the sign that shows whether they get to its box, and the one that ends it all. */
  return { ...c, at, unwait: () => settled(unwait(c.hand, T)), keys: () => claude.got.filter((g) => !['hold', 'read', 'empty', 'fill', 'free', 'sign', 'signs', 'mark'].includes(g)) };
}

describe('that Claude waits at its limit', () => {
  it('is said below its box, however narrow the terminal', () => {
    expect(isWaiting(box(...WAITS))).toBe(true);
    expect(isWaiting(box('  ⚠ Usage limit reached · limit resets', '  4:41pm', '    Continuing automatically at 4:41pm', '    · esc to cancel'))).toBe(true);
    expect(isWaiting(box('  Your usage limit has reset', '    Continuing shortly · esc to cancel'))).toBe(true);
    // Before 2.1.339.
    expect(isWaiting(box('  ⚠ Usage limit reached · limit resets 4:41pm', '    Continuing automatically at 4:41pm · Esc to cancel'))).toBe(true);
  });
  it('and nowhere else: not once it is called off, nor in what was said', () => {
    expect(isWaiting(box())).toBe(false);
    expect(isWaiting(box('  ⚠ Usage limit reached · limit resets 4:41pm'))).toBe(false);
    expect(isWaiting(['⏺ It says:', ...WAITS, ...box()])).toBe(false);
    expect(isWaiting(WAITS)).toBe(false);
  });
});

describe('the wait is called off', () => {
  it('with one Esc in the empty box', async () => {
    const c = atLimit();
    expect(await c.unwait()).toEqual({ ok: true });
    expect([c.keys(), c.claude.text, c.claude.held, c.lock.hold(T)]).toEqual([[ESC], '', false, null]);
  });

  it('though a draft is there, which is there again after it', async () => {
    const c = atLimit();
    c.claude.text = 'My own draft';
    expect(await c.unwait()).toEqual({ ok: true });
    expect([c.keys(), c.claude.text]).toEqual([[ESC], 'My own draft']);
    // One that couldn't be there again keeps the keys.
    const d = atLimit();
    d.claude.text = '[Image #1] mine';
    expect(await d.unwait()).toEqual({ ok: false, why: 'draft' });
    expect(d.keys()).toEqual([]);
  });

  it('only where it waits: no key is typed in any other Claude', async () => {
    const c = atLimit();
    c.at.below = [];
    expect(await c.unwait()).toEqual({ ok: false, why: 'idle' });
    // It went on in the meantime.
    const d = atLimit();
    d.claude.before('sign', () => { d.at.below = []; });
    expect(await d.unwait()).toEqual({ ok: false, why: 'idle' });
    const e = atLimit();
    e.claude.works('Add a test');
    expect(await e.unwait()).toEqual({ ok: false, why: 'idle' });
    expect([c.claude.got, d.keys(), e.claude.got]).toEqual([['hold', 'free'], [], ['hold', 'free']]);
  });

  it('by nothing that a turn would take for itself, nor where the box still has something', async () => {
    const at = async (live: object, fill: object = { ok: true, text: '' }) => {
      const keys: string[] = [], lines = box(...WAITS);
      // The first fill is for the blank that shows whether keys get to its box.
      let text = '', fills = 0;
      const h = {
        id: T, look: async () => ({ ok: true, text }), ask: async (o: { t: string }) => { if (o.t === 'fill' && ++fills > 1) return fill; if (o.t === 'fill') text = ''; return { ok: true, text }; },
        type: (k: string) => { if (k.startsWith('\x1b[200~')) text = ' '; else keys.push(k); return null; }, hold: async () => null,
        screen: async () => ({ lines: keys.length > 0 ? box() : lines }), live: () => ({ turn: null, status: 'idle', ...live }), shut: () => null, because: (a: { why: string }) => a.why, mixed: false, over: () => false, still: () => true, caughtUp: async () => {}
      } as unknown as Held;
      return [await settled(unwait({ with: (_: string, run: (h: Held) => unknown) => run(h) } as unknown as Hand, T)), keys];
    };
    expect(await at({ status: 'busy' })).toEqual([{ ok: false, why: 'idle' }, []]);
    expect(await at({ turn: 'turn 1' })).toEqual([{ ok: false, why: 'idle' }, []]);
    expect((await at({}, { ok: false, why: 'dialog' }))[1]).toEqual([]);
  });

  it('nor where nobody can see whether it waits: it says so', async () => {
    const c = atLimit();
    c.unreadable();
    expect([await c.unwait(), c.keys()]).toEqual([{ ok: false, why: 'silent' }, []]);
  });

  it('never twice: where it stays it says so', async () => {
    const c = atLimit();
    c.at.stays = true;
    expect(await c.unwait()).toEqual({ ok: false, why: 'silent' });
    expect(c.keys()).toEqual([ESC]);
    // Nor is it called off for a screen that can't be read.
    expect(await settled(isCalledOff(() => Promise.reject(new Error('no screen'))))).toBe(false);
  });

  it('not while something else has the keys', async () => {
    const c = atLimit();
    c.claude.opens('permission prompt');
    await vi.advanceTimersByTimeAsync(500);
    expect(await c.unwait()).toEqual({ ok: false, why: 'request' });
    const d = atLimit();
    d.session(null);
    expect(await d.unwait()).toMatchObject({ ok: false });
    // One that comes just before the key.
    const e = atLimit();
    e.claude.before('empty', () => {});
    e.claude.before('empty', () => { e.claude.opens('permission prompt'); });
    expect(await e.unwait()).toEqual({ ok: false, why: 'request' });
    expect([c.keys(), d.keys(), e.keys()]).toEqual([[], [], []]);
  });

  it('nor over what a person types there meanwhile: an Esc would be one key more of theirs', async () => {
    for (const when of ['sign', 'empty'] as const) {
      const c = atLimit();
      c.claude.text = 'My own draft';
      c.claude.before(when, () => { c.types('x'); });
      expect([when, (await c.unwait()).ok, c.keys().includes(ESC), c.lock.hold(T)]).toEqual([when, false, false, null]);
    }
  });
});
