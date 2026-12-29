import { expect, test } from 'vitest';
import { Opened } from './opened';

test('a line is as the person left it, or nobody touched it', () => {
  const o = new Opened();
  expect(o.get('a')).toBeUndefined();
  o.set('a', true);
  o.set('b', false);
  expect([o.get('a'), o.get('b'), o.get('c')]).toEqual([true, false, undefined]);
});

test('whoever draws a line hears of that one alone, until it goes', () => {
  const o = new Opened(), heard: string[] = [];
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

test('the oldest are forgotten, past many', () => {
  const o = new Opened(3);
  for (const id of ['a', 'b', 'c']) o.set(id, true);
  o.set('a', false);
  o.set('d', true);
  expect(['a', 'b', 'c', 'd'].map((id) => o.get(id))).toEqual([false, undefined, true, true]);
});
