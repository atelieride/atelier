import { describe, expect, it } from 'vitest';
import { Painter } from './painter';

/** A highlighter that answers when it is told to, and a clock that moves when it is told to. */
function set() {
  const asked: string[] = [], got: string[] = [], waits: { fn: () => void; ms: number }[] = [];
  let answer: (r: { colors: string[]; spans: number[] } | null | 'dropped') => void = () => {};
  const p = new Painter((text) => { asked.push(text); return new Promise((r) => { answer = r; }); }, (text) => got.push(text), (fn, ms) => { const w = { fn, ms }; waits.push(w); return () => { waits.splice(waits.indexOf(w), 1); }; });
  return { p, asked, got, waits, come: async (r: Parameters<typeof answer>[0] = { colors: [], spans: [] }) => { answer(r); await Promise.resolve(); await Promise.resolve(); }, pass: () => waits.shift()?.fn() };
}

describe('the colors of a text that grows', () => {
  it('are asked for at once, then one request at a time, for all there is by then', async () => {
    const s = set();
    s.p.want('a');
    s.p.want('ab');
    s.p.want('abc');
    expect(s.asked).toEqual(['a']);
    await s.come();
    expect([s.got, s.asked, s.waits.map((w) => w.ms)]).toEqual([['a'], ['a'], [150]]);
    s.p.want('abcd');
    expect(s.asked).toEqual(['a']);
    s.pass();
    expect(s.asked).toEqual(['a', 'abcd']);
    await s.come();
    expect([s.got, s.waits]).toEqual([['a', 'abcd'], []]);
  });
  it('a request that took long waits longer before the next', async () => {
    const s = set();
    let now = 0;
    const p = new Painter((text) => { s.asked.push(text); now += 400; return Promise.resolve({ colors: [], spans: [] }); }, () => {}, (fn, ms) => { s.waits.push({ fn, ms }); return () => {}; }, () => now);
    p.want('a');
    p.want('ab');
    await Promise.resolve();
    await Promise.resolve();
    expect(s.waits.map((w) => w.ms)).toEqual([800]);
  });
  it('a text that is all colored is not asked for again', async () => {
    const s = set();
    s.p.want('a');
    await s.come();
    s.p.want('a');
    expect([s.asked, s.waits]).toEqual([['a'], []]);
  });
  it('a language nobody can color, or one who went away: no more requests, and nothing late', async () => {
    const none = set();
    none.p.want('a');
    none.p.want('ab');
    await none.come(null);
    expect([none.got, none.waits]).toEqual([[], []]);
    none.p.want('abc');
    expect(none.asked).toEqual(['a']);
    const gone = set();
    gone.p.want('a');
    gone.p.stop();
    await gone.come();
    expect([gone.got, gone.waits]).toEqual([[], []]);
    const waiting = set();
    waiting.p.want('a');
    waiting.p.want('ab');
    await waiting.come();
    waiting.p.stop();
    expect(waiting.waits).toEqual([]);
  });
  it('one that was dropped for a newer one elsewhere is asked again', async () => {
    const s = set();
    s.p.want('a');
    await s.come('dropped');
    s.pass();
    expect([s.got, s.asked]).toEqual([[], ['a', 'a']]);
  });
});
