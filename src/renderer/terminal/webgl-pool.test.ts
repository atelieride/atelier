import { expect, test } from 'vitest';
import { WebglPool } from './webgl-pool';

/** A pool whose renderers are names in a list: what is held now, and every step in order. */
function pool(o: { spare?: number; none?: () => boolean } = {}) {
  const held: string[] = [];
  const steps: string[] = [];
  const lose = new Map<string, () => void>();
  const p = new WebglPool((id, lost) => {
    if (o.none?.()) return null;
    held.push(id);
    steps.push(`+${id}`);
    lose.set(id, lost);
    return () => { held.splice(held.indexOf(id), 1); steps.push(`-${id}`); };
  }, o.spare);
  return { p, held, steps, lose };
}
const turn = () => Promise.resolve();

test('a terminal is drawn by WebGL only once it is shown', () => {
  const { p, held } = pool();
  expect(held).toEqual([]);
  p.show('a');
  expect(held).toEqual(['a']);
});

test('showing one terminal after another holds the one on screen and the one just left', async () => {
  const { p, held } = pool();
  for (const id of ['a', 'b', 'c', 'd']) {
    p.show(id);
    await turn();
    p.hide(id);
  }
  p.show('e');
  await turn();
  expect(held).toEqual(['d', 'e']);
});

test('back and forth between two terminals makes no renderer again', async () => {
  const { p, steps } = pool();
  p.show('a');
  for (const [from, to] of [['a', 'b'], ['b', 'a'], ['a', 'b']] as const) { p.hide(from); p.show(to); await turn(); }
  expect(steps).toEqual(['+a', '+b']);
});

test('the terminal shown next is never the one given back, whichever was left longest ago', async () => {
  const { p, steps } = pool({ spare: 1 });
  p.show('a'); p.hide('a'); p.show('b'); await turn();
  // One commit hides b and shows a: b now waits behind a, and a must not be let go in between.
  p.hide('b'); p.show('a'); await turn();
  expect(steps).toEqual(['+a', '+b']);
});

test('every pane of a split keeps its own, beyond the spare ones', async () => {
  const { p, held } = pool({ spare: 1 });
  for (const id of ['a', 'b', 'c', 'd']) p.show(id);
  await turn();
  expect(held).toEqual(['a', 'b', 'c', 'd']);
  p.hide('a'); p.hide('c');
  await turn();
  expect([...held].sort()).toEqual(['b', 'c', 'd']);
});

test('two panes swapping their terminals for two others: one of them shown again keeps its own', async () => {
  const { p, steps } = pool({ spare: 0 });
  p.show('a'); p.show('b'); await turn();
  // One commit, the panes' views in their order: the first shows a new terminal before the second shows one that was here.
  p.hide('a'); p.hide('b'); p.show('c'); p.show('a'); await turn();
  expect(steps).toEqual(['+a', '+b', '+c', '-b']);
});

test('the new renderer is made before the old one goes: what they share (the glyphs drawn so far) stays', async () => {
  const { p, steps } = pool({ spare: 0 });
  p.show('a');
  p.hide('a'); p.show('b');
  await turn();
  expect(steps).toEqual(['+a', '+b', '-a']);
});

test('a lost context is given back and taken again the next time its terminal is shown', async () => {
  const { p, held, lose, steps } = pool();
  p.show('a');
  lose.get('a')!();
  expect(held).toEqual([]);
  p.hide('a'); p.show('a');
  await turn();
  expect(held).toEqual(['a']);
  expect(steps).toEqual(['+a', '-a', '+a']);
});

test('news of a loss that comes after the renderer was given back touches nothing', () => {
  const { p, held, lose } = pool();
  p.show('a');
  const old = lose.get('a')!;
  p.drop('a');
  p.show('a');
  old();
  expect(held).toEqual(['a']);
});

test('a closed terminal gives its own back at once, shown or not', async () => {
  const { p, held } = pool();
  p.show('a');
  p.drop('a');
  expect(held).toEqual([]);
  // Its view goes after it: nothing left to hide.
  p.hide('a');
  await turn();
  expect(held).toEqual([]);
});

test('without WebGL nothing is held, and it is asked for again at the next show', () => {
  let none = true;
  const { p, held } = pool({ none: () => none });
  p.show('a');
  expect(held).toEqual([]);
  none = false;
  p.hide('a'); p.show('a');
  expect(held).toEqual(['a']);
});
