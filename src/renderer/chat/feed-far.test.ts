import { beforeEach, describe, expect, test } from 'vitest';
import { NOT_LIVE } from '@shared/chat/live';
import type { ChatEvent, ChatItem, ChatPage, ChatPatch, ChatTurn, ChatView } from '@shared/chat/types';
import { ChatFeed, onPage } from './feed';

const said = (id: string, md = id): ChatItem => ({ k: 'text', id, at: 1, md });
const turn = (n: number, ...rows: string[]): ChatTurn => ({ id: `p${n}`, at: n, prompt: { text: `p${n}`, command: null, images: [] }, items: rows.map((r) => said(r)), end: null });
const turns = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => turn(from + i, `r${from + i}`));
const names = (from: number, to: number) => turns(from, to).map((t) => t.id);
const view = (seq: number, all: ChatTurn[], o: Partial<ChatView> = {}): ChatView => ({ key: 'a', seq, live: NOT_LIVE, pending: [], asks: [], turns: all, older: true, ...o });
const begins = (t: ChatTurn): ChatPatch => { const { items, ...head } = t; return { begins: true, turn: head, items }; };
const grown = (seq: number, patches: ChatPatch[], key = 'a'): ChatEvent => ({ terminalId: 't1', e: 'grown', key, seq, patches });

/** Main's side of a conversation: each question about its turns waits for its answer. */
class Api {
  asked: { what: string; answer: (p: ChatPage | null) => void; fail: () => void }[] = [];
  opens: { from: string | undefined; answer: (v: ChatView | null) => void }[] = [];
  private ask = (what: string) => new Promise<ChatPage | null>((resolve, reject) => { this.asked.push({ what, answer: resolve, fail: () => reject(new Error('x')) }); });
  open = (_id: string, from?: string) => new Promise<ChatView | null>((answer) => { this.opens.push({ from, answer }); });
  older = (_id: string, key: string, before: string) => this.ask(`${key}: before ${before}`);
  newer = (_id: string, key: string, after: string) => this.ask(`${key}: after ${after}`);
  around = (_id: string, key: string, at: string, row?: string) => this.ask(`${key}: ${at}${row === undefined ? '' : ` ${row}`}`);
  close = () => {};
}
let api: Api, feed: ChatFeed, drawn: number;
const settle = () => new Promise((r) => setTimeout(r, 0));
const page = () => onPage(feed.get()).map((t) => t.id);
const answer = async (p: ChatPage | null) => { api.asked.at(-1)!.answer(p); await settle(); };
const shown = async (v: ChatView | null) => { feed.show(); api.opens.at(-1)!.answer(v); await settle(); };
/** The last ten turns of a hundred are on the page. */
beforeEach(async () => {
  api = new Api(); feed = new ChatFeed('t1', api, queueMicrotask, () => {}); drawn = 0;
  feed.subscribe(() => { drawn++; });
  await shown(view(1, turns(91, 100)));
});
/** Turn 50 is asked for, and comes with those around it. */
const far = async (from = 40, to = 59) => { const there = feed.reach('p50'); await answer({ turns: turns(from, to), older: from > 1 }); return there; };

describe('a turn is put on the page', () => {
  test('one that is there: nothing is asked for', async () => {
    drawn = 0;
    expect([await feed.reach('p95'), await feed.reach('p95', 'r95')]).toEqual([true, true]);
    expect([api.asked.length, drawn]).toEqual([0, 0]);
  });

  test('one far from the end comes with those around it, in place of the last ones; those are still known', async () => {
    drawn = 0;
    expect(await far()).toBe(true);
    expect(api.asked.map((a) => a.what)).toEqual(['a: p50']);
    expect([page(), drawn]).toEqual([names(40, 59), 1]);
    expect(feed.get()).toMatchObject({ older: true, fetching: false, coming: false });
    expect(feed.get().turns.map((t) => t.id)).toEqual(names(91, 100));
    // Another one from there, and one that is on the page now.
    const other = feed.reach('p10', 'r10'); await answer({ turns: turns(1, 20), older: false });
    expect([await other, api.asked.at(-1)!.what, page(), feed.get().older]).toEqual([true, 'a: p10 r10', names(1, 20), false]);
    expect([await feed.reach('p3'), api.asked.length]).toEqual([true, 2]);
  });

  test('one of the last while the page is far from them: they are there again', async () => {
    await far();
    expect([await feed.reach('p95'), api.asked.length]).toEqual([true, 1]);
    expect([page(), feed.get().apart, feed.get().older]).toEqual([names(91, 100), null, true]);
  });

  test('one of the last that is further from the end than a page opens with: it is there at once, those before it a few at a time', async () => {
    const frames: (() => void)[] = [], long = (from: number, to: number) => turns(from, to).map((t) => ({ ...t, items: [said(t.items[0]!.id, 'x'.repeat(5000))] }));
    feed = new ChatFeed('t1', api, (go) => { frames.push(go); }, () => {});
    await shown(view(1, long(61, 100)));
    // All that a page opens with, and then the others.
    expect(page()).toEqual(names(89, 100));
    while (frames.length > 0) frames.shift()!();
    expect(page()).toEqual(names(61, 100));
    await far();
    expect([await feed.reach('p65'), page(), feed.get().fetching]).toEqual([true, names(65, 100), true]);
    while (frames.length > 0) frames.shift()!();
    expect([page(), feed.get().fetching]).toEqual([names(61, 100), false]);
    // A row of one of them too.
    await far();
    expect([await feed.reach('p70', 'r70'), page()]).toEqual([true, names(70, 100)]);
  });

  test('one just before the last ones: they follow each other', async () => {
    const there = feed.reach('p85'); await answer({ turns: turns(76, 95), older: true });
    expect([await there, page(), feed.get().apart]).toEqual([true, names(76, 100), null]);
    // What was on the page is what it was.
    expect(feed.get().turns.at(-1)!.id).toBe('p100');
    // They all stay there, however many they are.
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, turns(161, 200)) });
    const near = feed.reach('p150'); await answer({ turns: turns(141, 165), older: true });
    expect([await near, page()]).toEqual([true, names(141, 200)]);
  });

  test('a row that a turn too long for a page has on another part of it', async () => {
    const part = (n: number, at: 'middle' | 'last', ...rows: string[]): ChatTurn => ({ ...turn(n, ...rows), id: `u${rows[0]}`, of: `p${n}`, part: at });
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, [part(90, 'last', 'z1', 'z2'), ...turns(91, 92)]) });
    expect([await feed.reach('p90', 'z2'), api.asked.length]).toEqual([true, 0]);
    const there = feed.reach('p90', 'c1'); await answer({ turns: [part(90, 'middle', 'c1', 'c2')], older: true });
    expect([await there, api.asked.at(-1)!.what, page()]).toEqual([true, 'a: p90 c1', ['uc1']]);
    // Its beginning, by its own name alone.
    const first = feed.reach('p90'); await answer({ turns: [turn(89), { ...turn(90, 'a1'), part: 'first' }], older: true });
    expect([await first, page()]).toEqual([true, ['p89', 'p90']]);
  });

  test('none such, an answer that fails, or nobody to ask: false, and the page is what it was', async () => {
    const none = feed.reach('p50'); await answer(null);
    expect([await none, page()]).toEqual([false, names(91, 100)]);
    const broken = feed.reach('p50'); api.asked.at(-1)!.fail();
    expect([await broken, page()]).toEqual([false, names(91, 100)]);
    feed.hide();
    expect([await feed.reach('p50'), api.asked.length]).toEqual([false, 2]);
    feed.show();
    expect([await feed.reach('p50'), api.asked.length]).toEqual([false, 2]);
    await shown(null);
    expect([await feed.reach('p50'), api.asked.length]).toEqual([false, 2]);
  });

  test('only the last one asked for counts; so does going to the end, and another conversation', async () => {
    const one = feed.reach('p50'), two = feed.reach('p20');
    api.asked[1]!.answer({ turns: turns(11, 30), older: true }); api.asked[0]!.answer({ turns: turns(40, 59), older: true }); await settle();
    expect([await one, await two, page()]).toEqual([false, true, names(11, 30)]);
    const three = feed.reach('p50'); feed.last(); await answer({ turns: turns(40, 59), older: true });
    expect([await three, page()]).toEqual([false, names(91, 100)]);
    const four = feed.reach('p50'); expect(await feed.reach('p95')).toBe(true); await answer({ turns: turns(40, 59), older: true });
    expect([await four, page()]).toEqual([false, names(91, 100)]);
    const five = feed.reach('p50'); feed.hide(); await answer({ turns: turns(40, 59), older: true });
    expect([await five, page()]).toEqual([false, names(91, 100)]);
    await shown(view(2, turns(91, 100)));
    const six = feed.reach('p50'); feed.heard({ terminalId: 't1', e: 'view', view: view(3, [turn(1)], { key: 'b', older: false }) }); await answer({ turns: turns(40, 59), older: true });
    expect([await six, page()]).toEqual([false, ['p1']]);
  });

  test('its rows are called what they were drawn as', async () => {
    const at = Date.now(), live = (seq: number, ...events: object[]): ChatEvent => ({ terminalId: 't1', e: 'live', key: 'a', seq, events: events.map((e) => ({ at, ...e })) as never });
    feed.heard(live(2, { t: 'now', status: 'busy', waiting: null, mode: 'default' }, { t: 'turn', id: 'T', line: 'p100' }, { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: 'Done' })); await settle();
    const name = feed.get().turns.at(-1)!.items.at(-1)!.id;
    feed.heard(live(3, { t: 'row', n: 1, i: 0, id: 'u9' }, { t: 'end' }));
    feed.heard(grown(4, [{ turn: { ...turn(100), items: undefined } as never, items: [said('u9', 'Done')] }]));
    expect([name.startsWith('live:'), feed.get().turns.at(-1)!.items.at(-1)!.id]).toEqual([true, name]);
    expect([feed.nameOf('u9'), feed.nameOf('u8')]).toEqual([name, 'u8']);
    expect([await feed.reach('p100', 'u9'), api.asked.length]).toEqual([true, 0]);
    // Far from them later, it still is.
    feed.heard({ terminalId: 't1', e: 'view', view: view(5, turns(191, 200)) });
    const there = feed.reach('p100', 'u9'); await answer({ turns: [turn(99), { ...turn(100), items: [said('u9', 'Done')] }], older: true });
    expect([await there, onPage(feed.get()).at(-1)!.items[0]!.id]).toEqual([true, name]);
  });
});

describe('from there', () => {
  test('earlier turns come before it and later ones after it, each a page at a time, until it meets the last ones', async () => {
    await far();
    feed.older(); feed.newer(); feed.older(); feed.newer();
    expect(api.asked.slice(1).map((a) => a.what)).toEqual(['a: before p40', 'a: after p59']);
    expect(feed.get()).toMatchObject({ fetching: true, coming: true });
    api.asked[1]!.answer({ turns: turns(20, 39), older: true }); await settle();
    expect([page(), feed.get().fetching, feed.get().coming]).toEqual([names(20, 59), false, true]);
    api.asked[2]!.answer({ turns: turns(60, 79), older: true }); await settle();
    expect([page(), feed.get().coming, feed.get().apart === null]).toEqual([names(20, 79), false, false]);
    const was = onPage(feed.get());
    feed.newer(); await answer({ turns: turns(80, 99), older: true });
    expect([page(), feed.get().apart, feed.get().older, feed.get().coming]).toEqual([names(20, 100), null, true, false]);
    // What was on the page is the object it was: none of it is drawn again.
    expect(onPage(feed.get()).slice(0, 60).every((t, i) => t === was[i])).toBe(true);
    // Nothing comes after the last ones.
    feed.newer();
    expect(api.asked).toHaveLength(4);
    // One whose beginning came into it is that much longer.
    feed.older(); await answer({ turns: turns(1, 19), older: false });
    expect([page(), feed.get().older]).toEqual([names(1, 100), false]);
  });

  test('long ones come a few at a time after it too', async () => {
    const waits: (() => void)[] = [], read: string[] = [], frame = () => { for (const cb of waits.splice(0)) cb(); };
    feed = new ChatFeed('t1', api, (cb) => { waits.push(cb); }, (md) => { read.push(md); });
    await shown(view(1, turns(91, 100)));
    await far();
    const long = (n: number): ChatTurn => ({ ...turn(n), items: [said(`r${n}`, 'word '.repeat(2000))] });
    feed.newer();
    await answer({ turns: [turn(60, 'r60'), long(61), long(62), turn(63, 'r63')], older: true });
    frame(); expect([read.length, page().at(-1)]).toEqual([2, 'p59']);
    frame(); expect([page(), feed.get().coming]).toEqual([names(40, 61), true]);
    feed.newer();
    expect(api.asked).toHaveLength(2);
    frame(); expect([read.length, page().at(-1)]).toEqual([3, 'p61']);
    feed.heard(grown(2, [{ turn: { id: 'p63', at: 63, prompt: null, end: null }, items: [said('r63', 'late')] }]));
    frame(); expect([page(), feed.get().coming]).toEqual([names(40, 62), true]);
    frame(); frame();
    expect([page(), feed.get().coming, onPage(feed.get()).at(-1)!.items]).toEqual([names(40, 63), false, [said('r63', 'late')]]);
    // Back at the end, those on their way are let go.
    feed.newer(); await answer({ turns: [long(64), long(65)], older: true });
    feed.last();
    frame(); frame();
    expect([page(), feed.get().coming]).toEqual([names(91, 100), false]);
  });

  test('without any later ones the page stays as it is, and they are not asked for over and over', async () => {
    await far();
    feed.newer(); await answer({ turns: [], older: true });
    feed.newer();
    expect([page(), api.asked.length, feed.get().coming]).toEqual([names(40, 59), 2, false]);
    // Somewhere else they are.
    const there = feed.reach('p10'); await answer({ turns: turns(1, 20), older: false }); await there;
    feed.newer();
    expect(api.asked.at(-1)!.what).toBe('a: after p20');
    api.asked.at(-1)!.fail(); await settle();
    feed.newer();
    expect([api.asked.length, feed.get().coming]).toEqual([4, false]);
  });

  test('what was on its way for a page that is somewhere else now adds nothing to it, and that one asks for its own', async () => {
    await far();
    feed.newer(); feed.older();
    const there = feed.reach('p10'); await answer({ turns: turns(1, 20), older: false }); await there;
    expect(feed.get()).toMatchObject({ fetching: false, coming: false });
    api.asked[1]!.answer({ turns: turns(60, 79), older: true }); api.asked[2]!.answer({ turns: turns(20, 39), older: true }); await settle();
    expect([page(), feed.get().older]).toEqual([names(1, 20), false]);
    feed.newer(); await answer({ turns: turns(21, 40), older: true });
    expect(page()).toEqual(names(1, 40));
  });

  test('later turns that were on their way when the page met the last ones by itself are there already', async () => {
    const there = feed.reach('p101'); await answer({ turns: [turn(100, 'r100'), turn(101)], older: true }); await there;
    feed.newer();
    feed.heard(grown(2, [begins(turn(101, 'r101'))]));
    expect([feed.get().apart, feed.get().coming]).toEqual([null, false]);
    await answer({ turns: [turn(102)], older: true });
    expect(page()).toEqual(names(91, 101));
  });

  test('to the end: the last ones, and nothing of what was on its way', async () => {
    await far();
    feed.older(); feed.newer(); feed.last();
    expect([page(), feed.get()]).toMatchObject([names(91, 100), { apart: null, older: true, fetching: false, coming: false }]);
    for (const a of api.asked.slice(1)) a.answer({ turns: turns(20, 39), older: false });
    await settle();
    expect(page()).toEqual(names(91, 100));
    feed.older();
    expect(api.asked.at(-1)!.what).toBe('a: before p91');
    const { apart: _one, ...was } = feed.get(); drawn = 0; feed.last();
    expect([feed.get(), drawn]).toMatchObject([was, 0]);
    // From its very beginning too: there are some before the last ones.
    const first = feed.reach('p5'); await answer({ turns: turns(1, 20), older: false }); await first;
    feed.last();
    expect([page(), feed.get().older]).toEqual([names(91, 100), true]);
  });

  test('what goes on at the end is known there; what changes in the turns on the page changes there', async () => {
    await far();
    const [first] = onPage(feed.get());
    feed.heard(grown(2, [begins(turn(101, 'r101')), { turn: { ...turn(45), items: undefined } as never, items: [said('r45', 'more')] }]));
    expect([page(), feed.get().turns.at(-1)!.id]).toEqual([names(40, 59), 'p101']);
    expect(onPage(feed.get())[5]!.items).toMatchObject([{ md: 'more' }]);
    expect(onPage(feed.get())[0]).toBe(first);
    const same = feed.get().apart;
    feed.heard(grown(3, [begins(turn(102))]));
    expect(feed.get().apart).toBe(same);
  });

  test('a turn that a page had before this window was told of it: it is one, and the page is at the end', async () => {
    const there = feed.reach('p101'); await answer({ turns: [turn(100, 'r100'), turn(101)], older: true });
    expect([await there, page()]).toEqual([true, ['p100', 'p101']]);
    feed.heard(grown(2, [begins(turn(101, 'r101'))]));
    expect([page(), feed.get().apart]).toEqual([names(91, 101), null]);
  });

  test('all of a page that is told of before it comes: what is before the last ones is what it was', async () => {
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, turns(1, 10), { older: false }) });
    const there = feed.reach('p11');
    feed.heard(grown(3, [begins(turn(11, 'r11'))]));
    await answer({ turns: [turn(10, 'r10'), turn(11, 'r11')], older: true });
    expect([await there, page(), feed.get().older, feed.get().apart]).toEqual([true, names(1, 11), false, null]);
  });

  test('the last ones are no more than a page meanwhile, so that going back to them is quick', async () => {
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, turns(201, 400)) });
    await far();
    expect(feed.get().turns.map((t) => t.id)).toEqual(names(361, 400));
    feed.last();
    expect([page(), feed.get().older]).toEqual([names(361, 400), true]);
  });
});

describe('told anew by itself, with its last turns', () => {
  test('what somebody has scrolled up to stays on the page, and there are as many before it as there were', async () => {
    for (const [seq, from, older] of [[2, 71, true], [4, 1, false]] as const) {
      feed.heard({ terminalId: 't1', e: 'view', view: view(seq, turns(91, 100), { key: `b${from}` }) });
      feed.older(); await answer({ turns: turns(from, 90), older });
      const was = onPage(feed.get());
      feed.heard({ terminalId: 't1', e: 'view', view: view(seq + 1, turns(95, 104), { key: `b${from}` }) });
      expect([page(), feed.get().older, feed.get().fetching]).toEqual([names(from, 104), older, false]);
      expect(onPage(feed.get()).slice(0, 5).every((t, i) => t === was[i])).toBe(true);
    }
  });

  test('of others altogether, or of another conversation: only those', async () => {
    feed.older(); await answer({ turns: turns(71, 90), older: true });
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, turns(141, 150)) });
    expect([page(), feed.get().older]).toEqual([names(141, 150), true]);
    feed.heard({ terminalId: 't1', e: 'view', view: view(3, turns(145, 150), { key: 'b', older: false }) });
    expect([page(), feed.get().older]).toEqual([names(145, 150), false]);
  });
});

describe('out of sight and back, far from the end', () => {
  const place = { turn: 'p50', row: 'r50', top: 12 };

  test('what was around the place is there at once, then as it is now; the end is what is asked for', async () => {
    await far(20, 79);
    feed.place = place;
    feed.hide();
    expect([page(), feed.get().older]).toEqual([names(40, 60), true]);
    feed.show();
    expect([page(), api.opens.at(-1)!.from]).toEqual([names(40, 60), undefined]);
    const was = onPage(feed.get());
    api.opens.at(-1)!.answer(view(5, turns(95, 104))); await settle();
    expect([page(), feed.get().turns.at(-1)!.id, feed.place, api.asked.at(-1)!.what]).toEqual([names(40, 60), 'p104', place, 'a: p50']);
    await answer({ turns: [turn(49, 'r49'), { ...turn(50, 'r50'), left: true }], older: true });
    expect([page(), onPage(feed.get())[10]!.left]).toEqual([names(40, 60), true]);
    expect(onPage(feed.get()).every((t, i) => i === 10 || t === was[i])).toBe(true);
  });

  test('twice in a row: how it is now is what was read last', async () => {
    await far(); feed.place = place; feed.hide();
    await shown(view(2, turns(91, 100)));
    feed.hide(); await shown(view(3, turns(91, 100)));
    const [one, two] = api.asked.slice(-2);
    two!.answer({ turns: [turn(50, 'r50', 'new')], older: true }); one!.answer({ turns: [turn(50, 'r50')], older: true }); await settle();
    expect(onPage(feed.get())[10]!.items.map((i) => i.id)).toEqual(['r50', 'new']);
  });

  test('without a place, or with one that is not on the page: the last ones', async () => {
    for (const p of [null, { ...place, turn: 'p95' }]) for (const from of [40, 1]) {
      await far(from); feed.place = p; feed.hide();
      expect([page(), feed.get().apart, feed.get().older, feed.place]).toEqual([names(91, 100), null, true, null]);
      await shown(view(2, turns(91, 100)));
    }
  });

  test('near its beginning there is nothing before it; what came at the end meanwhile is let go', async () => {
    const there = feed.reach('p5'); await answer({ turns: turns(1, 20), older: false }); await there;
    feed.heard(grown(2, turns(101, 160).map(begins)));
    feed.place = { ...place, turn: 'p5' };
    feed.hide();
    expect([page(), feed.get().older, feed.get().turns.length]).toEqual([names(1, 15), false, 40]);
    await shown(view(3, turns(121, 160)));
    expect([page(), feed.get().older]).toEqual([names(1, 15), false]);
    // However many came: the place is the page's, not the end's.
    feed.heard(grown(4, turns(161, 600).map(begins)));
    feed.hide();
    expect([page(), feed.place?.turn, feed.get().turns.length]).toEqual([names(1, 15), 'p5', 40]);
  });

  test('another conversation there now, or none: nothing of this one', async () => {
    await far(); feed.place = place; feed.hide();
    await shown(view(2, turns(1, 3), { key: 'b', older: false }));
    expect([page(), feed.get().apart, feed.get().older, feed.place]).toEqual([names(1, 3), null, false, null]);
    const there = feed.reach('p0'); await answer({ turns: [turn(-1), turn(0)], older: false }); await there;
    await shown(null);
    expect([page(), feed.get().state]).toEqual([[], 'none']);
  });
});
