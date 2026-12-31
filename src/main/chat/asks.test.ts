import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Answer, Ask } from '@shared/chat/asks';
import { agents, by, Line, pass, QUESTION, request, run, SEED, setup } from '../../../tests/support/chat-asks';

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });
const ALLOW = { behavior: 'allow' };

describe('a request of Claude’s', () => {
  it('is there with all of it once Claude Code says that it waits, and its answer goes back on its line', async () => {
    const t = setup();
    t.waits();
    const line = t.comes(run('npm run seed', SEED));
    expect(t.told).toEqual([{ asks: [{
      n: expect.any(Number), at: 1_000_000, who: null, by: 'line', k: 'permission', tool: 'Bash', why: 'Run npm run seed', offers: [{ words: 'npm run *', kept: 'local' }],
      what: { t: 'run', command: 'npm run seed', out: null, exit: null, tests: null, background: false }
    }] }]);
    const { n } = t.asks.of('t1')[0]!;
    await pass(60_000);
    expect([line.printed, line.over]).toEqual(['', false]);
    expect(await by(t.answer({ a: 'always', offer: { words: 'npm run *', kept: 'local' } }))).toEqual({ ok: true });
    expect(t.decision(line)).toEqual({ ...ALLOW, updatedPermissions: SEED.permission_suggestions });
    expect([line.printed.endsWith('}\n'), line.over]).toEqual([true, true]);
    expect(t.told.slice(1)).toEqual([{ asks: [], was: { n, in: 'chat' } }]);
    t.works();
    await pass(5000);
    expect(t.told).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is whole at the break after it, or at its line’s end, however it comes', async () => {
    const t = setup(), text = run('npm run seed');
    t.waits();
    // Windows: its line has no end before its answer.
    const one = t.comes(text.slice(0, 5));
    one.says(text.slice(5, 40));
    expect(t.open()).toEqual([]);
    one.says(text.slice(40));
    expect(t.open()).toEqual(['npm run seed']);
    await by(t.answer({ a: 'once' }));
    await pass(1000);
    // macOS: it ends, with a break or without.
    const two = t.comes('');
    two.says(text.trimEnd());
    expect(t.open()).toEqual([]);
    two.ends();
    expect(t.open()).toEqual(['npm run seed']);
    // What comes after it is nothing of it, however much.
    two.says(run('rm -rf /')).says('x'.repeat(4_000_000));
    expect([t.open(), two.over]).toEqual([['npm run seed'], false]);
    await by(t.answer({ a: 'no', words: '' }));
    expect([t.decision(one), t.decision(two)]).toEqual([ALLOW, { behavior: 'deny', interrupt: true }]);
    // All of it may come with its first line, on either.
    await pass(1000);
    t.comes(text, 't1', false);
    expect(t.open()).toEqual(['npm run seed']);
  });

  it('as much as a model writes is all there; one that never ends is let go', async () => {
    const t = setup(false), content = 'x'.repeat(99).concat('\n').repeat(18_000), text = request('Write', { file_path: '/Users/me/shop/big.txt', content });
    t.waits();
    const line = t.comes('');
    for (let i = 0; i < text.length; i += 65_536) line.says(text.slice(i, i + 65_536));
    const [a] = t.asks.of('t1') as [Extract<Ask, { k: 'permission' }>];
    expect(a.what.t === 'edit' && [a.what.cut, a.what.hunks[0]!.lines.length]).toEqual([false, 18_000]);
    await by(t.answer({ a: 'once' }));
    const endless = t.comes('{');
    for (let i = 0; i < 40 && !endless.over; i++) endless.says('x'.repeat(65_536));
    expect([endless.over, endless.printed]).toEqual([true, '']);
    // Nor is one that says nothing waited for.
    const silent = t.comes('');
    await pass(9_999);
    expect(silent.over).toBe(false);
    await pass(1);
    expect([silent.over, silent.printed, t.open()]).toEqual([true, '', []]);
    // Nor are more than anybody would answer.
    const lines = Array.from({ length: 51 }, (_, i) => t.comes(run(`${i}`)));
    expect([t.open().length, lines.filter((l) => l.over)]).toEqual([50, [lines[50]]]);
    // Those that say nothing yet count as well.
    const u = setup(false), quiet = Array.from({ length: 51 }, () => u.comes(''));
    expect(quiet.filter((l) => l.over)).toEqual([quiet[50]]);
  });

  it('is asked in the terminal alone when it isn’t understood, is of another session, or is a sub-agent’s', async () => {
    const t = setup(false);
    t.waits();
    const lines = ['', '\n', '{"tool_name":\n', 'null\n', run('x', { session_id: 's2' }), run('x', agents), request('ExitPlanMode', {}), request('AskUserQuestion', { questions: 'x' })].map((text) => t.comes(text).ends());
    lines.push(t.comes(run('x'), 't9'));
    await pass(2000);
    expect(lines.map((l) => [l.over, l.printed])).toEqual(lines.map(() => [true, '']));
    expect([t.told, vi.getTimerCount()]).toEqual([[], 0]);
  });

  it('is let go when Claude Code doesn’t say within a second that it waits', async () => {
    const t = setup(), late = t.comes(run('one')), never = t.comes(run('two'));
    await pass(999);
    expect([t.told, late.over]).toEqual([[], false]);
    t.waits();
    expect(t.open()).toEqual(['one', 'two']);
    await pass(5000);
    expect([late.over, never.over]).toEqual([false, false]);
    t.works();
    await pass(300);
    const unsaid = t.comes(run('three'));
    await pass(1000);
    expect([unsaid.over, unsaid.printed, t.open()]).toEqual([true, '', []]);
  });

  it('is of the session it came from, or of none', async () => {
    const t = setup(), one = t.comes(run('one'));
    t.session('t1', 's2');
    t.waits();
    t.list();
    await pass(0);
    expect([t.told, one.over, one.printed]).toEqual([[], true, '']);
    // Its line may take its time to close.
    const u = setup(), two = u.comes(run('two'));
    two.destroy = () => { two.over = true; };
    await pass(1000);
    u.waits();
    expect([two.over, u.told]).toEqual([true, []]);
    // Or close before anybody waits.
    const v = setup();
    v.comes(run('three')).destroy();
    await pass(100);
    v.waits();
    expect(v.told).toEqual([]);
  });

  it('without a bridge that tells, the hooks say that it waits, and that it doesn’t any more', async () => {
    const t = setup();
    t.bridge({ bridge: 'old', status: 'idle' });
    const line = t.comes(run('one'));
    expect(t.open()).toEqual([]);
    t.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    t.list();
    expect(t.open()).toEqual(['one']);
    await pass(5000);
    t.list();
    expect(t.open()).toEqual(['one']);
    t.session('t1', 's1');
    t.list();
    expect([t.open(), line.over, line.printed, t.told.at(-1)!.was?.in]).toEqual([[], true, '', 'terminal']);
    // What a session was at when it fell asleep is asked by nobody.
    t.session('t1', 's1', { state: 'waiting', waitingFor: 'permission' });
    Object.assign(t.terminals.get('t1')!, { asleep: { since: 1 } });
    t.list();
    const two = t.comes(run('two'));
    await pass(1000);
    expect([t.open(), two.over]).toEqual([[], true]);
  });
});

describe('a request that is over elsewhere', () => {
  const opened = async (...commands: string[]) => {
    const t = setup(), keys = commands.map((command) => t.calls('Bash', { command }));
    t.waits();
    const lines = commands.map((c) => t.comes(run(c)));
    await pass(1000);
    t.told.length = 0;
    return { ...t, keys, lines, ns: t.asks.of('t1').map((a) => a.n) };
  };

  it('is gone once Claude goes on, and nothing is said on its line', async () => {
    const t = await opened('one'), [line] = t.lines;
    t.works();
    expect(t.told).toEqual([{ asks: [], was: { n: t.ns[0], in: 'terminal' } }]);
    expect([line!.over, line!.printed]).toEqual([true, '']);
    expect(await t.asks.answer('t1', t.ns[0]!, { a: 'once' })).toEqual({ ok: false, why: 'gone', in: 'terminal' });
    expect(line!.printed).toBe('');
  });

  it('each of several goes with its own call, and the others stay in their order', async () => {
    const t = await opened('one', 'two', 'three');
    expect(t.open()).toEqual(['one', 'two', 'three']);
    t.done(t.keys[1]!);
    expect([t.open(), t.told]).toEqual([['one', 'three'], [{ asks: [expect.objectContaining({ n: t.ns[0] }), expect.objectContaining({ n: t.ns[2] })], was: { n: t.ns[1], in: 'terminal' } }]]);
    expect(t.lines.map((l) => l.over)).toEqual([false, true, false]);
    // Its answers go by their numbers, whatever their place is.
    expect(await by(t.asks.answer('t1', t.ns[2]!, { a: 'once' }))).toEqual({ ok: true });
    expect(t.lines.map((l) => l.printed !== '')).toEqual([false, false, true]);
    expect(t.open()).toEqual(['one']);
    t.bridge({ status: 'idle' });
    expect(t.told.at(-1)).toEqual({ asks: [], was: { n: t.ns[0], in: 'terminal' } });
  });

  it('of calls made together the lines come in any order: they are asked in the order of the calls', async () => {
    const t = setup();
    for (const command of ['one', 'two', 'three']) t.calls('Bash', { command });
    t.waits();
    for (const command of ['three', 'one', 'two']) { t.comes(run(command)); await pass(20); }
    expect(t.open()).toEqual(['one', 'two', 'three']);
    // One asked much later is behind, whichever call it is of: that one took longer to be looked at.
    const u = setup();
    for (const command of ['one', 'two']) u.calls('Bash', { command });
    u.waits();
    u.comes(run('two'));
    await pass(600);
    u.comes(run('one'));
    // Nor is there an order where it isn't known which call it is.
    u.comes(run('none of them'));
    expect(u.open()).toEqual(['two', 'one', 'none of them']);
  });

  it('is about the call that has no result yet, by what that was given; else the only one with its tool', async () => {
    const t = setup(), had = t.calls('Bash', { command: 'one' });
    t.done(had);
    const [read, one] = [t.calls('Read', { file_path: '/Users/me/shop/a.ts' }), t.calls('Bash', { command: 'one' })];
    t.waits();
    t.comes(run('one'));
    await pass(1000);
    t.done(read);
    expect(t.open()).toEqual(['one']);
    t.done(one);
    expect(t.open()).toEqual([]);
    // A hook of the person's changed what it was given.
    const [other, two] = [t.calls('Read', { file_path: '/Users/me/shop/b.ts' }), t.calls('Bash', { command: 'two' })];
    t.comes(run('nice two'));
    await pass(1000);
    t.done(other);
    expect(t.open()).toEqual(['nice two']);
    t.done(two);
    expect(t.open()).toEqual([]);
    // Where that may be one of several, nothing that comes of one of them tells of it.
    const [three] = [t.calls('Bash', { command: 'three' }), t.calls('Bash', { command: 'four' })];
    t.comes(run('nice four'));
    await pass(1000);
    t.done(three);
    expect(t.open()).toEqual(['nice four']);
    t.works();
    await pass(300);
    expect(t.open()).toEqual([]);
  });

  it('two alike are two: the first one’s call is the first', async () => {
    const t = await opened('same', 'same');
    t.done(t.keys[0]!);
    expect(t.asks.of('t1').map((a) => a.n)).toEqual([t.ns[1]]);
    t.done(t.keys[1]!);
    expect(t.open()).toEqual([]);
  });

  it('one just come isn’t gone with the news of the one before it', async () => {
    const t = await opened('one'), next = t.comes(run('two'));
    // Claude Code went on, and asked again, on a line that is a moment slower.
    t.works();
    expect([t.open(), t.lines[0]!.over, next.over]).toEqual([['two'], true, false]);
    await pass(100);
    t.waits();
    await pass(5000);
    expect([t.open(), next.over]).toEqual([['two'], false]);
    // With none after it that news was its own.
    const last = t.comes(run('three'));
    t.works();
    await pass(200);
    expect([t.open(), last.over, last.printed]).toEqual([[], true, '']);
  });

  it('says that the phone answered it, or the voice', async () => {
    const t = await opened('one', 'two', 'three');
    t.book.end('t1', { ask: 'x', page: 'p1' }, true, true, 'phone');
    t.done(t.keys[0]!);
    // That answer was to the one before.
    t.done(t.keys[1]!);
    await pass(10);
    t.book.end('t1', { ask: 'x', page: 'p2' }, true, true, 'voice');
    t.works();
    expect(t.told.map((x) => x.was!.in)).toEqual(['phone', 'terminal', 'voice']);
    // Nor is one given before it was asked.
    const u = setup();
    u.book.end('t1', { ask: 'x' }, true, true, 'phone');
    await pass(1000);
    u.waits();
    u.comes(run('four'));
    await pass(1000);
    u.works();
    expect(u.told.at(-1)!.was!.in).toBe('terminal');
  });

  it('is known for as long as somebody may still answer it', async () => {
    const t = await opened(...Array.from({ length: 50 }, (_, i) => `${i}`));
    t.works();
    for (let i = 0; i < 3; i++) {
      t.waits();
      for (let k = 0; k < 50; k++) t.comes(run(`${k}`));
      await pass(1000);
      t.works();
    }
    const where = async (n: number) => (await t.asks.answer('t1', n, { a: 'once' }) as { in: string }).in;
    expect(await where(t.ns[0]!)).toBe('terminal');
    t.waits();
    t.comes(run('one more'));
    await pass(1000);
    t.works();
    expect([await where(t.ns[0]!), await where(t.ns[1]!)]).toEqual(['over', 'terminal']);
  });

  it('is nobody’s answer when Claude is stopped from the chat, or its session goes', async () => {
    const t = await opened('one'), over = t.asks.stopping('t1');
    t.bridge({ status: 'idle' });
    over();
    expect(t.told.at(-1)).toEqual({ asks: [], was: { n: t.ns[0], in: 'over' } });
    // Stopped a while ago: whatever comes now has nothing to do with it.
    t.waits();
    t.comes(run('one more'));
    await pass(1000);
    t.works();
    expect(t.told.at(-1)!.was!.in).toBe('terminal');
    for (const goes of [() => t.session('t1', 's2'), () => t.session('t1', null), () => t.terminals.delete('t1')]) {
      t.session('t1', 's1');
      t.list();
      t.waits();
      const line = t.comes(run('two'));
      goes();
      t.list();
      expect([t.told.at(-1)!.was!.in, t.asks.of('t1'), line.over, line.printed]).toEqual(['over', [], true, '']);
    }
  });

  it('is gone with its line', async () => {
    const t = await opened('one');
    t.lines[0]!.destroy();
    await pass(0);
    expect(t.told).toEqual([{ asks: [], was: { n: t.ns[0], in: 'over' } }]);
    expect(await t.asks.answer('t1', t.ns[0]!, { a: 'once' })).toEqual({ ok: false, why: 'gone', in: 'over' });
  });

  it('nothing is said on any line when Atelier quits or the chat is off, and nothing is left', async () => {
    const t = await opened('one', 'two'), coming = [t.comes('{'), t.comes(run('three'))];
    t.works();
    coming.push(t.comes(run('four')));
    t.asks.clear();
    expect([...t.lines, ...coming].map((l) => [l.over, l.printed])).toEqual(Array.from({ length: 5 }, () => [true, '']));
    const told = t.told.length;
    await pass(1000);
    expect([t.asks.of('t1'), t.told.length, vi.getTimerCount()]).toEqual([[], told, 0]);
    // Nor can one be answered that was there, not even by an answer on its way.
    expect(await t.asks.answer('t1', t.ns[0]!, { a: 'once' })).toMatchObject({ ok: false, why: 'gone' });
    const u = await opened('one');
    u.book.hold('t1');
    const late = u.answer({ a: 'once' });
    await pass(50);
    u.asks.clear();
    u.book.release('t1');
    expect([await by(late, 30), u.lines[0]!.printed]).toEqual([{ ok: false, why: 'gone', in: 'over' }, '']);
    // One that goes takes its lines with it, those that said nothing yet too.
    const line = t.comes('{');
    t.terminals.delete('t1');
    t.list();
    expect([line.over, line.printed]).toEqual([true, '']);
  });
});

describe('an answer', () => {
  const opened = async (text = run('one')) => { const t = setup(); t.calls('Bash', { command: 'one' }); t.waits(); const line = t.comes(text); await pass(1000); return { ...t, line, n: t.asks.of('t1')[0]!.n }; };

  it('of two together the first counts', async () => {
    const t = await opened();
    const [one, two] = [t.answer({ a: 'no', words: 'not now' }), t.answer({ a: 'once' })];
    expect([await by(one), await by(two)]).toEqual([{ ok: true }, { ok: false, why: 'gone', in: 'chat' }]);
    expect(t.decision(t.line)).toMatchObject({ behavior: 'deny' });
    expect(t.line.printed.match(/hookSpecificOutput/g)).toHaveLength(1);
  });

  it('that isn’t one to that request does nothing', async () => {
    const t = await opened();
    for (const a of [{ a: 'always', offer: { words: 'npm run *', kept: 'local' } }, { a: 'plan', then: 'default' }, { a: 'decide' }, { a: 'answers', answers: [['A']] }] as Answer[]) await expect(t.answer(a)).rejects.toThrow('No answer to that request');
    expect([t.line.printed, t.open(), t.book.hold('t1')]).toEqual(['', ['one'], null]);
    t.book.release('t1');
    expect(await by(t.answer({ a: 'once' }))).toEqual({ ok: true });
  });

  it('waits for whoever types there, and comes second to an answer that is on its way', async () => {
    const t = await opened(), other = t.comes(run('two'));
    t.book.begin('t1', { ask: 'x', page: 'p1' });
    const mine = t.answer({ a: 'once' });
    expect(await by(mine, 300)).toBe('waits');
    // Theirs goes in.
    t.book.end('t1', { ask: 'x', page: 'p1' }, true, true, 'phone');
    t.done('call1');
    expect(await by(mine, 30)).toEqual({ ok: false, why: 'gone', in: 'phone' });
    expect([t.line.printed, t.open()]).toEqual(['', ['two']]);
    // Theirs doesn't: it was only typing.
    t.book.hold('t1');
    const next = t.answer({ a: 'once' });
    expect(await by(next, 300)).toBe('waits');
    t.book.release('t1');
    expect(await by(next, 30)).toEqual({ ok: true });
    expect(t.decision(other)).toEqual(ALLOW);
  });

  it('to one that goes while it waits says so at once, and leaves the terminal to whoever is next', async () => {
    const t = await opened();
    t.book.hold('t1');
    const mine = t.answer({ a: 'once' });
    await pass(50);
    t.works();
    expect(await by(mine, 30)).toEqual({ ok: false, why: 'gone', in: 'terminal' });
    // It goes in the moment the terminal is free.
    t.book.release('t1');
    const u = await opened();
    u.book.hold('t1');
    const late = u.answer({ a: 'once' });
    await pass(50);
    u.works();
    u.book.release('t1');
    expect(await by(late, 30)).toEqual({ ok: false, why: 'gone', in: 'terminal' });
    expect([u.line.printed, u.book.hold('t1')]).toEqual(['', null]);
  });

  it('isn’t given where somebody types on and on', async () => {
    const t = await opened();
    t.book.hold('t1');
    const mine = t.answer({ a: 'once' });
    expect(await by(mine, 4900)).toBe('waits');
    expect(await by(mine, 200)).toEqual({ ok: false, why: 'busy' });
    expect([t.line.printed, t.open()]).toEqual(['', ['one']]);
    t.book.release('t1');
    expect(await by(t.answer({ a: 'once' }))).toEqual({ ok: true });
  });

  it('keeps the others from typing until its dialog is gone: a digit would go to the next one', async () => {
    const t = await opened();
    await by(t.answer({ a: 'once' }));
    expect(t.book.begin('t1', { ask: 'next' })).not.toBeNull();
    await pass(100);
    expect(t.book.hold('t1')).not.toBeNull();
    t.works();
    await pass(0);
    expect(t.book.hold('t1')).toBeNull();
    t.book.release('t1');
    // Nothing may say it: it takes that long at most.
    t.waits();
    t.comes(run('two'));
    t.comes(run('three'));
    await by(t.answer({ a: 'once' }));
    await pass(390);
    expect(t.book.hold('t1')).not.toBeNull();
    await pass(20);
    expect(t.book.hold('t1')).toBeNull();
    t.book.release('t1');
    // With others open Claude waits all the same: its call has its result.
    const u = await opened();
    u.comes(run('two'));
    await by(u.answer({ a: 'once' }));
    expect(u.book.hold('t1')).not.toBeNull();
    u.done('call1');
    await pass(0);
    expect([u.open(), u.book.hold('t1')]).toEqual([['two'], null]);
  });

  it('is known to phones as the wait’s, with whether Claude goes on; not while something else is asked', async () => {
    const t = await opened();
    t.session('t1', 's1', { state: 'waiting' });
    await by(t.answer({ a: 'once' }));
    expect([t.book.isAnswered('t1', 'wait of t1'), t.book.goesOn('t1', 'wait of t1')]).toEqual([true, true]);
    expect(t.book.last('t1')).toBeNull();
    for (const [a, goesOn] of [[{ a: 'no', words: 'use npx' }, true], [{ a: 'no', words: ' ' }, false]] as [Answer, boolean][]) {
      const u = await opened();
      u.session('t1', 's1', { state: 'waiting' });
      await by(u.answer(a));
      expect([u.book.isAnswered('t1', 'wait of t1'), u.book.goesOn('t1', 'wait of t1')]).toEqual([true, goesOn]);
    }
    const u = await opened();
    u.session('t1', 's1', { state: 'waiting' });
    u.comes(run('two'));
    await by(u.answer({ a: 'once' }));
    expect(u.book.isAnswered('t1', 'wait of t1')).toBe(false);
  });

  it('to questions carries them back', async () => {
    const t = await opened(QUESTION);
    expect(t.open()).toEqual(['question']);
    await by(t.answer({ a: 'answers', answers: [['B']] }));
    expect(t.decision(t.line)).toMatchObject({ behavior: 'allow', updatedInput: { answers: { 'Which?': 'B' } } });
  });
});

describe('which answer a call had', () => {
  const PLAN = request('ExitPlanMode', { plan: '# Do it', planFilePath: '/p.md' }, { permission_mode: 'plan' });
  const SESSION = { permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] };

  it('is kept with the call, without a word of either, before anybody hears that it is over', async () => {
    const of = async (tool: string, text: string, a: Answer) => {
      const t = setup(), key = t.calls(tool, tool === 'Bash' ? { command: 'one' } : {});
      t.waits();
      t.comes(text);
      await pass(1500);
      expect([t.kept, t.told.length]).toEqual([[], 1]);
      await by(t.answer(a));
      expect([t.kept[0]![0], t.kept[0]![1].call, t.kept.length, t.kept[0]![2], t.told.length]).toEqual(['s1', key, 1, 1, 2]);
      return [t.kept[0]![1].a, t.kept[0]![1].from, Date.now() - t.kept[0]![1].at];
    };
    const ways: [tool: string, text: string, a: Answer, kept: string][] = [
      ['Bash', run('one'), { a: 'once' }, 'once'], ['Bash', run('one', SEED), { a: 'always', offer: { words: 'npm run *', kept: 'local' } }, 'always'], ['Bash', run('one', SESSION), { a: 'always', offer: { words: '', kept: null, edits: true } }, 'session'],
      ['Bash', run('one'), { a: 'no', words: 'not now' }, 'no'], ['Bash', run('one'), { a: 'no', words: '' }, 'no'],
      ['AskUserQuestion', QUESTION, { a: 'answers', answers: [['B']] }, 'answers'], ['AskUserQuestion', QUESTION, { a: 'decide' }, 'decide'],
      ['ExitPlanMode', PLAN, { a: 'plan', then: 'acceptEdits' }, 'acceptEdits'], ['ExitPlanMode', PLAN, { a: 'plan', then: 'default' }, 'default'], ['ExitPlanMode', PLAN, { a: 'change', words: 'shorter' }, 'change']
    ];
    for (const [tool, text, a, kept] of ways) expect([a, await of(tool, text, a)]).toEqual([a, [kept, 'chat', 0]]);
  });

  it('is told by the transcript of one given in the terminal: of a phone’s, typed there, only that it was a phone', async () => {
    const asked = async () => { const t = setup(), key = t.calls('Bash', { command: 'one' }); t.waits(); t.comes(run('one')); await pass(1000); return { ...t, key }; };
    const t = await asked();
    t.works();
    expect(t.kept).toEqual([]);
    for (const from of ['phone', 'voice'] as const) {
      const u = await asked();
      u.book.end('t1', { ask: 'x' }, true, true, from);
      u.works();
      expect(u.kept.map(([, one]) => one)).toEqual([{ call: u.key, from, at: Date.now() }]);
    }
    // Stopped from here, or its session is another: nobody's answer.
    const v = await asked(), over = v.asks.stopping('t1');
    v.works(); over();
    const w = await asked();
    w.session('t1', 's2'); w.list();
    expect([v.kept, w.kept, v.told.at(-1)!.was!.in, w.told.at(-1)!.was!.in]).toEqual([[], [], 'over', 'over']);
  });

  it('isn’t kept for one whose call isn’t known, nor an answer that didn’t go in', async () => {
    const t = setup();
    t.waits(); t.comes(run('one')); await pass(1000);
    await by(t.answer({ a: 'once' }));
    expect([t.kept, t.told.at(-1)!.was!.in]).toEqual([[], 'chat']);
    const u = setup();
    u.calls('Bash', { command: 'one' }); u.waits(); u.comes(run('one')); await pass(1000);
    u.book.hold('t1');
    const mine = u.answer({ a: 'once' });
    await by(mine, 6000);
    u.works();
    expect([u.kept, u.told.at(-1)!.was!.in]).toEqual([[], 'terminal']);
  });
});

describe('a plan', () => {
  const PLAN = request('ExitPlanMode', { plan: '# Do it', planFilePath: '/p.md' }, { permission_mode: 'plan' });
  const RULE = '─'.repeat(80);
  const dialog = (first: string) => [RULE, ' Ready to code?', '', ' Here is Claude\'s plan:', RULE, ' Do it', RULE, ' Claude has written up a plan and is ready to execute. Would you like to proceed?', '', ` ❯ 1. ${first}`, '   2. Yes, manually approve edits', '   3. Tell Claude what to change', '      shift+tab to approve with this feedback'];

  it('says whether it may go on in Auto, as the terminal’s own dialog does', async () => {
    for (const [first, auto] of [['Yes, and use auto mode', true], ['Yes, and auto-accept edits', false]] as const) {
      const t = setup();
      t.waits();
      const line = t.comes(PLAN);
      await pass(200);
      // It isn't drawn yet: what can't be told isn't said.
      expect(t.told).toEqual([]);
      t.screen.rows = dialog(first);
      await pass(200);
      expect([t.told.length, t.asks.of('t1')]).toMatchObject([1, [{ k: 'plan', md: '# Do it', auto }]]);
      if (!auto) await expect(t.answer({ a: 'plan', then: 'auto' })).rejects.toThrow();
      await by(t.answer({ a: 'plan', then: auto ? 'auto' : 'acceptEdits' }));
      expect(t.decision(line)).toEqual({ ...ALLOW, updatedInput: { plan: '# Do it', planFilePath: '/p.md' }, updatedPermissions: [{ type: 'setMode', mode: auto ? 'auto' : 'acceptEdits', destination: 'session' }] });
    }
  });

  it('is there without that after a second, and has it once its dialog is drawn', async () => {
    for (const [first, auto] of [['Yes, and use auto mode', true], ['Yes, and auto-accept edits', false]] as const) {
      const t = setup();
      t.waits();
      const line = t.comes(PLAN);
      await pass(1100);
      expect(t.asks.of('t1')).toMatchObject([{ k: 'plan', auto: false }]);
      const [{ n }] = t.asks.of('t1') as [Ask];
      await pass(2000);
      t.screen.rows = dialog(first);
      await pass(200);
      // The same request, with one more way to approve it; nobody is told of what is as it was.
      expect([t.asks.of('t1'), t.told.length]).toMatchObject([[{ n, k: 'plan', md: '# Do it', auto }], auto ? 2 : 1]);
      const looks = t.looked.length;
      await pass(20_000);
      expect([t.looked.length, vi.getTimerCount()]).toEqual([looks, 0]);
      await by(t.answer({ a: 'plan', then: auto ? 'auto' : 'default' }));
      expect(t.decision(line)).toMatchObject({ updatedPermissions: [{ mode: auto ? 'auto' : 'default' }] });
      t.asks.clear();
    }
    // Nobody looks for one that is over, nor for long.
    for (const goes of [async (t: ReturnType<typeof setup>) => { await t.answer({ a: 'plan', then: 'default' }); t.works(); }, async () => {}]) {
      const t = setup();
      t.waits();
      t.comes(PLAN);
      await pass(1100);
      await by(goes(t));
      const looks = t.looked.length;
      await pass(12_000);
      const after = t.looked.length;
      await pass(12_000);
      expect([after - looks > 50, t.looked.length, t.asks.of('t1').some((a) => a.k === 'plan' && a.auto)]).toEqual([t.asks.of('t1').length > 0, after, false]);
      t.asks.clear();
    }
  });

  it('is never there when it is over before', async () => {
    const u = setup(false);
    u.waits();
    const line = u.comes(PLAN);
    await pass(300);
    u.works();
    await pass(2000);
    expect([u.told, line.over, line.printed, vi.getTimerCount()]).toEqual([[], true, '', 0]);
    // Nor when its line has closed, or the chat is off, while its dialog was looked for.
    for (const goes of [(l: Line) => l.destroy(), () => u.asks.clear()]) {
      u.waits();
      const one = u.comes(PLAN);
      await pass(300);
      goes(one);
      await pass(2000);
      expect([u.told, one.over, one.printed, u.asks.of('t1')]).toEqual([[], true, '', []]);
    }
  });
});
