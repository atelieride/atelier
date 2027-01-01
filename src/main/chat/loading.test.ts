import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import type { ManagedPlugins } from './claude-install';
import type { Started } from './book';
import { BridgeLoading, type Shown } from './loading';
import type { Kind } from './plugin';

type Term = Pick<TerminalInfo, 'session' | 'settingUp' | 'foreground'>;
const session = { sessionId: 's' } as TerminalInfo['session'];
const PLAIN = "claude --name='One'", REFUSED = 'Error: --plugin-dir is disabled by your organization’s managed settings (disableSideload\nFlags)';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function setup(w: { windows?: boolean } = {}) {
  const o = { on: true, version: '2.1.358' as string | null, managed: 'free' as ManagedPlugins, broken: false, alone: true, asks: [] as (string | undefined)[] };
  const term: { now: Term | undefined } = { now: { session: null, foreground: 'zsh' } };
  const screen: Shown = { text: `${PLAIN} --plugin-dir '/x'\nsomething went wrong\n~ › `, atPrompt: true, before: '~ › ' };
  const kinds: Kind[] = [], ran: string[] = [], pasted: boolean[] = [], told: unknown[] = [], log: string[] = [], looks: string[] = [], asked: string[] = [], never: string[] = [], book = new Map<string, Started>();
  const loading = new BridgeLoading({
    on: () => o.on,
    version: async () => o.version,
    managed: async (dir) => { asked.push(dir); return o.managed; },
    dir: async (kind) => { kinds.push(kind); if (o.broken) throw new Error('no room'); return `/h/plugin-${kind}`; },
    terminal: () => term.now,
    screen: async (id) => { looks.push(id); return { ...screen }; },
    alone: async (_, dir) => { o.asks.push(dir); return o.alone; },
    guessed: !!w.windows,
    run: (id, command, paste) => { ran.push(command); pasted.push(paste); loading.typed(id, `\x1b[200~${command}\x1b[201~\r`); },
    known: (id) => book.get(id),
    started: (id, s) => { told.push([id, s]); if (s) book.set(id, s); else book.delete(id); },
    nothing: (id) => { never.push(id); },
    log: (m) => log.push(m)
  });
  return { loading, o, term, screen, kinds, ran, pasted, told, log, looks, asked, never, book, pass: (ms: number) => vi.advanceTimersByTimeAsync(ms) };
}

describe('how a session starts', () => {
  it('with the bridge’s folder as the last flag', async () => {
    const { loading, kinds, told, asked } = setup();
    const start = await loading.start('/Users/me/.claude');
    expect(start.flags).toEqual([['--plugin-dir', '/h/plugin-full']]);
    start.in('t1', PLAIN);
    expect([kinds, told, asked]).toEqual([['full'], [['t1', { dir: '/h/plugin-full', why: null }]], ['/Users/me/.claude']]);
  });

  it('turned off, what was followed isn’t any more; turned on, the next list is the first one', async () => {
    const { loading, o, term, looks, ran, told, book, pass } = setup();
    loading.terminals([]);
    (await loading.start('/c')).in('t1', PLAIN);
    o.on = false;
    loading.off();
    await pass(60_000);
    expect([looks, ran]).toEqual([[], []]);
    // Its Claude came and went meanwhile, and nobody was told.
    o.on = true;
    told.length = 0;
    term.now = { session: null, foreground: 'zsh' };
    loading.terminals([{ id: 't1', ...term.now }]);
    expect([told, book.size]).toEqual([[['t1', null]], 0]);
  });

  it('as it always has with the chat off: nothing is read, nothing kept', async () => {
    const { loading, o, kinds, told, asked, looks, pass } = setup();
    o.on = false;
    const start = await loading.start('/c');
    start.in('t1', PLAIN);
    await pass(60_000);
    expect([start.flags, kinds, told, asked, looks]).toEqual([[], [], [], [], []]);
  });

  it('with the requests alone when Claude Code is old, or keeps modules out', async () => {
    const { loading, o, told } = setup();
    for (const [version, managed, why] of [['2.1.300', 'free', 'old'], [null, 'free', 'old'], ['2.1.358', 'commands', 'managed'], ['2.1.300', 'commands', 'managed']] as const) {
      Object.assign(o, { version, managed });
      const start = await loading.start('/c');
      expect(start.flags).toEqual([['--plugin-dir', '/h/plugin-hook']]);
      start.in('t', PLAIN);
      expect(told.pop()).toEqual(['t', { dir: '/h/plugin-hook', why }]);
    }
  });

  it('without it where an organization refuses it, and says so', async () => {
    const { loading, o, told, kinds } = setup();
    o.managed = 'refused';
    const start = await loading.start('/c');
    start.in('t1', PLAIN);
    expect([start.flags, told, kinds]).toEqual([[], [['t1', { dir: null, why: 'managed' }]], []]);
  });

  it('without it when its folder can’t be made', async () => {
    const { loading, o, told, log } = setup();
    o.broken = true;
    const start = await loading.start('/c');
    start.in('t1', PLAIN);
    expect([start.flags, told, log]).toEqual([[], [['t1', { dir: null, why: 'failed' }]], ['bridge folder: no room']]);
  });
});

describe('a start that failed', () => {
  const begun = async (o: { setUp?: boolean; typed?: string } = {}) => {
    const all = setup();
    (await all.loading.start('/c')).in('t1', PLAIN, o);
    return all;
  };

  it('is made again without the bridge, once', async () => {
    const { ran, pasted, told, never, pass, loading } = await begun();
    await pass(1500);
    expect(ran).toEqual([]);
    await pass(1500);
    expect([ran, pasted, never]).toEqual([[PLAIN], [true], []]);
    expect(told.at(-1)).toEqual(['t1', { dir: null, why: 'failed' }]);
    await pass(3000);
    expect(never).toEqual(['t1']);
    await pass(60_000);
    expect([ran, never]).toEqual([[PLAIN], ['t1']]);
    // Without it, it didn't start either: the bridge had no part in it.
    expect((await loading.start('/c')).flags).toHaveLength(1);
  });

  it('isn’t made again where it was without the bridge from the start: that nothing comes of it is told all the same', async () => {
    const all = setup();
    all.o.managed = 'refused';
    (await all.loading.start('/c')).in('t1', PLAIN);
    await all.pass(3000);
    expect([all.ran, all.never]).toEqual([[], ['t1']]);
    await all.pass(60_000);
    expect([all.ran, all.never, vi.getTimerCount()]).toEqual([[], ['t1'], 0]);
    // Its session is there.
    (await all.loading.start('/c')).in('t1', PLAIN);
    all.term.now = { session, foreground: '2.1.358' };
    await all.pass(3000);
    expect([all.never, vi.getTimerCount()]).toEqual([['t1'], 0]);
  });

  it('nor is it given up while its Claude is there, though its shell be said to be in front still', async () => {
    const one = setup();
    one.o.managed = 'refused';
    one.o.alone = false;
    (await one.loading.start('/c')).in('t1', PLAIN);
    await one.pass(6000);
    // It has no bridge's folder: it is looked for by its name.
    expect([one.never, new Set(one.o.asks)]).toEqual([[], new Set(['claude'])]);
    one.term.now = { session, foreground: '2.1.358' };
    await one.pass(60_000);
    expect([one.never, vi.getTimerCount()]).toEqual([[], 0]);
    // The same where someone pressed a key.
    const two = await begun();
    two.o.alone = false;
    two.loading.typed('t1', '1');
    await two.pass(6000);
    expect([two.ran, two.never]).toEqual([[], []]);
    two.o.alone = true;
    await two.pass(2000);
    expect([two.ran, two.never]).toEqual([[], ['t1']]);
  });

  it('nor once someone was at work there: a No to what Claude Code asks first ends it, and that is told too', async () => {
    const { loading, term, ran, never, pass } = await begun();
    term.now = { session: null, foreground: '2.1.358' };
    await pass(3000);
    loading.typed('t1', '\r');
    await pass(3000);
    expect(never).toEqual([]);
    term.now = { session: null, foreground: 'zsh' };
    await pass(2000);
    expect([ran, never, vi.getTimerCount()]).toEqual([[], ['t1'], 0]);
  });

  it('is told from one that is only slow', async () => {
    const { ran, term, screen, looks, pass } = await begun();
    // The shell still at work on the command: no prompt there yet.
    screen.atPrompt = false;
    await pass(5000);
    expect(ran).toEqual([]);
    // A prompt seen once, between two programs.
    screen.atPrompt = true;
    await pass(1000);
    term.now = { session: null, foreground: '2.1.358' };
    const before = looks.length;
    await pass(1000);
    term.now = { session: null, foreground: 'zsh' };
    await pass(1000);
    expect(ran).toEqual([]);
    expect(looks.length).toBe(before + 1);
    term.now = { session, foreground: '2.1.358' };
    await pass(1000);
    term.now = { session: null, foreground: 'zsh' };
    await pass(60_000);
    expect(ran).toEqual([]);
  });

  it('isn’t made again once someone types there, or the terminal is gone', async () => {
    const one = await begun();
    await one.pass(1000);
    one.loading.typed('t1', '1');
    await one.pass(60_000);
    expect(one.ran).toEqual([]);
    const other = await begun();
    other.term.now = undefined;
    await other.pass(2000);
    other.term.now = { session: null, foreground: 'zsh' };
    await other.pass(60_000);
    expect(other.ran).toEqual([]);
  });

  it('nor once its person has pressed any key, those that type nothing too; what the terminal says by itself is none', async () => {
    // Esc and ⌃D leave a Claude that asks something before it starts; ↑ is at the shell it left.
    for (const key of ['\x1b', '\x04', '\x1a', '\x10', '\t', '\x1b[A', '\x1bOA', '\x1b[Z', '\x1b[1;2C', '\x1bb', '\x1b[97;5u', '\x1b[<0;12;30M', '\x1b[200~ls\x1b[201~']) {
      const { loading, term, ran, pass } = await begun();
      term.now = { session: null, foreground: '2.1.358' };
      await pass(3000);
      loading.typed('t1', key);
      term.now = { session: null, foreground: 'zsh' };
      await pass(60_000);
      expect([key, ran]).toEqual([key, []]);
    }
    const { loading, term, ran, pass } = await begun();
    term.now = { session: null, foreground: '2.1.358' };
    await pass(3000);
    // Its focus, a mouse that only passes, the wheel, its answers to a program, the end of a paste.
    const own = ['\x1b[I', '\x1b[O', '\x1b[<35;12;30M', '\x1b[<65;12;30M', '\x1b[<0;12;30m', '\x1b[?62;4;22c', '\x1b[>0;276;0c', '\x1b[24;80R', '\x1b[0n', '\x1b[?2026;2$y', '\x1b[?0u', '\x1b[4;800;1200t', '\x1b]11;rgb:1b1b/1b1b/2e2e\x1b\\', '\x1b]10;rgb:ff/ff/ff\x07', '\x1bP>|xterm.js(6)\x1b\\', '\x1b[201~'];
    for (const data of [...own, own.join('')]) loading.typed('t1', data);
    term.now = { session: null, foreground: 'zsh' };
    await pass(3000);
    expect(ran).toEqual([PLAIN]);
  });

  it('nor while its command is there and hasn’t run: only its Enter begins it', async () => {
    const command = "claude --resume 'x' --plugin-dir '/h/plugin-full'";
    const { loading, ran, told, pass } = await begun({ typed: command });
    // As a window pastes it.
    for (const data of ['\x1b[200~', command, '\x1b[201~']) loading.typed('t1', data);
    expect(told).toHaveLength(1);
    await pass(10_000);
    expect(ran).toEqual([]);
    loading.typed('t1', '\r');
    await pass(1000);
    expect(ran).toEqual([]);
    await pass(2000);
    expect(ran).toEqual([PLAIN]);

    // Changed before it runs: it is its person's.
    const theirs = await begun({ typed: command });
    for (const data of [command, '\x7f', '\r']) theirs.loading.typed('t1', data);
    await theirs.pass(10_000);
    expect([theirs.ran, theirs.never]).toEqual([[], ['t1']]);
  });

  it('is told from one that is there already: what is in front of a terminal is known a second late', async () => {
    const { ran, term, o, looks, pass } = await begun();
    // Claude asks for pastes to be marked, as the shell does.
    o.alone = false;
    await pass(2500);
    expect([ran, looks.length > 1, o.asks]).toEqual([[], true, ['/h/plugin-full']]);
    term.now = { session: null, foreground: '2.1.358' };
    o.alone = true;
    await pass(1000);
    term.now = { session: null, foreground: 'zsh' };
    await pass(1000);
    expect(ran).toEqual([]);
    await pass(1000);
    expect(ran).toEqual([PLAIN]);
  });

  it('types nothing if its session is there after all, once its screen was read', async () => {
    for (const at of ['screen', 'alone'] as const) {
      const { ran, term, loading, pass } = await begun();
      await pass(1000);
      let answer = () => {};
      vi.spyOn(loading['d'], at).mockImplementationOnce((() => new Promise((r) => { answer = () => r(at === 'alone' ? true : { text: 'x', atPrompt: true, before: '' }); })) as never);
      await pass(1000);
      term.now = { session, foreground: 'zsh' };
      answer();
      await pass(5000);
      expect([at, ran]).toEqual([at, []]);
    }
  });

  it('nor when it comes to nothing long after', async () => {
    const { ran, term, pass } = await begun();
    term.now = { session: null, foreground: '2.1.358' };
    await pass(31_000);
    term.now = { session: null, foreground: 'zsh' };
    await pass(10_000);
    expect(ran).toEqual([]);
  });

  it('types nothing if a key arrived while its screen was being read', async () => {
    const all = await begun();
    await all.pass(1000);
    let look = (_: Shown) => {};
    all.screen.text = 'x';
    vi.spyOn(all.loading['d'], 'screen').mockImplementation(() => new Promise((r) => { look = r; }));
    await all.pass(1000);
    all.loading.typed('t1', 'l');
    look({ text: 'x', atPrompt: true, before: '' });
    await all.pass(5000);
    expect(all.ran).toEqual([]);
  });

  it('is remembered for its account: refused in so many words, or gone well without', async () => {
    const said = await begun();
    said.screen.text = REFUSED;
    await said.pass(2000);
    expect(said.ran).toEqual([PLAIN]);
    expect(said.told.at(-1)).toEqual(['t1', { dir: null, why: 'managed' }]);
    said.term.now = { session, foreground: '2.1.358' };
    await said.pass(1000);
    const next = await said.loading.start('/c');
    next.in('t2', PLAIN);
    expect([next.flags, said.told.at(-1)]).toEqual([[], ['t2', { dir: null, why: 'managed' }]]);
    expect((await said.loading.start('/other')).flags).toHaveLength(1);

    const went = await begun(), front = { shell: { session: null, foreground: 'zsh' }, claude: { session, foreground: '2.1.358' } };
    const again = async () => { went.term.now = front.shell; await went.pass(3000); went.term.now = front.claude; await went.pass(1000); };
    // The shell is in front for a moment longer before Claude is.
    await again();
    expect(went.ran).toEqual([PLAIN]);
    // Once may have been anything: a Claude Code being updated, a network that wasn't there. It takes two in a row, and
    // here one goes well in between, someone typing there from the first moment.
    const second = await went.loading.start('/c');
    expect(second.flags).toHaveLength(1);
    second.in('t2', PLAIN);
    went.loading.typed('t2', 'h');
    went.loading.terminals([{ id: 't2', ...front.claude }]);
    for (const id of ['t3', 't4']) {
      const next = await went.loading.start('/c');
      expect(next.flags).toHaveLength(1);
      next.in(id, PLAIN);
      await again();
    }
    expect(went.ran).toHaveLength(3);
    (await went.loading.start('/c')).in('t5', PLAIN);
    expect(went.told.at(-1)).toEqual(['t5', { dir: null, why: 'failed' }]);
  });

  it('waits for a worktree’s set-up, and never starts Claude after one that failed', async () => {
    const { ran, term, screen, never, pass } = await begun({ setUp: true });
    term.now = { session: null, settingUp: true, foreground: 'zsh' };
    await pass(120_000);
    expect(never).toEqual([]);
    term.now = { session: null, foreground: 'zsh' };
    await pass(10_000);
    expect([ran, never]).toEqual([[], ['t1']]);

    const refused = await begun({ setUp: true });
    refused.term.now = { session: null, settingUp: true, foreground: 'zsh' };
    await refused.pass(120_000);
    refused.term.now = { session: null, foreground: 'zsh' };
    refused.screen.text = REFUSED;
    await refused.pass(3000);
    expect(refused.ran).toEqual([PLAIN]);
    expect(screen.atPrompt).toBe(true);
  });

  it('typed by the window that restarts a session: from then on, its own keys left out', async () => {
    const command = "claude --resume 'x' --plugin-dir '/h/plugin-full'";
    const { loading, ran, term, told, pass } = await begun({ typed: command });
    term.now = { session, foreground: '2.1.358' };
    loading.typed('t1', '\x1b[200~/exit\x1b[201~');
    loading.typed('t1', '\r');
    await pass(5000);
    term.now = { session: null, foreground: 'zsh' };
    await pass(10_000);
    expect([ran, told]).toEqual([[], []]);
    loading.typed('t1', `\x1b[200~${command}\x1b[201~`);
    expect(told).toEqual([['t1', { dir: '/h/plugin-full', why: null }]]);
    loading.typed('t1', '\r');
    await pass(3000);
    expect(ran).toEqual([PLAIN]);

    // Where it isn't let in there is nothing to make again.
    (await loading.start('/c')).in('t2', PLAIN);
    const without = setup();
    without.o.managed = 'refused';
    (await without.loading.start('/c')).in('t1', PLAIN, { typed: PLAIN });
    expect(without.told).toEqual([]);
    without.loading.typed('t1', `${PLAIN}\r`);
    await without.pass(10_000);
    expect([without.told, without.ran]).toEqual([[['t1', { dir: null, why: 'managed' }]], []]);

    for (const keys of [[`\x1b[200~${command}\x1b[201~`, '\r', '\r'], [`${command}\r`, '\r']]) {
      const theirs = await begun({ typed: command });
      for (const k of keys) theirs.loading.typed('t1', k);
      await theirs.pass(10_000);
      expect(theirs.ran).toEqual([]);
    }
  });

  it('typed long after it was asked for, with another session starting meanwhile', async () => {
    const command = "claude --resume 'x' --plugin-dir '/h/plugin-full'", other = "claude --name='Two'";
    const { loading, ran, pass } = await begun({ typed: command });
    (await loading.start('/c')).in('t2', other);
    await pass(40_000);
    expect(ran).toEqual([other]);
    loading.typed('t1', `${command}\r`);
    await pass(3000);
    expect(ran).toEqual([other, PLAIN]);
  });

  it('a session that didn’t wake with it wakes without', async () => {
    const { loading, term, told, pass } = setup();
    // Asleep, its session is there all along.
    term.now = { session, foreground: 'zsh' };
    (await loading.start('/c', 't1')).in('t1', PLAIN);
    await pass(5000);
    loading.failed('t1');
    loading.failed('t2');
    const again = await loading.start('/c', 't1');
    again.in('t1', PLAIN);
    expect([again.flags, told.at(-1)]).toEqual([[], ['t1', { dir: null, why: 'failed' }]]);
    expect((await loading.start('/c', 't2')).flags).toHaveLength(1);
    // The account isn't blamed for it: a conversation may be gone, or its folder.
    expect((await loading.start('/c')).flags).toHaveLength(1);
    // Nor without it: the bridge had no part in it, and is back the next time.
    loading.failed('t1');
    expect((await loading.start('/c', 't1')).flags).toHaveLength(1);
  });

  it('is found all the same when a look at the screen fails', async () => {
    const { ran, pass, loading } = await begun();
    vi.spyOn(loading['d'], 'screen').mockRejectedValueOnce(new Error('not connected'));
    await pass(5000);
    expect(ran).toEqual([PLAIN]);
  });

  it('costs one look a second, and nothing once every session is there', async () => {
    const { term, looks, pass, loading } = await begun();
    (await loading.start('/c')).in('t2', PLAIN);
    expect(vi.getTimerCount()).toBe(1);
    term.now = { session, foreground: '2.1.358' };
    await pass(1000);
    expect(vi.getTimerCount()).toBe(0);
    expect(looks).toEqual([]);
  });
});

describe('once a Claude is over', () => {
  const here = (o: Partial<TerminalInfo> = {}) => ({ id: 't1', session: null, foreground: 'zsh', ...o });
  const BEFORE: Started = { dir: '/h/plugin-0', why: null };

  it('what it was started with isn’t true of the terminal any more', async () => {
    const { loading, told, book } = setup();
    book.set('t1', BEFORE);
    loading.terminals([]);
    loading.terminals([here({ session, foreground: '2.1.358' })]);
    // Between two conversations its session is gone for a moment.
    loading.terminals([here({ foreground: '2.1.358' })]);
    loading.terminals([here({ session, foreground: '2.1.358' })]);
    // Asleep, there is a shell and no Claude; it comes back with what it had.
    loading.terminals([here({ session, asleep: { since: 1 } as unknown as TerminalInfo['asleep'] })]);
    // Its hooks say that it ends before the shell is back.
    loading.terminals([here({ foreground: '2.1.358' })]);
    expect(told).toEqual([]);
    loading.terminals([here()]);
    loading.terminals([here()]);
    expect(told).toEqual([['t1', null]]);
  });

  it('nor of one that ended while Atelier was away', () => {
    const { loading, told, book } = setup();
    for (const id of ['t1', 't2', 't3']) book.set(id, BEFORE);
    loading.terminals([here(), here({ id: 't2', session }), here({ id: 't3', foreground: 'vim' })]);
    expect(told).toEqual([['t1', null]]);
  });

  it('nothing is told of one that nothing is known of', () => {
    const { loading, told } = setup();
    loading.terminals([here()]);
    loading.terminals([here({ session, foreground: '2.1.358' })]);
    loading.terminals([here()]);
    expect(told).toEqual([]);
  });

  it('nothing is kept of a terminal that isn’t there any more', async () => {
    const { loading, told, term, pass } = setup(), command = "claude --name='One' --plugin-dir '/h/plugin-full'";
    term.now = { session, foreground: 'zsh' };
    (await loading.start('/c', 't1')).in('t1', PLAIN);
    await pass(1000);
    loading.failed('t1');
    (await loading.start('/c', 't2')).in('t2', PLAIN, { typed: command });
    // Made a moment ago, it isn't in the list yet.
    loading.terminals([here({ session })]);
    loading.typed('t2', `${command}\r`);
    expect(told.at(-1)).toEqual(['t2', { dir: '/h/plugin-full', why: null }]);
    (await loading.start('/c', 't1')).in('t1', PLAIN, { typed: PLAIN });
    loading.terminals([]);
    told.length = 0;
    loading.typed('t1', `${PLAIN}\r`);
    expect([told, (await loading.start('/c', 't1')).flags]).toEqual([[], [['--plugin-dir', '/h/plugin-full']]]);
  });

  it('but the next one, on its way there, is', async () => {
    const { loading, told, term, book, pass } = setup();
    book.set('t1', BEFORE);
    loading.terminals([here({ session, foreground: '2.1.358' })]);
    // Restarted: the window ends the session, waits for the shell, then types the command.
    (await loading.start('/c', 't1')).in('t1', PLAIN, { typed: "claude --name='One' --plugin-dir" });
    loading.terminals([here()]);
    expect(told.splice(0)).toEqual([['t1', null]]);
    loading.typed('t1', "claude --name='One' --plugin-dir '/h/plugin-full'");
    loading.typed('t1', '\r');
    loading.terminals([here()]);
    expect(told).toEqual([['t1', { dir: '/h/plugin-full', why: null }]]);
    // Someone types there while it starts.
    loading.typed('t1', 'x');
    loading.terminals([here()]);
    expect(told).toHaveLength(1);
    term.now = { session, foreground: '2.1.358' };
    loading.terminals([here(term.now)]);
    await pass(2000);
    loading.terminals([here()]);
    expect(told.at(-1)).toEqual(['t1', null]);
    // Too quick for a list to show the shell in between.
    loading.terminals([here(term.now)]);
    (await loading.start('/c', 't1')).in('t1', PLAIN, { typed: 'claude' });
    loading.typed('t1', 'claude\r');
    loading.terminals([here()]);
    expect(told.at(-1)).toEqual(['t1', { dir: '/h/plugin-full', why: null }]);
  });
});

// PowerShell doesn't say that it waits for a command, and a terminal's program is its shell until Claude's session is there.
describe('on Windows', () => {
  beforeEach(() => { initPlatform('win32'); });
  afterEach(resetPlatformForTests);
  const SHOWN = `PS C:\\shop> ${PLAIN} '--plugin-dir' 'C:\\Users\\me\\.atelier\\chat\\plugin-\nfull'\nerror: unknown option\nPS C:\\shop> `;
  const begun = async (typed?: string) => {
    const all = setup({ windows: true });
    all.term.now = { session: null, foreground: 'pwsh' };
    Object.assign(all.screen, { text: SHOWN, atPrompt: null, before: 'PS C:\\shop> ' });
    (await all.loading.start('/c')).in('t1', PLAIN, typed === undefined ? {} : { typed });
    return all;
  };

  it('a start that came to nothing: its command, a prompt after it, and nothing that runs from the shell', async () => {
    const { ran, pasted, o, pass } = await begun();
    await pass(1500);
    expect(ran).toEqual([]);
    await pass(1500);
    // Typed as by hand: a shell that doesn't ask for pastes to be told would read their marks as keys.
    expect([ran, pasted]).toEqual([[PLAIN], [false]]);
    // What a profile leaves running there is no Claude of this start's.
    expect(o.asks.slice(0, 2)).toEqual(['/h/plugin-full', '/h/plugin-full']);
    await pass(60_000);
    expect(ran).toEqual([PLAIN]);
  });

  it('so does one that was seen there and has gone, whatever is on the screen: what Claude Code asks first clears it', async () => {
    const all = async () => { const a = setup({ windows: true }); a.o.alone = false; (await a.loading.start('/c')).in('t1', PLAIN); Object.assign(a.screen, { text: 'Trust this folder?', atPrompt: null, before: '' }); return a; };
    const gone = { text: 'Trust this folder?\nit isn’t trusted\nPS C:\\p> ', before: 'PS C:\\p> ' };
    // Someone said No to it.
    const no = await all();
    await no.pass(3000);
    no.loading.typed('t1', '\r');
    no.o.alone = true;
    await no.pass(1000);
    expect(no.never).toEqual([]);
    Object.assign(no.screen, gone);
    await no.pass(3000);
    expect([no.ran, no.never]).toEqual([[], ['t1']]);
    // It ended by itself: once more, without the bridge.
    const itself = await all();
    await itself.pass(3000);
    itself.o.alone = true;
    Object.assign(itself.screen, gone);
    await itself.pass(3000);
    expect([itself.ran, itself.never]).toEqual([[PLAIN], []]);
    // Never seen there: it may be on its way.
    const slow = await all();
    slow.o.alone = true;
    slow.loading.typed('t1', '\r');
    Object.assign(slow.screen, gone);
    await slow.pass(10_000);
    expect([slow.ran, slow.never]).toEqual([[], []]);
  });

  it('is told from one still on its way, whose keys would go to Claude', async () => {
    const { ran, screen, o, looks, pass } = await begun();
    // The profile still loads, and has said something.
    Object.assign(screen, { text: 'Loading personal profile… ', before: 'Loading personal profile… ' });
    await pass(3000);
    // The command is there, and the program isn't yet.
    Object.assign(screen, { text: SHOWN, before: '' });
    await pass(3000);
    // It is being fetched, and says how far it is.
    for (const n of [10, 40, 70]) { Object.assign(screen, { text: `${SHOWN}\nFetching: ${n}%`, before: `Fetching: ${n}%` }); await pass(1000); }
    // Claude asks whether it may work in this folder: no session yet, and something before the cursor.
    Object.assign(screen, { text: `${SHOWN}\n ❯ 1. Yes, I trust this folder`, before: ' ❯ ' });
    o.alone = false;
    const before = looks.length;
    await pass(3000);
    expect([ran, looks.length]).toEqual([[], before]);
    // Seen once, between two programs.
    o.alone = true;
    await pass(1000);
    o.alone = false;
    await pass(1000);
    o.alone = true;
    await pass(1000);
    expect(ran).toEqual([]);
  });

  it('a Claude is over once nothing runs from its shell: between two conversations it is still there', async () => {
    const { loading, told, o, pass, term, book } = setup({ windows: true }), here = (now: Partial<TerminalInfo> = {}) => { term.now = { session: null, foreground: 'pwsh', ...now }; loading.terminals([{ id: 't1', session: null, foreground: 'pwsh', ...now }]); };
    book.set('t1', { dir: '/h/plugin-0', why: null });
    here({ session, foreground: 'claude' });
    o.alone = false;
    here();
    await pass(3000);
    here({ session, foreground: 'claude' });
    await pass(5000);
    expect([told, vi.getTimerCount()]).toEqual([[], 0]);
    o.asks.length = 0;
    here();
    here();
    await pass(1500);
    expect(o.asks).toEqual(['/h/plugin-0', '/h/plugin-0']);
    // With no folder to know it by, whatever runs there may be it.
    book.set('t1', { dir: null, why: 'managed' });
    await pass(2000);
    expect(o.asks.at(-1)).toBeUndefined();
    o.alone = true;
    await pass(8000);
    expect(told).toEqual([['t1', null]]);
    await pass(10_000);
    expect([told.length, vi.getTimerCount()]).toEqual([1, 0]);

    // Nor is anything asked of a terminal that isn't there.
    book.set('t1', { dir: null, why: 'managed' });
    here({ session, foreground: 'claude' });
    o.alone = false;
    here();
    await pass(100);
    term.now = undefined;
    await pass(2000);
    expect([told.length, vi.getTimerCount()]).toEqual([1, 0]);
  });

  it('and nothing is asked of a terminal nothing is known of, whatever runs there', async () => {
    const { loading, o, pass, term, told, book } = setup({ windows: true }), shell = { session: null, foreground: 'pwsh' };
    Object.assign(o, { on: false, alone: false });
    term.now = shell;
    loading.terminals([{ id: 't1', ...shell }, { id: 't2', ...shell }]);
    loading.terminals([{ id: 't1', session, foreground: 'claude' }]);
    loading.terminals([{ id: 't1', ...shell }]);
    await pass(600_000);
    expect([o.asks, vi.getTimerCount()]).toEqual([[], 0]);
    // Nor any more of one that isn't known of now.
    book.set('t1', { dir: null, why: 'old' });
    loading.terminals([{ id: 't1', ...shell }]);
    await pass(100);
    book.delete('t1');
    await pass(60_000);
    expect([o.asks.length, vi.getTimerCount(), told]).toEqual([1, 0, []]);
  });

  it('and what someone keeps running in that shell afterwards isn’t looked at all the time', async () => {
    const { loading, told, o, pass, term, book } = setup({ windows: true });
    book.set('t1', { dir: null, why: 'managed' });
    loading.terminals([{ id: 't1', session, foreground: 'claude' }]);
    term.now = { session: null, foreground: 'pwsh' };
    o.alone = false;
    loading.terminals([{ id: 't1', session: null, foreground: 'pwsh' }]);
    await pass(3_600_000);
    expect(o.asks.length).toBeLessThan(70);
    o.alone = true;
    await pass(61_000);
    expect(told).toEqual([['t1', null]]);
  });

  it('nor of one that ended while Atelier was away; but a new one on its way there is', async () => {
    const { loading, told, o, screen, book, pass } = setup({ windows: true });
    book.set('t1', { dir: null, why: 'managed' });
    Object.assign(screen, { atPrompt: null, before: '' });
    loading.terminals([{ id: 't1', session: null, foreground: 'pwsh' }]);
    await pass(0);
    expect(told.splice(0)).toEqual([['t1', null]]);
    loading.terminals([{ id: 't1', session, foreground: 'claude' }]);
    o.alone = false;
    loading.terminals([{ id: 't1', session: null, foreground: 'pwsh' }]);
    await pass(100);
    (await loading.start('/c')).in('t1', PLAIN);
    o.alone = true;
    await pass(5000);
    expect(told).toEqual([['t1', { dir: '/h/plugin-full', why: null }]]);
  });

  it('has no bridge at all where Claude Code is so old that a shell would come in between', async () => {
    const { loading, o, told, kinds } = setup({ windows: true });
    for (const managed of ['free', 'commands'] as const) {
      Object.assign(o, { version: '2.1.100', managed });
      const start = await loading.start('/c');
      start.in('t1', PLAIN);
      expect([start.flags, told.pop(), kinds]).toEqual([[], ['t1', { dir: null, why: 'old' }], []]);
    }
  });
});
