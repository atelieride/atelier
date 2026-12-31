// Requests that have no line to be answered on: those of agents, and those no hook told of.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Answer, Ask } from '@shared/chat/asks';
import { agents, by, pass, request, run, setup } from '../../../tests/support/chat-asks';
import { AskingForm, commandRows, recorded } from '../../../tests/support/chat-dialogs';

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

type T = ReturnType<typeof setup>;
/** What is typed there, but for the orders to the bridge. */
const keys = (t: T) => t.screen.keys.filter((k) => k.startsWith('t1 ')).map((k) => k.slice(3));
/** Each as its card has it: what it is, who asks, and how it is answered. */
const cards = (t: T) => t.asks.of('t1').map((a) => `${a.k === 'permission' && a.what.t === 'run' ? a.what.command : a.k} of ${a.who} by ${a.by}`);
const offers = (a: Ask | undefined) => (a?.k === 'permission' ? a.offers : null);

describe('an agent’s request', () => {
  it('is let go at once, told once its dialog is in front, and answered by its digit', async () => {
    const t = setup(), line = await t.agentAsks('make one');
    expect([line.over, line.printed, t.told]).toEqual([true, '', []]);
    await pass(400);
    expect(t.told).toEqual([{ asks: [{
      n: expect.any(Number), at: expect.any(Number), who: 'general-purpose', by: 'screen', k: 'permission', tool: 'Bash', why: 'Run make one', offers: [{ words: 'make one', kept: 'local' }],
      what: { t: 'run', command: 'make one', out: null, exit: null, tests: null, background: false }
    }] }]);
    await pass(60_000);
    const { n } = t.asks.of('t1')[0]!;
    expect(await by(t.answer({ a: 'once' }), 100)).toEqual({ ok: true });
    expect([t.screen.keys, t.answered]).toEqual([['hold', 't1 1', 'free'], ['make one: 1']]);
    expect(t.told.slice(1)).toEqual([{ asks: [], was: { n, in: 'chat' } }]);
    await pass(5000);
    expect([t.told.length, vi.getTimerCount(), t.book.hold('t1')]).toEqual([2, 0, null]);
    // Its call has no row of its own in the conversation.
    expect(t.kept).toEqual([]);
  });

  it('is answered with each option it has: its label tells which digit that is', async () => {
    for (const [a, came] of [[{ a: 'always', offer: { words: 'make one', kept: 'local' } }, 'make one: 2'], [{ a: 'no', words: ' ' }, 'make one: 4'], [{ a: 'no', words: 'use\nnpx' }, 'make one: 4 use npx']] as [Answer, string][]) {
      const t = setup();
      await t.agentAsks('make one');
      await pass(1000);
      expect(await by(t.answer(a), 3000)).toEqual({ ok: true });
      // Nothing is told of what the keys do on their way.
      expect([t.answered, t.told.length, t.told.at(-1)!.was!.in]).toEqual([[came], 2, 'chat']);
    }
    // What isn't one of them is none, and nothing is typed.
    const t = setup();
    await t.agentAsks('make one');
    await pass(1000);
    for (const a of [{ a: 'always', offer: { words: 'make *', kept: 'local' } }, { a: 'decide' }, { a: 'plan', then: 'default' }] as Answer[]) await expect(t.answer(a)).rejects.toThrow('No answer to that request');
    expect([keys(t), t.book.hold('t1')]).toEqual([[], null]);
    // Nor is there anything to be done for one that isn't in front.
    const u = setup();
    await u.agentAsks('make one');
    await u.agentAsks('make two');
    await pass(1000);
    expect([await by(u.answer({ a: 'once' }, 1)), u.screen.keys]).toEqual([{ ok: false, why: 'changed' }, []]);
  });

  it('isn’t answered where the bridge doesn’t hold the checks', async () => {
    const t = setup();
    await t.agentAsks('make one');
    await pass(1000);
    t.screen.refuses = 'dialog';
    expect([await by(t.answer({ a: 'once' }), 500), keys(t)]).toEqual([{ ok: false, why: 'changed' }, []]);
  });

  it('is told with all the others there are, by what its dialog says of how many ask', async () => {
    const t = setup();
    for (const command of ['make one', 'make two', 'make three']) await t.agentAsks(command);
    await pass(1000);
    expect(t.asks.of('t1')).toHaveLength(3);
    // Of one behind it nobody is told when it goes.
    t.terminal.all.splice(1, 1);
    t.screen.typed = Date.now();
    await pass(500);
    expect(t.asks.of('t1')).toHaveLength(2);
    // One that has its line is asked, whatever the terminal says.
    const u = setup();
    await u.agentAsks('make one');
    u.comes(run('make mine'));
    await pass(1000);
    expect(cards(u)).toEqual(['make one of general-purpose by screen', 'make mine of null by line']);
  });

  it('of several the first is the one in front, whoever asks; each of the others comes when it is', async () => {
    const t = setup(), own = await t.claudeAsks('make mine');
    await t.agentAsks('make one');
    await t.agentAsks('make two', { ...agents, agent_id: 'a78' });
    await pass(1000);
    expect(cards(t)).toEqual(['make mine of null by line', 'make one of general-purpose by null', 'make two of general-purpose by null']);
    // Its line goes on being its own, whatever is in front.
    expect(own.over).toBe(false);
    await by(t.answer({ a: 'once' }));
    t.terminal.all.shift();
    expect(t.decision(own)).toEqual({ behavior: 'allow' });
    await pass(1000);
    expect(cards(t)).toEqual(['make one of general-purpose by screen', 'make two of general-purpose by null']);
    await by(t.answer({ a: 'once' }), 200);
    await pass(1000);
    expect(cards(t)).toEqual(['make two of general-purpose by screen']);
    await by(t.answer({ a: 'once' }), 200);
    expect([t.answered, t.told.at(-1)!.asks]).toEqual([['make one: 1', 'make two: 1'], []]);
  });

  it('with an agent’s in front Claude’s own can be answered all the same, on its line', async () => {
    const t = setup();
    await t.agentAsks('make one');
    const own = await t.claudeAsks('make mine');
    await pass(1000);
    expect(cards(t)).toEqual(['make one of general-purpose by screen', 'make mine of null by line']);
    expect(await by(t.answer({ a: 'once' }, 1))).toEqual({ ok: true });
    expect([t.decision(own), keys(t)]).toEqual([{ behavior: 'allow' }, []]);
    // Then the terminal has one fewer, and nothing else is another.
    t.terminal.all.pop();
    await pass(1000);
    expect(cards(t)).toEqual(['make one of general-purpose by screen']);
  });

  it('one before that in front was answered while nobody looked; not where the two came together', async () => {
    const t = setup(false);
    for (const [i, name] of ['one', 'two', 'three', 'four'].entries()) { await t.agentAsks(`make ${name}`, { ...agents, agent_id: name }); if (i !== 1) await pass(600); }
    t.terminal.type('1');
    await pass(5000);
    t.screen.shown = true;
    t.asks.heard('t1');
    await pass(500);
    expect([cards(t), t.asks.of('t1').length]).toEqual([['make two of general-purpose by screen', 'make three of general-purpose by null', 'make four of general-purpose by null'], 3]);
    t.terminal.type('1');
    t.screen.shown = false;
    await pass(5000);
    t.screen.shown = true;
    t.asks.heard('t1');
    await pass(500);
    // They came a moment apart: which of them the terminal had first isn't known, but that it was asked is.
    expect(cards(t)[0]).toBe('make three of general-purpose by screen');
    // Of Claude's own the order is that of the calls, however close: what has a line there goes with it.
    const u = setup(false);
    u.bridge({ bridge: 'old', status: 'idle' });
    u.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    const mine = u.comes(run('make mine'));
    await pass(600);
    await u.agentAsks('make one');
    u.screen.shown = true;
    u.asks.heard('t1');
    await pass(500);
    expect([cards(u), mine.over, mine.printed]).toEqual([['make one of general-purpose by screen'], true, '']);
    // Two it made together, the first of which runs on.
    const v = setup(false), [first, second] = [await v.claudeAsks('make first'), await v.claudeAsks('make second')];
    await pass(600);
    v.terminal.type('1');
    await pass(1000);
    v.screen.shown = true;
    v.asks.heard('t1');
    await pass(500);
    expect([cards(v), first.over, first.printed, second.over]).toEqual([['make second of null by line'], true, '', false]);
  });

  it('one told of long before that in front is there still, when the terminal says that so many ask', async () => {
    const t = setup(), key = t.calls('Bash', { command: 'make mine' });
    t.waits();
    t.comes(run('make one', agents));
    t.screen.rows = commandRows({ command: 'make mine', words: 'Run make mine' }, { of: 2 });
    // The hook of that one had to wait for a busy machine.
    await pass(620);
    const own = t.comes(run('make mine'));
    await pass(1000);
    expect([key, cards(t), own.over]).toEqual(['call1', ['make mine of null by line', 'make one of general-purpose by null'], false]);
    t.screen.rows = commandRows({ command: 'make mine', words: 'Run make mine' });
    t.asks.heard('t1');
    await pass(1000);
    expect(cards(t)).toEqual(['make mine of null by line']);
  });

  it('answered in the terminal it is gone with the next look, though Claude Code says nothing', async () => {
    const t = setup();
    await t.agentAsks('make one');
    await t.agentAsks('make two');
    await pass(5000);
    const [{ n }] = t.asks.of('t1') as [Ask];
    t.told.length = 0;
    t.screen.typed = Date.now();
    t.terminal.type('1');
    await pass(200);
    expect(t.told).toEqual([{ asks: [expect.objectContaining({ by: 'screen' })], was: { n, in: 'terminal' } }]);
    expect(cards(t)).toEqual(['make two of general-purpose by screen']);
    // Or by a phone.
    await pass(200);
    t.book.end('t1', { ask: 'x', page: 'p1' }, true, true, 'phone');
    t.terminal.type('1');
    expect(t.told.at(-1)!.was!.in).toBe('phone');
    // With another there still nothing else says so.
    const u = setup();
    await u.agentAsks('make one');
    await u.agentAsks('make two');
    await pass(5000);
    u.book.end('t1', { ask: 'x', page: 'p1' }, true, true, 'phone');
    u.terminal.type('1');
    await pass(200);
    expect([cards(u), u.told.at(-1)!.was!.in]).toEqual([['make two of general-purpose by screen'], 'phone']);
  });

  it('isn’t over with a call of Claude’s own for the same thing, nor is that answered with it', async () => {
    const t = setup(), key = t.calls('Bash', { command: 'make one' });
    await t.agentAsks('make one');
    await pass(1000);
    t.done(key);
    await pass(500);
    expect(cards(t)).toEqual(['make one of general-purpose by screen']);
    const own = await t.claudeAsks('make mine') as unknown as { key: string };
    await pass(1000);
    // Both are over by the time of the key.
    t.screen.type = (data) => { t.terminal.type(data); t.done(own.key); };
    expect(await by(t.answer({ a: 'once' }), 500)).toEqual({ ok: true });
    expect(t.told.flatMap((x) => x.was?.in ?? [])).toEqual(['terminal', 'chat']);
  });

  it('stays as long as it is asked, though something else is in front, or nothing for a moment', async () => {
    for (const bridge of ['on', 'old'] as const) {
      const t = setup();
      if (bridge === 'old') { t.bridge({ bridge, status: 'idle' }); t.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' }); }
      await t.agentAsks('make one');
      await pass(1000);
      const [{ n }] = t.asks.of('t1') as [Ask], there = t.screen.view, looks = async (view: typeof there, ms: number) => { t.screen.view = view; t.screen.typed = Date.now(); await pass(ms); };
      expect(cards(t)).toEqual(['make one of general-purpose by screen']);
      // One of which nobody was told.
      await looks(async () => { const lines = commandRows({ command: 'make another' }); return { lines, undimmed: lines, cols: 110, bracketedPaste: true }; }, 300);
      expect(cards(t)).toEqual(['make one of general-purpose by screen']);
      await pass(700);
      expect(cards(t)).toEqual([]);
      await looks(there, 1000);
      // Nothing is drawn. Only where a bridge tells that Claude still waits is it known to be a moment.
      if (bridge === 'on') { await looks(async () => ({ lines: ['❯ '], undimmed: ['❯ '], cols: 110, bracketedPaste: true }), 350); await looks(there, 1000); }
      expect([cards(t), t.asks.of('t1')[0]!.n, t.told.some((x) => x.was)]).toEqual([['make one of general-purpose by screen'], n, false]);
      // The person has a menu open over it.
      if (bridge === 'on') { t.bridge({ waiting: 'dialog open' }); await looks(async () => ({ lines: ['Select a model', '❯ 1. One', '  2. Two'], undimmed: ['Select a model', '❯ 1. One', '  2. Two'], cols: 110, bracketedPaste: true }), 5000); expect(cards(t)).toEqual([]); }
    }
  });

  it('isn’t answered when another is in front by then, or a window types', async () => {
    const t = setup();
    await t.agentAsks('make one');
    await t.agentAsks('make two');
    await pass(1000);
    // Somebody answered it a moment ago.
    t.terminal.type('1');
    expect(await by(t.answer({ a: 'once' }), 100)).toEqual({ ok: false, why: 'changed' });
    expect([keys(t), t.answered]).toEqual([[], ['make one: 1']]);
    await pass(1000);
    // What a window typed may not be drawn yet: it waits for that, and looks.
    t.screen.typed = Date.now();
    const mine = t.answer({ a: 'once' });
    expect(await by(mine, 1400)).toBe('waits');
    expect(keys(t)).toEqual([]);
    expect(await by(mine, 300)).toEqual({ ok: true });
    // On and on.
    await t.agentAsks('make three');
    await pass(1000);
    t.screen.typed = Date.now();
    const types = setInterval(() => { t.screen.typed = Date.now(); }, 500), never = t.answer({ a: 'once' });
    expect(await by(never, 5200)).toEqual({ ok: false, why: 'busy' });
    clearInterval(types);
    expect(keys(t)).toEqual(['1']);
  });

  it('isn’t answered this soon after its card is another: that answer is to what was there before', async () => {
    const t = setup();
    await t.agentAsks('make one');
    await pass(400);
    const [{ n }] = t.asks.of('t1') as [Ask], more = t.terminal.rows.bind(t.terminal);
    // What it offers to allow is something else by now.
    t.terminal.rows = () => more().map((r) => r.replace(/don’t ask again for: .*$/, 'don’t ask again for: make *'));
    while (offers(t.asks.of('t1')[0])![0]!.words !== 'make *') await pass(50);
    expect(await by(t.asks.answer('t1', n, { a: 'once' }), 100)).toEqual({ ok: false, why: 'changed' });
    await pass(500);
    // Nor is one ever given to what the card said before.
    await expect(t.asks.answer('t1', n, { a: 'always', offer: { words: 'make one', kept: 'local' } })).rejects.toThrow('No answer to that request');
    expect(await by(t.asks.answer('t1', n, { a: 'always', offer: { words: 'make *', kept: 'local' } }), 100)).toEqual({ ok: true });
    expect(t.answered).toEqual(['make one: 2']);
  });

  it('whose digit does nothing says so, and stays', async () => {
    const t = setup();
    await t.agentAsks('make one');
    await pass(1000);
    t.screen.type = () => {};
    expect(await by(t.answer({ a: 'once' }), 1700)).toEqual({ ok: false, why: 'silent' });
    expect([keys(t), cards(t), t.book.hold('t1')]).toEqual([['1'], ['make one of general-purpose by screen'], null]);
    t.book.release('t1');
    // It was answered in the terminal, later.
    t.terminal.type('1');
    expect(t.told.at(-1)!.was!.in).toBe('terminal');
  });

  it('is typed for by one at a time: the chat, a phone, the voice', async () => {
    const t = setup();
    await t.agentAsks('make one');
    await pass(1000);
    t.book.begin('t1', { ask: 'x', page: 'p1' });
    const mine = t.answer({ a: 'once' });
    expect(await by(mine, 1000)).toBe('waits');
    t.terminal.type('1');
    t.book.end('t1', { ask: 'x', page: 'p1' }, true, true, 'phone');
    expect(await by(mine, 200)).toMatchObject({ ok: false, why: 'gone' });
    expect(keys(t)).toEqual([]);
  });

  it('two answers together: the first counts', async () => {
    const t = setup();
    await t.agentAsks('make one');
    await pass(1000);
    const [one, two] = [t.answer({ a: 'once' }), t.answer({ a: 'no', words: '' })];
    expect([await by(one, 500), await by(two, 500)]).toEqual([{ ok: true }, { ok: false, why: 'gone', in: 'chat' }]);
    expect(t.answered).toEqual(['make one: 1']);
  });

  it('two for the same thing are answered one after the other', async () => {
    const t = setup();
    await t.agentAsks('make one');
    await t.agentAsks('make one', { ...agents, agent_id: 'a78' });
    await pass(1000);
    const [first] = t.asks.of('t1');
    expect(await by(t.answer({ a: 'once' }), 200)).toEqual({ ok: true });
    await pass(1000);
    expect([cards(t), t.asks.of('t1')[0]!.n === first!.n]).toEqual([['make one of general-purpose by screen'], false]);
    expect(await by(t.answer({ a: 'no', words: '' }), 200)).toEqual({ ok: true });
    expect([t.answered, t.asks.of('t1')]).toEqual([['make one: 1', 'make one: 4'], []]);
  });

  it('is known to phones as the wait’s, and Claude goes on whatever the answer is', async () => {
    const t = setup();
    t.session('t1', 's1', { state: 'waiting' });
    await t.agentAsks('make one');
    await pass(1000);
    await by(t.answer({ a: 'no', words: '' }), 500);
    expect([t.book.isAnswered('t1', 'wait of t1'), t.book.goesOn('t1', 'wait of t1'), t.book.last('t1')]).toEqual([true, true, null]);
  });

  it('is of nobody’s concern where no window shows the conversation, and there at once when one does', async () => {
    const t = setup(false);
    await t.agentAsks('make one');
    await pass(60_000);
    expect([t.told, t.looked, vi.getTimerCount()]).toEqual([[], [], 0]);
    t.screen.shown = true;
    t.asks.heard('t1');
    await pass(100);
    expect(cards(t)).toEqual(['make one of general-purpose by screen']);
    t.screen.shown = false;
    await pass(100);
    expect(vi.getTimerCount()).toBe(0);
    // Nor is there anything left when Atelier quits.
    t.screen.shown = true;
    t.asks.heard('t1');
    expect(vi.getTimerCount()).toBe(1);
    t.asks.clear();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a draft in Claude’s box, which has every key', () => {
  const held = async (stash = true) => {
    const t = setup();
    t.terminal.draft = 'fix the';
    if (!stash) t.terminal.aside = 'an older one';
    await t.agentAsks('make one');
    await pass(1000);
    return t;
  };

  it('is put aside for the answer, and back in it once nobody asks', async () => {
    const t = await held();
    await t.agentAsks('make two');
    await pass(1000);
    expect(cards(t)).toEqual(['make one of general-purpose by screen', 'make two of general-purpose by null']);
    expect(await by(t.answer({ a: 'once' }), 1500)).toEqual({ ok: true });
    expect([keys(t), t.answered, t.terminal.draft]).toEqual([['\x13', '1'], ['make one: 1'], '']);
    await pass(1000);
    expect(await by(t.answer({ a: 'once' }), 500)).toEqual({ ok: true });
    // The agent's next one comes right after that: the draft is where it is.
    await t.agentAsks('make three');
    await pass(1000);
    expect(await by(t.answer({ a: 'no', words: 'not now' }), 2000)).toEqual({ ok: true });
    expect([keys(t).filter((k) => k === '\x13').length, t.answered, t.terminal.draft]).toEqual([1, ['make one: 1', 'make two: 1', 'make three: 4 not now'], '']);
    await pass(1000);
    expect([keys(t).at(-1), t.terminal.draft, t.terminal.aside]).toEqual(['\x13', 'fix the', null]);
    const typed = keys(t).length;
    await pass(5000);
    expect([keys(t).length, vi.getTimerCount()]).toEqual([typed, 0]);
  });

  it('that can’t be put aside, or by no key of ours, is answered in the terminal', async () => {
    const t = await held(false);
    expect(cards(t)).toEqual(['make one of general-purpose by null']);
    expect([await by(t.answer({ a: 'once' }), 500), t.screen.keys]).toEqual([{ ok: false, why: 'changed' }, []]);
    // Nothing would tell when it is back.
    const u = setup();
    u.bridge({ bridge: 'old', status: 'idle' });
    u.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    u.terminal.draft = 'fix the';
    await u.agentAsks('make one');
    await pass(1000);
    expect(cards(u)).toEqual(['make one of general-purpose by null']);
    expect([keys(t), keys(u), t.terminal.draft, u.terminal.draft]).toEqual([[], [], 'fix the', 'fix the']);
  });

  it('goes back once nobody types there, and never in the place of something else', async () => {
    const t = await held(), types = () => { t.screen.typed = Date.now(); };
    const mine = t.answer({ a: 'once' });
    await pass(1000);
    expect(keys(t)).toEqual(['\x13']);
    // Somebody types just as the request goes.
    types();
    expect(await by(mine, 600)).toMatchObject({ ok: false, why: 'changed' });
    t.terminal.type('1');
    await pass(800);
    expect([t.answered, keys(t)]).toEqual([['make one: 1'], ['\x13']]);
    await pass(2000);
    expect([keys(t), t.terminal.draft]).toEqual([['\x13', '\x13'], 'fix the']);
    const u = await held();
    expect(await by(u.answer({ a: 'once' }), 1500)).toEqual({ ok: true });
    // Its last key came before that one of ours.
    const v = await held(), other = v.answer({ a: 'once' });
    await pass(1000);
    v.terminal.all.length = 0;
    v.terminal.draft = 'something else';
    v.works();
    await by(other, 3000);
    expect([keys(v).slice(1), v.terminal.draft, v.terminal.aside]).toEqual([[], 'something else', 'fix the']);
  });

  it('is in the way only as long as it is there', async () => {
    const t = setup(), draft = async (text: string, aside: string | null) => { Object.assign(t.terminal, { draft: text, aside }); t.screen.typed = Date.now(); await pass(500); return cards(t); };
    await t.agentAsks('make one');
    await pass(1000);
    expect([cards(t), await draft('fix the', 'an older one'), await draft('', null)]).toEqual([['make one of general-purpose by screen'], ['make one of general-purpose by null'], ['make one of general-purpose by screen']]);
  });

  it('is put back once, however often it is heard that nobody asks; and tried again by itself where it couldn’t be', async () => {
    const t = await held(), holds = () => t.screen.keys.filter((k) => k === 'hold').length;
    await by(t.answer({ a: 'once' }), 1500);
    const before = holds();
    t.screen.slow = 20;
    for (let i = 0; i < 300; i++) { for (let k = 0; k < 3; k++) t.asks.heard('t1'); await pass(5); }
    expect([keys(t), holds() - before, t.terminal.draft]).toEqual([['\x13', '1', '\x13'], 1, 'fix the']);
    const u = await held();
    await by(u.answer({ a: 'once' }), 1500);
    u.screen.refuses = 'dialog';
    await pass(3000);
    expect([keys(u), u.terminal.draft]).toEqual([['\x13', '1'], '']);
    u.screen.refuses = null;
    await pass(1100);
    expect([keys(u), u.terminal.draft, vi.getTimerCount()]).toEqual([['\x13', '1', '\x13'], 'fix the', 0]);
    // Its box is gone with its session; and with the app nobody tries.
    const v = await held();
    await by(v.answer({ a: 'once' }), 1500);
    v.session('t1', null);
    await pass(1500);
    expect([keys(v), vi.getTimerCount()]).toEqual([['\x13', '1'], 0]);
    const w = await held();
    await by(w.answer({ a: 'once' }), 1500);
    w.asks.clear(true);
    await pass(100);
    expect([keys(w), vi.getTimerCount()]).toEqual([['\x13', '1'], 0]);
  });

  it('is back in the box when the chat is turned off, where that is empty', async () => {
    const off = async (meanwhile: (t: T) => unknown) => {
      const t = await held();
      await by(t.answer({ a: 'once' }), 1500);
      await meanwhile(t);
      t.asks.clear();
      await pass(100);
      return [keys(t).slice(2), t.terminal.draft, t.book.hold('t1')];
    };
    // Its bridge goes with it.
    expect(await off((t) => { t.screen.refuses = 'gone'; })).toEqual([['\x13'], 'fix the', null]);
    // Not over something else, nor where somebody types, or is asked: Claude Code has it for the next empty box.
    expect(await off((t) => { t.terminal.draft = 'something else'; })).toEqual([[], 'something else', null]);
    expect(await off((t) => { t.screen.typed = Date.now(); })).toEqual([[], '', null]);
    expect(await off(async (t) => { await t.agentAsks('make two'); await pass(700); })).toEqual([[], '', null]);
  });
});

describe('a request that no hook told of', () => {
  const call = (id: string, command: string) => ({ id, tool: 'Bash', input: { command, description: `Run ${command}` } });

  it('is one of Claude’s calls: found by its dialog, and answered there', async () => {
    const t = setup();
    t.bridge({ mode: 'plan' });
    const key = t.calls('Bash', { command: 'make one' });
    t.screen.calls = [call('call0', 'make another'), call(key, 'make one')];
    t.waits();
    t.screen.view = async () => t.terminal.view();
    t.screen.type = (data) => { t.terminal.type(data); };
    t.terminal.asks({ command: 'make one', words: 'Run make one' });
    // Its line may only be late.
    await pass(650);
    expect(t.told).toEqual([]);
    await pass(1000);
    expect(cards(t)).toEqual(['make one of null by screen']);
    expect(await by(t.answer({ a: 'once' }), 100)).toEqual({ ok: true });
    expect(t.kept).toEqual([['s1', { call: key, a: 'once', from: 'chat', at: expect.any(Number) }, 1]]);
    // It is over with its call too.
    const u = setup();
    u.bridge({ bridge: 'restart', status: null as never });
    u.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    u.screen.calls = [call('c1', 'make one')];
    u.screen.rows = commandRows({ command: 'make one', words: 'Run make one' });
    u.list();
    // Without hooks there is no line to wait for.
    await pass(100);
    expect(cards(u)).toEqual(['make one of null by screen']);
    await pass(500);
    // Not while a phone types there; nor does a phone while this does.
    u.book.hold('t1');
    const mine = u.answer({ a: 'once' }), held: (string | null)[] = [];
    expect([await by(mine, 300), u.screen.keys]).toEqual(['waits', []]);
    u.screen.type = () => { u.screen.rows = []; held.push(u.book.hold('t1')); };
    u.book.release('t1');
    expect(await by(mine, 200)).toEqual({ ok: true });
    expect([u.screen.keys, held, u.told.at(-1)!.was!.in]).toEqual([['t1 1'], [expect.any(String)], 'chat']);
    expect(u.book.hold('t1')).toBeNull();
    // One from here that didn't go in is no answer: the phone's did.
    const v = setup();
    v.bridge({ bridge: 'restart' });
    v.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    v.screen.calls = [call('c1', 'make one')];
    v.screen.rows = commandRows({ command: 'make one', words: 'Run make one' });
    v.list();
    await pass(600);
    v.book.hold('t1');
    expect(await by(v.answer({ a: 'once' }), 6000)).toEqual({ ok: false, why: 'busy' });
    v.book.release('t1');
    v.book.end('t1', { ask: 'x' }, true, true, 'phone');
    v.session('t1', 's1');
    v.list();
    expect([v.kept, v.told.at(-1)!.was!.in]).toEqual([[['s1', { call: 'c1', from: 'phone', at: Date.now() }, 1]], 'phone']);
  });

  it('isn’t answered where another call, or an agent’s request of which nobody was told, may be the one that is drawn', async () => {
    const t = setup(), sandbox = { id: 'c2', tool: 'Bash', input: { command: 'make one', dangerouslyDisableSandbox: true } }, seen = () => { t.screen.typed = Date.now() - 1500; };
    t.bridge({ mode: 'auto', status: 'waiting', waiting: 'permission prompt' });
    t.screen.calls = [call('c1', 'make one')];
    t.screen.rows = commandRows({ command: 'make one', words: 'Run make one' });
    t.list();
    await pass(1700);
    expect(cards(t)).toEqual(['make one of null by screen']);
    t.screen.calls = [...t.screen.calls, sandbox];
    expect([await by(t.answer({ a: 'once' }), 500), keys(t)]).toEqual([{ ok: false, why: 'changed' }, []]);
    seen();
    await pass(5000);
    expect(cards(t)).toEqual(['something of null by null']);
    // In a mode where Claude Code doesn't tell of all.
    const u = setup();
    u.bridge({ mode: 'auto' });
    await u.agentAsks('make one');
    u.terminal.asks({ command: 'make two', words: 'Run make two', who: 'general-purpose' });
    await pass(3000);
    expect(cards(u)).toEqual(['something of general-purpose by null']);
    u.terminal.all.pop();
    await pass(4000);
    expect(cards(u)).toEqual(['make one of general-purpose by screen']);
  });

  it('is a form’s, answered page after page with nothing told on the way', async () => {
    const t = setup(), questions = ['Now?', 'For ever?', 'And ever?'].map((question) => ({ question, header: 'Sure', multiSelect: false, options: [{ label: 'Yes' }, { label: 'No' }] })), form = new AskingForm(questions);
    t.bridge({ bridge: 'restart' });
    t.session('t1', 's1', { state: 'waiting', waitingFor: 'question' });
    t.screen.calls = [{ id: 'c1', tool: 'AskUserQuestion', input: { questions } }];
    t.screen.view = async () => form.view();
    t.screen.type = (data) => { form.type(data); };
    t.list();
    await pass(500);
    expect(cards(t)).toEqual(['question of null by screen']);
    expect(await by(t.answer({ a: 'answers', answers: [['Yes'], ['Not for ever'], ['No']] }), 8000)).toEqual({ ok: true });
    expect([form.sent, t.told.length, t.told.at(-1)]).toEqual([['Yes', 'Not for ever', 'No'], 2, { asks: [], was: { n: t.told[0]!.asks[0]!.n, in: 'chat' } }]);
  });

  it('is a plan’s with the ways its dialog has then', async () => {
    const t = setup(), rows = (...ways: string[]) => {
      const rule = '─'.repeat(110), dashes = '╌'.repeat(110);
      return [rule, ' Ready to code?', '', ' Here is Claude\'s plan:', dashes, ' # A plan', dashes, '', ' Claude has written up a plan and is ready to execute. Would you like to proceed?', '', ...[...ways, 'Tell Claude what to change'].map((w, i) => `${i === 0 ? ' ❯' : '  '} ${i + 1}. ${w}`), '', ' ctrl+g to edit · esc to cancel'];
    };
    t.bridge({ bridge: 'restart' });
    t.session('t1', 's1', { state: 'waiting', waitingFor: 'plan' });
    t.screen.calls = [{ id: 'c1', tool: 'ExitPlanMode', input: { plan: '# A plan' } }];
    t.screen.rows = rows('Yes, and use auto mode', 'Yes, manually approve edits');
    t.list();
    await pass(500);
    const ways = () => t.asks.of('t1').map((a) => a.k === 'plan' && [a.auto, a.then]);
    expect(ways()).toEqual([[true, ['default']]]);
    t.screen.rows = rows('Yes, manually approve edits');
    t.screen.typed = Date.now();
    await pass(500);
    expect(ways()).toEqual([[false, ['default']]]);
  });

  it('is over with its call, though the same is asked again at once', async () => {
    const t = setup();
    t.bridge({ bridge: 'restart' });
    t.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    t.screen.calls = [call('c1', 'make one')];
    t.screen.rows = commandRows({ command: 'make one', words: 'Run make one' });
    t.list();
    await pass(1000);
    const [first] = t.asks.of('t1');
    t.screen.type = () => { t.screen.calls = [call('c2', 'make one')]; };
    expect(await by(t.answer({ a: 'once' }), 200)).toEqual({ ok: true });
    await pass(1000);
    expect([cards(t), t.asks.of('t1')[0]!.n === first!.n, t.screen.keys]).toEqual([['make one of null by screen'], false, ['t1 1']]);
  });

  it('whose line comes after all is that one’s from then on, by a number of its own', async () => {
    const t = setup(), key = t.calls('Bash', { command: 'make one' });
    t.screen.calls = [call(key, 'make one')];
    t.screen.rows = commandRows({ command: 'make one', words: 'Run make one' });
    t.waits();
    await pass(1700);
    expect(cards(t)).toEqual(['make one of null by screen']);
    const [{ n }] = t.asks.of('t1') as [Ask], line = t.comes(run('make one'));
    expect([cards(t), t.asks.of('t1')[0]!.n === n]).toEqual([['make one of null by line'], false]);
    expect(await by(t.asks.answer('t1', n, { a: 'once' }))).toMatchObject({ ok: false, why: 'gone' });
    expect(line.printed).toBe('');
    expect(await by(t.answer({ a: 'once' }))).toEqual({ ok: true });
    expect([t.decision(line), keys(t)]).toEqual([{ behavior: 'allow' }, []]);
  });

  it('found late, or its line later still, leaves those that wait behind it', async () => {
    // Where the terminal has room for no number, those without a line aren't told of: they may be over.
    for (const [mode, of, others] of [['auto', 3, ['make two of general-purpose by null']], ['default', 3, ['make two of general-purpose by null']], ['default', 1, []]] as const) {
      const t = setup(), called = ['make zero', 'make one'].map((command) => call(t.calls('Bash', { command }), command));
      t.bridge({ mode });
      t.screen.calls = called;
      t.waits();
      const one = t.comes(run('make one')), over = () => t.told.flatMap((x) => (x.was ? [x.was.in] : []));
      t.comes(run('make two', agents));
      t.screen.rows = commandRows({ command: 'make zero', words: 'Run make zero' }, { of });
      await pass(3000);
      expect([cards(t), one.over, over()], `${mode}, ${of}`).toEqual([['make zero of null by screen', 'make one of null by line', ...others], false, []]);
      const zero = t.comes(run('make zero'));
      await pass(1000);
      expect([cards(t), one.over, zero.over, over().length], `${mode}, ${of}, its line`).toEqual([['make zero of null by line', 'make one of null by line', ...others], false, false, 1]);
    }
  });

  it('is something when it isn’t known, with who asks as the terminal has it', async () => {
    const t = setup();
    t.waits();
    t.screen.rows = commandRows({ command: 'make one', who: 'reviewer' });
    await pass(1400);
    expect(t.told).toEqual([]);
    await pass(1000);
    expect(t.told).toEqual([{ asks: [{ n: expect.any(Number), at: expect.any(Number), who: 'reviewer', by: null, k: 'something' }] }]);
    expect(await by(t.answer({ a: 'once' }))).toMatchObject({ ok: false, why: 'gone' });
    t.works();
    expect(t.told.at(-1)).toEqual({ asks: [], was: { n: t.told[0]!.asks[0]!.n, in: 'terminal' } });
    // Nor does it draw anything that is known.
    const u = setup();
    u.waits();
    u.screen.rows = ['Do you trust this?'];
    await pass(3000);
    expect(u.asks.of('t1')).toMatchObject([{ k: 'something', who: null }]);
    // Without a bridge it may be over with nobody having said so.
    const v = setup();
    v.bridge({ bridge: 'restart' });
    v.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    v.list();
    await pass(3000);
    expect(v.told).toEqual([]);
  });

  it('is looked for among Claude’s calls once no line is late, but for those that have theirs', async () => {
    const t = setup();
    t.bridge({ bridge: 'old', status: 'idle' });
    t.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    t.screen.calls = [call('c1', 'make one')];
    t.screen.rows = commandRows({ command: 'make one', words: 'Run make one' });
    t.list();
    await pass(600);
    expect(t.told).toEqual([]);
    await pass(1000);
    expect(cards(t)).toEqual(['make one of null by screen']);
    // One whose line has it in other words than the terminal is only told with its line.
    const u = setup(), key = u.calls('Bash', { command: 'make one' });
    u.screen.calls = [call(key, 'cd /tmp; make one')];
    u.waits();
    u.comes(run('make one'));
    u.comes(run('make two', agents));
    u.screen.rows = commandRows({ command: 'cd /tmp; make one', words: 'Run cd /tmp; make one' });
    await pass(1400);
    expect(cards(u)).toEqual(['make one of null by line', 'make two of general-purpose by null']);
  });

  it('is none once Claude goes on, though it was only read then', async () => {
    const t = setup();
    t.bridge({ bridge: 'restart' });
    t.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    t.screen.calls = [call('c1', 'make one')];
    t.screen.rows = commandRows({ command: 'make one', words: 'Run make one' });
    t.screen.reads = () => { t.session('t1', 's1'); t.list(); };
    t.list();
    for (let i = 0; i < 5; i++) { await pass(1000); t.list(); }
    expect(t.told).toEqual([]);
    // Nor does the next one begin with it.
    const u = setup(), rows = commandRows({ command: 'make one', who: 'reviewer' }), there = u.screen.view;
    u.waits();
    u.screen.rows = rows;
    u.screen.view = async () => { u.works(); return { lines: rows, undimmed: rows, cols: 110, bracketedPaste: true }; };
    await pass(5000);
    u.screen.view = there;
    u.waits();
    await pass(1000);
    expect(u.told).toEqual([]);
  });

  it('is nothing when the person has a menu open', async () => {
    const t = setup();
    t.bridge({ status: 'waiting', waiting: 'dialog open' });
    await pass(3000);
    expect([t.told, t.looked, vi.getTimerCount()]).toEqual([[], [], 0]);
  });

  it.each(['fullscreen', 'classic'])('gets no key where its options have no numbers: %s', async (renderer) => {
    for (const heard of [true, false]) {
      const t = setup(), key = t.calls('Bash', { command: 'rm -rf dist' });
      if (heard) t.bridge({ mode: 'plan', status: 'waiting', waiting: 'permission prompt' }); else { t.bridge({ bridge: 'restart' }); t.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' }); }
      t.screen.calls = [call(key, 'rm -rf dist')];
      t.screen.rows = recorded(renderer, 'the request, in plan mode');
      t.list();
      await pass(3000);
      expect(cards(t)).toEqual(['something of null by null']);
      for (const a of [{ a: 'once' }, { a: 'no', words: 'No' }] as const) expect(await by(t.answer(a), 5000)).toMatchObject({ ok: false, why: 'gone' });
      expect(keys(t)).toEqual([]);
    }
  });

  it.each(['fullscreen', 'classic'])('nor does one with a menu of the person’s over it, though it is told already: %s', async (renderer) => {
    const t = setup(), line = t.comes(run('touch asked', agents));
    t.screen.rows = recorded(renderer, 'at work, model over a request');
    t.waits();
    await pass(3000);
    expect([line.printed, cards(t)]).toEqual(['', ['something of null by null']]);
    expect([await by(t.answer({ a: 'once' }), 5000), keys(t)]).toEqual([expect.objectContaining({ ok: false, why: 'gone' }), []]);
    // It has them once the menu is closed.
    t.screen.rows = commandRows({ command: 'touch asked', who: 'general-purpose' });
    await pass(3000);
    expect(cards(t)).toEqual(['touch asked of general-purpose by screen']);
    // Claude's own needs none.
    const u = setup();
    u.calls('Bash', { command: 'touch asked' });
    u.screen.rows = recorded(renderer, 'at work, model over a request');
    u.waits();
    const own = u.comes(run('touch asked'));
    await pass(3000);
    expect([cards(u), await by(u.answer({ a: 'once' }), 100), u.decision(own), keys(u)]).toEqual([['touch asked of null by line'], { ok: true }, { behavior: 'allow' }, []]);
  });

  it('that couldn’t be read keeps one cut by the screen from being another’s', async () => {
    const cut = (command: string, who?: string) => { const all = commandRows({ command, words: `Run ${command}`, ...(who ? { who } : {}) }, {}); return [...all.slice(5, 13), ' ↑ 9 more lines', ...all.slice(13)]; };
    const long = `make ${'one-and-more '.repeat(6)}`.trim(), its = [`${long} of general-purpose by screen`], none = ['something of null by null'];
    const odd: [(t: T) => unknown, string[]][] = [
      [() => {}, its], [(t) => t.comes('{"tool_name":\n'), none],
      // One that never ended, or that nobody waited for.
      [(t) => { const line = t.comes('{'); while (!line.over) line.says('x'.repeat(1_000_000)); }, none], [async (t) => { t.comes(run('make another', agents)); await pass(1000); }, none],
      // For a while; though Claude works on.
      [(t) => { t.comes('{"tool_name":\n'); t.works(); }, none], [async (t) => { t.comes('{"tool_name":\n'); await pass(1100); t.works(); }, its],
      // Nor did Claude Code tell of all it asks for, in some modes; nor where no bridge tells which it is in.
      [(t) => t.bridge({ mode: 'acceptEdits' }), its], [(t) => t.bridge({ mode: 'plan' }), none], [(t) => t.bridge({ mode: 'auto' }), none],
      [(t) => { t.bridge({ bridge: 'old', status: 'idle' }); t.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' }); }, none],
      // A plan was asked for a moment ago, and isn't any more.
      [async (t) => { t.waits(); t.comes(request('ExitPlanMode', { plan: '# A plan' })); t.works(); await pass(1000); }, none]
    ];
    for (const [missed, came] of odd) {
      const t = setup();
      await missed(t);
      t.comes(run(long, agents));
      await pass(5);
      if (t.asks.of('t1').length === 0) t.bridge({ status: 'waiting', waiting: 'permission prompt' });
      t.screen.rows = cut(long, 'general-purpose');
      await pass(3000);
      expect(cards(t)).toEqual(came);
    }
  });

  it('is over where no bridge tells once two looks find nobody asking', async () => {
    const t = setup();
    t.bridge({ bridge: 'old', status: 'idle' });
    t.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    await t.agentAsks('make one');
    await pass(1000);
    expect(cards(t)).toEqual(['make one of general-purpose by screen']);
    t.terminal.all.length = 0;
    t.screen.typed = Date.now();
    await pass(150);
    expect(cards(t)).toEqual(['make one of general-purpose by screen']);
    await pass(300);
    expect([cards(t), t.told.at(-1)!.was!.in]).toEqual([[], 'terminal']);
  });
});

it('a request of another session, or one that isn’t waited for within a second, is no one’s', async () => {
  const t = setup();
  t.comes(run('make one', { ...agents, session_id: 's2' }));
  t.waits();
  t.screen.rows = commandRows({ command: 'make one', words: 'Run make one', who: 'general-purpose' });
  await pass(3000);
  expect(t.asks.of('t1')).toMatchObject([{ k: 'something', who: 'general-purpose' }]);
  const u = setup();
  u.comes(run('make one', agents));
  await pass(1100);
  u.waits();
  await pass(100);
  expect(u.asks.of('t1')).toEqual([]);
  expect(request('Bash', {})).toContain('s1');
});
