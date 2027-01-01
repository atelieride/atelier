import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import type { BackgroundWork } from '@shared/background';
import type { Ended } from '@shared/chat/pending';
import { EXIT_MS } from '@shared/session-restart';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { peeks } from './chat/peek';
import { useApp } from './store';
import { UNSEEN_SHELL_MS, isRestarting, restartShellReady, stopRestartLoop } from './session-restart';
import { isStarting } from './starting';
import { chatFront } from './chat/slice';
import { settlePending } from './session-panel';
import { forgetDraft, sendInput } from './terminal/drafts';
import { setBracketedProbe } from './terminal/focus';
import { restartFromMenu } from './restart-actions';
import { initPlatform, resetPlatformForTests } from '@shared/platform';

// Restart Session in the store: now, asked first, or armed; then the steps in the terminal.

const SID = '0b5c8f0e-1111-4222-8333-944455556666';
const input = vi.fn();
const restartCommand = vi.fn(async () => `claude --resume '${SID}'`);
const base = { projectRoot: '/p', cwd: '/p', name: null, color: '#4FC3D9', createdAt: 0 };
const session = (state: SessionInfo['state'], over: Partial<SessionInfo> = {}): SessionInfo => ({ sessionId: SID, state, title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, ...over });
const term = (s: SessionInfo | null, over: Partial<TerminalInfo> = {}): TerminalInfo => ({ ...base, id: 'a', title: 'auth', foreground: s ? '2.1.302' : 'zsh', session: s, ...over });
const work = (n: number): BackgroundWork => ({ counting: false, agents: n, shells: 0, monitors: 0, other: 0, idle: 0, items: Array.from({ length: n }, () => ({ kind: 'agent' as const, label: 'x', counted: true })), crons: [], entries: [], nextChange: null });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  (globalThis as unknown as { window: unknown }).window = { atelier: { terminals: { input }, claude: { restartCommand }, chat: { offered: true } } };
  input.mockClear();
  restartCommand.mockClear();
  // An earlier test's `/exit` whose Enter never went (fake timers) would keep the prompt busy.
  settlePending('a');
  // A terminal listed by an earlier test counts as holding an unseen draft (drafts.ts adoptTerminals).
  forgetDraft('a');
  useApp.setState({ terminals: [term(session('idle'))], restarts: {}, restartAsk: null, starting: {}, toast: null, chatFaces: [], settings: DEFAULT_SETTINGS });
});
afterEach(() => {
  stopRestartLoop();
  vi.useRealTimers();
  delete (globalThis as unknown as { window?: unknown }).window;
});

test('Claude free: asks main for the command, then types /exit (its Enter follows once the terminal settles)', async () => {
  useApp.getState().restartSession('a');
  await flush();
  expect(restartCommand).toHaveBeenCalledWith('a', SID);
  expect(input).toHaveBeenCalledWith('a', '/exit');
  expect(useApp.getState().restarts.a).toMatchObject({ armed: false, sessionId: SID, phase: { kind: 'exiting' } });
});

test('Claude working: armed, nothing typed; it starts once the turn is over', async () => {
  useApp.setState({ terminals: [term(session('running'))] });
  useApp.getState().restartSession('a');
  await flush();
  expect(useApp.getState().restarts.a).toEqual({ armed: true });
  expect(input).not.toHaveBeenCalled();
  useApp.setState({ terminals: [term(session('done'))] });
  vi.advanceTimersByTime(200);
  await flush();
  expect(input).toHaveBeenCalledWith('a', '/exit');
});

test('Don\'t Restart: the armed restart goes; Claude quitting meanwhile drops it too', async () => {
  useApp.setState({ terminals: [term(session('running'))] });
  useApp.getState().restartSession('a');
  useApp.getState().cancelRestart('a');
  expect(useApp.getState().restarts.a).toBeUndefined();
  useApp.getState().restartSession('a');
  // Nobody starts it again: it is a plain terminal from then on.
  useApp.getState().applyTerminals([term(null)]);
  expect(useApp.getState().starting.a).toBeUndefined();
  vi.advanceTimersByTime(200);
  expect(useApp.getState().restarts.a).toBeUndefined();
});

test('background work running: asked first; Restart When Done arms, Restart now starts, Cancel drops', async () => {
  useApp.setState({ terminals: [term(session('idle'), { work: work(2) })] });
  useApp.getState().restartSession('a', 'panel');
  expect(useApp.getState().restartAsk).toEqual({ id: 'a', at: 'panel' });
  useApp.getState().answerRestart('cancel');
  expect(useApp.getState().restartAsk).toBeNull();
  expect(useApp.getState().restarts.a).toBeUndefined();
  useApp.getState().restartSession('a');
  useApp.getState().answerRestart('later');
  expect(useApp.getState().restarts.a).toEqual({ armed: true });
  useApp.getState().cancelRestart('a');
  useApp.getState().restartSession('a');
  useApp.getState().answerRestart('now');
  await flush();
  expect(input).toHaveBeenCalledWith('a', '/exit');
});

test('Claude quit: the terminal stays a (starting) session row, the shell then gets the resume command', async () => {
  useApp.getState().restartSession('a');
  await flush();
  useApp.getState().applyTerminals([term(null)]);
  useApp.setState({ terminals: [term(null)] });
  expect(useApp.getState().starting.a).toBeDefined();
  vi.advanceTimersByTime(200);
  expect(useApp.getState().restarts.a).toMatchObject({ phase: { kind: 'shell' } });
});

test('the shell at its prompt: the resume command is typed into it, then the session back ends the restart', async () => {
  useApp.getState().restartSession('a');
  await flush();
  useApp.setState({ terminals: [term(null)] });
  vi.advanceTimersByTime(200);
  // shellReady: output quiet, bracketed paste on or long enough (send-selection.ts); 2.5 s covers it without output.
  vi.advanceTimersByTime(3_000);
  expect(input.mock.calls.flat().join('')).toContain(`claude --resume '${SID}'`);
  expect(useApp.getState().restarts.a).toMatchObject({ phase: { kind: 'relaunching' } });
  useApp.setState({ terminals: [term(session('idle'))] });
  vi.advanceTimersByTime(200);
  expect(useApp.getState().restarts.a).toBeUndefined();
});

test('Claude never quits: after EXIT_MS the restart stops with its reason; nothing else is typed', async () => {
  useApp.getState().restartSession('a');
  await flush();
  input.mockClear();
  vi.advanceTimersByTime(EXIT_MS + 300);
  expect(useApp.getState().restarts.a).toBeUndefined();
  expect(useApp.getState().toast?.text).toMatch(/didn't quit/);
  // (The `/exit`'s own Enter may still go: the resume command never does.)
  expect(input.mock.calls.flat().join('')).not.toContain('--resume');
});

const over = { sessionId: SID, title: 'auth', cwd: '/p' };
const typed = () => input.mock.calls.map(([, data]) => data as string).join('');

describe('a session that shows its chat', () => {
  const leave = vi.fn(async (): Promise<Ended | null> => ({ ok: true }));
  const its = () => useApp.getState().restarts.a, opened = vi.spyOn(peeks, 'open');
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign((globalThis as unknown as { window: { atelier: { chat: object } } }).window.atelier.chat, { leave });
    useApp.setState({ chatFaces: ['a'], settings: { ...DEFAULT_SETTINGS, chatView: true } });
  });
  afterEach(() => { peeks.leaves('a'); });
  /** Main was asked so often by now, and what it said is known. */
  const asked = async (times = 1) => { await flush(); await vi.dynamicImportSettled(); await flush(); expect(leave).toHaveBeenCalledTimes(times); };

  test('goes on showing it: Claude is asked to leave after a look, and comes back there', async () => {
    // Words in the terminal's box are put aside there: they keep nothing waiting.
    sendInput('a', 'half a thought');
    input.mockClear();
    // The panel it was asked from closes, as after a command: what Claude Code asks first needs the keyboard.
    useApp.setState({ sessionPanel: 'a' });
    useApp.getState().restartSession('a', 'panel');
    await asked();
    expect([leave.mock.calls, input.mock.calls, useApp.getState().sessionPanel]).toEqual([[['a']], [], null]);
    expect(its()).toMatchObject({ armed: false, sessionId: SID, phase: { kind: 'exiting' } });
    useApp.setState({ terminals: [term(null)] });
    vi.advanceTimersByTime(3_200);
    useApp.setState({ terminals: [term(session('idle'))] });
    vi.advanceTimersByTime(200);
    expect([its(), useApp.getState().chatFaces, opened.mock.calls]).toEqual([undefined, ['a'], []]);
  });

  test('has the command typed in its shell, not in the chat, which is in front all the while', async () => {
    useApp.getState().restartSession('a');
    await asked();
    useApp.getState().applyTerminals([term(null, { over: { ...over, comes: true } })]);
    expect([chatFront(useApp.getState(), 'a'), typed()]).toEqual([true, '']);
    vi.advanceTimersByTime(5_200);
    expect(typed()).toBe(`claude --resume '${SID}'\r`);
  });

  test('is said to restart from the first moment: Claude may be gone before main has said so', async () => {
    let says = (_: Ended | null): void => {};
    leave.mockImplementationOnce(() => new Promise((ok) => { says = ok; }));
    useApp.getState().restartSession('a');
    await asked();
    expect(its()).toMatchObject({ phase: { kind: 'exiting' } });
    useApp.setState({ terminals: [term(null)] });
    vi.advanceTimersByTime(200);
    expect(its()).toMatchObject({ phase: { kind: 'shell' } });
    says({ ok: true });
    await asked();
    expect(its()).toMatchObject({ phase: { kind: 'shell' } });
  });

  test('one that doesn\'t leave is said, with the way to its terminal: that comes up when it is asked for, not over what is being written', async () => {
    useApp.getState().restartSession('a');
    await asked();
    vi.advanceTimersByTime(EXIT_MS + 200);
    await flush();
    const { toast } = useApp.getState();
    expect([its(), useApp.getState().chatFaces, opened.mock.calls]).toEqual([undefined, ['a'], []]);
    expect(toast).toMatchObject({ text: expect.stringMatching(/didn't quit/), action: { label: 'Show Terminal' } });
    toast!.action!.run();
    expect(opened.mock.calls).toEqual([['a']]);
  });

  test('what Claude Code asks before it leaves comes up only for one that was asked for just now', async () => {
    const did = vi.spyOn(peeks, 'acted');
    leave.mockResolvedValueOnce({ ok: false, why: 'menu' }).mockResolvedValueOnce({ ok: false, why: 'menu' });
    useApp.getState().restartSession('a');
    await asked();
    expect(did.mock.calls).toEqual([['a']]);
    vi.advanceTimersByTime(1200);
    await asked(2);
    expect(did).toHaveBeenCalledTimes(1);
    useApp.getState().cancelRestart('a');
  });

  test('one that can\'t leave just now is asked again in a while, until Don\'t Restart; its row says one thing all along', async () => {
    leave.mockResolvedValueOnce({ ok: false, why: 'menu' }).mockResolvedValueOnce({ ok: false, why: 'busy' });
    useApp.getState().restartSession('a');
    await asked();
    expect(its()).toEqual({ armed: true });
    // Nothing is taken from whoever is at something else by then.
    useApp.setState({ sessionPanel: 'a' });
    const said: unknown[] = [], un = useApp.subscribe((s) => { said.push(s.restarts.a?.armed); });
    vi.advanceTimersByTime(900);
    await asked();
    vi.advanceTimersByTime(300);
    await asked(2);
    un();
    expect([its(), input.mock.calls, new Set(said), useApp.getState().sessionPanel]).toEqual([{ armed: true }, [], new Set([true]), 'a']);
    useApp.getState().cancelRestart('a');
    vi.advanceTimersByTime(3000);
    await asked(2);
    expect(its()).toBeUndefined();
  });

  test('gone before main has said so, one that waited is never a plain terminal\'s row, and goes on whatever was said meanwhile', async () => {
    for (const meanwhile of [() => {}, () => useApp.getState().cancelRestart('a')]) {
      leave.mockClear();
      useApp.setState({ terminals: [term(session('running'))], starting: {} });
      useApp.getState().restartSession('a');
      expect(its()).toEqual({ armed: true });
      let says = (_: Ended | null): void => {};
      leave.mockImplementationOnce(() => new Promise((ok) => { says = ok; }));
      useApp.setState({ terminals: [term(session('idle'))] });
      vi.advanceTimersByTime(1200);
      await asked();
      // Not asked twice, nor given up, with its answer on the way.
      vi.advanceTimersByTime(300);
      await asked();
      expect(its()).toMatchObject({ armed: true });
      const now = () => { const s = useApp.getState(), [t] = s.terminals; return [!!t!.session, s.starting.a !== undefined, isRestarting(s, t!)]; };
      // What it had stays until main says that it is over.
      useApp.getState().applyTerminals([term(null)]);
      expect(now()).toEqual([true, false, false]);
      useApp.getState().applyTerminals([term(null, { over })]);
      expect(now()).toEqual([false, true, true]);
      vi.advanceTimersByTime(300);
      expect(its()).toMatchObject({ armed: true });
      meanwhile();
      says({ ok: true });
      await asked();
      expect(its()).toMatchObject({ armed: false, sessionId: SID, phase: { kind: 'exiting' } });
      vi.advanceTimersByTime(100);
      expect(its()).toMatchObject({ phase: { kind: 'shell' } });
      stopRestartLoop();
      useApp.setState({ restarts: {} });
    }
  });

  test('an answer that comes when it was given up already changes nothing', async () => {
    let says = (_: Ended | null): void => {};
    leave.mockImplementationOnce(() => new Promise((ok) => { says = ok; }));
    useApp.getState().restartSession('a');
    await asked();
    vi.advanceTimersByTime(EXIT_MS + 200);
    says({ ok: false, why: 'menu' });
    await asked();
    expect(its()).toBeUndefined();
  });

  test('one that won\'t: nothing goes on, and why is said', async () => {
    leave.mockResolvedValueOnce({ ok: false, why: 'draft' });
    useApp.getState().restartSession('a');
    await asked();
    expect([its(), useApp.getState().toast?.text]).toEqual([undefined, expect.stringMatching(/^Not restarted: /)]);
  });
});

test('a session that is over goes on in the shell it left: it starts, as one that is resumed does', async () => {
  useApp.setState({ terminals: [term(null, { over })] });
  const now = () => { const s = useApp.getState(); return [isStarting(s.terminals[0]!, s.starting), isRestarting(s, s.terminals[0]!), !!s.restarts.a]; };
  useApp.getState().resumeHere('a', SID, `claude --resume '${SID}'`);
  expect([now(), typed()]).toEqual([[true, false, true], '']);
  // The shell has been waiting: nothing more is waited for.
  vi.advanceTimersByTime(100);
  expect(typed()).toBe(`claude --resume '${SID}'`);
  vi.advanceTimersByTime(2_000);
  expect(typed()).toBe(`claude --resume '${SID}'\r`);
  useApp.getState().applyTerminals([term(session('idle'))]);
  vi.advanceTimersByTime(200);
  expect(now()).toEqual([false, false, false]);
  // It never comes.
  useApp.setState({ terminals: [term(null, { over })] });
  useApp.getState().resumeHere('a', SID, `claude --resume '${SID}'`);
  vi.advanceTimersByTime(32_000);
  expect([now(), useApp.getState().toast?.text]).toEqual([[false, false, false], expect.stringMatching(/didn't come back/)]);
});

test('where Claude was killed the marks of a paste are still asked for: PowerShell would type them, a shell that asks by itself has them', () => {
  const command = `claude --resume '${SID}'`;
  const typedIn = (profile?: TerminalInfo['profile']) => {
    input.mockClear();
    useApp.setState({ terminals: [term(null, { over, foreground: 'powershell', profile })] });
    useApp.getState().resumeHere('a', SID, command);
    vi.advanceTimersByTime(UNSEEN_SHELL_MS + 2_000);
    const all = typed();
    stopRestartLoop();
    useApp.setState({ restarts: {}, starting: {} });
    return all;
  };
  setBracketedProbe(() => true);
  initPlatform('win32');
  try {
    expect([typedIn(), typedIn({ shell: 'C:\\Windows\\System32\\cmd.exe' })]).toEqual([`${command}\r`, `${command}\r`]);
    expect(typedIn({ shell: 'C:\\Program Files\\Git\\bin\\bash.exe' })).toBe(`\x1b[200~${command}\x1b[201~\r`);
  } finally { resetPlatformForTests(); setBracketedProbe(() => false); }
});

test('restartShellReady: the prompt drawn and quiet when output is seen; else the shell in front long enough', () => {
  expect(restartShellReady('zsh', true, 1000, 0, 1300)).toBe(true);
  expect(restartShellReady('zsh', true, 1000, 0, 1100)).toBe(false);
  expect(restartShellReady('tmux', true, 1000, 0, 5000)).toBe(false);
  expect(restartShellReady('zsh', false, 0, 0, UNSEEN_SHELL_MS - 1)).toBe(false);
  expect(restartShellReady('zsh', false, 0, 0, UNSEEN_SHELL_MS)).toBe(true);
  expect(restartShellReady('2.1.302', false, 0, 0, 9000)).toBe(false);
});

test('armed: a shell Claude left running (no longer counted as work) never keeps it waiting (review 1)', async () => {
  const idleShell: BackgroundWork = { ...work(0), shells: 1, items: [{ kind: 'shell', label: 'npm run dev', counted: false }] };
  useApp.setState({ terminals: [term(session('running'), { work: idleShell })] });
  useApp.getState().restartSession('a');
  expect(useApp.getState().restarts.a).toEqual({ armed: true });
  useApp.setState({ terminals: [term(session('done'), { work: idleShell })] });
  vi.advanceTimersByTime(200);
  await flush();
  expect(input).toHaveBeenCalledWith('a', '/exit');
});

test('armed: a draft in Claude\'s prompt keeps it waiting, nothing typed (review 14)', async () => {
  useApp.setState({ terminals: [term(session('running'))] });
  useApp.getState().restartSession('a');
  useApp.setState({ terminals: [term(session('done'))] });
  sendInput('a', 'half a thought');
  vi.advanceTimersByTime(500);
  await flush();
  expect(input).not.toHaveBeenCalledWith('a', '/exit');
  expect(useApp.getState().restarts.a).toEqual({ armed: true });
});

test('work starting while main builds the command: armed, no /exit (review 5)', async () => {
  restartCommand.mockImplementationOnce(async () => {
    useApp.setState({ terminals: [term(session('idle'), { work: work(1) })] });
    return `claude --resume '${SID}'`;
  });
  useApp.getState().restartSession('a');
  await flush();
  expect(input).not.toHaveBeenCalled();
  expect(useApp.getState().restarts.a).toEqual({ armed: true });
});

test('a failed restart leaves no "starting" row behind (review 3)', async () => {
  useApp.getState().restartSession('a');
  await flush();
  useApp.getState().applyTerminals([term(null, { foreground: 'tmux' })]);
  useApp.setState({ terminals: [term(null, { foreground: 'tmux' })] });
  expect(useApp.getState().starting.a).toBeDefined();
  vi.advanceTimersByTime(3_000);
  expect(useApp.getState().restarts.a).toBeUndefined();
  expect(useApp.getState().toast?.text).toMatch(/isn't in front/);
  expect(useApp.getState().starting.a).toBeUndefined();
});

test('the question goes when its session ends, and the panel\'s when the panel closes (review 6)', () => {
  useApp.setState({ terminals: [term(session('idle'), { work: work(2) })], sessionPanel: 'a' });
  useApp.getState().restartSession('a', 'panel');
  expect(useApp.getState().restartAsk).not.toBeNull();
  useApp.getState().setSessionPanel(null);
  expect(useApp.getState().restartAsk).toBeNull();
  useApp.getState().restartSession('a', 'row');
  useApp.getState().applyTerminals([term(null)]);
  expect(useApp.getState().restartAsk).toBeNull();
});

test('restartWithNewMcp: the free sessions now, a busy one armed (review 14)', async () => {
  const b = term(session('running', { sessionId: '1b5c8f0e-1111-4222-8333-944455556666' }), { id: 'b', title: 'b' });
  useApp.setState({ terminals: [term(session('idle')), b], mcpAdded: { a: ['posthog'], b: ['posthog'] } });
  settlePending('b'); forgetDraft('b');
  useApp.getState().restartWithNewMcp();
  await flush();
  expect(input).toHaveBeenCalledWith('a', '/exit');
  expect(useApp.getState().restarts.b).toEqual({ armed: true });
});

test('from a menu with a draft in the prompt: the toast says what it waits for (review 9)', () => {
  sendInput('a', 'half a thought');
  restartFromMenu('a');
  expect(useApp.getState().restarts.a).toEqual({ armed: true });
  expect(useApp.getState().toast?.text).toMatch(/draft/);
});

test('restartShellReady on Windows: the shell in front at least UNSEEN_SHELL_MS (PSReadLine draws its prompt late) (review 11)', () => {
  initPlatform('win32');
  try {
    expect(restartShellReady('pwsh', true, 1000, 900, 1300)).toBe(false);
    expect(restartShellReady('pwsh', true, 1000, 0, UNSEEN_SHELL_MS)).toBe(true);
  } finally { resetPlatformForTests(); }
});

test('no session: nothing happens', async () => {
  useApp.setState({ terminals: [term(null)] });
  useApp.getState().restartSession('a');
  await flush();
  expect(useApp.getState().restarts).toEqual({});
  expect(restartCommand).not.toHaveBeenCalled();
});
