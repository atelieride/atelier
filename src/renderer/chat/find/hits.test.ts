import { describe, expect, test } from 'vitest';
import { Hits, type HitRow, type Side } from './hits';

const row = (item: string, at: number, count = 1, turn = `t${Math.floor(at / 10)}`): HitRow => ({ turn, item, at, count });
/** Main tells the newest first. */
const told = (...rows: HitRow[]) => [...rows].sort((a, b) => b.at - a.at);
const spot = (r: HitRow, n = 0) => ({ turn: r.turn, item: r.item, n });

const [a, b, c, d] = [row('a', 10, 2), row('b', 21), row('c', 22, 3), row('d', 40)];
const all = (): Hits => { const h = new Hits(); h.tell(told(c, d)); h.tell(told(a, b)); return h; };
/** The one beside one of these, whose row is where it is said to be. */
const beside = (h: Hits, s: ReturnType<typeof spot>, by: 1 | -1) => h.beside(s, by, h.of(s)!.at);

describe('what was found, in the conversation’s order', () => {
  test('each has its number from the first of the conversation, and the one beside it', () => {
    const h = all();
    expect(h.count).toBe(7);
    expect([spot(a), spot(a, 1), spot(b), spot(c), spot(c, 2), spot(d)].map((s) => h.number(s))).toEqual([1, 2, 3, 4, 6, 7]);
    const down = [spot(a)], up = [spot(d)];
    for (let s = beside(h, down.at(-1)!, 1); s; s = beside(h, s, 1)) down.push(s);
    for (let s = beside(h, up.at(-1)!, -1); s; s = beside(h, s, -1)) up.push(s);
    expect(down).toEqual([spot(a), spot(a, 1), spot(b), spot(c), spot(c, 1), spot(c, 2), spot(d)]);
    expect(up).toEqual([...down].reverse());
    expect([h.end(-1), h.end(1)]).toEqual([spot(a), spot(d)]);
  });

  test('the window’s own come after all of main’s, in the order they are given', () => {
    const h = all(), mine = [row('y', 50, 2, 'u1'), row('x', 51, 3, 'u2')];
    h.near = mine;
    expect(h.count).toBe(12);
    expect([beside(h, spot(d), 1), h.number(spot(mine[0]!, 1)), h.end(1)]).toEqual([spot(mine[0]!), 9, spot(mine[1]!, 2)]);
    h.near = [];
    expect([h.count, h.end(1)]).toEqual([7, spot(d)]);
  });

  test('a row told late takes its place among the others', () => {
    const h = all(), agent = row('agent', 23, 2);
    h.tell([agent]);
    expect(beside(h, spot(c, 2), 1)).toEqual(spot(agent));
    expect([beside(h, spot(d), -1), h.number(spot(d)), h.count]).toEqual([spot(agent, 1), 9, 9]);
  });

  test('told again it is where it is said to be now, as many times as it is said now', () => {
    const h = all();
    h.tell([{ ...c, at: 12, count: 1 }]);
    expect(h.count).toBe(5);
    expect([h.number(spot(c)), beside(h, spot(c), 1), beside(h, spot(b), 1)]).toEqual([3, spot(b), spot(d)]);
  });

  test('a row counted again on the page has that count: one that doesn’t say it after all is none of them', () => {
    const h = all();
    h.recount(c, 1);
    expect([h.count, h.number(spot(d)), beside(h, spot(d), -1), h.number(spot(c)), h.number(spot(c, 1))]).toEqual([5, 5, spot(c), 4, 0]);
    h.recount(c, 0);
    expect([h.count, beside(h, spot(d), -1), beside(h, spot(b), 1)]).toEqual([4, spot(b), spot(d)]);
    // Unless main says otherwise it stays so.
    h.tell([row('e', 5)]);
    expect(h.count).toBe(5);
    h.recount(row('nobody', 7), 4);
    expect(h.count).toBe(5);
    // So is one of the window's own.
    h.near = [row('y', 50, 2, 'u1'), row('x', 51, 3, 'u2')];
    h.recount({ turn: 'u2', item: 'x' }, 1);
    expect([h.count, h.of({ turn: 'u2', item: 'x' })?.count, h.of(b)]).toEqual([8, 1, b]);
    h.recount({ turn: 'u1', item: 'y' }, 0);
    expect([h.count, h.end(-1), h.of({ turn: 'u1', item: 'y' })]).toEqual([6, spot(row('e', 5)), undefined]);
  });

  test('from a row that isn’t there any more the next one is found all the same', () => {
    const h = all();
    const gone = spot(c, 1);
    h.recount(c, 0);
    expect([h.number(gone), h.beside(gone, 1, 22), h.beside(gone, -1, 22)]).toEqual([0, spot(d), spot(b)]);
  });

  describe('the nearest to somewhere', () => {
    /** At a place in main's order; in the row that is there, so many of its own are before it. */
    const from = (at: number, upTo = 0): Side => (r) => (r.at === at ? { upTo } : r.at < at ? -1 : 1);
    test('up from there, what is just there included; down from there', () => {
      const h = all();
      expect([h.nearest(from(30), -1), h.nearest(from(30), 1)]).toEqual([spot(c, 2), spot(d)]);
      expect([h.nearest(from(22, 2), -1), h.nearest(from(22, 2), 1)]).toEqual([spot(c, 1), spot(c, 2)]);
      expect([h.nearest(from(22, 0), -1), h.nearest(from(22, 3), 1)]).toEqual([spot(b), spot(d)]);
    });
    test('none on that side', () => {
      const h = all();
      expect([h.nearest(from(5), -1), h.nearest(from(50), 1)]).toEqual([null, null]);
      expect([new Hits().nearest(from(5), -1), new Hits().end(1), new Hits().count]).toEqual([null, null, 0]);
    });
  });

  test('ten thousand rows cost nothing to go through', () => {
    const h = new Hits(), many = Array.from({ length: 10_000 }, (_, i) => row(`r${i}`, i * 10));
    const begun = performance.now();
    for (let i = many.length; i > 0; i -= 100) h.tell(told(...many.slice(i - 100, i)));
    let s = h.end(1);
    for (let n = 0; n < 50; n++) s = beside(h, s!, -1);
    expect(h.number(s!)).toBe(9950);
    expect(performance.now() - begun).toBeLessThan(500);
  });
});
