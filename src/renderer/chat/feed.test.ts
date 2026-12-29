import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { ChatEvent, ChatPage, ChatPatch, ChatTurn, ChatView } from '@shared/chat/types';
import { ChatFeed, ChatFeeds } from './feed';

const turn = (id: string, ...rows: string[]): ChatTurn => ({ id, at: 1, prompt: { text: id, command: null, images: [] }, items: rows.map((r) => ({ k: 'text', id: r, at: 1, md: r })), end: null });
const view = (seq: number, turns: ChatTurn[], o: Partial<ChatView> = {}): ChatView => ({ key: 'a', seq, turns, older: false, ...o });
const begins = (t: ChatTurn): ChatPatch => { const { items, ...head } = t; return { begins: true, turn: head, items }; };
const grown = (seq: number, patches: ChatPatch[], key = 'a'): ChatEvent => ({ terminalId: 't1', e: 'grown', key, seq, patches });

/** Main's side: each question waits for its answer. */
class Api {
  opens: { from: string | undefined; answer: (v: ChatView | null) => void; fail: () => void }[] = [];
  pages: { key: string; before: string; answer: (p: ChatPage | null) => void }[] = [];
  closed = 0;
  open = (_id: string, from?: string) => new Promise<ChatView | null>((resolve, reject) => { this.opens.push({ from, answer: resolve, fail: () => reject(new Error('x')) }); });
  older = (_id: string, key: string, before: string) => new Promise<ChatPage | null>((answer) => { this.pages.push({ key, before, answer }); });
  close = () => { this.closed++; };
}
let api: Api, feed: ChatFeed, drawn: number;
beforeEach(() => { api = new Api(); feed = new ChatFeed('t1', api); drawn = 0; feed.subscribe(() => { drawn++; }); });
const ids = () => feed.get().turns.map((t) => t.id);
const settle = () => new Promise((r) => setTimeout(r, 0));
const shown = async (v: ChatView | null) => { feed.show(); api.opens.at(-1)!.answer(v); await settle(); };

describe("a conversation in this window", () => {
  test('its turns once they come, then what is added: drawn once for each', async () => {
    expect(feed.get()).toMatchObject({ state: 'loading', turns: [], key: null });
    await shown(view(3, [turn('p1', 'r1')], { older: true }));
    expect(feed.get()).toMatchObject({ state: 'ready', key: 'a', older: true });
    const before = [drawn, feed.get()] as const;
    feed.heard(grown(4, [begins(turn('p2', 'r2'))]));
    expect([ids(), drawn - before[0]]).toEqual([['p1', 'p2'], 1]);
    // What was there is what it was: only what changed is drawn again.
    expect(feed.get().turns[0]).toBe(before[1].turns[0]);
    expect(feed.get()).not.toBe(before[1]);
  });

  test('an event that comes before the view waits for it; one the view already holds is dropped', async () => {
    feed.show();
    feed.heard(grown(5, [begins(turn('p1', 'old'))]));
    feed.heard(grown(6, [begins(turn('p2', 'r2'))]));
    expect(feed.get().state).toBe('loading');
    api.opens[0]!.answer(view(5, [turn('p1', 'r1')])); await settle();
    expect(feed.get().turns).toMatchObject([{ id: 'p1', items: [{ id: 'r1' }] }, { id: 'p2' }]);
    feed.heard(grown(6, [begins(turn('p3'))]));
    expect(ids()).toEqual(['p1', 'p2']);
  });

  test('no conversation, or none that can be read', async () => {
    await shown(null);
    expect(feed.get().state).toBe('none');
    await shown(view(1, [], { unreadable: true }));
    expect(feed.get().state).toBe('unreadable');
    feed.show(); api.opens.at(-1)!.fail(); await settle();
    expect(feed.get().state).toBe('unreadable');
  });

  test('another one takes its place; what comes late about the one before is dropped', async () => {
    await shown(view(1, [turn('p1')]));
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, [turn('q1')], { key: 'b' }) });
    expect([feed.get().key, ids()]).toEqual(['b', ['q1']]);
    feed.heard(grown(3, [begins(turn('p2'))], 'a'));
    expect(ids()).toEqual(['q1']);
  });

  test('no more of it can be read: what was stays, and goes on when it can', async () => {
    await shown(view(1, [turn('p1')]));
    feed.heard({ terminalId: 't1', e: 'unreadable', key: 'a', seq: 2 });
    expect([feed.get().state, ids()]).toEqual(['unreadable', ['p1']]);
    feed.heard({ terminalId: 't1', e: 'view', view: view(3, [turn('p1'), turn('p2')]) });
    expect([feed.get().state, ids()]).toEqual(['ready', ['p1', 'p2']]);
  });
});

describe('older turns', () => {
  test('before the first one, one page at a time, until there are no more', async () => {
    await shown(view(1, [turn('p5')], { older: true }));
    feed.older(); feed.older();
    expect(api.pages.map((p) => [p.key, p.before])).toEqual([['a', 'p5']]);
    expect(feed.get().fetching).toBe(true);
    api.pages[0]!.answer({ turns: [turn('p3'), turn('p4')], older: true }); await settle();
    expect([ids(), feed.get().fetching]).toEqual([['p3', 'p4', 'p5'], false]);
    feed.older();
    expect(api.pages[1]).toMatchObject({ before: 'p3' });
    api.pages[1]!.answer({ turns: [turn('p1')], older: false }); await settle();
    feed.older();
    expect([api.pages.length, ids()]).toEqual([2, ['p1', 'p3', 'p4', 'p5']]);
  });

  test('what grows meanwhile stays at its end', async () => {
    await shown(view(1, [turn('p5')], { older: true }));
    feed.older();
    feed.heard(grown(2, [begins(turn('p6'))]));
    api.pages[0]!.answer({ turns: [turn('p4')], older: false }); await settle();
    expect(ids()).toEqual(['p4', 'p5', 'p6']);
  });

  test('a page of a conversation that has left meanwhile goes nowhere, and the new one can ask for its own', async () => {
    await shown(view(1, [turn('p5')], { older: true }));
    feed.older();
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, [turn('q5')], { key: 'b', older: true }) });
    expect(feed.get().fetching).toBe(false);
    feed.older();
    api.pages[0]!.answer({ turns: [turn('p4')], older: true }); await settle();
    expect([ids(), feed.get().fetching]).toEqual([['q5'], true]);
    api.pages[1]!.answer({ turns: [turn('q4')], older: false }); await settle();
    expect(ids()).toEqual(['q4', 'q5']);
  });

  test("no answer isn't asked for over and over", async () => {
    await shown(view(1, [turn('p5')], { older: true }));
    feed.older(); api.pages[0]!.answer(null); await settle();
    feed.older();
    expect(api.pages).toHaveLength(1);
    // Read again, it can be asked again.
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, [turn('p5')], { older: true }) });
    feed.older();
    expect(api.pages).toHaveLength(2);
    api.pages[1]!.answer({ turns: [], older: true }); await settle();
    feed.older();
    expect(api.pages).toHaveLength(2);
  });

  test('only while it is on screen, and not before it is as it is now', async () => {
    await shown(view(1, [turn('p5')], { older: true }));
    feed.older();
    feed.hide();
    expect(feed.get().fetching).toBe(false);
    feed.older();
    feed.show(); feed.older();
    expect(api.pages).toHaveLength(1);
    api.opens.at(-1)!.answer(view(1, [turn('p5')], { older: true })); await settle();
    feed.older();
    expect(api.pages).toHaveLength(2);
  });
});

describe('out of sight and back', () => {
  test('nothing comes while hidden; back, what was there is drawn at once and then as it is now', async () => {
    await shown(view(1, [turn('p1')]));
    feed.hide();
    expect(api.closed).toBe(1);
    feed.heard(grown(2, [begins(turn('p2'))]));
    expect(ids()).toEqual(['p1']);
    feed.show();
    expect([feed.get().state, ids()]).toEqual(['ready', ['p1']]);
    api.opens.at(-1)!.answer(view(2, [turn('p1'), turn('p2')])); await settle();
    expect(ids()).toEqual(['p1', 'p2']);
  });

  test('back to the middle of it: the turns from the first one it had on', async () => {
    await shown(view(1, [turn('p4'), turn('p5')], { older: true }));
    feed.place = { turn: 'p5', row: 'r5', top: 12 };
    feed.hide(); feed.show();
    expect(api.opens.at(-1)!.from).toBe('p4');
    feed.place = null;
    feed.hide(); feed.show();
    expect(api.opens.at(-1)!.from).toBeUndefined();
  });

  test('what a long reading loaded is let go: what is kept is what coming back needs', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => turn(`p${i + 1}`));
    const kept = () => [ids()[0], ids().length, feed.get().older];
    // At its end: the last ones.
    await shown(view(1, many(200)));
    feed.hide();
    expect(kept()).toEqual(['p161', 40, true]);
    // In the middle of it: from a little before the place on.
    await shown(view(2, many(200)));
    feed.place = { turn: 'p100', row: 'r', top: 0 };
    feed.hide();
    expect(kept()).toEqual(['p90', 111, true]);
    feed.show();
    expect(api.opens.at(-1)!.from).toBe('p90');
    // Near its beginning, or a short one: all of it.
    for (const [n, place] of [[200, 'p4'], [300, 'p4'], [30, null]] as const) {
      feed.place = null;
      await shown(view(3, many(n)));
      feed.place = place && { turn: place, row: 'r', top: 0 };
      const was = feed.get().turns;
      feed.hide();
      expect([feed.get().turns === was, feed.get().older, feed.place?.turn ?? null]).toEqual([true, false, place]);
    }
    // So far from its end that coming back would take long: it goes back to the end.
    feed.place = null;
    await shown(view(4, many(400)));
    feed.place = { turn: 'p90', row: 'r', top: 0 };
    feed.hide();
    expect([...kept(), feed.place]).toEqual(['p361', 40, true, null]);
    // Turns gone back from share a line, named after the last of them.
    await shown(view(5, many(200)));
    feed.place = { turn: 'left:p100', row: 'r', top: 0 };
    feed.hide();
    expect(kept()).toEqual(['p90', 111, true]);
  });

  test('its place is lost when its turn is not in what comes back', async () => {
    await shown(view(1, [turn('p4'), turn('p5')]));
    for (const id of ['p5', 'left:p5']) {
      feed.place = { turn: id, row: 'r5', top: 12 };
      feed.hide(); await shown(view(2, [turn('p5'), turn('p6')]));
      expect(feed.place).not.toBeNull();
    }
    feed.hide(); await shown(view(3, [turn('p6'), turn('p7')]));
    expect(feed.place).toBeNull();
  });

  test('its place is lost with the conversation it was in', async () => {
    await shown(view(1, [turn('p4'), turn('p5')]));
    feed.place = { turn: 'p5', row: 'r5', top: 12 };
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, [turn('p4'), turn('p5')]) });
    expect(feed.place).not.toBeNull();
    feed.heard({ terminalId: 't1', e: 'view', view: view(3, [turn('q1')], { key: 'b' }) });
    expect(feed.place).toBeNull();
    feed.place = { turn: 'q1', row: 'r1', top: 0 };
    feed.hide(); feed.show();
    api.opens.at(-1)!.answer(null); await settle();
    expect(feed.place).toBeNull();
  });

  test('hidden before its answer: that answer is nobody\'s, and the next one counts', async () => {
    feed.show(); feed.hide();
    api.opens[0]!.answer(view(1, [turn('old')])); await settle();
    feed.show(); feed.show();
    api.opens[1]!.fail(); await settle();
    expect(feed.get()).toMatchObject({ state: 'loading', turns: [] });
    api.opens[2]!.answer(view(2, [turn('p1')])); await settle();
    expect(ids()).toEqual(['p1']);
  });

  test('a view that is no different is the same one: nothing is drawn again', async () => {
    await shown(view(1, [turn('p1', 'r1'), turn('p2', 'r2')]));
    const was = feed.get().turns, times = drawn, end = { at: 2, ms: 1, how: 'done' as const };
    feed.hide(); await shown(view(1, [turn('p1', 'r1'), turn('p2', 'r2')]));
    expect([feed.get().turns === was, drawn]).toEqual([true, times]);
    feed.hide(); await shown(view(1, [turn('p1', 'r1'), turn('p2', 'r2', 'r3')]));
    const now = feed.get().turns;
    expect([now[0] === was[0], now[1] === was[1], now[1]!.items[0] === was[1]!.items[0]]).toEqual([true, false, true]);
    // The same rows, but one reads otherwise, or the turn is over, or was left behind.
    const other = { ...turn('p1', 'r1'), items: [{ k: 'text' as const, id: 'r1', at: 1, md: 'More' }] };
    feed.hide(); await shown(view(1, [other, { ...now[1]!, end }]));
    expect(feed.get().turns).toMatchObject([{ items: [{ md: 'More' }] }, { end }]);
    expect(feed.get().turns[1]!.items).toBe(now[1]!.items);
    feed.hide(); await shown(view(1, [{ ...other, left: true }, { ...now[1]!, end }]));
    expect(feed.get().turns[0]!.left).toBe(true);
  });

  test('who listens can leave', () => {
    const cb = vi.fn(), leave = feed.subscribe(cb);
    leave();
    feed.show();
    feed.heard({ terminalId: 't1', e: 'view', view: view(1, []) });
    expect(cb).not.toHaveBeenCalled();
  });
});

test('a window has one for each terminal, and hears of each its own; the last few that left the screen are kept', async () => {
  let tell!: (e: ChatEvent) => void;
  const feeds = new ChatFeeds(api, (cb) => { tell = cb; });
  const one = feeds.of('t1'), two = feeds.of('t2');
  expect(feeds.of('t1')).toBe(one);
  for (const f of [one, two]) f.show();
  api.opens[0]!.answer(view(1, [turn('p1')])); api.opens[1]!.answer(view(1, [turn('q1')], { key: 'b' })); await settle();
  tell(grown(2, [begins(turn('p2'))]));
  tell({ ...grown(2, [begins(turn('q2'))], 'b'), terminalId: 't2' });
  tell({ ...grown(2, [begins(turn('z'))]), terminalId: 'unknown' });
  expect([one, two].map((f) => f.get().turns.map((t) => t.id))).toEqual([['p1', 'p2'], ['q1', 'q2']]);
  two.hide();
  for (let i = 3; i <= 8; i++) feeds.of(`t${i}`);
  // On screen it stays, however many came after it.
  expect([feeds.of('t1') === one, feeds.of('t2') === two]).toEqual([true, true]);
  for (let i = 9; i <= 16; i++) feeds.of(`t${i}`);
  expect([feeds.of('t1') === one, feeds.of('t2') === two]).toEqual([true, false]);
});
