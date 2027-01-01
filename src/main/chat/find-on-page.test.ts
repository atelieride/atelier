// A search as a window has it, with the reader, the feed and the finder as they are: only what goes between them is made up.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Among } from '@shared/chat/find';
import { NOT_LIVE } from '@shared/chat/live';
import { ChatModel } from '@shared/chat/model';
import type { ChatTurn } from '@shared/chat/types';
import { atOnce } from '../../renderer/chat/bits';
import { ChatFeed, onPage } from '../../renderer/chat/feed';
import { Finder, type There } from '../../renderer/chat/find/finder';
import { looked } from '../../renderer/chat/find/match';
import { hitsIn, partsOf, promptParts, withWhole } from '../../renderer/chat/find/parts';
import { cart, chatter, Story } from '../../../tests/support/chat-story';
import { ChatReads } from './reads';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'chat-find-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const who = { root: '/Users/me/shop', home: '/Users/me' };
/** All the turns of the file, their rows with everything the page can ask for. */
function whole(file: string): ChatTurn[] {
  const [m, all] = [new ChatModel(who), new ChatModel({ ...who, whole: true })];
  let pos = 0;
  for (const line of readFileSync(file, 'utf8').split('\n')) { if (line) for (const x of [m, all]) x.push(JSON.parse(line), pos); pos += Buffer.byteLength(line) + 1; }
  const items = new Map(all.turns.flatMap((t) => t.items).map((i) => [i.id, i]));
  return m.turns.map((t) => ({ ...t, items: t.items.map((i) => withWhole(i, items.get(i.id)!)) }));
}
interface One { turn: string; item: string | null; at: string; from: number }
/** Every time a conversation says it, the first one first. */
function every(turns: readonly ChatTurn[], words: string, among: Among): One[] {
  const l = looked(words)!, of = (turn: string, item: string | null, parts: Parameters<typeof hitsIn>[0]) => hitsIn(parts, l, among).map(({ at, from }) => ({ turn, item, at, from }));
  // A prompt that went back to the field before anything came of it isn't on the page.
  return turns.filter((t) => !t.left || t.items.length > 0).flatMap((t) => [...(t.prompt ? of(t.id, null, promptParts(t.id, t.prompt)) : []), ...t.items.flatMap((i) => of(t.id, i.id, partsOf(i)))]);
}

/** The conversation in a window. */
async function shown(file: string) {
  const reads = new ChatReads(Date.now), there: There[] = [];
  const ask = async <T>(answer: Promise<T>): Promise<T> => structuredClone(await answer);
  const view = async () => ({ key: 'k', seq: 1, live: NOT_LIVE, pending: [], asks: [], ...(await reads.answer('t1', { ask: 'last' })) });
  await reads.answer('t1', { ask: 'open', path: file, ...who });
  const feed = new ChatFeed('t1', {
    open: () => ask(view()), close: () => {}, older: (_i, _k, before) => ask(reads.answer('t1', { ask: 'older', before })), newer: (_i, _k, after) => ask(reads.answer('t1', { ask: 'newer', after })),
    around: (_i, _k, turn, row) => ask(reads.answer('t1', { ask: 'around', turn, ...(row ? { row } : {}) }))
  }, queueMicrotask, () => {});
  feed.show();
  await settled(() => feed.get().state === 'ready');
  const find = (at: { turn: string; item: string | null; part: string } | null = null) => new Finder('t1', feed, {
    find: (_i, _k, search) => ask(reads.answer('t1', { ask: 'find', window: 1, search })), whole: (_i, _k, item) => ask(reads.answer('t1', { ask: 'whole', item }))
  }, { place: () => at, show: (t) => { there.push(t); } }, (work, got) => { got(atOnce(work)); return () => {}; });
  return { feed, find, there };
}
const settled = async (is: () => boolean) => { for (let n = 0; !is(); n++) { if (n > 2000) throw new Error('never'); await new Promise((r) => setTimeout(r, 1)); } };
const as = ({ turn, item, hit }: There): One => ({ turn: turn.of ?? turn.id, item: item?.id ?? null, at: hit.at, from: hit.from });

/** Rows of every kind far from the end, and among the last ones; many turns in between. */
function file(): string {
  const names = readdirSync('tests/fixtures/chat').filter((f) => f.endsWith('.jsonl')), samples = names.map((f) => readFileSync(join('tests/fixtures/chat', f), 'utf8'));
  const o = { cwd: who.root, session: 's' }, story = cart(o).toString(), talk = (from: number) => chatter(new Story({ ...o, name: `talk${from}` }), 60, from).toString();
  let last: string | null = null;
  const lines = [story, ...samples.slice(0, 6), talk(1), ...samples.slice(6), talk(61), ...samples, story].flatMap((text, n) => {
    // Each with names of its own, and after the one before it.
    const all = text.replace(/"([a-z]\w*)-(\d{3,})"/g, `"$1.${n}-$2"`).replace(/toolu_/g, `toolu_${n}_`).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    const first = all.find((l) => l.parentUuid === null);
    if (first) first.parentUuid = last;
    last = all.findLast((l) => typeof l.uuid === 'string')!.uuid as string;
    return all;
  });
  const path = join(dir, 'a.jsonl');
  writeFileSync(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  return path;
}

test('every time it is said, one after the other, wherever in the conversation it is', { timeout: 60_000 }, async () => {
  const path = file(), all = whole(path);
  for (const [words, among] of [['discount', 'all'], ['total', 'work'], ['the', 'mine'], ['cart.ts', 'all']] as const) {
    const { feed, find, there } = await shown(path), hits = every(all, words, among), finder = find();
    expect(feed.get().turns.length).toBeLessThan(all.length);
    expect(hits.length, words).toBeGreaterThan(3);
    finder.look(words, among);
    await settled(() => finder.get().done && there.length === 1);
    expect(finder.get(), words).toMatchObject({ count: hits.length, at: hits.length });
    for (let n = 1; n <= hits.length; n++) { finder.step(-1); await settled(() => there.length === n + 1); }
    // The last one again, after the first.
    expect(there.map(as), words).toEqual([...hits.toReversed(), hits.at(-1)]);
    // What is on the page has it.
    for (const t of there) expect(all.find((x) => x.id === (t.turn.of ?? t.turn.id))).toBeDefined();
    finder.close();
  }
});

test('whatever is looked for and wherever one goes: the number is that of the one on the page', { timeout: 60_000 }, async () => {
  const path = file(), all = whole(path), { feed, find, there } = await shown(path);
  let seed = 11;
  const any = <T,>(list: readonly T[]): T => { seed = (seed * 16807) % 2147483647; return list[seed % list.length]!; };
  const WORDS = ['t', 'to', 'the', 'total', 'cart', 'npm', 'a', 'discount', 'nowhere at all', '%'], AMONG: Among[] = ['all', 'mine', 'claude', 'work'];
  let finder = find(), words = '', among: Among = 'all';
  for (let n = 0; n < 250; n++) {
    const what = any(['step', 'step', 'step', 'step', 'words', 'among', 'older', 'newer', 'far', 'again']), was = there.length;
    if (what === 'step') finder.step(any([1, -1, -1]));
    else if (what === 'words') finder.look(words = any(WORDS), among);
    else if (what === 'among') finder.look(words, among = any(AMONG));
    else if (what === 'older') feed.older();
    else if (what === 'newer') feed.newer();
    else if (what === 'far') await feed.reach(any(all).id);
    else {
      finder.close();
      const page = onPage(feed.get()), t = any(page), i = any([null, ...t.items]), parts = [...(i ? partsOf(i) : t.prompt ? promptParts(t.id, t.prompt) : [])];
      finder = find(parts.length > 0 ? { turn: t.id, item: i?.id ?? null, part: any(parts).at } : null);
      finder.look(words, among);
    }
    const hits = looked(words) ? every(all, words, among) : [], goes = what === 'step' || what === 'words' || what === 'among' || what === 'again';
    // A step always goes somewhere; other words may be said where the page is already.
    await settled(() => finder.get().done && !feed.get().fetching && !feed.get().coming && (what !== 'step' || hits.length === 0 || there.length > was));
    await new Promise((r) => setTimeout(r, 5));
    const { count, at } = finder.get();
    expect(count, `${n}: ${what}, “${words}” ${among}`).toBe(hits.length);
    if (goes && there.length > was) expect(as(there.at(-1)!), `${n}: ${what}, “${words}” ${among}`).toEqual(hits[at - 1]);
  }
});

test('begun in the middle of it: the nearest above', { timeout: 60_000 }, async () => {
  const path = file(), all = whole(path), hits = every(all, 'the', 'all'), { feed, find, there } = await shown(path);
  for (const n of [3, 20, 45, 70, 90, all.length - 2]) {
    const t = all[n]!, item = t.items.at(-1)!, part = [...partsOf(item)].at(-1)?.at;
    if (part === undefined) continue;
    await feed.reach(t.id, item.id);
    const finder = find({ turn: t.id, item: item.id, part }), was = there.length;
    finder.look('the', 'all');
    await settled(() => finder.get().done && there.length > was);
    // The last of those up to that turn.
    const order = new Map(all.map((x, i) => [x.id, i])), above = hits.findLast((h) => order.get(h.turn)! <= n)!;
    expect(as(there.at(-1)!), `turn ${n}`).toEqual(above);
    finder.close();
  }
});
