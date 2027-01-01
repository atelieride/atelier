import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NOT_LIVE } from '@shared/chat/live';
import { MOST_CUT, type ChatSearch, type Found, type FoundRow } from '@shared/chat/find';
import type { ChatItem, ChatTurn, ToolWhat } from '@shared/chat/types';
import { atOnce } from '../bits';
import type { ChatState } from '../feed';
import { Finder, type Place, type There } from './finder';

const said = (id: string, md: string): ChatItem => ({ k: 'text', id, at: 1, md });
const turn = (n: number, prompt: string, ...items: ChatItem[]): ChatTurn => ({ id: `p${n}`, at: n, prompt: { text: prompt, command: null, images: [] }, items, end: null });
const run = (id: string, text: string, lines = 0): ChatItem => {
  const what: ToolWhat = { t: 'run', command: 'ls', out: { text, lines: lines || text.split('\n').length, cut: lines > 0 }, exit: 0, tests: null, background: false };
  return { k: 'tool', id, at: 1, tool: 'Bash', title: 'List', what, status: 'ok', ms: 1, why: null, decision: null };
};
/** A turn that is on the page in parts. */
const part = (id: string, at: 'first' | 'last', ...items: ChatItem[]): ChatTurn => ({ ...turn(7, 'A total', ...items), id, part: at, ...(at === 'last' ? { of: 'p7' } : {}) });
const FIVE = [turn(1, 'One total', said('a1', 'the total, the total')), turn(2, 'Two', said('a2', 'x')), turn(3, 'Three', said('a3', 'a total')), turn(4, 'Four total', said('a4', 'x')), turn(5, 'Five', said('a5', 'x'))];

/** The feed of a conversation, as far as a search goes. `elsewhere`: the turns main has around one that isn't here. */
class Feed {
  now: ChatState = { state: 'ready', key: 'k', turns: [], live: NOT_LIVE, pending: [], asks: [], was: null, apart: null, older: false, fetching: false, coming: false };
  elsewhere: ChatTurn[] = [];
  names = new Map<string, string>();
  reached: string[] = [];
  /** Set: `reach` waits for it. */
  slow: Promise<void> | null = null;
  private cbs = new Set<() => void>();
  get = () => this.now;
  subscribe = (cb: () => void) => { this.cbs.add(cb); return () => { this.cbs.delete(cb); }; };
  get heard() { return this.cbs.size; }
  nameOf = (row: string) => this.names.get(row) ?? row;
  async reach(turn: string, row?: string): Promise<boolean> {
    this.reached.push(row === undefined ? turn : `${turn} ${row}`);
    await this.slow;
    const has = (all: ChatTurn[]) => all.some((t) => (t.of ?? t.id) === turn);
    if (has(this.now.apart ?? this.now.turns)) return true;
    if (has(this.now.turns)) { this.set({ apart: null }); return true; }
    if (!has(this.elsewhere)) return false;
    this.set({ apart: this.elsewhere });
    return true;
  }
  set(change: Partial<ChatState>) { this.now = { ...this.now, ...change }; for (const cb of this.cbs) cb(); }
}
let feed: Feed, asks: { search: ChatSearch; answer: (f: Found | null) => void; fail: () => void }[], wholes: Map<string, ChatItem | null>, shown: There[], place: Pick<Place, 'turn' | 'item' | 'part'> | null, finder: Finder;
const api = {
  find: (_id: string, _key: string, search: ChatSearch) => new Promise<Found | null>((answer, reject) => { asks.push({ search, answer, fail: () => reject(new Error('x')) }); }),
  whole: vi.fn(async (_id: string, _key: string, item: string) => wholes.get(item) ?? null)
};
/** Does its work at once, unless a test says how. */
const work = vi.fn<(its: Generator<void, unknown>, got: (is: unknown) => void) => () => void>();
const settle = () => vi.advanceTimersByTimeAsync(0);
const later = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);
const answer = async (f: Partial<Found>) => { asks.at(-1)!.answer({ rows: [], done: true, ...f }); await settle(); };
const far = (item: string | null, at: number, count = 1, turn = `f${at}`): FoundRow => ({ turn, item, at, count });
const now = () => { const { count, at, done } = finder.get(); return `${at} of ${count}${done ? '' : '…'}`; };
/** Where the page was put, each time: the row, the part's name, which of those it has. */
const went = () => shown.map((s) => `${s.item?.id ?? s.turn.id} ${s.hit.at.replace(/^.*?(?=[/|]|$)/, '')}#${s.n}`);
const open = async (turns: ChatTurn[], o: Partial<ChatState> = {}) => {
  feed.now = { ...feed.now, turns, ...o };
  finder = new Finder('t1', feed, api, { place: () => place, show: (t) => { shown.push(t); } }, (its, got) => work(its, (is) => got(is as never)));
  await settle();
};
beforeEach(() => { vi.useFakeTimers(); feed = new Feed(); asks = []; wholes = new Map(); shown = []; place = null; api.whole.mockClear(); work.mockReset().mockImplementation((its, got) => { got(atOnce(its)); return () => {}; }); });
afterEach(() => { finder.close(); vi.useRealTimers(); });

describe('in the turns a window has', () => {
  test('the last one first; up and down from it, and around', async () => {
    await open(FIVE);
    expect([now(), asks.length]).toEqual(['0 of 0', 0]);
    finder.look('total', 'all'); await settle();
    expect([now(), went(), asks.length]).toEqual(['5 of 5', ['p4 #0'], 0]);
    for (const by of [-1, -1, -1, -1, -1, 1, 1] as const) { finder.step(by); await settle(); }
    expect(went().slice(1)).toEqual(['a3 /0#0', 'a1 /0#1', 'a1 /0#0', 'p1 #0', 'p4 #0', 'p1 #0', 'a1 /0#0']);
    expect(now()).toBe('2 of 5');
  });

  test('whose words, and other words, from where the page was; from one gone to with ↑ or ↓, from there', async () => {
    await open(FIVE);
    finder.look('total', 'all'); await settle();
    finder.look('total', 'claude'); await settle();
    expect([now(), went().at(-1)]).toEqual(['3 of 3', 'a3 /0#0']);
    finder.step(-1); await settle();
    finder.look('the total', 'claude'); await settle();
    // That one itself, as it goes on being written.
    expect([now(), went().at(-1)]).toEqual(['2 of 2', 'a1 /0#1']);
    finder.step(-1); await settle();
    finder.look('total', 'all'); await settle();
    expect([now(), went().at(-1)]).toEqual(['2 of 5', 'a1 /0#0']);
    // The same once more is no other search.
    finder.look(' total ', 'all'); finder.look('total', 'all'); await settle();
    expect([now(), went().length]).toEqual(['2 of 5', 6]);
  });

  test('a letter more, and one less: still from where the page was', async () => {
    await open([turn(1, 'waln'), turn(2, 'wal'), turn(3, 'x')]);
    for (const words of ['wal', 'waln', 'wal']) { finder.look(words, 'all'); await settle(); }
    expect(went()).toEqual(['p2 #0', 'p1 #0', 'p2 #0']);
  });

  test('a turn that is another by now is told as it is now', async () => {
    await open(FIVE);
    finder.look('the total', 'all'); await settle();
    feed.set({ turns: FIVE.map((t) => ({ ...t })) }); await later();
    finder.step(-1); await settle();
    expect([went().at(-1), shown.at(-1)!.turn === feed.now.turns[0]]).toEqual(['a1 /0#0', true]);
  });

  test('a row at a time; until all are looked in, nothing is told', async () => {
    const works: { steps: number; end: () => void; stopped: boolean }[] = [];
    work.mockImplementation((its, got) => {
      let steps = 0, r = its.next();
      for (; !r.done; r = its.next()) steps++;
      const { value } = r, one = { steps, end: () => { got(value); }, stopped: false };
      works.push(one);
      return () => { one.stopped = true; };
    });
    await open(FIVE, { older: true });
    finder.look('total', 'all'); await settle();
    await answer({ rows: [far(null, 1, 1, 'p0')], done: false });
    expect([works[0]!.steps, finder.get().looked]).toEqual([5, null]);
    works[0]!.end(); await settle();
    expect(now()).toBe('6 of 6…');
    finder.look('tot', 'all');
    expect(works.map((w) => w.stopped)).toEqual([true, false]);
  });

  test('closed, nothing of it goes on', async () => {
    await open([turn(1, 'x')]);
    finder.look('total', 'all'); await settle();
    let whole!: (i: ChatItem) => void;
    api.whole.mockImplementationOnce(() => new Promise((r) => { whole = r; }));
    feed.set({ turns: [turn(1, 'x', run('r1', 'total', 9))] }); await later();
    // One change is still to be looked in, all of the row is still to come.
    feed.set({ turns: [turn(1, 'x', run('r1', 'total', 9)), turn(2, 'total')] });
    finder.close();
    const had = work.mock.calls.length;
    whole(run('r1', 'total\ntotal')); await later();
    expect(work).toHaveBeenCalledTimes(had);
  });

  test('the page scrolled up: the nearest above what is at its foot, else below', async () => {
    place = { turn: 'p3', item: 'a3', part: 'a3/0' };
    await open(FIVE);
    finder.look('total', 'all'); await settle();
    expect([now(), went().at(-1)]).toEqual(['4 of 5', 'a3 /0#0']);
    finder.close();
    place = { turn: 'p1', item: null, part: 'prompt:p1' };
    await open(FIVE);
    finder.look('a total', 'all'); await settle();
    expect([now(), went().at(-1)]).toEqual(['1 of 1', 'a3 /0#0']);
  });

  test('what was looked for the last time: counted and marked, and the page stays; ↑ goes to the one above it, ↓ below', async () => {
    place = { turn: 'p2', item: 'a2', part: 'a2/0' };
    await open(FIVE);
    finder.look('total', 'all', false); await settle();
    expect([now(), shown, finder.get().looked?.words]).toEqual(['0 of 5', [], 'total']);
    finder.step(1); await settle();
    expect([now(), went()]).toEqual(['4 of 5', ['a3 /0#0']]);
    finder.look('', 'all'); await settle();
    expect([now(), finder.get().there, finder.get().looked]).toEqual(['0 of 0', null, null]);
    finder.step(1); await settle();
    expect(went()).toHaveLength(1);
  });

  test('nothing: it says so once all was looked through', async () => {
    await open(FIVE, { older: true });
    finder.look('nowhere', 'all'); await settle();
    expect(now()).toBe('0 of 0…');
    await answer({});
    expect([now(), shown]).toEqual(['0 of 0', []]);
    finder.step(1); await settle();
    expect(shown).toEqual([]);
  });

  test('a turn whose prompt went back to the field has nothing on the page; of one in parts the prompt is in the first', async () => {
    await open([{ ...turn(1, 'total'), left: true }, { ...turn(2, 'total', said('a2', 'x')), left: true }, part('p7', 'first', said('b1', 'total')), part('u9', 'last', said('b2', 'total'))]);
    finder.look('total', 'all'); await settle();
    expect(now()).toBe('4 of 4');
    for (let i = 0; i < 3; i++) { finder.step(-1); await settle(); }
    expect(went()).toEqual(['b2 /0#0', 'b1 /0#0', 'p7 #0', 'p2 #0']);
    expect([shown[0]!.turn.id, feed.reached]).toEqual(['u9', ['p7 b2', 'p7 b1', 'p7', 'p2']]);
  });
});

describe('in all that came before them', () => {
  const FAR = [turn(10, 'Far', said('z1', 'total'), said('z2', 'x total x total')), turn(11, 'Far total')];

  test('main is asked for the others, the last ones first, until there are none; a step waits for the one it goes to', async () => {
    await open(FIVE, { older: true });
    feed.elsewhere = FAR;
    finder.look('total', 'mine'); await settle();
    expect(asks[0]!.search).toEqual({ id: expect.any(String), words: 'total', among: 'mine', before: 'p1', cut: [] });
    expect([now(), went()]).toEqual(['2 of 2…', ['p4 #0']]);
    finder.step(-1); await settle(); finder.step(-1); await settle();
    expect(went()).toEqual(['p4 #0', 'p1 #0']);
    await answer({ rows: [far(null, 11, 1, 'p11')], done: false });
    expect([now(), went().at(-1)]).toEqual(['1 of 3…', 'p11 #0']);
    expect([asks.length, asks[1]!.search]).toEqual([2, asks[0]!.search]);
    // There may be others before it: only then is it the first, with the last one before.
    finder.step(-1); await settle();
    expect(went()).toHaveLength(3);
    await answer({});
    expect([now(), went().at(-1), asks.length]).toEqual(['3 of 3', 'p4 #0', 2]);
  });

  test('none in its own: the first that main tells is where it goes', async () => {
    await open([turn(1, 'x')], { older: true });
    feed.elsewhere = FAR;
    finder.look('total', 'all'); await settle();
    await answer({ rows: [], done: false }); await answer({ rows: [far(null, 11, 1, 'p11'), far('z2', 10.2, 2, 'p10')], done: false });
    expect([now(), went()]).toEqual(['3 of 3…', ['p11 #0']]);
    await answer({ rows: [far('z1', 10.1, 1, 'p10')] });
    for (let i = 0; i < 3; i++) { finder.step(-1); await settle(); }
    expect([went().slice(1), feed.reached.slice(1)]).toEqual([['z2 /0#1', 'z2 /0#0', 'z1 /0#0'], ['p10 z2', 'p10 z2', 'p10 z1']]);
  });

  test('begun far from the end: the nearest above that place, told by where its turn is', async () => {
    place = { turn: 'p10', item: 'z1', part: 'z1/0' };
    await open(FIVE, { apart: FAR });
    feed.elsewhere = [turn(9, 'Nine total')];
    finder.look('total', 'all', false); await settle();
    expect(asks[0]!.search.place).toBe('p10');
    // Down from there: not the last ones, there may be others nearer.
    finder.step(1); await settle();
    await answer({ rows: [far(null, 11, 1, 'p11')], done: false });
    expect(shown).toEqual([]);
    await answer({ rows: [far('z2', 10.2, 2, 'p10'), far('z1', 10.1, 1, 'p10'), far(null, 9, 1, 'p9')], done: false, place: 10 });
    expect([went(), now()]).toEqual([['z2 /0#0'], '3 of 10…']);
    finder.look('a total', 'all'); finder.look('total', 'all'); await settle();
    expect(asks.at(-1)!.search.place).toBe('p10');
    await answer({ rows: [far(null, 11, 1, 'p11'), far('z2', 10.2, 2, 'p10'), far('z1', 10.1, 1, 'p10'), far(null, 9, 1, 'p9')], place: 10 });
    expect([went().at(-1), now()]).toEqual(['z2 /0#0', '3 of 10']);
    finder.look('nine', 'all'); await settle(); await answer({ rows: [far(null, 9, 1, 'p9')], place: 10 });
    expect([went().at(-1), now()]).toEqual(['p9 #0', '1 of 1']);
  });

  test('begun inside a turn that is far: what of it comes before that row, and what after', async () => {
    place = { turn: 'p10', item: 'z2', part: 'z2/0' };
    feed.names.set('u1', 'z1');
    const inIt = { rows: [far('z3', 10.3, 1, 'p10'), far('u1', 10.1, 1, 'p10'), far(null, 10, 1, 'p10'), far(null, 9, 1, 'p9')], place: 10 };
    await open(FIVE, { apart: [turn(10, 'Far total', said('z1', 'total'), said('z2', 'x'), said('z3', 'total'))] });
    finder.look('total', 'all'); await settle(); await answer(inIt);
    expect([went(), now()]).toEqual([['z1 /0#0'], '3 of 9']);
    finder.look('', 'all'); finder.look('total', 'all', false); await settle(); await answer(inIt);
    finder.step(1); await settle();
    expect([went().at(-1), now()]).toEqual(['z3 /0#0', '4 of 9']);
  });

  test('begun at a prompt whose turn the window has only the end of: main says where that is', async () => {
    place = { turn: 'p7', item: null, part: 'prompt:p7' };
    await open([part('u9', 'last', said('b2', 'total'))], { older: true, apart: [part('p7', 'first', said('b1', 'total'))] });
    finder.look('total', 'all'); await settle();
    expect(asks[0]!.search.place).toBe('p7');
  });

  test('a turn that nobody has any more: it keeps its number, and the page stays', async () => {
    await open([turn(1, 'x')], { older: true });
    finder.look('total', 'all'); await settle();
    await answer({ rows: [far(null, 5, 2, 'p0')] });
    expect([now(), shown]).toEqual(['2 of 2', []]);
  });

  test('a row that says it more or fewer times on the page than it was told', async () => {
    await open([turn(1, 'x')], { older: true });
    feed.elsewhere = FAR; feed.names.set('u2', 'z2');
    finder.look('total', 'all'); await settle();
    await answer({ rows: [far('u2', 10.2, 4, 'p10'), far('z1', 10.1, 1, 'p10'), far('gone', 9.5, 2, 'p10'), far(null, 9, 1, 'p11')] });
    expect([went(), now()]).toEqual([['z2 /0#1'], '6 of 6']);
    finder.step(-1); finder.step(-1); await settle();
    expect(went().at(-1)).toBe('z1 /0#0');
    // It isn't there any more: on to the next.
    finder.step(-1); await settle();
    expect([went().at(-1), now()]).toEqual(['p11 #0', '1 of 4']);
  });

  test('other words, or none, before an answer: that one is nobody’s', async () => {
    await open(FIVE, { older: true });
    feed.elsewhere = FAR;
    finder.look('tot', 'all'); await settle();
    finder.look('total', 'all'); await settle();
    asks[0]!.answer({ rows: [far(null, 11, 1, 'p11')], done: false }); await settle();
    expect([asks.length, now()]).toEqual([2, '5 of 5…']);
    expect(new Set(asks.map((a) => a.search.id)).size).toBe(2);
    finder.close();
    await answer({ rows: [far(null, 11, 1, 'p11')], done: false });
    expect([asks.length, now(), feed.heard]).toEqual([2, '5 of 5…', 0]);
  });

  test('main has no answer, or none that can be read: what was found is all there is', async () => {
    for (const end of [() => asks.at(-1)!.answer(null), () => asks.at(-1)!.fail()]) {
      await open(FIVE, { older: true });
      finder.look('total', 'all'); await settle();
      end(); await settle();
      expect(now()).toBe('5 of 5');
      finder.close();
    }
  });

  test('so many that nobody counts them', async () => {
    await open(FIVE, { older: true });
    finder.look('total', 'all'); await settle();
    await answer({ rows: [far(null, 3, 9995)], more: true });
    expect(finder.get()).toMatchObject({ count: 10_000, more: true, done: true });
  });

  test('two steps one after the other: the page goes to the last', async () => {
    await open(FIVE);
    finder.look('total', 'all'); await settle();
    let on!: () => void;
    feed.slow = new Promise((r) => { on = r; });
    finder.step(-1); finder.step(-1);
    expect(now()).toBe('3 of 5');
    on(); await settle();
    expect(went()).toEqual(['p4 #0', 'a1 /0#1']);
  });
});

describe('a row the window has only a part of', () => {
  const all = Array.from({ length: 9 }, (_, i) => `total ${i}`), T = () => [turn(1, 'x', run('r1', all.slice(-3).join('\n'), 9))];
  test('as many times as all of it says it; what isn’t in the part goes with all of it', async () => {
    wholes.set('r1', run('r1', all.join('\n')));
    await open(T());
    finder.look('total', 'all'); await settle();
    expect(asks[0]!.search).toMatchObject({ before: 'p1', cut: ['r1'] });
    expect([now(), went()]).toEqual(['9 of 9…', ['r1 |out#-1']]);
    await answer({ rows: [far('r1', 5, 9, 'p1')] });
    expect(now()).toBe('9 of 9');
    for (let i = 0; i < 3; i++) { finder.step(-1); await settle(); }
    // From its end, where both have the same.
    expect(went()).toEqual(['r1 |out#-1', 'r1 |out#-2', 'r1 |out#-3', 'r1 |out#-4']);
    expect(shown.map((s) => s.whole?.id ?? null)).toEqual([null, null, null, 'r1']);
    expect(api.whole).toHaveBeenCalledTimes(1);
  });
  test('counted anew as main tells of all of it; begun at its end, it is the last of them all', async () => {
    wholes.set('r1', run('r1', all.join('\n')));
    place = { turn: 'p1', item: 'r1', part: '' };
    await open([...T(), turn(2, 'y')]);
    finder.look('total', 'all', false); await settle();
    expect(now()).toBe('0 of 3…');
    await answer({ rows: [far('r1', 5, 9, 'p1')] });
    expect(now()).toBe('0 of 9');
    finder.step(-1); await settle();
    expect(now()).toBe('9 of 9');
  });
  test('all there is, in what the page has none of: gone to, however long it takes to count that row anew', async () => {
    wholes.set('r1', run('r1', all.join('\n')));
    work.mockImplementation((its, got) => { const is = atOnce(its), late = setTimeout(() => got(is), 10); return () => clearTimeout(late); });
    await open([turn(1, 'x', run('r1', 'nothing', 9))]);
    finder.look('total', 'all'); await later(10);
    expect(now()).toBe('0 of 0…');
    await answer({ rows: [far('r1', 5, 9, 'p1')] }); await later(10);
    expect([now(), went().length]).toEqual(['9 of 9', 1]);
  });
  test('of so many of them that main isn’t asked for all: the last ones', async () => {
    await open([turn(1, 'x', ...Array.from({ length: MOST_CUT + 1 }, (_, i) => run(`c${i}`, 'x', 9)))]);
    finder.look('total', 'all'); await settle();
    expect([asks[0]!.search.cut.length, asks[0]!.search.cut[0]]).toEqual([MOST_CUT, 'c1']);
  });
  test('it can’t be had any more: the part is what there is', async () => {
    await open(T());
    finder.look('total', 'all'); await settle();
    await answer({ rows: [far('r1', 5, 9, 'p1')] });
    finder.step(-1); await settle();
    expect([now(), went().at(-1)]).toEqual(['2 of 3', 'r1 |out#1']);
  });
  test('one that comes while it is looked for: all of it is asked for, once', async () => {
    await open([turn(1, 'x')]);
    finder.look('total', 'all'); await settle();
    let whole!: (i: ChatItem) => void;
    api.whole.mockImplementationOnce(() => new Promise((r) => { whole = r; }));
    feed.set({ turns: T() }); await later();
    feed.set({ turns: [...T(), turn(2, 'y')] }); await later();
    whole(run('r1', all.join('\n'))); await settle();
    expect([now(), asks.length]).toEqual(['0 of 9', 0]);
    feed.set({ turns: [...T(), turn(2, 'y'), turn(3, 'z')] }); await later();
    expect(api.whole).toHaveBeenCalledTimes(1);
  });
  test('a page: its beginning is what there is', async () => {
    const page = (text: string, cut: boolean): ChatItem => ({ ...run('w1', ''), what: { t: 'web', url: 'https://example.com', query: null, links: [], out: { text, lines: 9, cut } } } as ChatItem);
    wholes.set('w1', page(all.join('\n'), false));
    await open([turn(1, 'x', page(all.slice(0, 3).join('\n'), true))]);
    finder.look('total', 'all'); await settle(); await answer({ rows: [far('w1', 5, 9, 'p1')] });
    expect([went(), shown[0]!.whole?.id]).toEqual([['w1 |out#8'], 'w1']);
    finder.step(1); await settle();
    expect([went().at(-1), shown[1]!.whole]).toEqual(['w1 |out#0', null]);
  });
});

describe('while the conversation goes on', () => {
  test('what comes is counted, twice in a second at most; the page and the one gone to stay', async () => {
    await open(FIVE);
    finder.look('total', 'all'); await settle();
    const grown = (md: string) => { feed.set({ turns: [...FIVE.slice(0, -1), turn(5, 'Five', said('a5', md))] }); };
    let told = 0;
    finder.subscribe(() => { told++; });
    work.mockClear();
    for (const md of ['a t', 'a total', 'a total total', 'total total total']) { grown(md); await later(50); }
    expect([now(), told]).toEqual(['5 of 5', 0]);
    await later(400);
    expect([now(), told, shown.length, work.mock.calls.length]).toEqual(['5 of 8', 1, 1, 1]);
    // The same turns once more, and then others that say it as many times.
    feed.set({ turns: [...feed.now.turns] }); await later();
    expect(work).toHaveBeenCalledTimes(1);
    grown('total, total, total'); await later();
    expect([told, work.mock.calls.length]).toEqual([1, 2]);
    finder.step(1); await settle();
    expect(went().at(-1)).toBe('a5 /0#0');
    // Something else about it, and nothing it says.
    const was = told;
    feed.set({ fetching: true }); await later();
    expect(told).toBe(was);
  });

  test('older turns the page loads are main’s to tell of; last ones it lets go of are still known', async () => {
    await open(FIVE, { older: true });
    finder.look('total', 'all'); await settle();
    await answer({ rows: [far(null, 1, 1, 'p0')] });
    feed.set({ turns: [turn(0, 'Nought total'), ...FIVE] }); await later();
    expect(now()).toBe('6 of 6');
    feed.set({ turns: [...FIVE.slice(3), turn(6, 'Six total')], apart: [turn(0, 'Nought total')] }); await later();
    expect(now()).toBe('6 of 7');
    expect(asks).toHaveLength(1);
  });

  test('its first turn comes, or it isn’t known yet whether there are any', async () => {
    await open([]);
    finder.look('total', 'all'); await settle();
    feed.set({ turns: FIVE }); await later();
    expect(now()).toBe('0 of 5');
    finder.close();
    await open([], { key: null, state: 'loading' });
    finder.look('total', 'all'); await settle();
    expect(now()).toBe('0 of 0…');
    feed.set({ state: 'none' }); await settle();
    expect(now()).toBe('0 of 0');
  });

  test('looked for before the conversation is there: the page goes to it as it comes; not when it was to stay', async () => {
    for (const go of [true, false]) {
      shown = [];
      await open([], { key: null, state: 'loading' });
      finder.look('total', 'all', go); await settle();
      feed.set({ key: 'k', state: 'ready', turns: FIVE }); await settle();
      expect([now(), went().length]).toEqual(go ? ['5 of 5', 1] : ['0 of 5', 0]);
      finder.close();
    }
  });

  test('another conversation in its place, or other turns: looked for there, and the page stays', async () => {
    place = { turn: 'p3', item: 'a3', part: 'a3/0' };
    await open(FIVE, { older: true });
    finder.look('total', 'all'); await settle();
    feed.set({ key: 'k2', turns: [turn(1, 'New total')], older: false }); await settle();
    expect([now(), shown.length, finder.get().there]).toEqual(['0 of 1', 1, null]);
    feed.set({ turns: [turn(8, 'Others')], older: true }); await settle();
    expect([now(), asks.length, asks[1]!.search]).toEqual(['0 of 0…', 2, expect.not.objectContaining({ place: expect.anything() })]);
    feed.set({ key: null, state: 'none', turns: [], older: false }); await settle();
    expect(now()).toBe('0 of 0');
    // On its way: nothing is known yet.
    feed.set({ state: 'loading' }); await settle();
    feed.set({ key: 'k3', state: 'ready', turns: FIVE }); await settle();
    expect(now()).toBe('0 of 5');
  });

  test('the turns gone back from are still there, and what follows is counted', async () => {
    await open(FIVE);
    finder.look('total', 'all'); await settle();
    feed.set({ turns: [...FIVE.slice(0, 3), ...FIVE.slice(3).map((t): ChatTurn => ({ ...t, left: true })), turn(9, 'Nine total')] }); await later();
    expect(now()).toBe('5 of 6');
  });
});
