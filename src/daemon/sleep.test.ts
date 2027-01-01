import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import type { Resumable } from '@shared/protocol';
import type { PtyProcess } from './session-pty';
import { AT_REST } from '@shared/sleep';
import { TerminalManager } from './terminals';

// Sleep: a Claude session's processes end and its terminal stays: same id, same place, same last screen. Waking it
// starts the conversation again in that terminal.

const SID = '11111111-2222-4333-8444-555555555555';
const RESUME = `claude --resume ${SID}`;

interface Fake { kills: number; written: string[]; size: [number, number]; env: Record<string, string>; process: string; exit(): void; out(data: string): void }

/** `typed`: a shell without Atelier's integration, whose command is typed at its prompt. */
function manager(o: { startingMs?: number; hangUpThrows?: boolean; typed?: boolean } = {}) {
  const fakes: Fake[] = [];
  const spawnIds: string[] = [];
  const tm = new TerminalManager({
    isAlive: () => true, ...(o.startingMs ? { startingMs: o.startingMs } : {}),
    launch: () => ({ file: '/bin/zsh', args: ['-l'], env: {}, ...(o.typed ? {} : { initCommandEnv: 'INIT' }) }),
    spawnFor: (id) => (_file, _args, so) => {
      spawnIds.push(id);
      const exits: ((e: { exitCode: number }) => void)[] = [];
      const outs: ((data: string) => void)[] = [];
      const f: Fake = {
        kills: 0, written: [], size: [so.cols, so.rows], env: so.env, process: 'zsh',
        exit: () => { for (const l of [...exits]) l({ exitCode: 0 }); }, out: (d) => { for (const l of [...outs]) l(d); }
      };
      fakes.push(f);
      const proc: PtyProcess = {
        pid: 100 + fakes.length, get process() { return f.process; },
        onData: (l) => { outs.push(l); return { dispose() {} }; },
        onExit: (l) => { exits.push(l as (e: { exitCode: number }) => void); return { dispose() {} }; },
        write: (d) => { f.written.push(d); }, resize: (c, r) => { f.size = [c, r]; },
        kill: () => { f.kills += 1; if (o.hangUpThrows) throw new Error('EPERM'); }
      };
      return proc;
    }
  });
  const lost: Resumable[] = [];
  const exits: string[] = [];
  tm.on('lost', (r: Resumable) => lost.push(r));
  tm.on('exit', (id: string) => exits.push(id));
  return { tm, fakes, spawnIds, lost, exits };
}

type M = ReturnType<typeof manager>;
const hook = (m: M, id: string, name: string, extra: object = {}) => m.tm.applyHook(id, { hook_event_name: name, session_id: SID, cwd: '/tmp', ...extra });
/** A Claude session that has talked and is at rest. */
function talked(m: M, name?: string) {
  const t = m.tm.create({ projectRoot: '/tmp', cwd: '/tmp', cols: 80, rows: 24, command: 'claude', ...(name ? { name } : {}) });
  hook(m, t.id, 'SessionStart', { source: 'startup' });
  hook(m, t.id, 'UserPromptSubmit', { prompt: 'Fix the login' });
  hook(m, t.id, 'Stop');
  return t.id;
}
const info = (m: M, id: string) => m.tm.list().find((x) => x.id === id)!;
/** What a view attached to a terminal gets. */
function view(m: M, id: string) {
  const got: string[] = [];
  const ready = new Promise<void>((r) => { m.tm.attach(id, (s) => { got.push(s); r(); }, (d) => got.push(d)); });
  return { got, ready };
}
const settled = () => new Promise<void>((r) => setTimeout(r, 20));
const wake = (m: M, id: string, o: object = {}) => m.tm.wake(id, { cols: 100, rows: 30, command: RESUME, ...o });
/** Woken all the way: the old shell gone, the new Claude reporting itself. */
async function awake(m: M, id: string) {
  await wake(m, id);
  hook(m, id, 'SessionStart', { source: 'resume' });
}

beforeEach(() => initPlatform('darwin'));
afterEach(() => { resetPlatformForTests(); vi.useRealTimers(); });

test('asleep: the shell is hung up, the terminal stays where it was with its session as it was', () => {
  const m = manager();
  const a = talked(m, 'Login');
  const b = m.tm.create({ projectRoot: '/tmp', cwd: '/tmp', cols: 80, rows: 24 }).id;
  const was = info(m, a);
  m.tm.sleep(a);
  expect(m.fakes[0]!.kills).toBe(1);
  // The dying Claude says goodbye, then the shell goes: neither takes the session away.
  expect(hook(m, a, 'SessionEnd', { reason: 'other' }).ok).toBe(true);
  m.fakes[0]!.exit();
  expect(m.tm.list().map((x) => x.id)).toEqual([a, b]);
  const now = info(m, a);
  expect(now).toMatchObject({ title: 'Login', name: 'Login', color: was.color, createdAt: was.createdAt, asleep: { since: expect.any(Number) } });
  expect(now.session).toEqual(was.session);
  // No process: nothing reads ports or folders from its old pid.
  expect(now.pid).toBeUndefined();
  expect(m.lost).toEqual([]);
  expect(m.exits).toEqual([]);
});

test('a view keeps the last screen: what the closing Claude draws never reaches it, a new one gets it too', async () => {
  const m = manager();
  const a = talked(m);
  m.fakes[0]!.out('the last screen');
  const before = view(m, a);
  await before.ready;
  m.tm.sleep(a);
  m.fakes[0]!.out('\x1b[?1049lResume this session with: claude --resume');
  m.fakes[0]!.exit();
  const after = view(m, a);
  await after.ready;
  await settled();
  expect(before.got.join('')).not.toContain('Resume this session');
  expect(after.got.join('')).toContain('the last screen');
  expect(after.got.join('')).not.toContain('Resume this session');
});

test('the mouse is the view\'s own over a sleeping screen: it selects and scrolls, with no cursor to answer it', async () => {
  const m = manager();
  const a = talked(m);
  m.fakes[0]!.out('\x1b[?1003h\x1b[?1006hthe last screen');
  const before = view(m, a);
  await before.ready;
  m.tm.sleep(a);
  const after = view(m, a);
  await after.ready;
  for (const v of [before, after]) expect(v.got.at(-1)!.endsWith(AT_REST), JSON.stringify(v.got)).toBe(true);
});

test('what must stay awake is refused with the reason, and nothing is hung up', () => {
  const m = manager();
  const a = talked(m);
  hook(m, a, 'UserPromptSubmit', { prompt: 'again' });
  expect(() => m.tm.sleep(a)).toThrow('working');
  hook(m, a, 'Stop');
  m.tm.input(a, 'half a sentence');
  expect(() => m.tm.sleep(a)).toThrow('draft');
  m.tm.input(a, '\r');
  const plain = m.tm.create({ projectRoot: '/tmp', cwd: '/tmp', cols: 80, rows: 24 }).id;
  expect(() => m.tm.sleep(plain)).toThrow('not-claude');
  expect(() => m.tm.sleep('nope')).toThrow('unknown terminal');
  expect(m.fakes[0]!.kills).toBe(0);
  m.tm.sleep(a);
  expect(() => m.tm.sleep(a)).toThrow('asleep');
});

test('a shell that can’t be hung up leaves the session awake', () => {
  const m = manager({ hangUpThrows: true });
  const a = talked(m);
  expect(() => m.tm.sleep(a)).toThrow('still running');
  expect(info(m, a).asleep).toBeUndefined();
  m.tm.input(a, 'x');
  expect(m.fakes[0]!.written).toEqual(['x']);
});

test('woken: a new shell in the same terminal, waking until its Claude reports itself, then its live screen', async () => {
  const m = manager();
  const a = talked(m, 'Login');
  m.fakes[0]!.out('the last screen');
  const v = view(m, a);
  await v.ready;
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  expect(m.fakes).toHaveLength(2);
  expect(m.fakes[1]!.size).toEqual([100, 30]);
  expect(m.fakes[1]!.env.INIT).toBe(RESUME);
  // Its own launchd job: never the name of the one just gone.
  expect(m.spawnIds[1]).not.toBe(m.spawnIds[0]);
  expect(info(m, a)).toMatchObject({ title: 'Login', asleep: { waking: true }, session: { sessionId: SID } });
  m.fakes[1]!.out('\x1b[2JClaude is up');
  await settled();
  expect(v.got.join('')).not.toContain('Claude is up');
  hook(m, a, 'SessionStart', { source: 'resume' });
  await settled();
  expect(info(m, a).asleep).toBeUndefined();
  expect(info(m, a).session).toMatchObject({ sessionId: SID, state: 'idle', lastMessageAt: expect.any(Number) });
  // The old screen is cleared for the new one, which then goes on live.
  expect(v.got.join('')).toMatch(/\x1bc[^]*Claude is up/);
  m.fakes[1]!.out(' and answering');
  await settled();
  expect(v.got.at(-1)).toBe(' and answering');
});

test('the old shell goes first: a wake asked at once waits for it, and only one starts', async () => {
  const m = manager();
  const a = talked(m);
  m.tm.sleep(a);
  const first = wake(m, a);
  await expect(wake(m, a)).rejects.toThrow('not asleep');
  await settled();
  expect(m.fakes).toHaveLength(1);
  m.fakes[0]!.exit();
  await first;
  expect(m.fakes).toHaveLength(2);
});

test('an old shell that never goes doesn’t hold the wake for good', async () => {
  vi.useFakeTimers();
  const m = manager();
  const a = talked(m);
  m.tm.sleep(a);
  const w = wake(m, a);
  await vi.advanceTimersByTimeAsync(3100);
  await w;
  expect(m.fakes).toHaveLength(2);
  // Its goodbye and its end, late, change nothing for the new one.
  hook(m, a, 'SessionStart', { source: 'resume' });
  hook(m, a, 'SessionEnd', { reason: 'other' });
  m.fakes[0]!.exit();
  expect(info(m, a)).toMatchObject({ session: { sessionId: SID } });
  // Much later a SessionEnd is the new Claude's own.
  await vi.advanceTimersByTimeAsync(11_000);
  hook(m, a, 'SessionEnd', { reason: 'exit' });
  expect(info(m, a).session).toBe(null);
});

test('typed while waking: nothing of it reaches the shell the new Claude starts from', async () => {
  const m = manager();
  const a = talked(m);
  m.tm.sleep(a);
  m.tm.input(a, 'lost');
  m.fakes[0]!.exit();
  await wake(m, a);
  m.tm.input(a, 'rm the old build folder');
  m.tm.input(a, '\r');
  hook(m, a, 'SessionStart', { source: 'resume' });
  expect(m.fakes[1]!.written).toEqual([]);
  // Back, it is a terminal like any other.
  m.tm.input(a, 'x');
  expect(m.fakes[1]!.written).toEqual(['x']);
});

test('a Claude that doesn’t come back: asleep again, saying so, over what the shell said of it; the next wake starts another', async () => {
  const m = manager();
  const a = talked(m, 'Login');
  const v = view(m, a);
  await v.ready;
  m.tm.sleep(a);
  const { since } = info(m, a).asleep!;
  m.fakes[0]!.exit();
  await wake(m, a);
  m.fakes[1]!.process = '2.1.358';
  m.tm.pollForeground();
  m.fakes[1]!.out('No conversation found');
  m.fakes[1]!.process = 'zsh';
  m.tm.pollForeground();
  m.tm.pollForeground();
  await settled();
  expect(info(m, a)).toMatchObject({ title: 'Login', session: { sessionId: SID }, asleep: { since, failed: true } });
  expect(info(m, a).asleep!.waking).toBeUndefined();
  expect(m.fakes[1]!.kills).toBe(1);
  expect(v.got.join('')).toContain('No conversation found');
  expect(v.got.at(-1)!.endsWith(AT_REST)).toBe(true);
  // A view that comes now gets the same.
  const late = view(m, a);
  await late.ready;
  expect(late.got.join('')).toContain('No conversation found');
  // Saved with its conversation, not lost to a plain terminal.
  expect(m.tm.snapshotForRegistry()).toMatchObject([{ sessionId: SID, asleepSince: since }]);
  m.fakes[1]!.exit();
  expect(info(m, a).asleep).toMatchObject({ failed: true });
  await awake(m, a);
  expect(m.fakes).toHaveLength(3);
  expect(info(m, a).asleep).toBeUndefined();
  expect(m.lost).toEqual([]);
});

test('a Claude over before anyone saw it in front: the shell says the command ended, and it is asleep again at once', async () => {
  const m = manager();
  const a = talked(m, 'Login');
  expect(m.fakes[0]!.env.ATELIER_PROMPT_NONCE).toBeUndefined();
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  const nonce = m.fakes[1]!.env.ATELIER_PROMPT_NONCE!;
  expect(nonce).toMatch(/^[0-9a-f]{32}$/);
  // Printed by a program, without this terminal's nonce: nothing.
  m.fakes[1]!.out('\x1b]133;P;atelier=00\x07');
  expect(info(m, a).asleep).toMatchObject({ waking: true });
  m.fakes[1]!.out(`No conversation found\r\n\x1b]133;P;atel`);
  m.fakes[1]!.out(`ier=${nonce}\x07`);
  expect(info(m, a).asleep).toMatchObject({ failed: true });
  expect(m.fakes[1]!.kills).toBe(1);
  // One that came back and ends later is noticed as any other: by what is in front.
  await awake(m, a);
  m.fakes[2]!.out(`\x1b]133;P;atelier=${m.fakes[2]!.env.ATELIER_PROMPT_NONCE!}\x07`);
  expect(info(m, a)).toMatchObject({ session: { sessionId: SID }, foreground: 'zsh' });
  expect(info(m, a).asleep).toBeUndefined();
});

test('no word from Claude in the starting window, the shell still in front: the same', async () => {
  const m = manager({ startingMs: 30 });
  const a = talked(m);
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  await new Promise((r) => setTimeout(r, 60));
  expect(info(m, a)).toMatchObject({ session: { sessionId: SID }, asleep: { failed: true } });
  expect(m.fakes[1]!.kills).toBe(1);
});

test('a Claude that asks something before it goes on: its screen shows and takes what is typed; then it is back, or not', async () => {
  vi.useFakeTimers();
  const m = manager();
  const a = talked(m);
  const v = view(m, a);
  await vi.advanceTimersByTimeAsync(20);
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  m.fakes[1]!.process = '2.1.358';
  m.tm.pollForeground();
  m.fakes[1]!.out('Do you trust the files in this folder?');
  await vi.advanceTimersByTimeAsync(1000);
  m.tm.pollForeground();
  expect(info(m, a).asleep!.asking).toBeUndefined();
  expect(v.got.join('')).not.toContain('Do you trust');
  await vi.advanceTimersByTimeAsync(3000);
  m.tm.pollForeground();
  await vi.advanceTimersByTimeAsync(20);
  expect(info(m, a).asleep).toMatchObject({ waking: true, asking: true });
  expect(v.got.join('')).toContain('Do you trust');
  m.tm.input(a, '1');
  expect(m.fakes[1]!.written).toEqual(['1']);
  const late = view(m, a);
  await vi.advanceTimersByTimeAsync(20);
  expect(late.got.join('')).toContain('Do you trust');
  // Its live screen goes on from here: shown once.
  m.fakes[1]!.out('Welcome back');
  hook(m, a, 'SessionStart', { source: 'resume' });
  await vi.advanceTimersByTimeAsync(20);
  expect(info(m, a).asleep).toBeUndefined();
  expect(v.got.filter((d) => d.includes('Do you trust'))).toHaveLength(1);

  // Answered with a no, Claude leaves: asleep again.
  m.tm.sleep(a);
  m.fakes[1]!.exit();
  await wake(m, a);
  m.fakes[2]!.process = '2.1.358';
  // Its dialogs leave the cursor at the beginning of a line.
  m.fakes[2]!.out('Do you trust the files in this folder?\r\n ❯ 1. Yes\r\n');
  await vi.advanceTimersByTimeAsync(4000);
  m.tm.pollForeground();
  expect(info(m, a).asleep).toMatchObject({ asking: true });
  m.fakes[2]!.process = 'zsh';
  m.tm.pollForeground();
  m.tm.pollForeground();
  expect(info(m, a).asleep).toEqual({ since: expect.any(Number), failed: true });
});

test('Claude in front when the starting window ends: it asks, and nothing ends it', async () => {
  const m = manager({ startingMs: 30 });
  const a = talked(m);
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  m.fakes[1]!.process = '2.1.358';
  m.tm.pollForeground();
  await new Promise((r) => setTimeout(r, 60));
  expect(info(m, a).asleep).toMatchObject({ waking: true, asking: true });
  expect(m.fakes[1]!.kills).toBe(0);
});

test('a shell that asks something as it starts, before Claude: its screen shows and takes the keys, and nothing ends it', async () => {
  vi.useFakeTimers();
  const m = manager();
  const a = talked(m);
  const v = view(m, a);
  await vi.advanceTimersByTimeAsync(20);
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  m.fakes[1]!.out('Welcome\r\n[my-shell] Would you like to update? [Y/n] ');
  await vi.advanceTimersByTimeAsync(1000);
  m.tm.pollForeground();
  expect(info(m, a).asleep!.asking).toBeUndefined();
  m.tm.input(a, 'x');
  expect(m.fakes[1]!.written).toEqual([]);
  await vi.advanceTimersByTimeAsync(2500);
  m.tm.pollForeground();
  await vi.advanceTimersByTimeAsync(20);
  expect(info(m, a).asleep).toMatchObject({ waking: true, asking: true });
  expect(v.got.join('')).toContain('Would you like to update?');
  // Whoever answers has the time they want.
  await vi.advanceTimersByTimeAsync(120_000);
  m.tm.pollForeground();
  expect(info(m, a).asleep).toMatchObject({ waking: true, asking: true });
  expect(m.fakes[1]!.kills).toBe(0);
  m.tm.input(a, 'n');
  expect(m.fakes[1]!.written).toEqual(['n']);
  m.fakes[1]!.out('n\r\n');
  m.fakes[1]!.process = '2.1.358';
  m.tm.pollForeground();
  hook(m, a, 'SessionStart', { source: 'resume' });
  expect(info(m, a)).toMatchObject({ session: { sessionId: SID } });
  expect(info(m, a).asleep).toBeUndefined();

  // Answered, and its Claude doesn't start: asleep again, as after any wake.
  m.tm.sleep(a);
  m.fakes[1]!.exit();
  await wake(m, a);
  m.fakes[2]!.out('[my-shell] Would you like to update? [Y/n] ');
  await vi.advanceTimersByTimeAsync(3500);
  m.tm.pollForeground();
  expect(info(m, a).asleep).toMatchObject({ asking: true });
  m.fakes[2]!.out(`n\r\ncommand not found: claude\r\n\x1b]133;P;atelier=${m.fakes[2]!.env.ATELIER_PROMPT_NONCE!}\x07`);
  expect(info(m, a).asleep).toEqual({ since: expect.any(Number), failed: true });
});

test('a shell that comes to its own prompt and doesn’t say so, its command gone: asleep again, as when nothing came of any wake', async () => {
  vi.useFakeTimers();
  const m = manager();
  const a = talked(m);
  // At a question of its startup files, stopped there; or at once, another shell in place of it.
  m.tm.sleep(a);
  for (const first of ['[my-shell] Would you like to update? [Y/n] ', null]) {
    m.fakes.at(-1)!.exit();
    await wake(m, a);
    const f = m.fakes.at(-1)!;
    if (first) {
      f.out(first);
      await vi.advanceTimersByTimeAsync(3500);
      m.tm.pollForeground();
      expect(info(m, a).asleep).toMatchObject({ asking: true });
    }
    f.out('\x1b[?2004hmac% ');
    await vi.advanceTimersByTimeAsync(500);
    m.tm.pollForeground();
    expect(info(m, a).asleep).toEqual({ since: expect.any(Number), failed: true });
    expect(f.kills).toBe(1);
  }
});

test('a program of the startup files that asks with a box of its own is no prompt of the shell’s', async () => {
  vi.useFakeTimers();
  const m = manager();
  const a = talked(m);
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  m.fakes[1]!.process = 'asker';
  m.fakes[1]!.out('\x1b[?2004hYour passphrase: ');
  await vi.advanceTimersByTimeAsync(3500);
  m.tm.pollForeground();
  expect(info(m, a).asleep).toMatchObject({ waking: true, asking: true });
});

test('a shell that is only slow to start asks nothing; still at it when the starting window ends, it is shown rather than ended', async () => {
  vi.useFakeTimers();
  const m = manager();
  const a = talked(m);
  const v = view(m, a);
  await vi.advanceTimersByTimeAsync(20);
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  m.fakes[1]!.out('Loading the tools\r\n');
  await vi.advanceTimersByTimeAsync(20_000);
  m.tm.pollForeground();
  expect(info(m, a).asleep).toEqual({ since: expect.any(Number), waking: true });
  await vi.advanceTimersByTimeAsync(11_000);
  expect(info(m, a).asleep).toMatchObject({ waking: true, asking: true });
  expect(v.got.join('')).toContain('Loading the tools');
  expect(m.fakes[1]!.kills).toBe(0);
});

test('a shell that says nothing of its prompt may be at it: still, it is no question, and asleep again when the starting window ends', async () => {
  vi.useFakeTimers();
  const m = manager({ typed: true });
  const a = talked(m);
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  m.fakes[1]!.out('\x1b[?2004hbash-5.2$ ');
  await vi.advanceTimersByTimeAsync(10_000);
  m.tm.pollForeground();
  expect(info(m, a).asleep).toEqual({ since: expect.any(Number), waking: true });
  await vi.advanceTimersByTimeAsync(21_000);
  expect(info(m, a).asleep).toMatchObject({ failed: true });
});

test('a shell that dies while waking puts the session back to sleep, with the screen it had', async () => {
  const m = manager();
  const a = talked(m);
  m.fakes[0]!.out('the last screen');
  await settled();
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  await wake(m, a);
  m.fakes[1]!.exit();
  // Its console is gone already: closed once more, Windows' would take atelierd with it.
  expect(m.fakes[1]!.kills).toBe(0);
  expect(info(m, a).asleep).toEqual({ since: expect.any(Number), failed: true });
  const v = view(m, a);
  await v.ready;
  expect(v.got.join('')).toContain('the last screen');
  await awake(m, a);
  expect(info(m, a).session?.sessionId).toBe(SID);
  expect(m.lost).toEqual([]);
});

test('closed while asleep: gone at once, or under Resume when asked', async () => {
  const m = manager();
  const a = talked(m, 'Login');
  const b = talked(m);
  m.tm.sleep(a);
  m.tm.sleep(b);
  m.tm.kill(a, { resumable: true });
  m.tm.kill(b);
  expect(m.tm.list()).toEqual([]);
  expect(m.lost).toMatchObject([{ id: a, sessionId: SID, name: 'Login' }]);
  expect(m.exits).toEqual([a, b]);
  // Its shell's end comes later, for a terminal nobody has.
  m.fakes[0]!.exit();
  expect(m.exits).toEqual([a, b]);
});

test('closed while a wake waits for the old shell: nothing starts', async () => {
  const m = manager();
  const a = talked(m);
  m.tm.sleep(a);
  const w = wake(m, a);
  m.tm.kill(a);
  m.fakes[0]!.exit();
  await expect(w).rejects.toThrow('closed');
  expect(m.fakes).toHaveLength(1);
});

test('renamed while asleep: the name goes to Claude when it wakes', async () => {
  const m = manager();
  const a = talked(m);
  m.tm.sleep(a);
  m.fakes[0]!.exit();
  m.tm.rename(a, 'Login');
  expect(info(m, a)).toMatchObject({ title: 'Login', name: 'Login' });
  await wake(m, a);
  const r = hook(m, a, 'SessionStart', { source: 'resume' });
  expect(JSON.stringify(r.reply)).toContain('Login');
});

test('saved asleep and found by a new atelierd: the same terminal, asleep in its place', async () => {
  const m = manager();
  const a = talked(m, 'Login');
  m.tm.sleep(a);
  const saved = m.tm.snapshotForRegistry();
  expect(saved).toMatchObject([{ id: a, sessionId: SID, asleepSince: expect.any(Number) }]);
  const next = manager();
  next.tm.restore(saved[0]!, 5000);
  expect(info(next, a)).toMatchObject({ id: a, title: 'Login', name: 'Login', color: saved[0]!.color, createdAt: saved[0]!.createdAt, asleep: { since: saved[0]!.asleepSince }, session: { sessionId: SID, state: 'done' } });
  const v = view(next, a);
  await v.ready;
  expect(v.got).toEqual(['']);
  await awake(next, a);
  expect(info(next, a).asleep).toBeUndefined();
});

test('a session atelierd was stopped under while it worked says so once found again', () => {
  const m = manager();
  const a = talked(m);
  hook(m, a, 'UserPromptSubmit', { prompt: 'go' });
  const next = manager();
  next.tm.restore(m.tm.snapshotForRegistry()[0]!, 5000);
  expect(info(next, a)).toMatchObject({ asleep: { since: 5000, cut: true }, session: { state: 'idle' } });
  // And once more after another restart.
  const again = manager();
  again.tm.restore(next.tm.snapshotForRegistry()[0]!, 9000);
  expect(info(again, a)).toMatchObject({ asleep: { since: 5000, cut: true } });
});

test('the terminals after it keep their colors and numbers: a restored one takes its own', () => {
  const m = manager();
  m.tm.restore({ id: 'old', projectRoot: '/tmp', cwd: '/tmp', name: null, title: 'Fix', color: '#B794F6', sessionId: SID, state: 'done', createdAt: 1 }, 5000);
  const t = m.tm.create({ projectRoot: '/tmp', cwd: '/tmp', cols: 80, rows: 24 });
  expect(t.color).not.toBe('#B794F6');
  expect(t.title).toBe('Terminal 1');
});
