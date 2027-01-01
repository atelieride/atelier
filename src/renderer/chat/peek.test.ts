import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NOT_LIVE, type LiveState } from '@shared/chat/live';
import type { Pending } from '@shared/chat/pending';
import type { TerminalInfo } from '@shared/protocol';
import { EMPTY, type Draft } from './draft';
import { Peeks, whatWaits, type Waits } from './peek';

const live = (o: Partial<LiveState> = {}): LiveState => ({ ...NOT_LIVE, bridge: 'on', ...o });
const MENU = live({ status: 'waiting', waiting: 'dialog open' }), ASKS = live({ status: 'waiting', waiting: 'permission prompt' }), WORKS = live({ status: 'busy' });
const row = (is: Pending['is'], o: Partial<Pending> = {}): Pending => ({ key: 'k', text: '/config', as: 'command', images: [], is, ...o });
const term = (session: object | null = {}, o: object = {}) => ({ session: session && { state: 'idle', waitingFor: null, ...session }, asleep: null, ...o }) as unknown as TerminalInfo;

describe('what of Claude Code’s waits for a person', () => {
  const waits = (o: { term?: TerminalInfo; live?: LiveState; pending?: Pending[]; seen?: boolean } = {}): Waits =>
    whatWaits(o.term ?? term(), { live: o.live ?? live(), pending: o.pending ?? [] }, o.seen ?? false);

  test('a menu that its bridge tells of, and what it asks', () => {
    expect([waits(), waits({ live: MENU }), waits({ live: ASKS }), waits({ live: live({ status: 'waiting' }) })]).toEqual([null, 'menu', 'request', 'request']);
    // The hooks tell of a request also where no bridge is.
    const asks = term({ state: 'waiting', waitingFor: 'permission' });
    expect(waits({ live: live({ bridge: 'restart' }), term: asks })).toBe('request');
    // One that is there knows better: they are late.
    expect(waits({ live: WORKS, term: asks })).toBeNull();
  });

  test('a menu that nobody tells of, where the screen shows one: while Claude works, or with no bridge', () => {
    expect([waits({ live: WORKS, seen: true }), waits({ live: live({ bridge: 'restart' }), seen: true })]).toEqual(['menu', 'menu']);
    // At rest the bridge would have told.
    expect(waits({ seen: true })).toBeNull();
    // Main found something over the box.
    expect([waits({ pending: [row('menu')] }), waits({ pending: [row('working')] })]).toEqual(['menu', null]);
  });

  test('a request that came under a panel waits behind it', () => {
    expect([waits({ live: ASKS, seen: true }), waits({ live: ASKS })]).toEqual(['menu', 'request']);
  });

  test('before there is a session, what Claude Code asks first; once it is over, nothing', () => {
    const over = { sessionId: 's1', title: 'Fix', cwd: '/p' }, comes = term(null, { over: { ...over, sessionId: null, comes: true } });
    expect([waits({ term: comes }), waits({ term: comes, seen: true }), waits({ term: term(null, { over }), seen: true })]).toEqual([null, 'menu', null]);
  });

  test('nothing does where there is no session, or it sleeps', () => {
    expect([waits({ live: MENU, term: term(null) }), waits({ live: MENU, term: term({}, { asleep: { at: 1 } }) }), whatWaits(undefined, { live: MENU, pending: [] }, true)]).toEqual([null, null, null]);
  });
});

/** The peeks of a window with the chats of `a` and `b`. */
function peeks() {
  let up: string[] = [], draft: Draft = EMPTY, closes: (ok: boolean) => void = () => {};
  const asked: string[] = [], fronts = new Set(['a', 'b']);
  const all = new Peeks({
    up: () => up, show: (ids) => { up = ids; }, draft: () => draft, front: (id) => fronts.has(id),
    close: (id) => { asked.push(id); return new Promise((r) => { closes = r; }); }
  });
  const on = (o: { waits?: Waits; drawn?: boolean; pending?: Pending[]; changes?: boolean; ended?: boolean; comes?: boolean } = {}) => all.hears('a', { waits: null, drawn: true, pending: [], changes: false, ended: false, ...o });
  on();
  return {
    all, on, asked, fronts,
    get up() { return up.includes('a'); }, get list() { return up; }, get others() { return up.filter((id) => id !== 'a'); },
    get says() { return all.menus.get('a') === true; },
    write: (text: string) => { draft = { ...EMPTY, text }; },
    closes: () => closes, closed: async (ok = true) => { closes(ok); await vi.advanceTimersByTimeAsync(0); }
  };
}
const after = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('the terminal over its chat', () => {
  test('comes by itself for a panel that a command of the chat’s opens, and goes with it', () => {
    const p = peeks();
    p.on({ pending: [row('going')] });
    after(30);
    p.on({ waits: 'menu', pending: [row('going')] });
    expect([p.up, p.says]).toEqual([true, true]);
    p.on({ waits: 'menu' });
    after(60_000);
    expect(p.up).toBe(true);
    p.on();
    after(50);
    expect([p.up, p.says]).toEqual([false, false]);
  });

  test('also for one that a change of the mode opens, and for whoever says that something was done', () => {
    const p = peeks(), q = peeks();
    p.on({ changes: true });
    after(200);
    p.on({ changes: true, waits: 'menu' });
    q.all.acted('a');
    q.on({ waits: 'menu' });
    expect([p.up, q.up]).toEqual([true, true]);
  });

  test('not for a menu that nobody opened from here: that is only said', () => {
    const p = peeks();
    p.on({ waits: 'menu' });
    after(5000);
    expect([p.up, p.says]).toEqual([false, true]);
    // Nor two seconds after.
    const q = peeks();
    q.all.acted('a');
    after(2001);
    q.on({ waits: 'menu' });
    expect([q.up, q.says]).toEqual([false, true]);
    // Nor for something done since.
    q.all.acted('a');
    q.on({ waits: 'menu' });
    expect(q.up).toBe(false);
  });

  test('never for what Claude asks: the chat says it', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'request' });
    after(1000);
    expect([p.up, p.says]).toEqual([false, false]);
  });

  test('not where the person went on writing: the next letters would be the panel’s', () => {
    const p = peeks();
    p.on({ pending: [row('going')] });
    p.write('And th');
    p.on({ waits: 'menu', pending: [row('going')] });
    expect([p.up, p.says]).toEqual([false, true]);
  });

  test('not for a command that waited for its turn; one whose session was woken for it is as if it had gone at once', () => {
    for (const [is, up] of [['working', false], ['step', false], ['answer', false], ['stopped', false], ['waking', true]] as const) {
      const p = peeks();
      p.on({ pending: [row(is)] });
      after(9000);
      p.on({ pending: [row('going')] });
      p.on({ waits: 'menu', pending: [row('going')] });
      expect([is, p.up, p.says]).toEqual([is, up, true]);
    }
  });

  test('for one that waited a moment only: it was given just now, if nothing was written since', () => {
    for (const [ms, words, up] of [[1900, '', true], [2100, '', false], [500, 'And th', false]] as const) {
      const p = peeks();
      p.on({ pending: [row('menu')] });
      after(ms);
      p.write(words);
      p.on({ pending: [row('going')] });
      after(300);
      p.on({ waits: 'menu', pending: [row('going')] });
      expect([ms, words, p.up, p.says]).toEqual([ms, words, up, true]);
    }
  });

  test('for one that takes its time to go in, as it does while someone types in the terminal: it is of that as long as it goes, and just after', () => {
    const p = peeks();
    p.on({ pending: [row('going')] });
    after(9000);
    p.on({ waits: 'menu', pending: [row('going')] });
    expect([p.up, p.says]).toEqual([true, true]);
    for (const [ms, up] of [[1900, true], [2100, false]] as const) {
      const q = peeks();
      q.on({ pending: [row('going')] });
      after(9000);
      q.on();
      after(ms);
      q.on({ waits: 'menu' });
      expect([ms, q.up]).toEqual([ms, up]);
    }
  });

  test('not for one that went into Claude’s own line and has its turn much later', () => {
    const p = peeks();
    p.on({ pending: [row('going')] });
    after(300);
    p.on({ pending: [row('step')] });
    after(9000);
    p.on({ waits: 'menu', pending: [row('step')] });
    expect([p.up, p.says]).toEqual([false, true]);
  });

  test('a command that was going when its chat came on screen wasn’t given here, nor were words', () => {
    const p = peeks();
    p.all.hears('b', { waits: null, drawn: true, changes: false, ended: false, pending: [row('going')] });
    p.all.hears('b', { waits: 'menu', drawn: true, changes: false, ended: false, pending: [row('going')] });
    p.on({ pending: [row('going', { as: 'words' })] });
    p.on({ waits: 'menu' });
    expect([p.others, p.up]).toEqual([[], false]);
  });

  test('comes once its panel is drawn, or soon where that can’t be told', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu', drawn: false });
    after(40);
    expect(p.up).toBe(false);
    p.on({ waits: 'menu', drawn: true });
    expect(p.up).toBe(true);
    const q = peeks();
    q.all.acted('a');
    q.on({ waits: 'menu', drawn: false });
    after(249);
    expect(q.up).toBe(false);
    after(1);
    expect(q.up).toBe(true);
  });

  test('not for a panel that is gone as soon as it is there', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu', drawn: false });
    after(10);
    p.on();
    after(1000);
    expect([p.up, p.says]).toEqual([false, false]);
  });

  test('stays for a panel that opens another', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu' });
    p.on();
    after(49);
    p.on({ waits: 'menu' });
    after(5000);
    expect([p.up, p.says]).toEqual([true, true]);
  });

  test('stays for a panel that a request comes under, though its screen is read a moment after that is told', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu' });
    p.on({ waits: 'request' });
    after(49);
    p.on({ waits: 'menu' });
    after(5000);
    expect([p.up, p.says]).toEqual([true, true]);
  });

  test('opened by hand, for a request, goes when that is over, whatever opens there meanwhile', () => {
    const p = peeks();
    // There was something else before.
    p.on({ waits: 'menu' });
    p.on({ waits: 'request' });
    after(50);
    p.all.open('a');
    p.all.open('a');
    expect(p.list).toEqual(['a']);
    p.on({ waits: 'menu' });
    p.on({ waits: 'request' });
    after(1000);
    expect(p.up).toBe(true);
    p.on();
    after(50);
    expect(p.up).toBe(false);
  });

  test('for a panel goes also where only a request is left: that is in the chat', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu' });
    p.on({ waits: 'request' });
    after(50);
    expect([p.up, p.says]).toEqual([false, false]);
  });

  test('goes with its Claude, also where nothing was waited for: there is only a shell there then', () => {
    const p = peeks();
    p.all.open('a');
    after(60_000);
    p.on({ ended: true });
    expect(p.up).toBe(false);
    // Asked for after that, it is there.
    p.all.open('a');
    p.on({ ended: true, pending: [row('stopped')] });
    after(60_000);
    expect(p.up).toBe(true);
    // And for the next one.
    p.on();
    expect(p.up).toBe(true);
    p.on({ ended: true });
    expect(p.up).toBe(false);
  });

  test('opened with nothing there stays until it is closed, or for the first thing that comes', () => {
    const p = peeks();
    p.all.open('a');
    after(60_000);
    expect(p.up).toBe(true);
    p.on({ waits: 'menu' });
    p.on();
    after(50);
    expect(p.up).toBe(false);
    // For that alone, not for what Claude asks after it.
    p.all.open('a');
    p.on({ waits: 'menu' });
    p.on({ waits: 'request' });
    after(50);
    expect(p.up).toBe(false);
  });

  test('of one session says nothing of the others', () => {
    const p = peeks();
    p.all.hears('b', { waits: 'menu', drawn: true, changes: false, ended: false, pending: [] });
    p.all.open('b');
    p.all.open('a');
    p.all.close('a');
    expect([p.up, p.others]).toEqual([false, ['b']]);
  });
});

describe('a chat whose Claude isn’t there yet', () => {
  const none: Pending[] = [], given = [row('waking', { as: 'words', text: 'Fix the total' })];
  /** One that has been coming for a while. */
  const coming = () => { const p = peeks(); p.on({ comes: true, ended: true, pending: none }); after(20_000); return p; };
  const asks = { comes: true, ended: true, waits: 'menu' as const, pending: none };

  test('what Claude Code asks first comes up by itself, however late, and stays from one question to the next, until the session is there', () => {
    const p = coming();
    p.on(asks);
    expect([p.up, p.says]).toEqual([true, true]);
    p.on({ ...asks, waits: null, drawn: false });
    after(5000);
    expect([p.up, p.says]).toEqual([true, true]);
    p.on();
    after(100);
    expect([p.up, p.says]).toEqual([false, false]);
  });

  test('also what it asks as soon as it is there, not what opens later', () => {
    for (const [late, up] of [[1000, true], [3000, false]] as const) {
      const p = coming();
      p.on();
      after(late);
      p.on({ waits: 'menu' });
      expect([late, p.up, p.says]).toEqual([late, up, true]);
      p.on();
      after(2000);
      p.on({ waits: 'menu' });
      expect([late, 'again', p.up]).toEqual([late, 'again', false]);
    }
  });

  test('not over what is being written: it is said, and comes once that is sent', () => {
    const p = coming();
    p.write('Fix the total');
    p.on(asks);
    expect([p.up, p.says]).toEqual([false, true]);
    p.write('Fix the total, please');
    p.on(asks);
    expect(p.up).toBe(false);
    p.write('');
    p.on({ ...asks, pending: given });
    after(999);
    p.on({ ...asks, pending: given });
    expect(p.up).toBe(false);
    after(1);
    expect(p.up).toBe(true);
  });

  test('nor over what was there before, as in a window that is loaded anew, or for a session started again', () => {
    const p = peeks();
    p.write('Half a mess');
    p.on({ comes: true, ended: true, pending: none });
    after(20_000);
    p.on(asks);
    after(5000);
    expect([p.up, p.says]).toEqual([false, true]);
  });

  test('one who goes on with the next message at once is let write: it comes after that one', () => {
    const p = coming();
    p.write('Fix the total');
    p.on(asks);
    p.write('');
    p.on({ ...asks, pending: given });
    after(600);
    p.write('and');
    after(5000);
    expect([p.up, p.says]).toEqual([false, true]);
    p.write('');
    p.on({ ...asks, pending: [...given, row('waking', { key: 'k2', as: 'words', text: 'and the tax' })] });
    after(1000);
    expect(p.up).toBe(true);
  });

  test('sent before anything was asked, it comes just the same: at once, or as soon as the hands are still', () => {
    const p = coming(), sent = { ...asks, waits: null, drawn: false, pending: given };
    p.on(sent);
    after(700);
    p.on({ ...asks, pending: given });
    after(299);
    expect(p.up).toBe(false);
    after(1);
    expect(p.up).toBe(true);
    const later = coming();
    later.on(sent);
    after(1000);
    later.on({ ...asks, pending: given });
    expect(later.up).toBe(true);
  });

  test('put away, nothing is typed there, which would end that Claude: it is still said, and is back for the next message alone', () => {
    const p = coming();
    p.on(asks);
    p.all.close('a');
    expect([p.up, p.says, p.asked]).toEqual([false, true, []]);
    p.on(asks);
    after(1000);
    p.on({ ...asks, waits: null, drawn: false });
    p.on(asks);
    expect([p.up, p.says]).toEqual([false, true]);
    p.on({ ...asks, pending: given });
    after(1000);
    expect(p.up).toBe(true);
  });
});

describe('closing it', () => {
  test('closes a panel that was opened from the chat, which says nothing of it from then on', async () => {
    const p = peeks();
    p.on({ pending: [row('going')] });
    p.on({ waits: 'menu' });
    p.all.close('a');
    expect([p.up, p.says, p.asked]).toEqual([false, false, ['a']]);
    await p.closed();
    p.on({ waits: 'menu', drawn: false });
    expect(p.says).toBe(false);
    p.on();
    after(50);
    // The next one is another.
    p.on({ waits: 'menu' });
    expect([p.up, p.says]).toEqual([false, true]);
  });

  test('that stays open: the chat has its button again', async () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu' });
    p.all.close('a');
    await p.closed(false);
    expect([p.up, p.says]).toEqual([false, true]);
    // Or it said it was closed, and there one is.
    p.all.open('a');
    p.all.close('a');
    await p.closed();
    expect(p.says).toBe(false);
    after(1000);
    expect([p.up, p.says, p.asked]).toEqual([false, true, ['a', 'a']]);
  });

  test('one closing says nothing of the next', async () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu' });
    p.all.close('a');
    const first = p.closes();
    p.on();
    after(50);
    p.all.acted('a');
    p.on({ waits: 'menu' });
    p.all.close('a');
    first(false);
    await vi.advanceTimersByTimeAsync(0);
    expect([p.asked, p.says]).toEqual([['a', 'a'], false]);
  });

  test('closes one opened by a command that waited too', () => {
    const p = peeks();
    p.on({ pending: [row('working')] });
    p.on({ pending: [row('going')] });
    p.on({ waits: 'menu' });
    p.all.open('a');
    p.all.close('a');
    expect(p.asked).toEqual(['a']);
  });

  test('the next one, given while that goes, is another one: it comes up too', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu' });
    p.all.close('a');
    // A moment with nothing there isn't another one yet.
    p.on();
    p.on({ waits: 'menu' });
    expect([p.up, p.says]).toEqual([false, false]);
    p.all.acted('a');
    p.on();
    p.on({ waits: 'menu' });
    expect([p.up, p.says]).toEqual([true, true]);
    p.all.close('a');
    expect(p.asked).toEqual(['a', 'a']);
  });

  test('only puts it away where the menu came by itself, or Claude asks something', () => {
    const p = peeks(), q = peeks();
    p.on({ waits: 'menu' });
    p.all.open('a');
    p.all.close('a');
    expect([p.up, p.says]).toEqual([false, true]);
    q.all.acted('a');
    q.on({ waits: 'request' });
    q.all.open('a');
    q.all.close('a');
    after(5000);
    expect([p.asked, q.asked, q.up]).toEqual([[], [], false]);
  });

  test('it doesn’t come back by itself for the same one', () => {
    const p = peeks();
    p.on({ waits: 'menu' });
    p.all.open('a');
    p.all.close('a');
    p.all.acted('a');
    p.on({ waits: 'menu' });
    after(1000);
    expect(p.up).toBe(false);
  });
});

describe('a chat that is left', () => {
  test('for another session has it again as it was, or not if that is over', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu' });
    p.all.leaves('a');
    after(5000);
    expect(p.up).toBe(true);
    p.on({ waits: 'menu' });
    after(5000);
    expect(p.up).toBe(true);
    p.all.leaves('a');
    p.on();
    after(50);
    expect(p.up).toBe(false);
  });

  test('for its terminal has none when it is back', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu' });
    p.fronts.delete('a');
    p.all.leaves('a');
    expect([p.up, p.says]).toEqual([false, false]);
    p.fronts.add('a');
    p.on({ waits: 'menu' });
    after(1000);
    expect([p.up, p.says]).toEqual([false, true]);
  });

  test('for its terminal while what was opened there closes: nothing is said of it later, whether it closed or not', async () => {
    for (const done of [true, false]) {
      const p = peeks();
      p.all.acted('a');
      p.on({ waits: 'menu' });
      p.all.close('a');
      p.fronts.delete('a');
      p.all.leaves('a');
      await p.closed(done);
      after(3000);
      expect([done, p.says]).toEqual([done, false]);
    }
  });

  test('is on screen or not', () => {
    const p = peeks();
    expect([p.all.isHere('a'), p.all.isHere('b')]).toEqual([true, false]);
    p.all.leaves('a');
    expect(p.all.isHere('a')).toBe(false);
    p.on();
    expect(p.all.isHere('a')).toBe(true);
  });

  test('for good, without a word: its terminal is up no more once another one is', () => {
    const p = peeks();
    p.all.open('a');
    p.fronts.delete('a');
    p.all.open('b');
    expect(p.list).toEqual(['b']);
  });

  test('on its way: what was done there opens nothing in the next one', () => {
    const p = peeks();
    p.all.acted('a');
    p.on({ waits: 'menu', drawn: false });
    p.all.leaves('a');
    after(1000);
    expect(p.up).toBe(false);
    p.on({ waits: 'menu' });
    expect([p.up, p.says]).toEqual([false, true]);
  });

  test('and come back to at once: the panel that was opened there comes, and closes from there', () => {
    const p = peeks();
    p.on({ pending: [row('going')] });
    p.all.leaves('a');
    after(1500);
    p.on({ waits: 'menu' });
    expect(p.up).toBe(true);
    p.all.close('a');
    expect(p.asked).toEqual(['a']);
  });
});
