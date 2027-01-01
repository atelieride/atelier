import { beforeEach, describe, expect, test } from 'vitest';
import { NOT_LIVE } from '@shared/chat/live';
import type { ChatMark, ChatMarks } from '@shared/chat/marks';
import type { ChatEvent, ChatPage, ChatPatch, ChatTurn, ChatView } from '@shared/chat/types';
import { ChatFeed } from './feed';
import { Prompts } from './marks';

const turn = (n: number, o: Partial<ChatTurn> = {}): ChatTurn => ({ id: `p${n}`, at: n, prompt: { text: `P${n}`, command: null, images: [] }, items: [{ k: 'text', id: `r${n}`, at: n, md: 'Yes.' }], end: { at: n, ms: 1, how: 'done' }, ...o });
const DID = { did: { files: [{ path: '/p/a.ts', added: 1, removed: 0 }], tests: null } };
const turns = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => turn(from + i));
const mark = (n: number, o: Partial<ChatMark> = {}): ChatMark => ({ id: `p${n}`, at: n, words: `P${n}`, ...o });
const marks = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => mark(from + i));
const view = (seq: number, all: ChatTurn[], o: Partial<ChatView> = {}): ChatView => ({ key: 'a', seq, live: NOT_LIVE, pending: [], asks: [], turns: all, older: true, ...o });
const grown = (seq: number, ...patches: ChatPatch[]): ChatEvent => ({ terminalId: 't1', e: 'grown', key: 'a', seq, patches });
const comes = (n: number): ChatPatch => { const { items, ...head } = turn(n); return { begins: true, turn: head, items }; };
const says = (n: number, o: Partial<ChatTurn>): ChatPatch => { const { items: _, ...head } = turn(n, o); return { turn: head, items: [] }; };

/** Main's side: each question waits for its answer. */
class Api {
  asked: { what: string; answer: (a: ChatMarks | null) => void }[] = [];
  opens: ((v: ChatView | null) => void)[] = [];
  pages: ((p: ChatPage | null) => void)[] = [];
  earlier: ChatPage | null = null;
  open = () => new Promise<ChatView | null>((r) => { this.opens.push(r); });
  older = async () => this.earlier; newer = async () => null; close = () => {};
  around = () => new Promise<ChatPage | null>((r) => { this.pages.push(r); });
  marks = (_id: string, key: string, next?: string) => new Promise<ChatMarks | null>((answer) => { this.asked.push({ what: `${key}${next === undefined ? '' : ` ${next}`}`, answer }); });
}
let api: Api, feed: ChatFeed, prompts: Prompts, told: number;
const settle = () => new Promise((r) => setTimeout(r, 0));
const shown = async (v: ChatView | null) => { feed.show(); api.opens.at(-1)!(v); await settle(); };
const answer = async (a: ChatMarks | null) => { api.asked.at(-1)!.answer(a); await settle(); };
const ids = () => prompts.get().marks.map((m) => m.id);
const names = (from: number, to: number) => marks(from, to).map((m) => m.id);
beforeEach(() => {
  api = new Api(); feed = new ChatFeed('t1', api, queueMicrotask, () => {}); prompts = new Prompts('t1', feed, api.marks); told = 0;
  prompts.subscribe(() => { told++; });
});

describe('the prompts of a conversation', () => {
  test('looked at before it is open: asked for once', async () => {
    feed.show(); prompts.look();
    await settle();
    expect(api.asked).toEqual([]);
    api.opens.at(-1)!(view(1, turns(91, 100))); await settle();
    expect(api.asked.map((a) => a.what)).toEqual(['a']);
  });

  test('that is all on the page: those of its turns, and nothing is asked for', async () => {
    await shown(view(1, [turn(1), turn(2, DID)], { older: false }));
    prompts.look(); await settle();
    expect(prompts.get()).toEqual({ marks: [mark(1), mark(2, { changed: true })], whole: true });
    expect(api.asked).toEqual([]);
  });

  test('of which the page has the last turns: main is asked for the others once somebody looks, then for what they changed', async () => {
    await shown(view(1, turns(91, 100)));
    expect([prompts.get().whole, ids(), api.asked]).toEqual([false, names(91, 100), []]);
    prompts.look(); await settle();
    expect(api.asked.map((a) => a.what)).toEqual(['a']);
    await answer({ marks: marks(1, 100), changed: [], next: '1:0' });
    expect([prompts.get().whole, ids()]).toEqual([true, names(1, 100)]);
    expect(api.asked.at(-1)!.what).toBe('a 1:0');
    await answer({ marks: null, changed: ['p90', 'p7'], next: '1:2' });
    expect(prompts.get().marks.filter((m) => m.changed).map((m) => m.id)).toEqual(['p7', 'p90']);
    await answer({ marks: null, changed: ['p3'], next: null });
    expect(prompts.get().marks.filter((m) => m.changed)).toHaveLength(3);
    expect(api.asked.map((a) => a.what)).toEqual(['a', 'a 1:0', 'a 1:2']);
  });

  test('as its last turns go on: one more, what one of them changed; the same list while nothing of it changes', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle(); await answer({ marks: marks(1, 100), changed: [], next: null });
    const was = prompts.get(), before = told;
    feed.heard(grown(2, says(100, { end: null })));
    expect([prompts.get(), told]).toEqual([was, before]);
    expect(prompts.get()).toBe(was);
    feed.heard(grown(3, comes(101)));
    expect([ids(), told]).toEqual([names(1, 101), before + 1]);
    expect(prompts.get().marks[40]).toBe(was.marks[40]);
    feed.heard(grown(4, says(95, DID)));
    expect([prompts.get().marks[94], api.asked.length]).toEqual([mark(95, { changed: true }), 1]);
  });

  test('main’s answer may be older than what the page knows: what it says wins', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle();
    feed.heard(grown(2, says(95, DID))); feed.heard(grown(3, comes(101)));
    await answer({ marks: marks(1, 100), changed: [], next: null });
    expect([ids(), prompts.get().marks[94]]).toEqual([names(1, 101), mark(95, { changed: true })]);
  });

  test('looked at no more, nothing more is asked; looked at again, they are there at once and asked for anew', async () => {
    await shown(view(1, turns(91, 100)));
    const away = prompts.look(); await settle(); await answer({ marks: marks(1, 100), changed: [], next: '1:0' });
    away();
    await answer({ marks: null, changed: ['p9'], next: '1:1' });
    expect(api.asked).toHaveLength(2);
    feed.hide(); feed.show();
    prompts.look();
    expect([prompts.get().whole, ids()]).toEqual([true, names(1, 100)]);
    await settle();
    // Not before the conversation is open again: main would know nothing of it.
    expect(api.asked).toHaveLength(2);
    api.opens.at(-1)!(view(5, [...turns(91, 100), turn(101)])); await settle();
    expect([api.asked.at(-1)!.what, api.asked.length, ids()]).toEqual(['a', 3, names(1, 101)]);
    await answer({ marks: marks(1, 101).map((m) => (m.id === 'p9' ? { ...m, changed: true } : m)), changed: [], next: null });
    expect(prompts.get().marks[8]).toEqual(mark(9, { changed: true }));
  });

  test('back to a prompt before the page: what was said since is out, and main is asked which', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle(); await answer({ marks: marks(1, 100), changed: [], next: null });
    feed.heard(grown(2, ...names(91, 100).map((_, i) => says(91 + i, { left: true })), comes(101))); await settle();
    // Until it says so, those that were there stay.
    expect([ids(), api.asked.length]).toEqual([names(1, 100), 2]);
    await answer({ marks: [...marks(1, 50), mark(101)], changed: [], next: null });
    expect(ids()).toEqual([...names(1, 50), 'p101']);
    feed.heard(grown(3, says(101, DID)));
    expect([prompts.get().marks.at(-1), api.asked.length]).toEqual([mark(101, { changed: true }), 2]);
  });

  test('an answer that doesn’t go with the page isn’t asked for over and over', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle(); await answer({ marks: marks(1, 50), changed: [], next: null });
    expect([prompts.get().whole, api.asked.length]).toEqual([false, 1]);
    feed.heard(grown(2, comes(101))); await settle();
    expect(api.asked).toHaveLength(1);
    // Nor one that never comes.
    await shown({ ...view(3, turns(91, 100)), key: 'b' });
    expect(api.asked.map((a) => a.what)).toEqual(['a', 'b']);
    await answer(null);
    feed.heard({ ...grown(4, comes(101)), key: 'b' } as ChatEvent); await settle();
    expect([api.asked.length, prompts.get().whole, ids()]).toEqual([2, false, names(91, 101)]);
  });

  test('another conversation in the terminal has its own', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle();
    const late = api.asked[0]!;
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, turns(11, 20), { key: 'b' }) }); await settle();
    expect([ids(), prompts.get().whole, api.asked.map((a) => a.what)]).toEqual([names(11, 20), false, ['a', 'b']]);
    await answer({ marks: marks(1, 20), changed: [], next: null });
    late.answer({ marks: marks(1, 100), changed: [], next: null }); await settle();
    expect(ids()).toEqual(names(1, 20));
  });

  test('all of the one after it is on the page: what was asked of the one before leads to no more questions', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle();
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, turns(1, 3), { key: 'b', older: false }) }); await settle();
    await answer({ marks: marks(1, 100), changed: [], next: '1:0' });
    expect([prompts.get(), api.asked.map((a) => a.what)]).toEqual([{ marks: marks(1, 3), whole: true }, ['a']]);
  });

  test('another conversation comes while all of them are awaited: its own are', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle();
    const all = prompts.all(), late = api.asked[0]!;
    feed.heard({ terminalId: 't1', e: 'view', view: view(2, turns(11, 20), { key: 'b' }) }); await settle();
    late.answer(null); await settle();
    await answer({ marks: marks(1, 20), changed: [], next: null });
    expect((await all).map((m) => m.id)).toEqual(names(1, 20));
  });

  test('asked anew meanwhile, what comes of the question before counts no more', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle(); await answer({ marks: marks(1, 100), changed: [], next: '1:0' });
    const late = api.asked.at(-1)!;
    feed.heard(grown(2, ...names(91, 100).map((_, i) => says(91 + i, { left: true })), comes(101))); await settle();
    expect(api.asked.map((a) => a.what)).toEqual(['a', 'a 1:0', 'a']);
    late.answer({ marks: null, changed: ['p7'], next: '1:1' }); await settle();
    expect([prompts.get().marks[6], api.asked.length]).toEqual([mark(7), 3]);
  });

  test('a page from the very first turn, far from the end: they aren’t all there', async () => {
    await shown(view(1, turns(91, 100)));
    const there = feed.reach('p1'); api.pages.at(-1)!({ turns: turns(1, 20), older: false }); await there;
    expect(prompts.get().whole).toBe(false);
    prompts.look(); await settle(); await answer({ marks: marks(1, 100), changed: [], next: null });
    expect([prompts.get().whole, ids()]).toEqual([true, names(1, 100)]);
  });

  test('nobody listens any more: nor does it to the page', () => {
    let on = 0;
    const its = new Prompts('t1', { get: feed.get, ask: async () => null, subscribe: () => { on++; return () => { on--; }; } }, api.marks);
    const off = [its.subscribe(() => {}), its.subscribe(() => {})];
    expect(on).toBe(1);
    off[0]!(); expect(on).toBe(1);
    off[1]!(); expect(on).toBe(0);
  });

  test('what a page far from the end shows of its turns is what their marks say', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle(); await answer({ marks: marks(1, 100), changed: [], next: null });
    const there = feed.reach('p50'); api.pages.at(-1)!({ turns: turns(45, 55).map((t) => (t.id === 'p52' ? { ...t, ...DID } : t)), older: true }); await there;
    expect([ids().length, prompts.get().marks[51]]).toEqual([100, mark(52, { changed: true })]);
    // It stays known once the page is somewhere else.
    feed.last();
    expect(prompts.get().marks[51]).toEqual(mark(52, { changed: true }));
  });

  test('hidden and shown again before it was open: asked for all the same, once it is', async () => {
    feed.show(); prompts.look()(); feed.hide();
    feed.show(); prompts.look();
    api.opens[0]!(view(1, turns(91, 100))); await settle();
    expect(api.asked).toEqual([]);
    api.opens[1]!(view(1, turns(91, 100))); await settle();
    expect(api.asked.map((a) => a.what)).toEqual(['a']);
    await answer({ marks: marks(1, 100), changed: [], next: null });
    expect([prompts.get().whole, ids()]).toEqual([true, names(1, 100)]);
  });

  test('earlier turns come to the page while main looks for them: it isn’t asked again', async () => {
    await shown(view(1, turns(91, 100)));
    prompts.look(); await settle();
    api.earlier = { turns: turns(71, 90), older: true }; feed.older(); await settle();
    expect([ids(), api.asked.length]).toEqual([names(71, 100), 1]);
    await answer({ marks: marks(1, 100), changed: [], next: null });
    expect([prompts.get().whole, ids(), api.asked.length]).toEqual([true, names(1, 100), 1]);
  });

  test('two ask for all of them at once, and somebody begins to look meanwhile: one question, and all have them', async () => {
    await shown(view(1, turns(91, 100)));
    const both = [prompts.all(), prompts.all()]; await settle();
    prompts.look(); await settle();
    expect(api.asked.map((a) => a.what)).toEqual(['a']);
    await answer({ marks: marks(1, 100), changed: [], next: '1:0' });
    for (const all of await Promise.all(both)) expect(all.length).toBe(100);
    // What they changed is asked for, as somebody looks.
    expect(api.asked.map((a) => a.what)).toEqual(['a', 'a 1:0']);
  });

  test('all of them for once, without what they changed: for whoever goes past the first of the page', async () => {
    await shown(view(1, turns(91, 100)));
    const all = prompts.all(); await settle(); await answer({ marks: marks(1, 100), changed: [], next: '1:0' });
    expect((await all).map((m) => m.id)).toEqual(names(1, 100));
    expect((await prompts.all()).length).toBe(100);
    expect(api.asked).toHaveLength(1);
    expect(prompts.get().whole).toBe(true);
    // Those of a conversation that can't be asked about: what the page has.
    await shown({ ...view(2, turns(1, 3)), key: 'b' });
    const none = prompts.all(); await settle(); await answer(null);
    expect((await none).map((m) => m.id)).toEqual(names(1, 3));
  });
});
