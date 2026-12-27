import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { SET_UP_MS, TerminalManager } from './terminals';

// A session launched after its worktree's set-up: it is one from the start, for as long as the set-up takes, and a
// plain terminal once the set-up failed.

const START = 1000;
/** A folder that is there on every machine: a terminal whose folder is gone starts in the home. */
const CWD = tmpdir();
beforeEach(() => { initPlatform('darwin'); vi.useFakeTimers(); });
afterEach(() => { resetPlatformForTests(); vi.useRealTimers(); });

/** One terminal launched so; `signals`: its shell runs the command itself and says when it is over (Atelier's zsh files). */
function launched(signals: boolean, command = '{ npm ci; } && claude') {
  let front = 'zsh';
  let nonce = '';
  let out: (data: string) => void = () => {};
  const tm = new TerminalManager({
    isAlive: () => true, startingMs: START,
    launch: () => ({ file: '/bin/zsh', args: ['-l'], env: {}, ...(signals ? { initCommandEnv: 'INIT' } : {}) }),
    spawnFor: () => (_file, _args, so) => {
      nonce = so.env.ATELIER_PROMPT_NONCE ?? '';
      return { pid: 7, get process() { return front; }, onData: (l) => { out = l; return { dispose() {} }; }, onExit: () => ({ dispose() {} }), write() {}, resize() {}, kill() {} };
    }
  });
  const { id } = tm.create({ projectRoot: '/p', cwd: CWD, cols: 80, rows: 24, command });
  return {
    tm, id, info: () => tm.list().find((x) => x.id === id)!,
    /** What is in front now, as the next poll sees it. */
    runs: (name: string) => { front = name; tm.pollForeground(); },
    over: () => { front = 'zsh'; out(`\x1b]133;P;atelier=${nonce}\x07`); }
  };
}

test('a script of the shell\'s own reads as the shell in front: the set-up goes on until the shell says it is over', () => {
  const m = launched(true);
  for (const name of ['npm', 'bash', 'zsh']) {
    m.runs(name);
    vi.advanceTimersByTime(20 * START);
    expect(m.info(), name).toMatchObject({ settingUp: true, title: `Claude · ${basename(CWD)}` });
  }
  m.runs('npm');
  m.over();
  // Said at once, with the shell in front: no poll came in between.
  expect(m.info()).toMatchObject({ title: 'Terminal 1', foreground: 'zsh', session: null });
  expect(m.info().settingUp).toBeUndefined();
});

test('a shell that says nothing: over once it is back in front', () => {
  const m = launched(false);
  m.runs('npm');
  vi.advanceTimersByTime(20 * START);
  expect(m.info().settingUp).toBe(true);
  m.runs('zsh');
  vi.advanceTimersByTime(START);
  expect(m.info().settingUp).toBeUndefined();
});

test('a Claude that came and never says it is there gets the time any gets, then it is a plain terminal', () => {
  const m = launched(true);
  m.runs('npm');
  vi.advanceTimersByTime(5 * START);
  m.runs('2.1.300');
  vi.advanceTimersByTime(START);
  expect(m.info().settingUp).toBe(true);
  vi.advanceTimersByTime(START);
  expect(m.info()).toMatchObject({ title: 'Terminal 1', foreground: '2.1.300' });
  expect(m.info().settingUp).toBeUndefined();
});

test('a set-up is not waited for for ever: a shell that never says it is over leaves a plain terminal', () => {
  const m = launched(true);
  vi.advanceTimersByTime(SET_UP_MS - START);
  expect(m.info().settingUp).toBe(true);
  vi.advanceTimersByTime(2 * START);
  expect(m.info().settingUp).toBeUndefined();
  // Claude came at last: a session as any.
  m.tm.applyHook(m.id, { hook_event_name: 'SessionStart', session_id: 's1', source: 'startup', cwd: '/tmp' });
  expect(m.info().session?.sessionId).toBe('s1');
});

test('Claude there: a session, and no set-up any more', () => {
  const m = launched(true, `(cd web || exit 1) && claude --name='x'`);
  expect(m.info().settingUp).toBe(true);
  m.tm.applyHook(m.id, { hook_event_name: 'SessionStart', session_id: 's1', source: 'startup', cwd: '/tmp' });
  expect(m.info().session?.sessionId).toBe('s1');
  expect(m.info().settingUp).toBeUndefined();
});
