import { expect, test } from 'vitest';
import { Each } from './each';

test('a line is as the person left it, or nobody touched it', () => {
  const o = new Each<boolean>();
  expect(o.get('a')).toBeUndefined();
  o.set('a', true);
  o.set('b', false);
  expect([o.get('a'), o.get('b'), o.get('c'), o.ids()]).toEqual([true, false, undefined, ['a', 'b']]);
  o.set('a', undefined);
  expect([o.get('a'), o.ids()]).toEqual([undefined, ['b']]);
});

test('whoever draws a line hears of that one alone, until it goes', () => {
  const o = new Each<boolean>(), heard: string[] = [];
  const off = o.on('a', () => heard.push('a'));
  o.on('a', () => heard.push('a too'));
  o.on('b', () => heard.push('b'));
  o.set('a', true);
  expect(heard).toEqual(['a', 'a too']);
  // As it was: nothing to say.
  o.set('a', true);
  expect(heard).toEqual(['a', 'a too']);
  off();
  o.set('a', false);
  expect(heard).toEqual(['a', 'a too', 'a too']);
});

test('whoever listens anew while it is told hears of the next one', () => {
  const o = new Each<number>(), heard: number[] = [];
  let off = () => {};
  const listen = () => { off(); off = o.on('a', () => { heard.push(o.get('a')!); listen(); }); };
  o.on('a', () => {});
  listen();
  o.set('a', 1);
  o.set('a', 2);
  expect(heard).toEqual([1, 2]);
});

test('one that goes twice takes nobody else with it', () => {
  const o = new Each<number>(), heard: number[] = [], off = o.on('a', () => {});
  off();
  o.on('a', () => { heard.push(o.get('a')!); });
  off();
  o.set('a', 1);
  expect(heard).toEqual([1]);
});

test('the oldest are forgotten, past many', () => {
  const o = new Each<boolean>(3);
  for (const id of ['a', 'b', 'c']) o.set(id, true);
  o.set('a', false);
  o.set('d', true);
  expect(['a', 'b', 'c', 'd'].map((id) => o.get(id))).toEqual([false, undefined, true, true]);
});
