import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AnsweredIn, Ask } from '@shared/chat/asks';
import { NOT_LIVE, reduceLive, type LiveEvent } from '@shared/chat/live';
import type { Pending } from '@shared/chat/pending';
import type { ChatEvent, ChatPage, ChatPatch, ChatTurn, ChatView } from '@shared/chat/types';
import { ChatFeed, ChatFeeds } from './feed';

const turn = (id: string, ...rows: string[]): ChatTurn => ({ id, at: 1, prompt: { text: id, command: null, images: [] }, items: rows.map((r) => ({ k: 'text', id: r, at: 1, md: r })), end: null });
const view = (seq: number, turns: ChatTurn[], o: Partial<ChatView> = {}): ChatView => ({ key: 'a', seq, live: NOT_LIVE, pending: [], asks: [], turns, older: false, ...o });
const begins = (t: ChatTurn): ChatPatch => { const { items, ...head } = t; return { begins: true, turn: head, items }; };
const grown = (seq: number, patches: ChatPatch[], key = 'a'): ChatEvent => ({ terminalId: 't1', e: 'grown', key, seq, patches });

/** Main's side: each question waits for its answer. */
class Api {
  opens: { from: string | undefined; answer: (v: ChatView | null) => void; fail: () => void }[] = [];
  pages: { key: string; before: string; answer: (p: ChatPage | null) => void }[] = [];
  closed = 0;
  open = (_id: string, from?: string) => new Promise<ChatView | null>((resolve, reject) => { this.opens.push({ from, answer: resolve, fail: () => reject(new Error('x')) }); });
  older = (_id: string, key: string, before: string) => new Promise<ChatPage | null>((answer) => { this.pages.push({ key, before, answer }); });
  newer = async () => null;
  around = async () => null;
  close = () => { this.closed++; };
}
let api: Api, feed: ChatFeed, drawn: number, frames: (() => void)[], read: string[];
beforeEach(() => { api = new Api(); frames = []; read = []; feed = new ChatFeed('t1', api, (cb) => { frames.push(cb); }, (md) => { read.push(md); }); drawn = 0; feed.subscribe(() => { drawn++; }); });
/** The window draws. */
const frame = () => { for (const cb of frames.splice(0)) cb(); };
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

  test('what waits to go in: with the view, with the turn it came to be in one drawing, and by itself', async () => {
    const waits = (text: string, is: Pending['is'] = 'going'): Pending => ({ key: text, text, as: 'words', images: [{ path: '/tmp/a.png', name: 'a.png', thumb: null }], is });
    await shown(view(3, [turn('p1', 'r1')], { pending: [waits('Two'), waits('Three', 'step')] }));
    const [two, three] = feed.get().pending;
    expect([two, three]).toEqual([waits('Two'), waits('Three', 'step')]);
    const before = drawn;
    feed.heard({ ...grown(4, [begins(turn('Two', 'r2'))]), pending: [waits('Three', 'step'), waits('Four', 'answer')] } as ChatEvent);
    expect([ids(), feed.get().pending.map((p) => p.text), drawn - before]).toEqual([['p1', 'Two'], ['Three', 'Four'], 1]);
    // One that is as it was is the same: it isn't drawn again.
    expect(feed.get().pending[0]).toBe(three);
    const now = feed.get();
    feed.heard({ terminalId: 't1', e: 'pending', key: 'a', seq: 5, pending: [waits('Three', 'step'), waits('Four', 'answer')] });
    expect(feed.get()).toBe(now);
    // Nothing of it is said: it is as it was.
    feed.heard(grown(6, [begins(turn('p3'))]));
    expect(feed.get().pending).toBe(now.pending);
    feed.heard({ terminalId: 't1', e: 'pending', key: 'b', seq: 7, pending: [] });
    expect(feed.get().pending).toHaveLength(2);
    // One waits for something else now; then the last isn't there any more.
    feed.heard({ terminalId: 't1', e: 'pending', key: 'a', seq: 7, pending: [waits('Three', 'step'), waits('Four', 'stopped')] });
    expect(feed.get().pending.map((p) => p.is)).toEqual(['step', 'stopped']);
    feed.heard({ terminalId: 't1', e: 'pending', key: 'a', seq: 8, pending: [waits('Three', 'step')] });
    expect(feed.get().pending.map((p) => p.text)).toEqual(['Three']);
    // What was told before is drawn before.
    feed.heard({ terminalId: 't1', e: 'live', key: 'a', seq: 9, events: [{ t: 'state', status: 'busy', waiting: null, at: 9 }] });
    feed.heard({ terminalId: 't1', e: 'pending', key: 'a', seq: 10, pending: [waits('Four', 'answer')] });
    expect([feed.get().live.status, feed.get().pending.map((p) => p.text)]).toEqual(['busy', ['Four']]);
    // The terminal's session is gone, and its conversation with it.
    feed.hide();
    await shown(null);
    expect(feed.get().pending).toEqual([]);
  });

  test('what Claude asks: with the view, then as it changes, and where the one that has just gone was answered', async () => {
    const run = (n: number, command = 'npm test', o: Partial<Ask> = {}): Ask => ({ n, at: 1, who: null, by: 'line', k: 'permission', tool: 'Bash', what: { t: 'run', command, out: null, exit: null, tests: null, background: false }, why: null, offers: [], ...o }) as Ask;
    const asks = (seq: number, all: Ask[], was?: { n: number; in: AnsweredIn }, key = 'a'): ChatEvent => ({ terminalId: 't1', e: 'asks', key, seq, asks: all, ...(was ? { was } : {}) });
    expect([feed.get().asks, feed.get().was]).toEqual([[], null]);
    await shown(view(3, [turn('p1', 'r1')], { asks: [run(1), run(2, 'npm run lint', { who: 'Tests' })] }));
    const [one, two] = feed.get().asks;
    expect([one, two]).toEqual([run(1), run(2, 'npm run lint', { who: 'Tests' })]);
    const before = drawn;
    feed.heard(asks(4, [run(2, 'npm run lint', { who: 'Tests' }), run(3)], { n: 1, in: 'phone' }));
    expect([feed.get().asks.map((a) => a.n), feed.get().was, drawn - before]).toEqual([[2, 3], { n: 1, in: 'phone' }, 1]);
    // One that is as it was is the same: its card isn't another.
    expect(feed.get().asks[0]).toBe(two);
    // The same number with something else in it is another.
    feed.heard(asks(5, [run(2, 'rm -rf build', { who: 'Tests' }), run(3)]));
    expect([feed.get().asks[0] === two, feed.get().was]).toEqual([false, null]);
    const now = feed.get();
    feed.heard(asks(6, [run(2, 'rm -rf build', { who: 'Tests' }), run(3)]));
    expect(feed.get()).toBe(now);
    feed.heard(asks(7, [], undefined, 'b'));
    feed.heard(asks(6, []));
    expect(feed.get()).toBe(now);
    // In another order, it is another that is asked first.
    feed.heard(asks(7, [run(3), run(2, 'rm -rf build', { who: 'Tests' })]));
    expect(feed.get().asks).toEqual([now.asks[1], now.asks[0]]);
    // What was told before is drawn before.
    feed.heard({ terminalId: 't1', e: 'live', key: 'a', seq: 8, events: [{ t: 'state', status: 'busy', waiting: null, at: 9 }] });
    feed.heard(asks(9, [run(3)], { n: 2, in: 'terminal' }));
    expect([feed.get().live.status, feed.get().asks.map((a) => a.n), feed.get().was]).toEqual(['busy', [3], { n: 2, in: 'terminal' }]);
    // Read again, nobody tells of one that went.
    feed.heard({ terminalId: 't1', e: 'view', view: view(10, [turn('p1', 'r1')], { asks: [run(3)] }) });
    expect([feed.get().asks.map((a) => a.n), feed.get().was]).toEqual([[3], null]);
    // The terminal's session is gone, and what it asked with it.
    feed.hide();
    await shown(null);
    expect([feed.get().asks, feed.get().was]).toEqual([[], null]);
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

describe('what Claude writes, as it is written', () => {
  type Told = LiveEvent extends infer E ? (E extends unknown ? Omit<E, 'at'> : never) : never;
  let at = 0, start = 0;
  const events = (...all: Told[]): LiveEvent[] => all.map((e) => ({ at: at++, ...e }) as LiveEvent);
  const told = (seq: number, ...all: Told[]): ChatEvent => ({ terminalId: 't1', e: 'live', key: 'a', seq, events: events(...all) });
  const working: Told[] = [{ t: 'now', status: 'busy', waiting: null, mode: 'default' }, { t: 'turn', id: 'T', line: 'p1' }, { t: 'step', n: 1 }];
  const words = (i: number, s: string): Told[] => [{ t: 'block', i, kind: 'text' }, { t: 'text', i, s }];
  const live = (...all: Told[]) => events(...working, ...all).reduce(reduceLive, NOT_LIVE);
  const read = () => feed.get().turns.map((t) => t.items.map((i) => (i.k === 'text' ? `${i.md}${i.open ? '…' : ''}` : i.k)));
  const names = () => feed.get().turns.at(-1)!.items.map((i) => i.id);
  const row = (id: string, md: string): ChatPatch => ({ turn: turn('p1'), items: [{ k: 'text', id, at: start + 1000, md }] });
  beforeEach(() => { at = start = Date.now(); });

  test('a window that comes in the middle has the words so far, then all that comes in a frame at once', async () => {
    await shown(view(3, [turn('p0', 'r0'), turn('p1')], { live: live(...words(0, 'The ')) }));
    expect([read(), feed.get().live.mode]).toEqual([[['r0'], ['The …']], 'default']);
    const was = feed.get().turns[0], before = drawn;
    feed.heard(told(4, { t: 'text', i: 0, s: 'sum' }));
    feed.heard(told(5, { t: 'text', i: 0, s: ' is' }));
    expect([read()[1], drawn, frames.length]).toEqual([['The …'], before, 1]);
    frame();
    expect([read()[1], drawn]).toEqual([['The sum is…'], before + 1]);
    expect(feed.get().turns[0]).toBe(was);
    frame();
    expect(drawn).toBe(before + 1);
    feed.heard(told(6, { t: 'text', i: 0, s: ' 3' })); frame();
    expect(read()[1]).toEqual(['The sum is 3…']);
  });

  test('its row takes its place at once, with what came before it, under the name it was drawn with; for good', async () => {
    await shown(view(3, [turn('p1')], { live: live(...words(0, 'The sum')) }));
    const name = names()[0]!, before = drawn;
    feed.heard(told(4, { t: 'text', i: 0, s: '.' }, { t: 'row', n: 1, i: 0, id: 'u1' }, ...words(1, 'Then')));
    feed.heard(grown(5, [row('u1', 'The sum.')]));
    expect([read(), names()[0], drawn]).toEqual([[['The sum.', 'Then…']], name, before + 1]);
    // The frame that was asked for has nothing more to draw.
    frame();
    expect(drawn).toBe(before + 1);
    // Told again, in the file's own name: it is the same one.
    feed.heard(grown(6, [row('u1', 'The sum.'), row('u2', 'Then?')]));
    expect(read()).toEqual([['The sum.', 'Then?']]);
    const rows = feed.get().turns[0]!.items;
    feed.hide();
    await shown(view(7, [turn('p1', 'u1')].map((t) => ({ ...t, items: [row('u1', 'The sum.').items[0]!, row('u2', 'Then?').items[0]!] })), { live: live() }));
    expect(feed.get().turns[0]!.items).toBe(rows);
    expect(names()[0]).toBe(name);
  });

  test('scrolled back to, a turn that was let go has the names it had', async () => {
    await shown(view(3, [turn('p1')], { live: live(...words(0, 'One')) }));
    const name = names()[0]!;
    feed.heard(told(4, { t: 'row', n: 1, i: 0, id: 'u1' }, { t: 'end' }));
    feed.heard(grown(5, [row('u1', 'One')])); frame();
    feed.heard({ terminalId: 't1', e: 'view', view: view(6, [turn('p2')], { older: true }) });
    feed.older();
    api.pages.at(-1)!.answer({ older: false, turns: [turn('p1', 'u1')] }); await settle();
    frame(); frame();
    expect(feed.get().turns.map((t) => t.items.map((i) => i.id))).toEqual([[name], []]);
    // Another conversation has none of them.
    feed.heard({ terminalId: 't1', e: 'view', view: view(7, [turn('p1', 'u1')], { key: 'b' }) });
    expect(names()).toEqual(['u1']);
  });

  test('heard only after the transcript had it: what was said is there once, and the turn is over', async () => {
    const over = { at: 720, ms: 20, how: 'done' as const }, all: Told[] = [...working, ...words(0, 'Done.'), { t: 'row', n: 1, i: 0, id: 'u2' }, { t: 'end' }];
    const done = turn('p1', 'u2'), read1 = { ...done, items: [{ k: 'text' as const, id: 'u2', at: 700, md: 'Done.' }], end: over };
    // Read first, then heard.
    await shown(view(3, [turn('p1')]));
    feed.heard({ ...grown(4, [{ turn: { ...turn('p1'), end: over }, items: read1.items } as ChatPatch]) });
    const was = feed.get().turns;
    feed.heard(told(5, ...all)); frame();
    expect([read(), names(), feed.get().turns === was]).toEqual([[['Done.']], ['u2'], true]);
    // Heard first, all of it at once.
    feed.heard({ terminalId: 't1', e: 'view', view: view(6, [turn('p1')], { key: 'b' }) });
    feed.heard({ ...told(7, ...all), key: 'b' } as ChatEvent); frame();
    const name = names()[0];
    expect([read(), feed.get().turns[0]!.end]).toEqual([[['Done.']], null]);
    feed.heard(grown(8, [{ turn: { ...turn('p1'), end: over }, items: read1.items } as ChatPatch], 'b'));
    expect([read(), names(), feed.get().turns[0]!.end]).toEqual([[['Done.']], [name], over]);
  });

  test('the last words of an answer stay where they are while the next one begins, until their line is read', async () => {
    await shown(view(3, [turn('p1')], { live: live(...words(0, 'The end.')) }));
    const name = names()[0]!;
    feed.heard(told(4, { t: 'row', n: 1, i: 0, id: 'u1' }, { t: 'end' })); frame();
    feed.heard(told(5, { t: 'turn', id: 'U', line: 'q1' }, { t: 'step', n: 2 }, ...words(0, 'Next'))); frame();
    expect([read(), names()]).toEqual([[['The end.']], [name]]);
    feed.heard(grown(6, [row('u1', 'The end.'), begins(turn('q1'))]));
    expect([read(), feed.get().turns[0]!.items.map((i) => i.id)]).toEqual([[['The end.'], ['Next…']], [name]]);
  });

  describe('with time alone', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 1000 }); at = 1000; });
    afterEach(() => { vi.useRealTimers(); });
    const open = async (v: ChatView) => { feed.show(); api.opens.at(-1)!.answer(v); await vi.advanceTimersByTimeAsync(0); };

    test('words whose prompt isn’t in the transcript show a moment later', async () => {
      await open(view(3, [turn('p0', 'r0')]));
      feed.heard(told(4, ...working, ...words(0, 'The su'))); frame();
      expect(read()).toEqual([['r0']]);
      await vi.advanceTimersByTimeAsync(1200);
      expect(read()).toEqual([['r0', 'The su…']]);
      const { turns } = feed.get();
      feed.heard(told(5, { t: 'mode', mode: 'plan' })); frame();
      expect(feed.get().turns).toBe(turns);
    });

    test('words that never come to the transcript go, and the turn is as it says', async () => {
      const end = { at: 500, ms: 5, how: 'done' as const };
      await open(view(3, [{ ...turn('p1', 'r1'), end }], { live: live(...words(0, 'Lost.'), { t: 'row', n: 1, i: 0, id: 'u1' }, { t: 'end' }) }));
      expect([read(), feed.get().turns[0]!.end]).toEqual([[['r1', 'Lost.']], null]);
      await vi.advanceTimersByTimeAsync(9000);
      expect(read()).toEqual([['r1', 'Lost.']]);
      const before = drawn;
      await vi.advanceTimersByTimeAsync(60_000);
      expect([read(), feed.get().turns[0]!.end, drawn, vi.getTimerCount()]).toEqual([[['r1']], end, before + 1, 0]);
    });

    test('read in time, there is nothing to wait for', async () => {
      await open(view(3, [turn('p1')], { live: live(...words(0, 'The end.'), { t: 'row', n: 1, i: 0, id: 'u1' }) }));
      expect(vi.getTimerCount()).toBe(1);
      feed.heard(grown(4, [row('u1', 'The end.')]));
      expect([read(), vi.getTimerCount()]).toEqual([[['The end.']], 0]);
    });

    test('a clock put back meanwhile: a little later, all the same', async () => {
      await open(view(3, [turn('p0', 'r0')]));
      feed.heard(told(4, ...working, ...words(0, 'The su'))); frame();
      vi.setSystemTime(Date.now() - 50);
      await vi.advanceTimersByTimeAsync(1100);
      expect([read(), vi.getTimerCount()]).toEqual([[['r0', 'The su…']], 0]);
    });

    test('out of sight nothing is', async () => {
      await open(view(3, [turn('p0')], { live: live(...words(0, 'The su')) }));
      expect(vi.getTimerCount()).toBe(1);
      feed.hide();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  test('its state is as main has it, drawn or not', async () => {
    await shown(view(3, [turn('p1')]));
    expect(feed.get().live).toBe(NOT_LIVE);
    const { turns } = feed.get();
    feed.heard(told(4, ...working, { t: 'mode', mode: 'plan' })); frame();
    expect(feed.get()).toMatchObject({ live: { bridge: 'on', status: 'busy', mode: 'plan' } });
    expect(feed.get().turns).toBe(turns);
    feed.heard(told(5, { t: 'gone', why: 'away' })); frame();
    expect(feed.get().live).toEqual(NOT_LIVE);
    // While something is being written too: the turns are what they were.
    feed.heard(told(6, ...working, ...words(0, 'One'))); frame();
    const writing = feed.get().turns;
    feed.heard(told(7, { t: 'mode', mode: 'auto' })); frame();
    expect([feed.get().live.mode, feed.get().turns]).toEqual(['auto', writing]);
    expect(feed.get().turns).toBe(writing);
    // The terminal has another conversation, or none: nothing of this one.
    await shown(null);
    expect(feed.get()).toMatchObject({ state: 'none', turns: [], live: NOT_LIVE });
  });

  test('a prompt that Claude Code took back goes from the conversation', async () => {
    await shown(view(3, [turn('p1', 'r1'), turn('p2')]));
    const [first] = feed.get().turns;
    feed.heard(told(4, ...working, { t: 'end' })); frame();
    expect(ids()).toEqual(['p1', 'p2']);
    feed.heard(told(5, { t: 'undone', line: 'p2' })); frame();
    expect([ids(), feed.get().turns[0] === first]).toEqual([['p1'], true]);
    // A window that comes later has it so.
    await shown(view(6, [turn('p1', 'r1'), turn('p2')], { live: feed.get().live }));
    expect(ids()).toEqual(['p1']);
    feed.heard(grown(7, [{ turn: { ...turn('p2'), left: true }, items: [] }, begins(turn('p3'))]));
    expect(ids()).toEqual(['p1', 'p2', 'p3']);
  });

  test('a view has all that was told before it: what waited to be drawn isn’t added to it', async () => {
    await shown(view(3, [turn('p1')], { live: live(...words(0, 'One')) }));
    feed.heard(told(4, { t: 'text', i: 0, s: ' two' }));
    feed.heard({ terminalId: 't1', e: 'view', view: view(5, [turn('p1')], { live: live(...words(0, 'One two')) }) });
    frame();
    expect(read()).toEqual([['One two…']]);
    feed.heard(told(6, { t: 'text', i: 0, s: ' three' })); frame();
    expect(read()).toEqual([['One two three…']]);
  });

  test('of another conversation, out of sight, or known already: nothing', async () => {
    await shown(view(3, [turn('p1')], { live: live(...words(0, 'One')) }));
    feed.heard({ ...told(4, { t: 'text', i: 0, s: ' z' }), key: 'z' } as ChatEvent);
    feed.heard(told(3, { t: 'text', i: 0, s: ' y' })); frame();
    expect(read()).toEqual([['One…']]);
    feed.heard(told(4, { t: 'text', i: 0, s: ' two' }));
    feed.hide(); frame();
    expect(read()).toEqual([['One…']]);
    feed.show();
    feed.heard(told(9, { t: 'text', i: 0, s: '!' }));
    api.opens.at(-1)!.answer(view(8, [turn('p1')], { live: live(...words(0, 'One two')) })); await settle(); frame();
    expect(read()).toEqual([['One two!…']]);
  });
});

describe('older turns', () => {
  test('before the first one, one page at a time, until there are no more', async () => {
    await shown(view(1, [turn('p5')], { older: true }));
    feed.older(); feed.older();
    expect(api.pages.map((p) => [p.key, p.before])).toEqual([['a', 'p5']]);
    expect(feed.get().fetching).toBe(true);
    api.pages[0]!.answer({ turns: [turn('p3'), turn('p4')], older: true }); await settle();
    frame(); frame();
    expect([ids(), feed.get().fetching]).toEqual([['p3', 'p4', 'p5'], false]);
    feed.heard(grown(2, [begins(turn('p6'))]));
    expect(ids()).toEqual(['p3', 'p4', 'p5', 'p6']);
    feed.older();
    expect(api.pages[1]).toMatchObject({ before: 'p3' });
    api.pages[1]!.answer({ turns: [turn('p1')], older: false }); await settle();
    frame(); frame();
    feed.older();
    expect([api.pages.length, ids()]).toEqual([2, ['p1', 'p3', 'p4', 'p5', 'p6']]);
  });

  test('what grows meanwhile stays at its end', async () => {
    await shown(view(1, [turn('p5')], { older: true }));
    feed.older();
    feed.heard(grown(2, [begins(turn('p6'))]));
    api.pages[0]!.answer({ turns: [turn('p4')], older: false }); await settle();
    frame(); frame();
    expect(ids()).toEqual(['p4', 'p5', 'p6']);
  });

  test('a page of a conversation that has left meanwhile goes nowhere, and the new one can ask for its own', async () => {
    await shown(view(1, [turn('p5')], { older: true }));
    feed.older();
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, [turn('q5')], { key: 'b', older: true }) });
    expect(feed.get().fetching).toBe(false);
    feed.older();
    api.pages[0]!.answer({ turns: [turn('p4')], older: true }); await settle();
    frame(); frame();
    expect([ids(), feed.get().fetching]).toEqual([['q5'], true]);
    api.pages[1]!.answer({ turns: [turn('q4')], older: false }); await settle();
    frame(); frame();
    expect(ids()).toEqual(['q4', 'q5']);
  });

  /** One with an answer of so many words, which begins with its own name. */
  const long = (id: string, words = 2000): ChatTurn => ({ ...turn(id), items: [{ k: 'text', id: `${id}:1`, at: 1, md: `${id} ${'word '.repeat(words)}` }] });
  /** The names of those whose texts were read since the last look. */
  const readNow = () => read.splice(0).map((md) => md.split(' ')[0]);

  test('long ones come a few at a time, the nearest first, each read in one frame and drawn in the next', async () => {
    const page = { turns: [long('p3'), long('p4'), turn('p5'), long('p6'), turn('p7'), turn('p8')], older: false };
    await shown(view(1, [turn('p9')], { older: true }));
    feed.older();
    api.pages[0]!.answer(page); await settle();
    expect([readNow(), ids()]).toEqual([[], ['p9']]);
    frame();
    expect([readNow(), ids()]).toEqual([['p6'], ['p9']]);
    frame();
    expect([readNow(), ids(), feed.get().fetching, feed.get().older]).toEqual([[], ['p6', 'p7', 'p8', 'p9'], true, true]);
    // The others are here already: none is asked for. What is written meanwhile stays at the end.
    feed.older();
    feed.heard(grown(2, [begins(turn('p10'))]));
    expect(api.pages).toHaveLength(1);
    frame(); frame();
    expect([readNow(), ids(), feed.get().fetching, feed.get().older]).toEqual([['p4'], ['p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10'], true, true]);
    // What changes in one that isn't on the page yet has changed when it comes.
    feed.heard(grown(3, [{ turn: { id: 'p3', at: 1, prompt: null, end: null }, items: [{ k: 'text', id: 'p3:2', at: 2, md: 'late' }] }]));
    frame(); frame();
    expect([ids()[0], ids().length, feed.get().fetching, feed.get().older]).toEqual(['p3', 8, false, false]);
    expect([feed.get().turns[0]!.items.map((i) => i.id), frames]).toEqual([['p3:1', 'p3:2'], []]);
  });

  test('off the screen, or in another conversation, those that were on their way are let go', async () => {
    const page = { turns: [long('p3'), long('p4')], older: false };
    for (const leaves of [() => feed.hide(), () => { feed.heard({ terminalId: 't1', e: 'view', view: view(9, [turn('q9')], { key: 'b', older: true }) }); }]) {
      feed = new ChatFeed('t1', api, (cb) => { frames.push(cb); }, (md) => { read.push(md); });
      await shown(view(1, [turn('p9')], { older: true }));
      feed.older();
      api.pages.at(-1)!.answer(page); await settle();
      frame(); frame(); frame();
      const was = ids().filter((id) => id !== 'p9');
      leaves();
      const now = ids();
      frame(); frame();
      expect([was, ids(), feed.get().fetching, feed.get().older]).toEqual([['p4'], now, false, true]);
    }
  });

  test('as it opens, long ones before the last come after them; what was there already stays there', async () => {
    const all = [long('p1', 8000), long('p2', 8000), turn('p3'), long('p4', 8000), long('p5', 4000)];
    await shown(view(1, all));
    expect([ids(), feed.get().state, feed.get().fetching, feed.get().older]).toEqual([['p4', 'p5'], 'ready', true, true]);
    frame(); frame();
    expect([ids(), feed.get().fetching]).toEqual([['p2', 'p3', 'p4', 'p5'], true]);
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, [...all, turn('p6')]) });
    expect([ids(), feed.get().fetching, feed.get().older]).toEqual([['p2', 'p3', 'p4', 'p5', 'p6'], true, true]);
    frame(); frame();
    expect([ids()[0], ids().length, feed.get().fetching, feed.get().older]).toEqual(['p1', 6, false, false]);
    feed.heard({ terminalId: 't1', e: 'view', view: view(3, all) });
    expect([ids(), feed.get().fetching]).toEqual([['p1', 'p2', 'p3', 'p4', 'p5'], false]);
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
  const feeds = new ChatFeeds(api, (cb) => { tell = cb; }, (cb) => cb(), () => {});
  const one = feeds.of('t1'), two = feeds.of('t2');
  expect(feeds.of('t1')).toBe(one);
  for (const f of [one, two]) f.show();
  api.opens[0]!.answer(view(1, [turn('p1')])); api.opens[1]!.answer(view(1, [turn('q1')], { key: 'b' })); await settle();
  tell(grown(2, [begins(turn('p2'))]));
  tell({ ...grown(2, [begins(turn('q2'))], 'b'), terminalId: 't2' });
  tell({ ...grown(2, [begins(turn('z'))]), terminalId: 'unknown' });
  expect([one, two].map((f) => f.get().turns.map((t) => t.id))).toEqual([['p1', 'p2'], ['q1', 'q2']]);
  // Looked at, none begins.
  expect([feeds.now('t2'), feeds.now('unknown'), feeds.now('unknown')]).toEqual([two.get(), null, null]);
  two.hide();
  for (let i = 3; i <= 8; i++) feeds.of(`t${i}`);
  // On screen it stays, however many came after it.
  expect([feeds.of('t1') === one, feeds.of('t2') === two]).toEqual([true, true]);
  for (let i = 9; i <= 16; i++) feeds.of(`t${i}`);
  expect([feeds.of('t1') === one, feeds.of('t2') === two]).toEqual([true, false]);
});
