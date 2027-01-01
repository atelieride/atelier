import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import { SleepHub, type SleepHubDeps } from './sleep';

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;
const sid = (n: number) => `0b5c8f0e-1111-4222-8333-94445555666${n}`;

const session = (o: Partial<SessionInfo> = {}): SessionInfo => ({
  sessionId: sid(1), state: 'done', title: 's', activity: null, contextPct: null, unread: false, updatedAt: NOW, lastMessageAt: NOW - 48 * HOUR, ...o
});
const term = (id: string, o: Partial<TerminalInfo> = {}): TerminalInfo => ({
  id, projectRoot: '/p', cwd: '/p', title: id, name: null, color: '#fff', foreground: 'claude', createdAt: 0, session: session(), ...o
});
const waking = (id: string, o: object = {}) => term(id, { asleep: { since: 1, waking: true, ...o } });
const asleep = (id: string, o: Partial<TerminalInfo> = {}) => term(id, { asleep: { since: NOW - HOUR }, ...o });

function setup(list: TerminalInfo[], over: Partial<SleepHubDeps> = {}) {
  const state = { list, shown: new Set<string>(), typed: new Map<string, number>(), hours: 24, available: true, due: [] as { id: string; since: number }[], stuck: false, asks: (_on: boolean) => {} };
  const calls: string[] = [];
  const deps: SleepHubDeps = {
    available: () => state.available, list: () => state.list, hours: () => state.hours, shown: () => state.shown,
    lastTyped: (id) => state.typed.get(id) ?? 0, working: () => false, scheduled: () => false, due: () => state.due,
    sleep: async (id) => { calls.push(`sleep ${id}`); }, wake: async (id) => { calls.push(`wake ${id}`); },
    write: (id, data) => { calls.push(`write ${id} ${JSON.stringify(data)}`); },
    type: async (id, typed, asks) => { calls.push(`type ${id} ${JSON.stringify(typed)}`); state.asks = asks; if (!state.stuck) typed.length = 0; },
    failed: (id, f) => { calls.push(`failed ${id} ${JSON.stringify(f)}`); },
    ...over
  };
  const hub = new SleepHub(deps);
  /** atelierd's next list. */
  const listed = (...terms: TerminalInfo[]) => { state.list = terms; hub.listed(); };
  return { state, calls, hub, list: listed };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
afterEach(() => { vi.useRealTimers(); });

describe('sleeping by itself', () => {
  /** Connected long enough ago for the policy to act. */
  const ready = (list: TerminalInfo[], over?: Partial<SleepHubDeps>) => { const s = setup(list, over); s.hub.connected(NOW - HOUR); return s; };

  test('a session quiet for longer than the setting, on nobody\'s screen', async () => {
    const s = ready([term('old'), term('recent', { session: session({ lastMessageAt: NOW - 2 * HOUR }) }), term('sh', { session: null })]);
    await s.hub.tick(NOW);
    expect(s.calls).toEqual(['sleep old']);
  });

  test('off, or an atelierd that can\'t: nothing', async () => {
    const s = ready([term('old')]);
    s.state.hours = 0;
    await s.hub.tick(NOW);
    s.state.hours = 24;
    s.state.available = false;
    await s.hub.tick(NOW);
    expect(s.calls).toEqual([]);
  });

  test('on screen it stays awake, and its quiet time starts again when it leaves', async () => {
    const s = ready([term('old')]);
    s.state.shown.add('old');
    await s.hub.tick(NOW);
    s.state.shown.clear();
    await s.hub.tick(NOW + 23 * HOUR);
    expect(s.calls).toEqual([]);
    await s.hub.tick(NOW + 24 * HOUR);
    expect(s.calls).toEqual(['sleep old']);
  });

  test('a look between two ticks counts, and so do a wake and a start', async () => {
    const s = setup([term('a'), term('woken'), term('resumed', { createdAt: NOW - HOUR })]);
    s.hub.connected(NOW - HOUR);
    s.state.shown = new Set(['a']);
    s.hub.seen(NOW);
    s.state.shown = new Set();
    s.state.list = [term('a'), asleep('woken'), term('resumed', { createdAt: NOW - HOUR })];
    await s.hub.wake('woken');
    s.list(term('a'), term('woken'), term('resumed', { createdAt: NOW - HOUR }));
    await s.hub.tick(NOW + 60_000);
    expect(s.calls).toEqual(['wake woken']);
    await s.hub.tick(NOW + 25 * HOUR);
    expect(s.calls.slice(1)).toEqual(['sleep a', 'sleep woken', 'sleep resumed']);
  });

  test('something typed there counts too', async () => {
    const s = ready([term('old')]);
    s.state.typed.set('old', NOW - HOUR);
    await s.hub.tick(NOW);
    expect(s.calls).toEqual([]);
  });

  test('work, a scheduled prompt, anything it would lose: not asked at all', async () => {
    const s = ready([term('work'), term('sched'), term('busy', { session: session({ state: 'running' }) }), asleep('asleep')], {
      working: (t) => t.id === 'work', scheduled: (id) => id === 'sched'
    });
    await s.hub.tick(NOW);
    expect(s.calls).toEqual([]);
  });

  test('just connected, the windows are still coming back: not yet', async () => {
    const s = setup([term('old')]);
    s.hub.connected(NOW);
    await s.hub.tick(NOW + 60_000);
    expect(s.calls).toEqual([]);
    await s.hub.tick(NOW + 5 * 60_000);
    expect(s.calls).toEqual(['sleep old']);
  });

  test('refused by atelierd (a draft): the others still go, and it is asked again later', async () => {
    const asked: string[] = [];
    const s = ready([term('draft'), term('old')], { sleep: async (id) => { asked.push(id); if (id === 'draft') throw new Error('draft'); } });
    await s.hub.tick(NOW);
    await s.hub.tick(NOW + 60_000);
    expect(asked).toEqual(['draft', 'old', 'draft']);
  });

  test('one with a scheduled prompt about to go wakes for it', async () => {
    const s = ready([asleep('a'), asleep('b')]);
    s.state.due = [{ id: 'b', since: NOW }, { id: 'gone', since: NOW }];
    await s.hub.tick(NOW);
    expect(s.calls).toEqual(['wake b']);
  });

  test('one that did not come back for its prompt is not started again every minute; the next prompt is another try', async () => {
    const s = ready([asleep('b')]);
    s.state.due = [{ id: 'b', since: NOW - 1000 }];
    await s.hub.tick(NOW);
    s.list(waking('b'));
    s.list(asleep('b', { asleep: { since: 1, failed: true } }));
    vi.setSystemTime(NOW + 60_000);
    await s.hub.tick(NOW + 60_000);
    expect(s.calls.filter((c) => c === 'wake b')).toHaveLength(1);
    s.state.due = [{ id: 'b', since: NOW + 30_000 }];
    await s.hub.tick(NOW + 60_000);
    expect(s.calls.filter((c) => c === 'wake b')).toHaveLength(2);
  });
});

describe('asked by hand', () => {
  test('sleeps now, however recent; refused, it says why', async () => {
    const s = setup([term('a', { session: session({ lastMessageAt: NOW }) }), term('w')], { working: (t) => t.id === 'w' });
    await s.hub.sleep('a');
    await expect(s.hub.sleep('w')).rejects.toThrow('background');
    await expect(s.hub.sleep('nope')).rejects.toThrow('not-claude');
    expect(s.calls).toEqual(['sleep a']);
  });

  test('Sleep Idle Sessions: every one that can and is on nobody\'s screen; how many went', async () => {
    const s = setup([term('a'), term('b', { session: session({ lastMessageAt: NOW }) }), term('front'), term('run', { session: session({ state: 'running' }) }), term('other', { projectRoot: '/q' })]);
    s.state.shown.add('front');
    expect(await s.hub.sleepIdle('/p')).toBe(2);
    expect(s.calls).toEqual(['sleep a', 'sleep b']);
  });
});

describe('waking', () => {
  test('one request however many ask; awake already, nothing to do', async () => {
    const s = setup([asleep('a'), term('b')]);
    await Promise.all([s.hub.wake('a'), s.hub.wake('a'), s.hub.wake('b')]);
    expect(s.calls).toEqual(['wake a']);
  });

  test('typed at it: kept until its Claude is back, whatever the lists say on the way, then typed whole and in order', async () => {
    let go = () => {};
    const s = setup([asleep('a')], { wake: () => new Promise<void>((r) => { go = r; }) });
    expect(s.hub.input('a', 'h')).toBe(true);
    expect(s.hub.input('a', '\x1b[I')).toBe(true);
    // atelierd's list comes before its answer: it waits for the old shell to go.
    s.list(waking('a'));
    expect(s.hub.input('a', 'i\r')).toBe(true);
    go();
    await settle();
    s.list(waking('a'));
    expect(s.hub.input('a', '!')).toBe(true);
    expect(s.calls).toEqual([]);
    s.list(term('a'));
    await settle();
    expect(s.calls).toEqual(['type a ["h","i","\\r","!"]']);
    // From here on it is a terminal like any other.
    expect(s.hub.input('a', '?')).toBe(false);
  });

  test('typed while what came before is on its way into the prompt: it goes after it; into a dialog, at once', async () => {
    let done = () => {};
    const s = setup([asleep('a')], { type: (_id, _typed, asks) => { s.state.asks = asks; return new Promise<void>((r) => { done = r; }); } });
    s.hub.input('a', 'x');
    await settle();
    s.list(term('a'));
    expect(s.hub.input('a', 'y')).toBe(true);
    s.state.asks(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.hub.input('a', '1')).toBe(false);
    s.state.asks(false);
    expect(s.hub.input('a', 'z')).toBe(true);
    // Not put to sleep over it.
    await expect(s.hub.sleep('a')).rejects.toThrow('draft');
    done();
    await settle();
    expect(s.hub.input('a', '?')).toBe(false);
  });

  test('its Claude asks something before it goes on: what is typed answers it, what was typed before still waits', async () => {
    const s = setup([asleep('a')]);
    s.hub.input('a', 'go on');
    await settle();
    s.list(waking('a', { asking: true }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.hub.input('a', '1')).toBe(false);
    s.list(term('a'));
    await settle();
    expect(s.calls).toEqual(['wake a', 'type a ["go on"]']);
  });

  test.each(['its shell', 'its Claude'] as const)('%s asks something in the middle of a sentence: the rest of it goes with its beginning, its Enter too; what comes after a pause is the answer', async (who) => {
    let done = () => {};
    const s = setup([asleep('a')], who === 'its Claude' ? { type: (_id, _typed, asks) => { s.state.asks = asks; return new Promise<void>((r) => { done = r; }); } } : {});
    const types = async (keys: string, every: number) => { const all: boolean[] = []; for (const k of keys) { all.push(s.hub.input('a', k)); await vi.advanceTimersByTimeAsync(every); } return all; };
    await types('g', 200);
    if (who === 'its Claude') { s.list(term('a')); s.state.asks(true); } else s.list(waking('a', { asking: true }));
    expect(await types('o on, yes\r', 900)).toEqual(Array.from({ length: 10 }, () => true));
    await vi.advanceTimersByTimeAsync(100);
    expect(await types('n\r', 10)).toEqual([false, false]);
    if (who === 'its Claude') { done(); return; }
    s.list(term('a'));
    await settle();
    expect(s.calls).toEqual(['wake a', `type a ${JSON.stringify([...'go on, yes\r'])}`]);
  });

  test('found on its way back (Atelier started meanwhile): the same', async () => {
    const s = setup([waking('a')]);
    expect(s.hub.input('a', 'go on')).toBe(true);
    s.list(term('a'));
    await settle();
    expect(s.calls).toEqual(['type a ["go on"]']);
  });

  test('a paste in pieces is kept whole, its brackets with it: several lines are never several prompts', async () => {
    const s = setup([asleep('a')]);
    const pieces = ['\x1b[200~', 'one\rtwo\r', '\x1b[201~', '\r'];
    for (const p of pieces) expect(s.hub.input('a', p)).toBe(true);
    await settle();
    s.list(term('a'));
    await settle();
    expect(s.calls).toEqual(['wake a', `type a ${JSON.stringify(pieces)}`]);
  });

  test('a lone Enter only wakes it, twice too; a key that types nothing does nothing', async () => {
    const s = setup([asleep('a'), asleep('b')]);
    expect(s.hub.input('b', '\x1b[A')).toBe(true);
    s.hub.input('a', '\r');
    s.hub.input('a', '\r');
    await settle();
    expect(s.calls).toEqual(['wake a']);
  });

  test('awake: the input is not its business', () => {
    const s = setup([term('a')]);
    expect(s.hub.input('a', 'x')).toBe(false);
    expect(s.hub.input('gone', 'x')).toBe(false);
  });

  test('refused: whoever typed is told, with the text; the next wake puts it in the prompt, its Enter not', async () => {
    let fail = true;
    const s = setup([asleep('a')], { wake: async () => { if (fail) throw new Error('no shell'); } });
    s.hub.input('a', 'x');
    s.hub.input('a', '\r');
    await settle();
    expect(s.calls).toEqual(['failed a {"reason":"no shell","text":"x"}']);
    // Still typing as it fails: kept with the rest, no wake for each key.
    s.hub.input('a', 'y');
    await settle();
    expect(s.calls.slice(1)).toEqual(['failed a {"reason":null,"text":"xy"}']);
    fail = false;
    await vi.advanceTimersByTimeAsync(5000);
    await s.hub.wake('a');
    s.list(term('a'));
    await settle();
    expect(s.calls.at(-1)).toBe('type a ["x","y"]');
  });

  test('its Claude did not come back: the same, with no reason but its screen', async () => {
    const s = setup([asleep('a')]);
    s.hub.input('a', 'go on');
    await settle();
    s.list(waking('a'));
    s.list(asleep('a', { asleep: { since: 1, failed: true } }));
    await settle();
    expect(s.calls).toEqual(['wake a', 'failed a {"reason":null,"text":"go on"}']);
    s.hub.listed();
    await settle();
    expect(s.calls).toHaveLength(2);
    // Typed at again later: another try, with all of it.
    await vi.advanceTimersByTimeAsync(5000);
    s.hub.input('a', '!');
    await settle();
    s.list(term('a'));
    await settle();
    expect(s.calls.slice(2)).toEqual(['wake a', 'type a ["go on","!"]']);
  });

  test('back, but its prompt never took what was typed: whoever typed is told, with the text', async () => {
    const s = setup([asleep('a')]);
    s.state.stuck = true;
    s.hub.input('a', 'go on');
    await settle();
    s.list(term('a'));
    await settle();
    expect(s.calls.at(-1)).toBe('failed a {"reason":"not-typed","text":"go on"}');
    expect(s.hub.input('a', '?')).toBe(false);
  });

  test('atelierd gone: what is typed at a sleeping session goes nowhere, as at any other, and nobody is told at every key', async () => {
    const s = setup([asleep('a')]);
    s.state.available = false;
    expect(s.hub.input('a', 'x')).toBe(true);
    await settle();
    expect(s.calls).toEqual([]);
  });

  test('typed as it falls asleep: it wakes for it; kept awake after all, it gets it', async () => {
    let answer: { ok(): void; no(): void } | null = null;
    const s = setup([term('a')], { sleep: () => new Promise<void>((ok, no) => { answer = { ok, no: () => { no(new Error('draft')); } }; }) });
    const first = s.hub.sleep('a');
    expect(s.hub.input('a', 'x')).toBe(true);
    answer!.no();
    await expect(first).rejects.toThrow('draft');
    expect(s.calls).toEqual(['write a "x"']);
    expect(s.hub.input('a', 'x')).toBe(false);

    void s.hub.sleep('a');
    s.hub.input('a', 'y');
    answer!.ok();
    await settle();
    // Before atelierd's list says it sleeps.
    s.hub.input('a', 'z');
    s.list(waking('a'));
    s.list(term('a'));
    await settle();
    expect(s.calls.slice(1)).toEqual(['wake a', 'type a ["y","z"]']);
  });

  test('ready: once its Claude is back; not when it never came', async () => {
    const s = setup([asleep('a'), asleep('b'), term('c')]);
    const got: string[] = [];
    void s.hub.ready('a').then(() => got.push('a'));
    void s.hub.ready('b').then(() => got.push('b'), (e: Error) => got.push(`b: ${e.message}`));
    await s.hub.ready('c');
    await settle();
    s.state.list = [asleep('a', { asleep: { since: 1, waking: true } }), asleep('b', { asleep: { since: 1, waking: true } })];
    s.hub.listed();
    await settle();
    expect(got).toEqual([]);
    // One is back, the other is a plain terminal now.
    s.state.list = [term('a'), term('b', { session: null })];
    s.hub.listed();
    await settle();
    expect(got.sort()).toEqual(['a', 'b: Claude did not come back']);
  });

  test('ready: for as long as it takes while something is asked first; else not for ever', async () => {
    const s = setup([asleep('a'), asleep('b')]);
    const got: string[] = [];
    for (const id of ['a', 'b']) void s.hub.ready(id).then(() => got.push(id), (e: Error) => got.push(`${id}: ${e.message}`));
    await settle();
    s.list(waking('a', { asking: true }), waking('b'));
    await vi.advanceTimersByTimeAsync(44_000);
    expect(got).toEqual([]);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(got).toEqual(['b: Claude did not come back']);
    s.list(term('a'), waking('b'));
    await settle();
    expect(got).toEqual(['b: Claude did not come back', 'a']);
  });

  test('ready: asleep again, or closed, is a failure', async () => {
    const s = setup([asleep('a'), asleep('b')]);
    const got: string[] = [];
    for (const id of ['a', 'b']) void s.hub.ready(id).catch((e: Error) => got.push(`${id}: ${e.message}`));
    await settle();
    s.state.list = [asleep('a', { asleep: { since: 1, waking: true } }), asleep('b', { asleep: { since: 1, waking: true } })];
    s.hub.listed();
    s.state.list = [asleep('a')];
    s.hub.listed();
    await settle();
    expect(got.sort()).toEqual(['a: Claude did not come back', 'b: not-claude']);
  });
});

test('atelierd restarted from Atelier: what was awake on screen wakes, once; the rest stays asleep', async () => {
  const s = setup([term('front'), term('back'), asleep('read')]);
  s.state.shown = new Set(['front', 'read']);
  s.hub.restarting();
  // The last list of the one going away.
  s.hub.listed();
  s.hub.disconnected();
  s.state.list = [asleep('front'), asleep('back'), asleep('read')];
  s.hub.connected(NOW);
  s.hub.listed();
  await settle();
  expect(s.calls).toEqual(['wake front']);
  s.list(waking('front'), asleep('back'), asleep('read'));
  await settle();
  expect(s.calls).toEqual(['wake front']);
});

test('atelierd gone in the middle of a wake: nobody waits for ever', async () => {
  const s = setup([asleep('a')]);
  const got: string[] = [];
  void s.hub.ready('a').catch((e: Error) => got.push(e.message));
  await settle();
  s.hub.disconnected();
  await settle();
  expect(got).toEqual(['atelierd is gone']);
});
