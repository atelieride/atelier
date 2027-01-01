import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { LastSessions, type LastSession } from './last';

const START = Date.parse('2026-12-30T09:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

const CLAUDE = '2.1.358', SHOP = '/Users/me/shop';
/** A terminal with a session, or with its shell in front; `front`: something else is. */
const terminal = (id: string, session: string | null, front = session ? CLAUDE : 'zsh'): TerminalInfo => ({
  id, projectRoot: SHOP, cwd: SHOP, title: session ? `About ${session}` : 'Terminal 1', name: null, foreground: front,
  session: session && { sessionId: session, cwd: `${SHOP}/api`, state: 'idle', updatedAt: Date.now(), lastMessageAt: START }
}) as unknown as TerminalInfo;
const about = (session: string): LastSession => ({ sessionId: session, title: `About ${session}`, cwd: `${SHOP}/api` });
/** Told of one that is being started there. */
const coming = (session: string) => ({ ...about(session), comes: true });

function setup(o: { on?: boolean; first?: boolean; guessed?: boolean; kept?: Record<string, LastSession> } = {}) {
  const book = new Map(Object.entries(o.kept ?? {})), at = { on: o.on ?? true, first: o.first ?? true, list: [] as TerminalInfo[], changes: 0, alone: true, left: true, looks: 0, ready: false, open: false, read: 0, moved: [] as string[], nothing: [] as string[] };
  const last = new LastSessions({
    on: () => at.on, first: () => at.first, guessed: o.guessed ?? false,
    book: { get: (id) => book.get(id), set: (id, s) => { if (s) book.set(id, s); else book.delete(id); } },
    terminal: (id) => at.list.find((t) => t.id === id), alone: async () => at.alone, left: async () => { at.looks++; return at.left; }, open: async () => { at.read++; return at.open; }, ready: async () => at.ready,
    changed: () => { at.changes++; }, moves: (from, to) => { at.moved.push(`${from} to ${to}`); }, nothing: (id) => { at.nothing.push(`${id} ${last.of(id)?.is ?? 'none'}`); }
  });
  /** What becomes of the last session of a terminal. */
  const of = (id: string) => { const l = last.of(id); return l && `${l.sessionId} ${l.is}`; };
  /** What windows are told of each terminal of the last list. */
  const told = () => last.apply(at.list).map((t) => t.over);
  /** atelierd's list, and what windows are told then. */
  const list = (...all: TerminalInfo[]) => { at.list = all; last.terminals(all); return told(); };
  return { last, book, at, list, told, of };
}

describe('the conversation of a terminal whose Claude is over', () => {
  it('is told once its shell is back in front, until another session is there', () => {
    const c = setup();
    expect(c.list(terminal('t1', 's1'), terminal('t2', null))).toEqual([undefined, undefined]);
    // Its Claude winds down.
    expect(c.list(terminal('t1', null, CLAUDE), terminal('t2', null))).toEqual([undefined, undefined]);
    expect(c.list(terminal('t1', null), terminal('t2', null))).toEqual([about('s1'), undefined]);
    // Whatever runs there later.
    expect(c.list(terminal('t1', null, 'node'))).toEqual([about('s1')]);
    expect(c.list(terminal('t1', 's2'))).toEqual([undefined]);
    expect(c.list(terminal('t1', null))).toEqual([about('s2')]);
    expect(c.at.changes).toBe(0);
  });

  it('between two of them, as at a /clear, nothing is told for as long as Claude is still in front: what it runs at the end of one may be slow', async () => {
    const c = setup();
    c.list(terminal('t1', 's1'));
    expect(c.list(terminal('t1', null, CLAUDE))).toEqual([undefined]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.list(terminal('t1', 's2'))).toEqual([undefined]);
    await vi.advanceTimersByTimeAsync(5000);
    c.list(terminal('t1', null, CLAUDE));
    await vi.advanceTimersByTimeAsync(60_000);
    expect([c.list(terminal('t1', null, CLAUDE)), c.of('t1'), c.at.changes, vi.getTimerCount()]).toEqual([[undefined], 's2 between', 0, 0]);
    expect(c.list(terminal('t1', null))).toEqual([about('s2')]);
    // Something else was to be run after it on the same line.
    c.list(terminal('t1', 's3'));
    c.list(terminal('t1', null, CLAUDE));
    await vi.advanceTimersByTimeAsync(3000);
    expect(c.list(terminal('t1', null, 'node'))).toEqual([about('s3')]);
  });

  it('with something else in front it is over after two seconds: Claude may have gone, or something of its own is there for a moment', async () => {
    const c = setup();
    c.list(terminal('t1', 's1'));
    c.list(terminal('t1', null, 'node'));
    await vi.advanceTimersByTimeAsync(1500);
    // The time isn't counted again from each list.
    c.list(terminal('t1', null, 'node'));
    await vi.advanceTimersByTimeAsync(400);
    expect([c.at.changes, c.of('t1')]).toEqual([0, 's1 between']);
    await vi.advanceTimersByTimeAsync(100);
    expect([c.at.changes, c.told(), c.of('t1')]).toEqual([1, [about('s1')], 's1 over']);
  });

  it('a shell said to be in front since before its Claude is no sign that this one left', async () => {
    const c = setup();
    // It has only just begun: what is in front is told a moment later.
    c.list(terminal('t1', 's1', 'zsh'));
    expect(c.list(terminal('t1', null, 'zsh'))).toEqual([undefined]);
    await vi.advanceTimersByTimeAsync(900);
    expect(c.list(terminal('t1', null, CLAUDE))).toEqual([undefined]);
    await vi.advanceTimersByTimeAsync(500);
    expect([c.list(terminal('t1', null, 'zsh')), c.of('t1')]).toEqual([[about('s1')], 's1 over']);
    // It left before anything else was told: by then that would have been.
    c.list(terminal('t1', 's2', 'zsh'));
    c.list(terminal('t1', null, 'zsh'));
    await vi.advanceTimersByTimeAsync(1999);
    expect(c.told()).toEqual([undefined]);
    await vi.advanceTimersByTimeAsync(1);
    expect(c.told()).toEqual([about('s2')]);
  });

  it('where the shell is always said to be in front, that says nothing: once nothing runs from it, or no Claude does after two seconds', async () => {
    const c = setup({ guessed: true });
    c.list(terminal('t1', 's1'), terminal('t2', 's9'));
    expect(c.list(terminal('t1', null), terminal('t2', null))).toEqual([undefined, undefined]);
    c.last.ended('t1'); c.last.ended('t1');
    expect([c.at.changes, c.told()]).toEqual([1, [about('s1'), undefined]]);
    await vi.advanceTimersByTimeAsync(2000);
    expect([c.at.changes, c.told()]).toEqual([2, [about('s1'), about('s9')]]);
    // Said of one whose session is there already, or was never there, it is nothing.
    c.list(terminal('t1', 's2'), terminal('t3', null));
    c.last.ended('t1'); c.last.ended('t3');
    expect([c.at.changes, c.told()]).toEqual([2, [undefined, undefined]]);
  });

  it('there a Claude that is still at the end of one is looked at again, less and less often', async () => {
    const c = setup({ guessed: true });
    c.at.left = false;
    c.list(terminal('t1', 's1'));
    c.list(terminal('t1', null));
    const looks: number[] = [];
    for (const ms of [1999, 1, 999, 1, 1999, 1, 600_000]) { await vi.advanceTimersByTimeAsync(ms); looks.push(c.at.looks); }
    expect([looks.slice(0, 6), looks[6]! > 10 && looks[6]! < 20, c.of('t1'), c.at.changes]).toEqual([[0, 1, 1, 2, 2, 3], true, 's1 between', 0]);
    c.at.left = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect([c.told(), c.at.changes, vi.getTimerCount()]).toEqual([[about('s1')], 1, 0]);
    // Another session is there while its processes are looked at.
    c.list(terminal('t1', 's2'));
    c.list(terminal('t1', null));
    Object.defineProperty(c.at, 'left', { get: () => { c.list(terminal('t1', 's3')); return true; } });
    await vi.advanceTimersByTimeAsync(5000);
    expect([c.told(), c.of('t1'), c.at.changes]).toEqual([[undefined], null, 1]);
  });

  it('a Claude that is started again there isn’t waited for', async () => {
    const c = setup();
    c.list(terminal('t1', 's1'));
    c.last.comes('t1');
    c.last.typed('t1', '/exit\r');
    // News of the session before it goes: nothing is told of it, but no other message is for that Claude.
    expect([c.list(terminal('t1', 's1')), c.of('t1')]).toEqual([[undefined], 's1 comes']);
    expect([c.list(terminal('t1', null, CLAUDE)), c.of('t1')]).toEqual([[coming('s1')], 's1 comes']);
    c.list(terminal('t1', 's1'));
    expect(c.of('t1')).toBeNull();
    // It is back: this end is one like any other.
    expect([c.list(terminal('t1', null, CLAUDE)), c.of('t1')]).toEqual([[undefined], 's1 between']);
    c.list(terminal('t1', null));
    const { changes } = c.at;
    c.last.comes('t1');
    expect([c.told(), c.at.changes - changes]).toEqual([[coming('s1')], 1]);
    // It is told that it won't.
    c.last.comesNot('t1');
    c.last.comesNot('t1');
    expect([c.told(), c.of('t1'), c.at.changes - changes]).toEqual([[about('s1')], 's1 over', 2]);
  });

  it('one that doesn’t come isn’t waited for longer than each step takes: Claude to leave, its command to be typed, another to begin', async () => {
    const c = setup(), at = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); return c.told()[0]; };
    c.list(terminal('t1', 's1'));
    c.last.comes('t1');
    await at(8000);
    c.list(terminal('t1', null));
    // Nothing was typed.
    expect([await at(13_000), await at(3000), c.at.changes]).toEqual([coming('s1'), about('s1'), 1]);
    c.last.comes('t1');
    c.last.typed('t1', '\x1b[200~claude --resume s1\x1b[201~');
    await at(3000);
    c.last.typed('t1', '\r');
    expect([await at(29_000), await at(4000), c.at.changes]).toEqual([coming('s1'), about('s1'), 3]);
    // Its session is what tells that it began.
    c.last.comes('t1');
    c.last.typed('t1', 'claude --resume s1\r');
    await at(29_000);
    c.list(terminal('t1', 's1'));
    expect([await at(60_000), c.of('t1'), c.at.changes]).toEqual([undefined, null, 4]);
  });

  it('a Claude that didn’t leave to be started again ends as any other later', async () => {
    const c = setup();
    c.list(terminal('t1', 's1'));
    c.last.comes('t1');
    await vi.advanceTimersByTimeAsync(11_000);
    expect(c.of('t1')).toBeNull();
    expect([c.list(terminal('t1', null, CLAUDE)), c.of('t1')]).toEqual([[undefined], 's1 between']);
    expect([c.list(terminal('t1', null)), c.of('t1')]).toEqual([[about('s1')], 's1 over']);
  });

  it('isn’t told any more where it goes on in another terminal', () => {
    const c = setup();
    c.list(terminal('t1', 's1'), terminal('t2', null));
    c.list(terminal('t1', null), terminal('t2', null));
    expect(c.list(terminal('t1', null), terminal('t2', 's1'))).toEqual([null, undefined]);
    expect(c.of('t1')).toBeNull();
    // Not when that one ends too either: it is there now.
    expect(c.list(terminal('t1', null), terminal('t2', null))).toEqual([null, about('s1')]);
    // Two Claudes on one conversation, and the first of them ends.
    c.list(terminal('t1', 's1'), terminal('t2', 's1'));
    expect(c.list(terminal('t1', null, CLAUDE), terminal('t2', 's1'))).toEqual([null, undefined]);
    expect(c.list(terminal('t1', 's3'), terminal('t2', 's1'))).toEqual([undefined, undefined]);
    expect(c.list(terminal('t1', null), terminal('t2', 's1'))).toEqual([about('s3'), undefined]);
  });

  it('one in which nothing was said is told apart: there is nothing of it to go on with', () => {
    const c = setup(), new_ = terminal('t1', 's1');
    new_.session!.lastMessageAt = null;
    c.list(new_);
    expect([c.list(terminal('t1', null)), c.last.of('t1')]).toMatchObject([[about('s1')], { empty: true }]);
    c.list(terminal('t1', 's1'));
    c.list(terminal('t1', null));
    expect(c.last.of('t1')).not.toHaveProperty('empty');
  });

  it('is known after Atelier restarts', () => {
    const c = setup({ kept: { t1: about('s1') } });
    expect([c.list(terminal('t1', null)), c.of('t1')]).toEqual([[about('s1')], 's1 over']);
  });

  it('a new terminal has the one it was started for before its Claude is there, with what waited where it was', () => {
    const c = setup(), fresh = terminal('t9', null);
    c.list(terminal('t1', 's1'), terminal('t2', 's2'));
    c.list(terminal('t1', null), terminal('t2', null), fresh);
    c.last.comes('t9', { ...about('s1'), path: '/h/s1.jsonl' });
    expect([c.told(), c.of('t9'), c.last.path('t9'), c.at.moved]).toEqual([[null, about('s2'), coming('s1')], 's1 comes', '/h/s1.jsonl', ['t1 to t9']]);
    expect(c.list(fresh)).toEqual([coming('s1')]);
    // Its command runs by itself there, and Claude takes its time to begin.
    vi.advanceTimersByTime(25_000);
    expect(c.told()).toEqual([coming('s1')]);
    c.list(terminal('t9', 's1'));
    expect([c.of('t9'), c.last.path('t9')]).toEqual([null, undefined]);
  });

  it('a terminal that is closed has nothing more to tell', () => {
    const c = setup();
    c.list(terminal('t1', 's1'));
    c.list(terminal('t1', null, CLAUDE));
    c.list();
    vi.advanceTimersByTime(5000);
    expect(c.at.changes).toBe(0);
  });

  it('off, what was kept is as if it weren’t there', () => {
    const c = setup({ on: false, kept: { t1: about('s1') } }), t = terminal('t1', null);
    c.last.comes('t1');
    expect([c.list(t), c.of('t1'), c.last.as(t) === t, c.at.changes]).toEqual([[undefined], null, true, 0]);
  });

  it('off, nothing is told and nothing kept; turned off, nothing of before is left', () => {
    const c = setup({ on: false }), all = [terminal('t1', 's1')];
    c.last.terminals(all);
    c.last.comes('t1');
    expect([c.last.apply(all) === all, c.book.size, c.of('t1')]).toEqual([true, 0, null]);
    c.at.on = true;
    c.list(terminal('t1', 's1'));
    c.list(terminal('t1', null, CLAUDE));
    c.at.on = false;
    c.last.off();
    vi.advanceTimersByTime(5000);
    expect([c.at.changes, c.of('t1')]).toEqual([0, null]);
  });
});

describe('a session that begins, in a terminal made for it', () => {
  const NEW = { sessionId: null, title: 'Terminal 1', cwd: SHOP, comes: true };
  /** Which of them open their chat by themselves. */
  const opens = (c: ReturnType<typeof setup>) => c.last.apply(c.at.list).filter((t) => t.opens === 'chat').map((t) => t.id);
  /** One made for it, `t9`, that was just told to begin. */
  const begun = (o: Parameters<typeof setup>[0] = {}, its: Partial<TerminalInfo> = {}, setUp?: boolean) => {
    const c = setup(o), t = { ...terminal('t9', null), ...its };
    c.list(t);
    c.last.begins(t, setUp);
    return { ...c, t };
  };

  it('has its chat from the first moment, with nothing in it, until its session is there', () => {
    const c = begun();
    expect([c.told(), c.of('t9'), c.last.path('t9'), c.at.changes, c.book.size]).toEqual([[NEW], 'null comes', null, 1, 0]);
    expect(c.last.as(c.t).session).toEqual({ sessionId: 'new:t9', cwd: SHOP, updatedAt: 0 });
    vi.advanceTimersByTime(25_000);
    expect(c.list(terminal('t9', null, CLAUDE))).toEqual([NEW]);
    expect([c.list(terminal('t9', 's9')), c.of('t9'), c.last.path('t9')]).toEqual([[undefined], null, undefined]);
    // From there on it is one like any other.
    expect([c.list(terminal('t9', null)), c.last.as(terminal('t9', null)).session]).toMatchObject([[about('s9')], { sessionId: 's9' }]);
  });

  it('its chat opens by itself until a window has shown it: also one that comes later, and one resumed from the history', () => {
    const c = begun();
    expect(opens(c)).toEqual(['t9']);
    c.list(terminal('t9', 's9'));
    expect(opens(c)).toEqual(['t9']);
    c.last.shown('t9');
    c.last.shown('t9');
    expect([opens(c), c.at.changes]).toEqual([[], 2]);
    c.list(terminal('t9', 's9'), terminal('t8', null));
    c.last.comes('t8', { ...about('s1'), path: null });
    expect(opens(c)).toEqual([]);
    c.last.opens('t8');
    expect(opens(c)).toEqual(['t8']);
  });

  it('that doesn’t come is nothing any more: its terminal is all there is', async () => {
    const nothing = (c: ReturnType<typeof begun>) => [c.told(), c.of('t9'), opens(c), c.last.as(c.at.list[0]!).session, c.at.nothing];
    // Its Claude ended before it began.
    const one = begun();
    one.list(terminal('t9', null, CLAUDE));
    expect(one.at.nothing).toEqual([]);
    one.list(terminal('t9', null));
    expect(nothing(one)).toEqual([[undefined], null, [], null, ['t9 none']]);
    // It is known not to begin.
    const two = begun(), { changes } = two.at;
    two.last.comesNot('t9');
    two.last.comesNot('t9');
    expect([...nothing(two), two.at.changes - changes]).toEqual([[undefined], null, [], null, ['t9 none'], 1]);
    // Or nothing did in its time.
    const three = begun();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(three.told()).toEqual([NEW]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(nothing(three)).toEqual([[undefined], null, [], null, ['t9 none']]);
    expect(vi.getTimerCount()).toBe(0);
    // One that is started again in vain is over, as it was.
    const four = setup();
    four.list(terminal('t1', 's1'));
    four.list(terminal('t1', null));
    four.last.comes('t1');
    await vi.advanceTimersByTimeAsync(16_000);
    expect([four.of('t1'), four.at.nothing]).toEqual(['s1 over', ['t1 over']]);
    // The one that is there is what was to come.
    const five = begun();
    five.list(terminal('t9', 's9'));
    five.list(terminal('t9', null));
    five.last.comesNot('t9');
    expect(five.at.nothing).toEqual([]);
  });

  it('while its Claude is there it is waited for: it may ask something first, as whether to trust a folder', async () => {
    const c = begun();
    c.list(terminal('t9', null, CLAUDE));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(c.told()).toEqual([NEW]);
    // It was told no.
    expect(c.list(terminal('t9', null))).toEqual([undefined]);
    // The same for one that is started again.
    c.list(terminal('t1', 's1'));
    c.list(terminal('t1', null));
    c.last.comes('t1');
    c.last.typed('t1', 'claude --resume s1\r');
    c.list(terminal('t1', null, CLAUDE));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(c.told()).toEqual([coming('s1')]);
    expect([c.list(terminal('t1', null)), c.of('t1')]).toEqual([[about('s1')], 's1 over']);
  });

  it('where only its processes tell that Claude is there, they are asked once its time is over', async () => {
    const c = begun({ guessed: true });
    c.at.left = false;
    await vi.advanceTimersByTimeAsync(31_000);
    expect([c.told(), c.at.looks]).toEqual([[NEW], 0]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(c.told()).toEqual([NEW]);
    expect(c.at.looks).toBeLessThan(20);
    c.at.left = true;
    await vi.advanceTimersByTimeAsync(20_000);
    expect([c.told(), c.of('t9'), vi.getTimerCount()]).toEqual([[undefined], null, 0]);
  });

  it('what it asks may be left there for hours: they are asked less and less, until a key answers it', async () => {
    const c = begun({ guessed: true });
    c.at.left = false;
    await vi.advanceTimersByTimeAsync(8 * 3_600_000);
    expect(c.told()).toEqual([NEW]);
    expect(c.at.looks).toBeLessThan(500);
    c.last.typed('t9', '\r');
    c.at.left = true;
    await vi.advanceTimersByTimeAsync(6000);
    expect([c.told(), c.at.nothing]).toEqual([[undefined], ['t9 none']]);
    // What comes of a key may take its time too.
    const slow = begun({ guessed: true });
    slow.at.left = false;
    await vi.advanceTimersByTimeAsync(3_600_000);
    const { looks } = slow.at;
    slow.last.typed('t9', '\r');
    await vi.advanceTimersByTimeAsync(16_000);
    expect(slow.at.looks - looks).toBe(2);
  });

  it('one that is at its prompt and told of no session never does, as where hooks are off: it is a terminal like any other', async () => {
    for (const guessed of [false, true]) {
      const c = begun({ guessed });
      c.at.left = false;
      if (!guessed) c.list(terminal('t9', null, CLAUDE));
      // It asks something first, and somebody takes their time.
      await vi.advanceTimersByTimeAsync(120_000);
      expect([c.told(), c.at.nothing]).toEqual([[NEW], []]);
      c.at.ready = true;
      await vi.advanceTimersByTimeAsync(61_000);
      expect([c.told(), c.at.nothing, vi.getTimerCount()]).toEqual([[undefined], ['t9 none'], 0]);
      // It has half a minute for that at first: what it draws may be there before its session is told.
      const quick = begun({ guessed });
      Object.assign(quick.at, { left: false, ready: true });
      if (!guessed) quick.list(terminal('t9', null, CLAUDE));
      await vi.advanceTimersByTimeAsync(31_000);
      expect(quick.told()).toEqual([NEW]);
      quick.list(terminal('t9', 's9'));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(quick.at.nothing).toEqual([]);
    }
  });

  it('comes once its worktree is set up, however long that takes, and Claude is there: a set-up that failed leaves the same shell', async () => {
    const c = begun({}, { settingUp: true });
    expect([c.told(), c.of('t9'), opens(c)]).toEqual([[undefined], null, ['t9']]);
    await vi.advanceTimersByTimeAsync(600_000);
    c.list(c.t);
    expect(c.list(terminal('t9', null))).toEqual([undefined]);
    await vi.advanceTimersByTimeAsync(3000);
    expect([c.list(terminal('t9', null, CLAUDE)), c.of('t9'), opens(c)]).toEqual([[NEW], 'null comes', ['t9']]);
    // It has its time from there on.
    await vi.advanceTimersByTimeAsync(300_000);
    expect(c.told()).toEqual([NEW]);
    expect([c.list(terminal('t9', null)), opens(c), c.at.nothing]).toEqual([[undefined], [], ['t9 none']]);
    // Where nothing tells that it is there but its session, its chat comes with that.
    const windows = begun({ guessed: true }, { settingUp: true });
    expect([windows.list(terminal('t9', null)), windows.list(terminal('t9', 's9')), opens(windows)]).toEqual([[undefined], [undefined], ['t9']]);
    // Nothing began.
    const failed = begun({}, { settingUp: true });
    expect(failed.list(terminal('t9', null))).toEqual([undefined]);
    failed.last.comesNot('t9');
    expect([failed.told(), opens(failed)]).toEqual([[undefined], []]);
    const unheard = begun({}, { settingUp: true });
    unheard.list(terminal('t9', null));
    await vi.advanceTimersByTimeAsync(31_000);
    expect(opens(unheard)).toEqual(['t9']);
    await vi.advanceTimersByTimeAsync(2000);
    expect([opens(unheard), unheard.at.nothing]).toEqual([[], ['t9 none']]);
  });

  it('and so where atelierd doesn’t tell that it is being set up: for as long as something else than Claude runs there', async () => {
    for (const guessed of [false, true]) {
      const c = begun({ guessed }, {}, true);
      Object.assign(c.at, { alone: false, left: true });
      expect([c.told(), c.of('t9'), opens(c)]).toEqual([[undefined], null, ['t9']]);
      c.list(terminal('t9', null, guessed ? 'pwsh' : 'npm'));
      await vi.advanceTimersByTimeAsync(600_000);
      // A script of its own looks like the shell it is run from.
      c.list(terminal('t9', null));
      await vi.advanceTimersByTimeAsync(600_000);
      expect([c.told(), c.of('t9'), opens(c), c.at.nothing]).toEqual([[undefined], null, ['t9'], []]);
      if (!guessed) expect([c.list(terminal('t9', null, CLAUDE)), c.of('t9')]).toEqual([[NEW], 'null comes']);
      expect([c.list(terminal('t9', 's9')), opens(c), c.at.nothing]).toEqual([[undefined], ['t9'], []]);
      // It failed: nothing runs there any more.
      const failed = begun({ guessed }, {}, true);
      Object.assign(failed.at, { alone: false, left: true });
      await vi.advanceTimersByTimeAsync(40_000);
      failed.at.alone = true;
      await vi.advanceTimersByTimeAsync(60_000);
      expect([failed.told(), opens(failed), failed.at.nothing]).toEqual([[undefined], [], ['t9 none']]);
    }
  });

  it('begins in its terminal where that is what was chosen, or with the chat off; and turned off, nothing of it is left', () => {
    for (const o of [{ first: false }, { on: false }]) {
      const c = begun(o);
      c.last.opens('t9');
      expect([c.told(), c.of('t9'), opens(c), c.at.changes, vi.getTimerCount()]).toEqual([[undefined], null, [], 0, 0]);
    }
    const c = begun();
    c.at.on = false;
    c.last.off();
    c.at.on = true;
    expect([c.told(), c.of('t9'), opens(c)]).toEqual([[undefined], null, []]);
  });

  it('a terminal closed meanwhile is forgotten', () => {
    const c = begun();
    c.list();
    expect([c.of('t9'), c.last.apply([c.t])[0]!.opens, vi.getTimerCount()]).toEqual([null, undefined, 0]);
  });
});

describe('a terminal as the chat reads it', () => {
  it('has its conversation, be its Claude there or not', () => {
    const c = setup(), there = terminal('t1', 's1');
    c.list(there, terminal('t2', null));
    expect(c.last.as(there)).toBe(there);
    const over = terminal('t1', null, CLAUDE);
    c.list(over, terminal('t2', null));
    expect(c.last.as(over)).toMatchObject({ id: 't1', projectRoot: SHOP, session: { sessionId: 's1', cwd: `${SHOP}/api` } });
    expect(c.last.as(c.at.list[1]!).session).toBeNull();
  });
});

describe('whether Claude can be started again in the shell it left', () => {
  const ended = (o: { guessed?: boolean } = {}) => { const c = setup(o); c.list(terminal('t1', 's1')); c.list(terminal('t1', null)); return c; };
  /** The answer may take as long as what is in front there takes to be told. */
  const free = async (c: ReturnType<typeof setup>, id = 't1') => { const is = c.last.free(id); await vi.advanceTimersByTimeAsync(2000); return is; };

  it('it can where that shell waits, and nothing is written on its line', async () => {
    const c = ended();
    expect(await free(c)).toBe(true);
    c.last.typed('t1', 'git st');
    expect(await free(c)).toBe(false);
    c.last.typed('t1', '\r');
    expect(await free(c)).toBe(true);
    // A command of before, called back and given up.
    c.last.typed('t1', '\x1b[A');
    expect(await free(c)).toBe(false);
    c.last.typed('t1', '\x03');
    expect(await free(c)).toBe(true);
    // What a terminal says by itself isn't written there.
    c.last.typed('t1', '\x1b[I'); c.last.typed('t1', '\x1b[?1;2c');
    expect(await free(c)).toBe(true);
    c.last.typed('t1', '\x1b[200~ls\r\x1b[201~');
    expect(await free(c)).toBe(false);
  });

  it('what a command just given there runs is waited for: it is told a moment late', async () => {
    const c = ended();
    c.last.typed('t1', 'vim a.txt\r');
    const is = c.last.free('t1');
    await vi.advanceTimersByTimeAsync(1000);
    c.list(terminal('t1', null, 'vim'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await is).toBe(false);
    // Another Claude came and went meanwhile: what was asked was of the one before.
    c.list(terminal('t1', null));
    c.last.typed('t1', 'claude --resume s1\r');
    const other = c.last.free('t1');
    c.list(terminal('t1', 's1'));
    c.list(terminal('t1', null));
    await vi.advanceTimersByTimeAsync(2000);
    expect([await other, await free(c)]).toEqual([false, true]);
  });

  it('what was written to Claude isn’t on the shell’s line, unless it was just as it ended', async () => {
    const c = setup();
    c.list(terminal('t1', 's1'), terminal('t2', 's2'));
    c.last.typed('t1', 'a message not sent'); c.last.typed('t2', 'a message not sent');
    await vi.advanceTimersByTimeAsync(10_000);
    // Claude died, and its shell is noticed only now. What a terminal says by itself is nobody's typing.
    c.last.typed('t2', 'ls'); c.last.typed('t1', '\x1b[I');
    await vi.advanceTimersByTimeAsync(1000);
    c.list(terminal('t1', null), terminal('t2', null));
    expect([await free(c), await free(c, 't2')]).toEqual([true, false]);
  });

  it('not with something else in front, with its Claude there, or where nobody saw it end', async () => {
    const c = ended();
    c.list(terminal('t1', null, 'node'));
    expect(await free(c)).toBe(false);
    c.list(terminal('t1', 's2'));
    expect(await free(c)).toBe(false);
    // It hangs at its end.
    c.list(terminal('t1', null, CLAUDE));
    await vi.advanceTimersByTimeAsync(3000);
    expect([c.of('t1'), await free(c)]).toEqual(['s2 between', false]);
    // What was typed with the chat off wasn't heard.
    const off = setup({ on: false });
    off.last.typed('t1', 'ls');
    off.at.on = true;
    off.list(terminal('t1', 's1')); off.list(terminal('t1', null));
    expect(await free(off)).toBe(true);
    const later = setup({ kept: { t1: about('s1') } });
    later.list(terminal('t1', null));
    expect([await free(later), await free(later, 't7')]).toEqual([false, false]);
  });

  it('nor where it waits for the rest of what was typed there, as after a quote that isn’t closed', async () => {
    const c = ended();
    c.at.open = true;
    // Nobody has typed there yet: whatever its prompt looks like, that is what it is.
    expect([await free(c), c.at.read]).toEqual([true, 0]);
    c.last.typed('t1', 'git commit -m "first line\r');
    expect(await free(c)).toBe(false);
    c.at.open = false;
    expect(await free(c)).toBe(true);
    // Something is typed while its screen is read; or that can't be read.
    Object.defineProperty(c.at, 'open', { configurable: true, get: () => { c.last.typed('t1', 'ls'); return false; } });
    expect(await free(c)).toBe(false);
    c.last.typed('t1', '\r');
    Object.defineProperty(c.at, 'open', { get: () => { throw new Error('gone'); } });
    expect(await free(c)).toBe(false);
  });

  it('where the shell is always said to be in front, its processes tell', async () => {
    const c = ended({ guessed: true });
    expect(await free(c)).toBe(true);
    c.at.alone = false;
    expect(await free(c)).toBe(false);
    // Something is typed while they are looked at.
    Object.defineProperty(c.at, 'alone', { get: () => { c.last.typed('t1', 'ls'); return true; } });
    expect(await free(c)).toBe(false);
  });

  it('it can in a terminal made for it whose Claude never came', async () => {
    const c = setup();
    c.last.comes('t9', { ...about('s1'), path: null });
    c.list(terminal('t9', null));
    await vi.advanceTimersByTimeAsync(60_000);
    expect([c.of('t9'), await free(c, 't9')]).toEqual(['s1 over', true]);
  });
});
