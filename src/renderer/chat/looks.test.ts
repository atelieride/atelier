import { describe, expect, test } from 'vitest';
import type { ChatTurn, TurnEnd } from '@shared/chat/types';
import { came, KEY, left, lineOf, Looks, MOST, NOT_YET, read, recapOf, type Look } from './looks';

const MIN = 60_000;
/** A turn that ended at that moment; null: it is under way. */
const turn = (id: string, at: number | null, more: Partial<ChatTurn> = {}): ChatTurn =>
  ({ id, at: 0, prompt: null, items: [{ k: 'text', id: `${id}-1`, at: 0, md: 'Done.' }], end: at === null ? null : { at, ms: 1000, how: 'done' }, ...more });
/** Turns that ended a minute one from the other: the first at 1. */
const turns = (count: number): ChatTurn[] => Array.from({ length: count }, (_, i) => turn(`t${i + 1}`, (i + 1) * MIN));
const T = turns(9);

/** What happens to a chat, in order, on a page of those turns. */
function after(...steps: ((l: Look) => Look)[]): Look { return steps.reduce((l, step) => step(l), NOT_YET); }
const comes = (min: number, on: readonly ChatTurn[] | null = T) => (l: Look) => came(l, min * MIN, on);
const leaves = (min: number, on: readonly ChatTurn[] | null = T) => (l: Look) => left(l, min * MIN, on);
const over = (l: Look, on: readonly ChatTurn[] = T) => lineOf(on, l.away)?.turn ?? null;
/** The chat goes off the screen, and is there again. */
const again = (l: Look): Look => ({ here: false, all: false, away: l.away.slice(0, 1) });

describe('the line over what is new', () => {
  test('is over the first turn that ended since they looked, and by when they came back', () => {
    const away = after(comes(0), read, leaves(3.5));
    // While they are away it is there as soon as one ends.
    expect(over(away, turns(3))).toBeNull();
    expect([over(away, turns(4)), over(away)]).toEqual(['t4', 't4']);
    const back = comes(6.5)(away);
    expect(over(back)).toBe('t4');
    // One that ends in front of them is no news.
    expect(over(after(comes(0), read, leaves(3.5), comes(3.9)))).toBeNull();
  });

  test('nobody has looked at it yet: there is none', () => {
    expect([over(NOT_YET), over(after(comes(5)))]).toEqual([null, null]);
  });

  test('there is something over it: the first turn on the page has none, whether there are earlier ones or not', () => {
    const l = after(comes(0), read, leaves(0.5), comes(9.5));
    expect([over(l), over(l, T.slice(3))]).toEqual([null, null]);
    expect(over(l, [turn('t0', 0.4 * MIN), ...T])).toBe('t1');
  });

  test('not one under way, nor one they went back from', () => {
    const l = after(comes(0), read, leaves(2.5), comes(9.5));
    const on = [T[0]!, T[1]!, turn('t3', null), turn('t4', 4 * MIN, { left: true }), turn('t5', 5 * MIN)];
    expect(over(l, on)).toBe('t5');
    // How it ended doesn't matter, nor that nobody knows when.
    expect(over(l, [T[0]!, turn('t2', null, { end: { at: null, ms: null, how: 'lost' } as TurnEnd }), turn('t3', 3 * MIN, { end: { at: 3 * MIN, ms: 1, how: 'error' } })])).toBe('t3');
  });

  test('a long turn, in parts: over its first one, once it is on the page', () => {
    const l = after(comes(0), read, leaves(1.5), comes(9.5));
    const parts = [turn('t2', null, { part: 'first' }), turn('t2.1', null, { part: 'middle', of: 't2' }), turn('t2.2', 2 * MIN, { part: 'last', of: 't2' })];
    expect(over(l, [T[0]!, ...parts, T[2]!])).toBe('t2');
    expect([over(l, [...parts.slice(1), T[2]!]), over(l, parts)]).toEqual([null, null]);
  });

  test('been at the end: it goes with the next thing that ends while they are away, not before', () => {
    const seen = after(comes(0), read, leaves(2.5), comes(4.5), read);
    expect([over(seen), over(leaves(6.5)(seen), turns(6))]).toEqual(['t3', 't3']);
    expect(over(leaves(6.5)(seen))).toBe('t7');
    // Back and away again with nothing new: the same.
    const often = [comes(6.6, turns(6)), read, leaves(6.8, turns(6)), comes(6.9, turns(6)), read, leaves(6.95, turns(6))].reduce((l, step) => step(l), leaves(6.5, turns(6))(seen));
    expect([over(often, turns(6)), over(often)]).toEqual(['t3', 't7']);
    // The page of where it was, once there is a newer one: none is left there.
    const far = T.slice(0, 4);
    expect([over(often, far), over(comes(8)(often), far), over(comes(8)(often))]).toEqual(['t3', null, 't7']);
    // Another chat was in its place meanwhile.
    expect(over(again(leaves(6.5)(seen)), turns(6))).toBeNull();
  });

  test('not been at the end: it is all new still', () => {
    const l = after(comes(0), read, leaves(2.5), comes(4.5), leaves(6.5));
    expect([over(l), over(again(l)), over(comes(8)(l))]).toEqual(['t3', 't3', 't3']);
  });

  test('scrolled up with nothing new: seen, whatever ended in front of them', () => {
    const l = after(comes(0), read, leaves(2.5, turns(2)), comes(2.8, turns(2)), leaves(6.5, turns(6)));
    expect([over(l, turns(6)), over(l)]).toEqual([null, 't7']);
  });

  test('passing by isn’t looking', () => {
    const l = after(comes(0), read, leaves(2.5), comes(4.5), read, (x) => left(x, 4.5 * MIN + 900, T));
    expect([over(l), l.here]).toEqual(['t3', false]);
    expect(l.away[0]).toEqual({ from: 2.5 * MIN, to: null });
    expect(over(after(comes(0), read, leaves(2.5), comes(4.5), read, (x) => left(x, 4.5 * MIN + 1000, T), again))).toBe('t5');
    // The first look of all, however short, is when what is new begins.
    expect(over(after(comes(3.4), (x) => left(x, 3.4 * MIN + 10, T)))).toBe('t4');
  });

  test('what the page has isn’t known yet: nothing of it was seen', () => {
    for (const seen of [(l: Look) => l, read]) expect(over(again(after(comes(0), read, leaves(2.5), comes(4.5, null), seen, leaves(5, null))))).toBe('t3');
  });

  test('each thing happens once', () => {
    const l = after(comes(0), read);
    expect([came(l, 5, T), read(l)].every((x) => x === l)).toBe(true);
    const away = leaves(2.5)(l);
    expect([left(away, 9, T), read(away)].every((x) => x === away)).toBe(true);
  });
});

describe('the Recap over it', () => {
  test('of an absence as long as Recap’s own, since they left', () => {
    const l = after(comes(0), read, leaves(2.5));
    const at = (min: number) => recapOf(lineOf(T, comes(min)(l).away)!.away, T, 99 * MIN);
    expect([at(12), at(12.4), at(12.5)]).toEqual([null, null, 2.5 * MIN]);
    // Still away.
    expect([recapOf(l.away[0]!, T, 12 * MIN), recapOf(l.away[0]!, T, 12.5 * MIN)]).toEqual([null, 2.5 * MIN]);
  });

  test('as far back as Recap goes: of a longer absence what is that recent, since a whole hour; none when nothing is', () => {
    const HOUR = 60 * MIN, DAY = 24 * HOUR, from = 0.5 * HOUR, now = 20 * DAY + 0.2 * HOUR, on = [turn('t1', DAY), turn('t2', 13 * DAY)];
    const since = 12 * DAY + HOUR;
    expect([recapOf({ from, to: null }, on, now), recapOf({ from, to: 19 * DAY }, on, now), recapOf({ from, to: null }, on, now + 0.7 * HOUR)]).toEqual([since, since, since]);
    expect([recapOf({ from, to: null }, on.slice(0, 1), now), recapOf({ from, to: 2 * DAY }, on, now), recapOf({ from, to: null }, on, 21 * DAY + HOUR)]).toEqual([null, null, null]);
    // Not cut while it is all there.
    expect(recapOf({ from, to: null }, on, 8 * DAY)).toBe(from);
  });
});

/** A window's storage, that may be full. */
function storage(value?: string) {
  const s = { value: value ?? null as string | null, full: false, getItem: (k: string) => (k === KEY ? s.value : null), setItem: (k: string, v: string) => { if (s.full || k !== KEY) throw new Error('full'); s.value = v; } };
  return s;
}

describe('kept by terminal', () => {
  test('since when is there for whoever opens it again: after another tab, a reload, in another window', () => {
    const s = storage(), here = new Looks(s);
    here.opens('a'); here.came('a', 0, T); here.read('a'); here.closes('a', 2.5 * MIN, T);
    expect(here.get('a')).toBeUndefined();
    for (const l of [here, new Looks(s)]) {
      l.opens('a');
      // Before anybody looks, too.
      expect(over(l.get('a')!)).toBe('t3');
      l.came('a', 4.5 * MIN, T);
      expect(over(l.get('a')!)).toBe('t3');
      l.closes('a', 4.5 * MIN + 10, T);
    }
    // Another one has its own.
    here.opens('b'); here.came('b', 9 * MIN, T);
    expect(over(here.get('b')!)).toBeNull();
  });

  test('left, and nothing more is heard of it: saved then', () => {
    const s = storage(), l = new Looks(s);
    l.opens('a'); l.came('a', 0, T); l.read('a'); l.left('a', 2.5 * MIN, T);
    expect(JSON.parse(s.value!)).toEqual([['a', 2.5 * MIN]]);
    l.came('a', 4.5 * MIN, T); l.read('a'); l.left('a', 6.5 * MIN, T);
    expect(JSON.parse(s.value!)).toEqual([['a', 6.5 * MIN]]);
    // On the page the line is where it was, until something newer; opened again, there is none.
    expect(over(l.get('a')!, turns(6))).toBe('t3');
    l.closes('a', 7 * MIN, turns(6)); l.opens('a');
    expect([over(l.get('a')!, turns(6)), over(l.get('a')!)]).toEqual([null, 't7']);
  });

  test('written: nothing is new any more, and that is saved', () => {
    const s = storage(), l = new Looks(s), heard: (string | null)[] = [];
    l.on('a', () => heard.push(over(l.get('a')!)));
    l.opens('a'); l.came('a', 0, T); l.read('a'); l.left('a', 2.5 * MIN, T); l.came('a', 4.5 * MIN, T);
    heard.length = 0;
    l.none('a', 5.5 * MIN);
    expect([heard, over(new Looks(s).opens('a'))]).toEqual([[null], 't6']);
    // Away and back right after: from then on.
    l.left('a', 5.5 * MIN + 300, T);
    expect(over(l.get('a')!)).toBe('t6');
  });

  test('of a chat that isn’t open there is nothing to say', () => {
    const s = storage(), l = new Looks(s);
    l.came('a', 0, T); l.read('a'); l.none('a', 3); l.left('a', 5, T); l.closes('a', 5, T);
    expect([l.get('a'), s.value]).toEqual([undefined, null]);
  });

  test('the ones looked at last are kept', () => {
    const s = storage(), l = new Looks(s);
    for (let i = 0; i < MOST + 5; i++) { l.opens(`t${i}`); l.came(`t${i}`, i * MIN, T); l.closes(`t${i}`, i * MIN + 5000, T); }
    l.opens('t5'); l.came('t5', 9e9, T); l.closes('t5', 9e9 + 5000, T);
    const ids = (JSON.parse(s.value!) as [string, number][]).map(([id]) => id);
    expect([ids.length, ids[0], ids.at(-1)]).toEqual([MOST, 't6', 't5']);
  });

  test('whoever listens hears of what changes, and of nothing else', () => {
    const l = new Looks(storage()), heard: string[] = [];
    l.on('a', () => heard.push(['away', 'here', 'at its end'][Number(l.get('a')?.here ?? false) + Number(l.get('a')?.all ?? false)]!));
    l.opens('a');
    for (const min of [0, 1, 2]) { l.came('a', min * MIN, T); l.read('a'); }
    l.left('a', 3 * MIN, T); l.left('a', 4 * MIN, T);
    expect(heard).toEqual(['away', 'here', 'at its end', 'away']);
  });

  test('whatever was saved there, and with no room to save', () => {
    for (const value of ['{', '3', 'null', '{"a":5}', '[["a"],["b","x"],[4,5],null,"c",["d",null]]']) {
      const l = new Looks(storage(value));
      expect(over(l.opens('a')), value).toBeNull();
      l.came('a', 0, T); l.closes('a', 2.5 * MIN, T);
      expect(over(l.opens('a')), value).toBe('t3');
    }
    // One that can't be isn't the end of the others.
    expect(over(new Looks(storage('[null,["b","x"],["a",150000]]')).opens('a'))).toBe('t3');
    const full = storage();
    full.full = true;
    const l = new Looks(full);
    l.opens('a'); l.came('a', 0, T); l.read('a');
    expect(() => l.left('a', 2.5 * MIN, T)).not.toThrow();
    expect(over(l.get('a')!)).toBe('t3');
    // Nowhere to save at all.
    const none = new Looks(null);
    none.opens('a'); none.came('a', 0, T); none.closes('a', 2.5 * MIN, T);
    expect(over(none.opens('a'))).toBeNull();
  });
});
