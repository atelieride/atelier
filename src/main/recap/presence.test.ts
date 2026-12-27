import { expect, test } from 'vitest';
import type { Away } from '@shared/recap/types';
import { Presence } from './presence';

const MIN = 60_000;
function make(focused = true) {
  let now = 0;
  const back: [number, number][] = [];
  const p = new Presence({ now: () => now, minMs: 10 * MIN, glanceMs: MIN, onBack: (a: Away) => back.push([a.from / MIN, a.to / MIN]) }, focused);
  return { p, back, at: (min: number) => { now = min * MIN; return p; } };
}

test('ten minutes with no window in front are an absence, from when it lost the focus', () => {
  const { p, back, at } = make();
  at(5).focus(false);
  at(14).focus(true);
  expect(back).toEqual([]);
  expect(p.away).toBeNull();
  at(20).focus(false);
  at(45).focus(true);
  expect(back).toEqual([[20, 45]]);
  at(50).focus(false);
  at(52).focus(true);
  expect(p.away).toEqual({ from: 20 * MIN, to: 45 * MIN });
});

test('a locked screen and an untouched computer count with Atelier in front; idle from the last touch', () => {
  const { back, at } = make();
  at(5).lock(true);
  at(30).lock(false);
  at(60).idleFor(10 * MIN);
  at(61).idleFor(11 * MIN);
  at(90).idleFor(1000);
  expect(back).toEqual([[5, 30], [50, 90]]);
});

test('unlocking with another app in front is not being back yet', () => {
  const { back, at } = make();
  at(1).focus(false);
  at(2).lock(true);
  at(100).lock(false);
  expect(back).toEqual([]);
  at(103).focus(true);
  expect(back).toEqual([[1, 103]]);
});

test('a look in passing doesn\'t start the count again', () => {
  const { back, at } = make();
  at(1).focus(false);
  at(60).focus(true);
  at(60.5).focus(false);
  at(120).focus(true);
  expect(back).toEqual([[1, 60], [1, 120]]);
  at(125).focus(false);
  at(140).focus(true);
  expect(back.at(-1)).toEqual([125, 140]);
});

test('going back and forth with another app is no absence, however long it goes on', () => {
  const { back, at } = make();
  for (let m = 1; m < 15; m += 0.8) { at(m).focus(false); at(m + 0.4).focus(true); }
  expect(back).toEqual([]);
});

test('once Recap was opened, a short return is no look in passing', () => {
  const { p, back, at } = make();
  at(0).focus(false);
  at(500).focus(true);
  expect(at(500.2).asked()).toEqual({ from: 0, to: 500 * MIN });
  at(500.7).focus(false);
  at(500.8).focus(true);
  expect(back).toEqual([[0, 500]]);
  at(501).focus(false);
  at(530).focus(true);
  // It goes on from the short one before it, not from the night.
  expect(back).toEqual([[0, 500], [500.7, 530]]);
  expect(p.away).toEqual({ from: 500.7 * MIN, to: 530 * MIN });
});

test('a computer that wakes by itself, locked or not, has nobody in front', () => {
  const { p, back, at } = make();
  at(1000).lock(true);
  p.sleep(true);
  at(1200).sleep(false);
  at(1202).sleep(true);
  at(1500).sleep(false);
  at(1501).lock(false);
  expect(back).toEqual([[1000, 1501]]);
  at(1600).sleep(true);
  at(1700).sleep(false);
  at(1700.1).idleFor(100 * MIN);
  at(1702).sleep(true);
  at(1800).sleep(false);
  at(1800.1).idleFor(2000);
  expect(back.at(-1)).toEqual([1600, 1800.1]);
});

test('Atelier started with no window in front is away from then', () => {
  const { back, at } = make(false);
  at(11).focus(true);
  expect(back).toEqual([[0, 11]]);
});

test('a computer untouched before Atelier came back in front is no absence from before that', () => {
  const { back, at } = make();
  at(1).focus(false);
  at(20).focus(true);
  // Idle reading says 15 minutes, but the person was seen at 20.
  at(31).idleFor(15 * MIN);
  at(45).idleFor(0);
  expect(back).toEqual([[1, 20], [20, 45]]);
});
