import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromBridge, Hello, ToBridge } from '@shared/chat/bridge';
import { Orders } from './orders';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const HELLO: Hello = { t: 'hello', v: 1, terminal: 't1', session: 's1', version: '2.1.358', can: ['write'] };
function setup() {
  const told: [string, ToBridge][] = [], there = { is: true };
  const orders = new Orders((id, m) => { if (there.is) told.push([id, m]); return there.is; });
  orders.bridge('t1', HELLO);
  /** What a promise has come to by now. */
  const state = async <T,>(p: Promise<T>): Promise<T | 'waits'> => { await vi.advanceTimersByTimeAsync(0); return Promise.race([p, Promise.resolve('waits' as const)]); };
  return { orders, told: () => told.splice(0), there, state };
}

describe('what Atelier asks of a session’s bridge', () => {
  it('each order has its number, and the answer with that number is its own', async () => {
    const { orders, told, state } = setup();
    const one = orders.ask('t1', { t: 'read' }), two = orders.ask('t1', { t: 'fill', text: 'Do it ', add: true });
    const [[, a], [, b]] = told() as unknown as [[string, { n: number }], [string, { n: number }]];
    expect([a, b]).toEqual([{ t: 'read', n: a.n }, { t: 'fill', text: 'Do it ', add: true, n: b.n }]);
    expect(a.n).not.toBe(b.n);
    orders.said('t1', [{ t: 'did', n: b.n, ok: true, text: 'Do it ' }, { t: 'state', status: 'busy' }]);
    expect([await state(one), await state(two)]).toEqual(['waits', { ok: true, text: 'Do it ' }]);
    // Of another terminal, or of nobody's order: not this one's.
    orders.bridge('t2', { ...HELLO, terminal: 't2' });
    orders.said('t2', [{ t: 'did', n: a.n, ok: true, text: 'x' }]);
    orders.said('t1', [{ t: 'did', n: 999, ok: true, text: 'x' }]);
    expect(await state(one)).toBe('waits');
    orders.said('t1', [{ t: 'did', n: a.n, ok: false, why: 'dialog' }]);
    expect(await state(one)).toEqual({ ok: false, why: 'dialog' });
  });

  it('and whether what its Claude calls may come from code, for as long as that bridge is there', () => {
    const { orders } = setup();
    expect(orders.inCode('t1')).toBe(false);
    orders.bridge('t1', { ...HELLO, code: true });
    expect([orders.inCode('t1'), orders.inCode('t2')]).toEqual([true, false]);
    orders.bridge('t1', null);
    expect(orders.inCode('t1')).toBe(false);
  });

  it('one that isn’t answered in time is answered all the same, and what comes later is nobody’s', async () => {
    const { orders, told, state } = setup();
    const one = orders.ask('t1', { t: 'read' }), two = orders.ask('t1', { t: 'commands' }, 3000);
    await vi.advanceTimersByTimeAsync(999);
    expect(await state(one)).toBe('waits');
    await vi.advanceTimersByTimeAsync(1);
    expect([await state(one), await state(two)]).toEqual([{ ok: false, why: 'silent' }, 'waits']);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await state(two)).toEqual({ ok: false, why: 'silent' });
    orders.said('t1', [{ t: 'did', n: (told()[0]![1] as { n: number }).n, ok: true, text: 'late' }]);
    expect(await one).toEqual({ ok: false, why: 'silent' });
  });

  it('those that wait when the bridge goes know it at once; so do those asked of none, or of an older one', async () => {
    const { orders, told, there, state } = setup();
    const one = orders.ask('t1', { t: 'read' });
    orders.bridge('t1', null);
    expect(await state(one)).toEqual({ ok: false, why: 'gone' });
    told();
    expect(await state(orders.ask('t1', { t: 'read' }))).toEqual({ ok: false, why: 'gone' });
    orders.bridge('t1', { ...HELLO, can: [] });
    expect([orders.takes('t1'), await state(orders.ask('t1', { t: 'read' }))]).toEqual([false, { ok: false, why: 'gone' }]);
    orders.free('t1');
    expect(told()).toEqual([]);
    // It comes back, and what was asked of the line that is gone isn't of this one.
    orders.bridge('t1', HELLO);
    expect(orders.takes('t1')).toBe(true);
    there.is = false;
    expect(await state(orders.ask('t1', { t: 'read' }))).toEqual({ ok: false, why: 'gone' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('letting the checks go has no answer', () => {
    const { orders, told } = setup();
    orders.free('t1');
    orders.free('t1', true);
    expect(told()).toEqual([['t1', { t: 'free' }], ['t1', { t: 'free', late: true }]]);
  });

  it('who listens to a terminal hears all it says, until it has heard enough', () => {
    const { orders } = setup(), heard: FromBridge[] = [], all: FromBridge[] = [{ t: 'box', by: 'clear' }, { t: 'heard' }];
    const stop = orders.listen('t1', (m) => heard.push(m));
    orders.listen('t2', () => { throw new Error('another terminal’s'); });
    orders.said('t1', all);
    expect(heard).toEqual(all);
    stop();
    orders.said('t1', all);
    expect(heard).toEqual(all);
    // One that stops in the middle doesn't take the others' turn away.
    const last: string[] = [], one = orders.listen('t1', () => { last.push('one'); one(); });
    orders.listen('t1', () => last.push('two'));
    orders.said('t1', [{ t: 'heard' }]);
    expect(last).toEqual(['one', 'two']);
  });
});
