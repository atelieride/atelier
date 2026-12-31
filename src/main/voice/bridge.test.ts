import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { ConversationBook } from '../remote/conversations';
import { screenView, type ScreenView } from '../remote/prompt';
import { anyWait, WaitBook } from '../remote/rows';
import { AnswerBook } from '../session-control/answers';
import { SessionControl } from '../session-control/control';
import { NO_PROMPT, type ConversationHost, type SessionTerminals } from '../session-control/host';
import { SessionBridge, type BridgeEvent } from './bridge';
import type { DialogKey, LiveState } from '@shared/voice/route';

const SCREENS = join(__dirname, '../../../tests/fixtures/claude-2.1.332/screens');
const fixture = (name: string) => screenView(readFileSync(join(SCREENS, `${name}.ans`), 'utf8'), { cols: 120, rows: 40 });
/** A screen of 2.1.358, which draws its dialogs another way; the narrow ones are a phone's size. */
const later = (name: string) => screenView(readFileSync(join(SCREENS, `../../claude-2.1.358/screens/${name}.ans`), 'utf8'), name.startsWith('narrow-') ? { cols: 44, rows: 30 } : { cols: 120, rows: 40 });
const PASTE = (text: string) => `\x1b[200~${text.replace(/\n/g, '\r')} \x1b[201~`;
const ESC = '\x1b';
const NAMES = ['idle', 'working', 'bash', 'question', 'plan', 'several', 'working-typed'] as const;
type Mode = (typeof NAMES)[number];
type Guard = 'sent' | 'waiting' | 'unsupported' | 'gone';

/** A terminal showing a recorded screen; what is pasted into its prompt shows there until Enter or Ctrl+U. */
class FakeTerminals implements SessionTerminals {
  keys: string[] = [];
  mode: Mode = 'idle';
  held = '';
  capable = false;
  guards: Guard[] = [];
  /** Runs after each key typed. */
  onKey: ((key: string) => void) | null = null;
  constructor(private readonly screens: Record<Mode, ScreenView>) {}
  async screenView(): Promise<ScreenView> {
    const v = this.screens[this.mode];
    if (this.held === '' || (this.mode !== 'idle' && this.mode !== 'working')) return v;
    const at = v.lines.findLastIndex((l, i) => l.startsWith('❯') && /^❯?\s*$/.test(v.undimmed[i]!));
    const put = (ls: string[]) => ls.map((l, i) => (i === at ? `❯ ${this.held}` : this.mode === 'working' ? l.replace(' · esc to interrupt', '') : l));
    return { ...v, lines: put(v.lines), undimmed: put(v.undimmed) };
  }
  answerKey(_id: string, key: string): void {
    this.keys.push(key);
    const m = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(key);
    if (m) this.held = m[1]!.replace(/\r/g, ' ');
    else if (key === '\r' || key === '\x15') this.held = '';
    this.onKey?.(key);
  }
  lastWindowInput(): number { return 0; }
  canGuardSubmit(): boolean { return this.capable; }
  async guardedSubmit(): Promise<Guard> {
    const r = this.guards.shift() ?? 'sent';
    if (r === 'sent') this.held = '';
    return r;
  }
}

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(ok()).toBe(true);
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const LISTS: Record<string, Partial<NonNullable<TerminalInfo['session']>>> = {
  idle: { state: 'idle' },
  running: { state: 'running' },
  done: { state: 'done' },
  bash: { state: 'waiting', waitingFor: 'permission', activity: 'waiting: Bash touch made-by-bash.txt' },
  question: { state: 'waiting', waitingFor: 'question', activity: 'waiting: question' },
  plan: { state: 'waiting', waitingFor: 'permission', activity: 'waiting: plan approval' }
};

let live: Array<() => void> = [];
afterEach(() => { for (const f of live) f(); live = []; });

/** The key of the dialog the bridge reads on screen now, as the voice holds it from its last state. */
async function keyOf(b: { state(): Promise<LiveState> }): Promise<DialogKey | undefined> {
  const st = await b.state();
  return st.kind === 'dialog' ? st.shown : undefined;
}

async function setup(o: { pollMs?: number | null; endMs?: number; retryMs?: number; transcriptOf?: (t: TerminalInfo) => string | null; projectRoot?: string } = {}) {
  const screens = Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, await fixture(n)]))) as Record<Mode, ScreenView>;
  const terms = new FakeTerminals(screens);
  let list: TerminalInfo[] = [{
    id: 't', projectRoot: '/work/app', cwd: '/work/app', title: 't', name: null, color: '#fff', foreground: 'claude', createdAt: 1,
    session: { sessionId: 's', title: null, activity: null, contextPct: null, unread: false, updatedAt: 1, ...LISTS.idle } as never
  }];
  let gone: TerminalInfo | undefined;
  const term = () => list[0]!;
  const host: ConversationHost = {
    terminal: (id) => list.find((t) => t.id === id), listed: (id) => list.some((t) => t.id === id), claude: (id) => list.some((t) => t.id === id),
    asks: new WaitBook(anyWait), answers: new AnswerBook(), statusChanged: () => {}, log: () => {}
  };
  const book = new ConversationBook({ transcriptOf: o.transcriptOf ?? (() => null), home: null, watch: () => () => {}, timing: { pollMs: 20, lingerMs: 50 } });
  const control = new SessionControl({
    host, terms, book, allowed: () => true, changed: () => {},
    timing: { chatMs: 0, keyMs: 5, enterMs: 5, enterCapMs: 150, imageCapMs: 300, typingCapMs: 500 },
    outbox: { retryMs: o.retryMs ?? 5, slowMs: 20, staleMs: 400 }
  });
  const updates = new Set<() => void>();
  const hub = {
    allTerminals: () => list, screenView: (_id: string) => terms.screenView(), canGuardSubmit: () => terms.capable,
    onUpdate: (cb: () => void) => { updates.add(cb); return () => { updates.delete(cb); }; }
  };
  const bridge = new SessionBridge({
    hub, control, transcriptOf: o.transcriptOf ?? (() => null), projectRoot: o.projectRoot ?? '/work/app', ...(o.pollMs === null ? {} : { pollMs: o.pollMs ?? 5 }), endMs: o.endMs ?? 60, stopMs: 300
  }, 't');
  live.push(() => { bridge.dispose(); control.outbox.dispose(); book.dispose(); });
  /** The session's hook state: a named one of LISTS, with changes. */
  const hooks = (name: keyof typeof LISTS, extra: object = {}) => {
    list = [{ ...term(), session: { ...term().session!, activity: null, waitingFor: null, ...LISTS[name], ...extra, updatedAt: term().session!.updatedAt + 1 } as never }];
    control.book.terminals(list);
  };
  /** The hub delivers an update of the terminals' list. */
  const push = () => { for (const cb of [...updates]) cb(); };
  return { terms, control, bridge, hooks, push, remove: () => { gone = list[0] ?? gone; list = []; }, back: () => { list = gone ? [gone] : list; }, relist: () => { list = [{ ...list[0]! }]; }, term };
}

describe('state', () => {
  test('reads each screen as the table expects', async () => {
    const s = await setup();
    expect(await s.bridge.state()).toEqual({ kind: 'idle', queued: false });
    s.terms.mode = 'working'; s.hooks('running');
    expect(await s.bridge.state()).toEqual({ kind: 'working' });
    // The hooks lag a turn that shows on screen.
    s.hooks('idle');
    expect(await s.bridge.state()).toEqual({ kind: 'working' });
    s.terms.mode = 'bash'; s.hooks('bash');
    const bash = await s.bridge.state();
    expect(bash).toMatchObject({ kind: 'dialog', dialog: { wait: 'permission', several: false } });
    expect(bash.kind === 'dialog' && bash.dialog.options.map((o) => o.label)).toContain('No');
    expect(bash.kind === 'dialog' && bash.dialog.options[0]).toEqual({ n: 1, label: 'Yes' });
    s.terms.mode = 'question'; s.hooks('question');
    expect(await s.bridge.state()).toMatchObject({ kind: 'dialog', dialog: { wait: 'question' } });
    s.terms.mode = 'several';
    expect(await s.bridge.state()).toMatchObject({ kind: 'dialog', dialog: { wait: 'question', several: true } });
    s.terms.mode = 'plan'; s.hooks('plan');
    expect(await s.bridge.state()).toMatchObject({ kind: 'dialog', dialog: { wait: 'plan' } });
    // A dialog no hook explains is a menu, answered on the screen.
    s.terms.mode = 'bash'; s.hooks('idle');
    expect(await s.bridge.state()).toMatchObject({ kind: 'dialog', dialog: { wait: 'menu' } });
  });

  test('ended without the terminal or its session', async () => {
    const s = await setup();
    s.remove();
    expect(await s.bridge.state()).toEqual({ kind: 'ended' });
    const t = await setup();
    t.hooks('idle');
    (t.term().session as unknown) = null;
    expect(await t.bridge.state()).toEqual({ kind: 'ended' });
  });

  test('idle with a message waiting for Claude says queued', async () => {
    const s = await setup({ retryMs: 60_000 });
    s.terms.mode = 'working'; s.hooks('running');
    expect(await s.control.outbox.say({ kind: 'voice' }, 't', 'later')).toBe('queued');
    s.terms.mode = 'idle'; s.hooks('idle');
    expect(await s.bridge.state()).toEqual({ kind: 'idle', queued: true });
  });
});

describe('state after an answer of ours', () => {
  test('a Yes lets Claude run the tool under the same wait: with the voice\'s text typed (its hint hidden) it still reads as working', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    s.terms.guards = ['waiting', 'waiting', 'waiting', 'waiting', 'waiting', 'waiting'];
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'queued' });
    s.hooks('bash');
    const ask = s.control.asks.keyOf(s.term())!;
    s.control.answers.begin('t', { ask, page: 'p' });
    s.control.answers.end('t', { ask, page: 'p' }, true, true);
    expect(await s.bridge.state()).toEqual({ kind: 'working' });
  });
});

describe('send', () => {
  test('while idle pastes and submits (exact keys)', async () => {
    const s = await setup();
    expect(await s.bridge.act({ do: 'send', text: 'run the tests', midTurn: false })).toEqual({ phrase: 'ok' });
    expect(s.terms.keys).toEqual([PASTE('run the tests'), '\r']);
  });

  test('midTurn with the guarded Enter: pasted, then the guard; ok when it went, queued when it waits', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'ok' });
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    s.terms.guards = ['waiting'];
    expect(await s.bridge.act({ do: 'send', text: 'and another', midTurn: true })).toEqual({ phrase: 'queued' });
  });

  test('midTurn without the guarded Enter waits for Claude: willGetToIt, nothing typed', async () => {
    const s = await setup({ retryMs: 60_000 });
    s.terms.mode = 'working'; s.hooks('running');
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'willGetToIt' });
    expect(s.terms.keys).toEqual([]);
  });

  test('nothing is typed while a dialog is on screen', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    expect((await s.bridge.act({ do: 'send', text: 'hello', midTurn: false })).phrase).toBe('answerFirst');
    s.terms.mode = 'idle'; s.hooks('idle');
    // Text the person typed on the computer: its own words (repeating would only meet the same text).
    s.terms.held = 'my own draft';
    expect((await s.bridge.act({ do: 'send', text: 'hello', midTurn: false })).phrase).toBe('promptHasText');
    expect(s.terms.keys).toEqual([]);
  });

  test('each refusal has its own words: no prompt on screen, a key that may not have gone, one that could not; busy asks again', async () => {
    const s = await setup();
    const refusal = (r: { code: string; message: string }) => {
      (s.control.outbox as { say: unknown }).say = async () => r;
      return s.bridge.act({ do: 'send', text: 'hello', midTurn: false });
    };
    expect(await refusal(NO_PROMPT)).toEqual({ phrase: 'noPrompt' });
    expect(await refusal({ code: 'failed', message: 'The message didn\'t go through.' })).toEqual({ phrase: 'didntGoThrough' });
    expect(await refusal({ code: 'invalid', message: 'Answer it in the terminal.' })).toEqual({ phrase: 'didntGoThrough' });
    expect(await refusal({ code: 'busy', message: 'This request is being answered' })).toEqual({ phrase: 'repeat' });
  });

  test('a session that is gone is closed', async () => {
    const s = await setup();
    s.remove();
    expect((await s.bridge.act({ do: 'send', text: 'hello', midTurn: false })).phrase).toBe('sessionClosed');
  });
});

describe('interrupt', () => {
  const stops = (s: Awaited<ReturnType<typeof setup>>) => {
    s.terms.onKey = (key) => { if (key === ESC) { s.terms.mode = 'idle'; s.hooks('idle'); } };
  };

  test('while working types ESC, then the follow-up once idle', async () => {
    const s = await setup();
    s.terms.mode = 'working'; s.hooks('running'); stops(s);
    expect(await s.bridge.act({ do: 'interrupt', then: 'run the lint instead' })).toEqual({ phrase: 'stopping' });
    expect(s.terms.keys).toEqual([ESC, PASTE('run the lint instead'), '\r']);
  });

  test('with no follow-up it only types ESC', async () => {
    const s = await setup();
    s.terms.mode = 'working'; s.hooks('running'); stops(s);
    expect(await s.bridge.act({ do: 'interrupt' })).toEqual({ phrase: 'stopping' });
    expect(s.terms.keys).toEqual([ESC]);
  });

  test('a dialog on screen: answerFirst, no Esc', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    expect((await s.bridge.act({ do: 'interrupt' })).phrase).toBe('answerFirst');
    expect(s.terms.keys).toEqual([]);
  });

  test('Claude is not working: nothing to stop; the follow-up still goes, and the voice says ok, not that it stops', async () => {
    const s = await setup();
    expect((await s.bridge.act({ do: 'interrupt' })).phrase).toBe('nothingToStop');
    expect((await s.bridge.act({ do: 'interrupt', then: 'do this' })).phrase).toBe('ok');
    expect(s.terms.keys).toEqual([PASTE('do this'), '\r']);
  });

  test('the voice\'s own message it could not clear after the Esc (a redraw read): it says so, and never sends it', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    s.terms.guards = ['waiting'];
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'queued' });
    // The read right after the Esc catches a frame that isn't the prompt.
    s.terms.onKey = (key) => { if (key === ESC) s.terms.mode = 'bash'; };
    expect(await s.bridge.act({ do: 'interrupt' })).toEqual({ phrase: 'stoppingTyped' });
    s.terms.mode = 'idle'; s.hooks('idle');
    await wait(60);
    expect(s.terms.keys).toEqual([PASTE('also add a test'), ESC]);
    expect(s.control.outbox.typed('t')).toBe(false);
  });

  test('over the voice\'s own message typed in the prompt: Esc keeps it, Ctrl+U clears it, nothing is sent', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    s.terms.guards = ['waiting'];
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'queued' });
    expect(s.control.outbox.typed('t')).toBe(true);
    stops(s);
    expect(await s.bridge.act({ do: 'interrupt' })).toEqual({ phrase: 'stopping' });
    expect(s.terms.keys).toEqual([PASTE('also add a test'), ESC, '\x15']);
    expect(s.control.outbox.typed('t')).toBe(false);
    expect(s.terms.held).toBe('');
  });
});

describe('interrupt with a follow-up', () => {
  test('replaces the voice\'s own typed message: Esc, Ctrl+U on the old text, then only the follow-up', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    s.terms.guards = ['waiting'];
    await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true });
    expect(s.control.outbox.typed('t')).toBe(true);
    s.terms.onKey = (key) => { if (key === ESC) { s.terms.mode = 'idle'; s.hooks('idle'); } };
    expect(await s.bridge.act({ do: 'interrupt', then: 'run the lint instead' })).toEqual({ phrase: 'stopping' });
    expect(s.terms.keys).toEqual([PASTE('also add a test'), ESC, '\x15', PASTE('run the lint instead'), '\r']);
  });
});

describe('refusals', () => {
  test('answerFirst names the request by the lead the hooks give, not by the screen\'s own words', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const r = await s.bridge.act({ do: 'send', text: 'hello', midTurn: false });
    expect(r.phrase).toBe('answerFirst');
    expect(r.args?.question).toBe('Bash, touch made-by-bash.txt');
    // Saying it tells the person about this wait: the voice marks it as heard once it plays.
    expect(r.about).toBe(s.control.asks.keyOf(s.term()));
  });

  test('answerFirst falls back to what the hooks name when no dialog is drawn yet, said as a lead', async () => {
    const s = await setup();
    s.hooks('bash');
    expect(await s.bridge.act({ do: 'send', text: 'hello', midTurn: false })).toEqual({ phrase: 'answerFirst', args: { question: 'Bash, touch made-by-bash.txt' }, about: s.control.asks.keyOf(s.term()) });
  });

  test('a request is read out with a word that may hold a secret as "…": the dialog\'s spoken form and answerFirst', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash', { activity: 'waiting: Bash PGPASSWORD=hunter2 psql --password=hunter2 -c select' });
    const st = await s.bridge.state();
    expect(st.kind === 'dialog' && st.dialog.spoken).toBe('Bash, psql … -c select');
    const r = await s.bridge.act({ do: 'send', text: 'hello', midTurn: false });
    expect(r.args?.question).toBe('Bash, psql … -c select');
    s.hooks('bash', { activity: 'waiting: Bash PGPASSWORD=hunter2 psql --password=hunter2 -c select' });
    s.terms.mode = 'idle';
    expect(JSON.stringify(await s.bridge.act({ do: 'send', text: 'hello', midTurn: false }))).not.toContain('hunter2');
  });

  test('with nothing to name, no phrase is spoken with an empty clause: needsScreen', async () => {
    const s = await setup();
    s.hooks('bash', { activity: null });
    expect(await s.bridge.act({ do: 'send', text: 'hello', midTurn: false })).toEqual({ phrase: 'needsScreen' });
  });
});

describe('drop-queued', () => {
  test('forgets the voice\'s waiting message: leftIt', async () => {
    const s = await setup({ retryMs: 60_000 });
    s.terms.mode = 'working'; s.hooks('running');
    await s.bridge.act({ do: 'send', text: 'later', midTurn: false });
    expect(s.control.outbox.waiting('t')).toBe(1);
    expect(await s.bridge.act({ do: 'drop-queued' })).toEqual({ phrase: 'leftIt' });
    expect(s.control.outbox.waiting('t')).toBe(0);
  });

  test('clears a message typed in the prompt too', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    s.terms.guards = ['waiting'];
    await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true });
    expect(await s.bridge.act({ do: 'drop-queued' })).toEqual({ phrase: 'leftIt' });
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\x15']);
  });

  test('nothing queued: its own words, not that something was dropped', async () => {
    const s = await setup();
    expect(await s.bridge.act({ do: 'drop-queued' })).toEqual({ phrase: 'nothingQueued' });
  });

  test('a typed message it could not clear: it goes no more, and the voice says the text is still in the prompt', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    s.terms.guards = ['waiting'];
    await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true });
    s.terms.held = 'also add a test, edited';
    expect(await s.bridge.act({ do: 'drop-queued' })).toEqual({ phrase: 'stillTyped' });
    expect(s.control.outbox.typed('t')).toBe(false);
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
  });
});

describe('the dialog as the view shows it', () => {
  /** The dialog's title as its lines, and its question. */
  const shown = (st: LiveState) => (st.kind === 'dialog' ? { title: st.dialog.title.split('\n'), question: st.dialog.question } : null);

  test('its own lines stay apart: the header and each line of what it asks about, its question a line apart; the spoken lead is the hooks\' ', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const st = await s.bridge.state();
    expect(shown(st)).toEqual({
      title: ['Bash command', 'Tip: auto mode handles these prompts for you — choose "switch to auto mode" below', 'Create empty file made-by-bash.txt'],
      question: 'Do you want to proceed?'
    });
    expect(st.kind === 'dialog' && st.dialog.spoken).toBe('Bash, touch made-by-bash.txt');
  });

  test('a row Claude Code wrapped at the screen\'s width reads on as one line; a row the screen kept whole stays one', async () => {
    const s = await setup();
    s.hooks('bash');
    const rows = [
      '⏺ Bash(rm -rf build dist && npm ci && npm run build && git push -f origin main)', '',
      '─'.repeat(60),
      ' Bash command',
      // Wrapped by Claude Code at 60 columns: the row before had no room for the next row's first word.
      ' Remove the build and dist folders, install clean',
      ' dependencies, build and force-push to origin main',
      '╌'.repeat(60),
      ' rm -rf build dist && npm ci && npm run build',
      '╌'.repeat(60),
      ' Do you want to proceed?',
      ' ❯ 1. Yes', '   2. No', '',
      ' Esc to cancel · Tab to amend'
    ];
    s.terms.screenView = async () => ({ lines: rows, undimmed: rows, cols: 60, bracketedPaste: true });
    const what = 'Remove the build and dist folders, install clean dependencies, build and force-push to origin main';
    expect(shown(await s.bridge.state())).toEqual({ title: ['Bash command', what], question: 'Do you want to proceed?' });
    // A long row drawn by a terminal that wrapped it itself is one row of the screen already.
    const whole = rows.slice();
    whole.splice(4, 2, ` ${what}`);
    s.terms.screenView = async () => ({ lines: whole, undimmed: whole, cols: 60, bracketedPaste: true });
    expect(shown(await s.bridge.state())).toEqual({ title: ['Bash command', what], question: 'Do you want to proceed?' });
  });

  test('a row that ends near the edge but had room for the next row\'s first word ends its line: Claude Code\'s bash dialog at 90 columns', async () => {
    const s = await setup();
    s.hooks('bash');
    // The same rows as at 120 columns: at 90 none of them wraps, and the tip ends 8 columns from the edge.
    const view = await fixture('bash');
    s.terms.screenView = async () => ({ ...view, cols: 90 });
    expect(shown(await s.bridge.state())).toEqual({
      title: ['Bash command', 'Tip: auto mode handles these prompts for you — choose "switch to auto mode" below', 'Create empty file made-by-bash.txt'],
      question: 'Do you want to proceed?'
    });
  });

  test('at 30 columns: the header stays its own line, the tip and the description each read on as one, the tip apart from the description', async () => {
    const s = await setup();
    s.hooks('bash');
    // Claude Code's bash dialog drawn at 30 columns: each paragraph wrapped at 28, word by word.
    const rows = [
      '⏺ Bash(touch made-by-bash.txt)', '',
      '─'.repeat(30),
      ' Bash command',
      ' Tip: auto mode handles these',
      ' prompts for you — choose',
      ' "switch to auto mode" below',
      ' Create empty file',
      ' made-by-bash.txt',
      '╌'.repeat(30),
      ' touch made-by-bash.txt',
      '╌'.repeat(30),
      ' Do you want to proceed?',
      ' ❯ 1. Yes', '   2. No', '',
      ' Esc to cancel · Tab to amend'
    ];
    s.terms.screenView = async () => ({ lines: rows, undimmed: rows, cols: 30, bracketedPaste: true });
    expect(shown(await s.bridge.state())).toEqual({
      title: ['Bash command', 'Tip: auto mode handles these prompts for you — choose "switch to auto mode" below', 'Create empty file made-by-bash.txt'],
      question: 'Do you want to proceed?'
    });
  });

  test('a request longer than the title holds keeps its question whole, apart from the title', async () => {
    const s = await setup();
    s.hooks('bash');
    const what = Array.from({ length: 30 }, (_, i) => `step${i}`).join(' then ');
    const rows = [
      '⏺ Bash(./release.sh)', '',
      '─'.repeat(400),
      ' Bash command',
      ` ${what}`,
      '╌'.repeat(400),
      ' ./release.sh',
      '╌'.repeat(400),
      ' Do you want to proceed?',
      ' ❯ 1. Yes', '   2. No', '',
      ' Esc to cancel · Tab to amend'
    ];
    s.terms.screenView = async () => ({ lines: rows, undimmed: rows, cols: 400, bracketedPaste: true });
    const st = await s.bridge.state();
    expect(st.kind === 'dialog' && st.dialog.question).toBe('Do you want to proceed?');
    expect(st.kind === 'dialog' && st.dialog.title.startsWith(`Bash command\n${what.slice(0, 50)}`)).toBe(true);
    expect(st.kind === 'dialog' && st.dialog.title.length).toBeLessThanOrEqual(200);
  });

  /** A fixture's screen with its rows changed by `edit`, drawn at `cols`. */
  const drawn = async (name: string, cols: number, edit: (lines: string[]) => string[]): Promise<ScreenView> => {
    const lines = edit((await fixture(name)).lines);
    return { lines, undimmed: lines, cols, bracketedPaste: true };
  };

  test('a request\'s header is a line of its own: a long path drawn under it never joins it', async () => {
    const s = await setup();
    s.hooks('bash');
    // Claude Code's edit dialog at 80 columns: " Edit file", then the file's path on its own row, 70 characters long.
    const path = `/work/${'a'.repeat(28)}/${'b'.repeat(25)}/notes.txt`;
    expect(path).toHaveLength(70);
    const view = await drawn('edit', 80, (ls) => ls.map((l) => (l.trim() === 'hello.txt' ? ` ${path}` : l)));
    s.terms.screenView = async () => view;
    expect(shown(await s.bridge.state())).toEqual({ title: ['Edit file', path], question: 'Do you want to make this edit to hello.txt?' });
  });

  test('a row wider than the screen (the terminal wrapped it) is whole: the row after it is a line of its own', async () => {
    const s = await setup();
    s.hooks('bash');
    const what = 'Remove the build and dist folders, install clean dependencies, build and force-push to origin main';
    const rows = [
      '⏺ Bash(rm -rf build dist && npm ci && npm run build && git push -f origin main)', '',
      '─'.repeat(60),
      ' Bash command',
      ` ${what}`,
      ' Pushes over the remote',
      '╌'.repeat(60),
      ' rm -rf build dist && npm ci && npm run build',
      '╌'.repeat(60),
      ' Do you want to proceed?',
      ' ❯ 1. Yes', '   2. No', '',
      ' Esc to cancel · Tab to amend'
    ];
    s.terms.screenView = async () => ({ lines: rows, undimmed: rows, cols: 60, bracketedPaste: true });
    expect(shown(await s.bridge.state())).toEqual({ title: ['Bash command', what, 'Pushes over the remote'], question: 'Do you want to proceed?' });
  });

  // Each kind of dialog has its own margins: a permission's text starts at the second column, a question's at the first,
  // a plan's at the fourth (inside its own box); Claude Code wraps each at its own width.
  test('a question\'s text runs to the screen\'s edge: a row that ends in its last two columns had room for more, so the next one is a new line', async () => {
    const s = await setup();
    s.terms.mode = 'question'; s.hooks('question');
    // At 40 columns: the question's first paragraph ends at column 37, where the next word ("It", two columns) would
    // still have fit: the row below starts a paragraph of its own.
    const first = 'Which color would you pick for icons?';
    const second = 'It shows in the Dock.';
    expect(first).toHaveLength(37);
    const view = await drawn('question', 40, (ls) => ls.flatMap((l) => (l === 'What is your favorite color?' ? [first, second] : [l])));
    s.terms.screenView = async () => view;
    expect(shown(await s.bridge.state())?.title).toEqual(['☐ Color', first, second]);
  });

  test('a question that starts "Do you want to" and wraps reads on: its first row is not taken for a header', async () => {
    const s = await setup();
    s.terms.mode = 'question'; s.hooks('question');
    // At 40 columns "configuration" (13 columns) had no room after the first row's 27: Claude Code wrapped the sentence
    // there. With no dashed rule, the dialog's subject is its question alone.
    const rows = ['Do you want to keep the old', 'configuration files around?'];
    const view = await drawn('question', 40, (ls) => ls.flatMap((l) => (l === 'What is your favorite color?' ? rows : [l])));
    s.terms.screenView = async () => view;
    expect(shown(await s.bridge.state())).toEqual({ title: ['Do you want to keep the old configuration files around?'], question: undefined });
  });

  test('a question is read out without the head drawn over it (its name, a form\'s tabs); the view keeps it', async () => {
    const s = await setup();
    s.terms.mode = 'question'; s.hooks('question');
    const reads = async (view: ScreenView) => {
      s.terms.screenView = async () => view;
      const st = await s.bridge.state();
      return st.kind === 'dialog' ? { title: st.dialog.title.split('\n'), spoken: st.dialog.spoken } : null;
    };
    const asked = 'What is your favorite color?';
    expect(await reads(await fixture('question'))).toEqual({ title: ['☐ Color', asked], spoken: asked });
    expect(await reads(await later('question'))).toEqual({ title: ['Ask · Color', asked], spoken: asked });
    expect(await reads(await later('questions-second'))).toEqual({ title: ['Ask Season ✔ Drink Submit', 'What is your favorite drink?'], spoken: 'What is your favorite drink?' });
    expect(await reads(await later('questions-review'))).toEqual({ title: ['Ask Season ✔ Drink ✔ Submit', 'Season: Winter', 'Drink: Tea'], spoken: 'Season: Winter Drink: Tea' });
  });

  test('a long question is one line in a narrow terminal too, and a line of it that nearly fills a row stays its own', async () => {
    const s = await setup();
    s.terms.mode = 'question'; s.hooks('question');
    const view = await later('narrow-question');
    s.terms.screenView = async () => view;
    const asked = 'Which way should an upload go on when the network drops in the middle of a big file, keeping in mind that the server only keeps a partial upload for one hour?';
    expect(shown(await s.bridge.state())?.title).toEqual(['Ask Retry Formats Submit', asked]);
    // Two lines, the first on two rows: whole, it is nearly as long as the terminal is wide.
    const rows = ['─'.repeat(44), '  Ask · Next', '', '  │ Two things are left to do before the', '  │ end:', '  │ performance, then the docs.', '', '  ❯ 1. A', '    2. B', '    3. Type something else', '', '  enter to select · esc to cancel'];
    s.terms.screenView = async () => ({ lines: rows, undimmed: rows, cols: 44, bracketedPaste: true });
    expect(shown(await s.bridge.state())?.title).toEqual(['Ask · Next', 'Two things are left to do before the end:', 'performance, then the docs.']);
  });

  test('a request that draws no dashed rule shows its question alone, never the rows it shows', async () => {
    const s = await setup();
    s.hooks('bash');
    const rows = [
      '⏺ Bash(npm test)', '',
      '─'.repeat(60),
      ' Bash command', '',
      '   npm test',
      '   Run the requested command', '',
      ' Do you want to proceed?',
      ' ❯ 1. Yes', '   2. No', '',
      ' Esc to cancel · Tab to amend'
    ];
    s.terms.screenView = async () => ({ lines: rows, undimmed: rows, cols: 60, bracketedPaste: true });
    expect(shown(await s.bridge.state())).toEqual({ title: ['Do you want to proceed?'], question: undefined });
  });

  test('a plan\'s text is narrower than the screen by its box: a head row Claude Code wrapped there reads on', async () => {
    const s = await setup();
    s.terms.mode = 'plan'; s.hooks('plan');
    // At 40 columns the plan's text is 34 wide: each row had no room for the next row's first word.
    const ask = 'Claude has written up a plan and is ready to execute. Would you like to proceed?';
    const rows = ['   Claude has written up a plan and', '   is ready to execute. Would you', '   like to proceed?'];
    const view = await drawn('plan', 40, (ls) => ls.flatMap((l) => (l.trim() === ask ? rows : [l])));
    s.terms.screenView = async () => view;
    expect(shown(await s.bridge.state())?.title).toEqual([ask]);
  });

  test('a title cut at its length never splits a character in two', async () => {
    const s = await setup();
    s.hooks('bash');
    // "Bash command" and its line break take 13 characters: the emoji's two halves sit at 199 and 200.
    const what = `${'a'.repeat(186)}😀 and the rest`;
    const rows = [
      '⏺ Bash(./release.sh)', '',
      '─'.repeat(400),
      ' Bash command',
      ` ${what}`,
      '╌'.repeat(400),
      ' ./release.sh',
      '╌'.repeat(400),
      ' Do you want to proceed?',
      ' ❯ 1. Yes', '   2. No', '',
      ' Esc to cancel · Tab to amend'
    ];
    s.terms.screenView = async () => ({ lines: rows, undimmed: rows, cols: 400, bracketedPaste: true });
    const st = await s.bridge.state();
    expect(st.kind === 'dialog' && st.dialog.title).toBe(`Bash command\n${'a'.repeat(186)}`);
  });
});

describe('choose', () => {
  test('types the option\'s digit only after the page is checked unchanged; never Enter', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    expect(await s.bridge.act({ do: 'choose', n: 1 }, await keyOf(s.bridge))).toEqual({ phrase: 'approved' });
    expect(s.terms.keys).toEqual(['1']);
  });

  test('a choice that names no dialog it answers types nothing: the screen is asked for', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    expect(await s.bridge.act({ do: 'choose', n: 1 })).toEqual({ phrase: 'needsScreen' });
    expect(s.terms.keys).toEqual([]);
    expect(s.control.answers.isAnswered('t', s.control.asks.keyOf(s.term())!)).toBe(false);
  });

  test('a choice of an option the dialog lacks asks which one, naming the options as the voice may say them', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const r = await s.bridge.act({ do: 'choose', n: 9 }, await keyOf(s.bridge));
    expect(r.phrase).toBe('whichOption');
    // A path is said as its last part, never whole.
    expect(r.args?.['options']).toContain('Yes, and always allow access to project from this project');
    expect(r.args?.['options']).not.toContain('/work/hello');
    expect(s.terms.keys).toEqual([]);
  });

  test('a click on the dialog the view showed: the same dialog is answered, a different one needs the screen and nothing is typed', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const shown = await s.bridge.state();
    expect(shown.kind === 'dialog' && shown.shown).toBeTruthy();
    const key = shown.kind === 'dialog' ? shown.shown : undefined;
    expect(await s.bridge.act({ do: 'choose', n: 1 }, { ask: key!.ask, page: 'another page' })).toEqual({ phrase: 'needsScreen' });
    expect(await s.bridge.act({ do: 'choose', n: 1 }, { ask: 'another ask', page: key!.page })).toEqual({ phrase: 'needsScreen' });
    expect(s.terms.keys).toEqual([]);
    expect(await s.bridge.act({ do: 'choose', n: 1 }, key)).toEqual({ phrase: 'approved' });
    expect(s.terms.keys).toEqual(['1']);
  });

  test('a No is declined, and recorded as stopping Claude\'s turn (a Yes as letting it go on)', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const ask = s.control.asks.keyOf(s.term())!;
    expect(await s.bridge.act({ do: 'choose', n: 4 }, await keyOf(s.bridge))).toEqual({ phrase: 'declined' });
    expect(s.terms.keys).toEqual(['4']);
    expect(s.control.answers.goesOn('t', ask)).toBe(false);
  });

  test('a voice choice marks the wait answered, so it is not answered twice', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const ask = s.control.asks.keyOf(s.term())!;
    expect(s.control.answers.isAnswered('t', ask)).toBe(false);
    const key = await keyOf(s.bridge);
    await s.bridge.act({ do: 'choose', n: 1 }, key);
    expect([s.control.answers.isAnswered('t', ask), s.control.answers.last('t')?.by]).toEqual([true, 'voice']);
    expect((await s.bridge.act({ do: 'choose', n: 1 }, key)).phrase).toBe('repeat');
    expect(s.terms.keys).toEqual(['1']);
  });

  test('a voice choice and a phone\'s in flight at once never type together: the second is refused as busy', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const ask = s.control.asks.keyOf(s.term())!;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // The phone's answer holds the terminal until released.
    const key = await keyOf(s.bridge);
    const phone = s.control.answering('t', { ask, page: 'x' }, async () => { await gate; return null; });
    expect((await s.bridge.act({ do: 'choose', n: 1 }, key)).phrase).toBe('repeat');
    expect(s.terms.keys).toEqual([]);
    release();
    await phone;
  });

  test('an option of a question that is not a yes is ok: nothing was approved or declined', async () => {
    const s = await setup();
    s.terms.mode = 'question'; s.hooks('question');
    const state = await s.bridge.state();
    const first = state.kind === 'dialog' ? state.dialog.options.find((o) => !o.field && !/^yes/i.test(o.label))! : null;
    expect(first).toBeTruthy();
    expect(await s.bridge.act({ do: 'choose', n: first!.n }, state.kind === 'dialog' ? state.shown : undefined)).toEqual({ phrase: 'ok' });
    expect(s.terms.keys).toEqual([String(first!.n)]);
  });

  test('a menu (no hook explains the dialog): needsScreen, nothing typed', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('idle');
    expect(await s.bridge.act({ do: 'choose', n: 1 }, await keyOf(s.bridge))).toEqual({ phrase: 'needsScreen' });
    expect(s.terms.keys).toEqual([]);
  });

  test('more than one agent that may be waiting: neither the voice nor a click chooses, and the voice says why', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash', { subagents: 2 });
    const st = await s.bridge.state();
    expect(st).toMatchObject({ kind: 'dialog', manyWaits: true });
    expect(await s.bridge.act({ do: 'choose', n: 1 }, await keyOf(s.bridge))).toEqual({ phrase: 'severalOpen' });
    expect(s.terms.keys).toEqual([]);
    // One subagent and a main agent that may ask too (no transcript says it waits on that subagent): the same.
    s.hooks('bash', { subagents: 1 });
    expect(await s.bridge.act({ do: 'choose', n: 1 }, await keyOf(s.bridge))).toEqual({ phrase: 'severalOpen' });
    expect(s.terms.keys).toEqual([]);
    // Only the main agent: the dialog is its request.
    s.hooks('bash', { subagents: 0 });
    expect(await s.bridge.state()).not.toHaveProperty('manyWaits');
    expect(await s.bridge.act({ do: 'choose', n: 1 }, await keyOf(s.bridge))).toEqual({ phrase: 'approved' });
  });

  test('no dialog on screen: nothing is typed', async () => {
    const s = await setup();
    expect((await s.bridge.act({ do: 'choose', n: 1 }, { ask: 'gone', page: 'gone' })).phrase).toBe('repeat');
    expect(s.terms.keys).toEqual([]);
  });
});

describe('events', () => {
  test('a turn starting and ending, and a permission with its lead and the dialog\'s own words', async () => {
    const s = await setup();
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    s.hooks('running');
    await until(() => seen.some((e) => e.kind === 'turn-start'));
    s.terms.mode = 'bash'; s.hooks('bash');
    await until(() => seen.some((e) => e.kind === 'permission'));
    const p = seen.find((e) => e.kind === 'permission')!;
    expect(p.urgent).toBe(true);
    expect(p.line.startsWith('Bash, touch made-by-bash.txt:')).toBe(true);
    // The lead alone, for the voice to open with ahead of the brain's own words, and the wait it belongs to.
    expect(p.lead).toBe('Bash, touch made-by-bash.txt:');
    expect(p.ask).toBe(s.control.asks.keyOf(s.term()));
    expect(p.line).toContain('Do you want to proceed?');
    s.terms.mode = 'idle'; s.hooks('done');
    await until(() => seen.some((e) => e.kind === 'turn-end'));
  });

  test('a permission\'s lead is said as the tool lines say a tool: an MCP tool by server and name, a secret as "…"', async () => {
    const s = await setup();
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    s.hooks('bash', { activity: 'waiting: mcp__acme_admin__add_credits' });
    await until(() => seen.some((e) => e.kind === 'permission'));
    expect(seen.find((e) => e.kind === 'permission')!.lead).toBe('acme admin, add credits:');
    s.hooks('running');
    s.hooks('bash', { activity: 'waiting: Bash OPENAI_API_KEY=sk-ant01abcdefghijklmnopqrstuv npm run x' });
    await until(() => seen.filter((e) => e.kind === 'permission').length === 2);
    expect(seen.filter((e) => e.kind === 'permission')[1]!.lead).toBe('Bash, npm run x:');
  });

  test('the second net: a dialog answered right after a voice Enter, by nobody we know, is an urgent mayHaveAnswered', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'ok' });
    s.hooks('bash');
    await wait(30);
    s.hooks('running');
    await until(() => seen.some((e) => e.kind === 'outcome'));
    expect(seen.find((e) => e.kind === 'outcome')).toMatchObject({ urgent: true, phrase: 'mayHaveAnswered' });
  });

  test('the second net: a request whose hooks still wait while no dialog is drawn, right after a voice Enter, is told once', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'ok' });
    // The Enter landed in the dialog and approved it: the tool runs (longer than the net's window), the hooks wait on.
    s.hooks('bash');
    await until(() => seen.some((e) => e.kind === 'outcome'));
    expect(seen.filter((e) => e.kind === 'outcome')).toEqual([expect.objectContaining({ urgent: true, phrase: 'mayHaveAnswered' })]);
    s.hooks('running');
    await wait(40);
    expect(seen.filter((e) => e.kind === 'outcome')).toHaveLength(1);
  });

  test('the second net stays quiet over a request whose dialog is drawn, waiting for the person', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true });
    s.terms.mode = 'bash'; s.hooks('bash');
    await until(() => seen.some((e) => e.kind === 'permission'));
    await wait(60);
    expect(seen.some((e) => e.kind === 'outcome')).toBe(false);
  });

  test('the second net stays quiet when a voice choice answered the dialog', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true });
    s.terms.mode = 'bash'; s.hooks('bash');
    await wait(30);
    expect(await s.bridge.act({ do: 'choose', n: 1 }, await keyOf(s.bridge))).toEqual({ phrase: 'approved' });
    s.terms.mode = 'working'; s.hooks('running');
    await wait(60);
    expect(seen.some((e) => e.kind === 'outcome')).toBe(false);
  });
});

describe('the second net and a request already answered', () => {
  test('a request the voice answered, its tool still running, is not the one the net watches: the next one, answered unseen, is told', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'bash'; s.hooks('bash');
    expect(await s.bridge.act({ do: 'choose', n: 1 }, await keyOf(s.bridge))).toEqual({ phrase: 'approved' });
    // After the Yes the tool runs under the same wait (no hook comes until it has), with no dialog drawn.
    s.terms.mode = 'working';
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'ok' });
    await wait(20);
    // Another request begins and ends with no answer of ours.
    s.hooks('bash', { activity: 'waiting: Bash rm -rf dist' });
    await wait(20);
    s.hooks('running');
    await until(() => seen.some((e) => e.kind === 'outcome'));
    expect(seen.find((e) => e.kind === 'outcome')).toMatchObject({ urgent: true, phrase: 'mayHaveAnswered' });
  });
});

describe('a typed message that ends later, as session control tells it', () => {
  /** The voice's message typed while Claude works, its first guarded Enter refused. */
  const typed = async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    s.terms.guards = ['waiting', 'waiting'];
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'queued' });
    return { ...s, seen };
  };

  test('its guarded Enter, given later, arms the second net: a dialog that comes and goes unanswered is told', async () => {
    const s = await typed();
    await until(() => !s.control.outbox.typed('t'));
    s.hooks('bash');
    await wait(30);
    s.hooks('running');
    await until(() => s.seen.some((e) => e.phrase === 'mayHaveAnswered'));
    expect(s.seen.find((e) => e.phrase === 'mayHaveAnswered')).toMatchObject({ urgent: true, kind: 'outcome' });
  });

  test('the person edited it on the computer: the voice says it didn\'t send it', async () => {
    const s = await typed();
    s.terms.held = 'also add a test, and the docs';
    await until(() => s.seen.some((e) => e.kind === 'outcome'));
    expect(s.seen.find((e) => e.kind === 'outcome')).toMatchObject({ urgent: true, phrase: 'droppedEdited' });
  });

  test('another Claude session took the terminal: the voice says it didn\'t go', async () => {
    const s = await typed();
    s.hooks('running', { sessionId: 's2' });
    await until(() => s.seen.some((e) => e.kind === 'outcome'));
    expect(s.seen.find((e) => e.kind === 'outcome')).toMatchObject({ urgent: true, phrase: 'notSent' });
  });

  test('another bridge\'s terminal, or a phone\'s message, tells this one nothing', async () => {
    const s = await typed();
    s.control.outbox['o'].settled?.({ kind: 'phone', device: 'p' }, 't', 'dropped-edited');
    s.control.outbox['o'].settled?.({ kind: 'voice' }, 'other', 'dropped-edited');
    await wait(20);
    expect(s.seen.some((e) => e.phrase === 'droppedEdited')).toBe(false);
  });
});

describe('the second net at the production poll period', () => {
  test('a dialog that comes and goes 20 ms apart is seen through the hub\'s updates', async () => {
    const s = await setup({ pollMs: null });
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    expect(await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true })).toEqual({ phrase: 'ok' });
    s.hooks('bash'); s.push();
    await wait(20);
    s.hooks('running'); s.push();
    await wait(60);
    expect(seen.find((e) => e.kind === 'outcome')).toMatchObject({ urgent: true, phrase: 'mayHaveAnswered' });
  });

  test('stays quiet when the voice\'s own choice answered it', async () => {
    const s = await setup({ pollMs: null });
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true });
    s.terms.mode = 'bash'; s.hooks('bash'); s.push();
    expect(await s.bridge.act({ do: 'choose', n: 1 }, await keyOf(s.bridge))).toEqual({ phrase: 'approved' });
    s.terms.mode = 'working'; s.hooks('running'); s.push();
    await wait(60);
    expect(seen.some((e) => e.kind === 'outcome')).toBe(false);
  });
});

describe('the transcript', () => {
  const stamp = '2026-11-25T10:00:00.000Z';
  const userLine = (text: string) => `${JSON.stringify({ type: 'user', timestamp: stamp, message: { role: 'user', content: text } })}\n`;
  const replyLine = (text: string) => `${JSON.stringify({ type: 'assistant', timestamp: stamp, message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`;
  /** What Claude Code writes for a message delivered while a turn runs: queue lines and an attachment, no user line. */
  const queuedLines = (text: string) =>
    `${JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp, sessionId: 's', content: text })}\n` +
    `${JSON.stringify({ type: 'queue-operation', operation: 'remove', timestamp: stamp, sessionId: 's', content: text, reason: 'absorbed_mid_turn' })}\n` +
    `${JSON.stringify({ attachment: { type: 'queued_command', prompt: text, commandMode: 'prompt', origin: { kind: 'human' } }, type: 'attachment', timestamp: stamp })}\n`;
  const file = () => join(mkdtempSync(join(tmpdir(), 'voice-bridge-')), 'transcript.jsonl');

  test('delivery is narrated once, whether it came as a user entry or as a queued_command attachment', async () => {
    const path = file();
    writeFileSync(path, userLine('before the voice started'));
    const s = await setup({ transcriptOf: () => path });
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    await wait(80);
    // What was there before is not narrated.
    expect(seen).toEqual([]);
    appendFileSync(path, userLine('typed while idle'));
    await until(() => seen.some((e) => e.line === 'You said: typed while idle'));
    appendFileSync(path, queuedLines('sent mid turn'));
    await until(() => seen.some((e) => e.line === 'You said: sent mid turn'));
    appendFileSync(path, replyLine('Done.'));
    await until(() => seen.some((e) => e.line === 'Done.'));
    await wait(80);
    // No duplicate: each line once.
    expect(seen.filter((e) => e.line === 'You said: typed while idle')).toHaveLength(1);
    expect(seen.filter((e) => e.line === 'You said: sent mid turn')).toHaveLength(1);
    expect(seen.filter((e) => e.line === 'Done.')).toHaveLength(1);
  });

  test('a turn\'s end comes after the reply that ended it, even when the hooks are seen first', async () => {
    const path = file();
    writeFileSync(path, userLine('are there open pull requests?'));
    const s = await setup({ transcriptOf: () => path, pollMs: null });
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    s.hooks('running'); s.push();
    await until(() => seen.some((e) => e.kind === 'turn-start'));
    await wait(80);
    // Claude writes its answer and its Stop hook fires at once: the hub's update reaches the bridge before the
    // transcript's next read.
    appendFileSync(path, replyLine('No pull requests are open.'));
    s.hooks('done'); s.push();
    await until(() => seen.some((e) => e.kind === 'turn-end'));
    const kinds = seen.map((e) => e.kind).filter((k) => k === 'reply' || k === 'turn-end');
    expect(kinds).toEqual(['reply', 'turn-end']);
    // The answer is urgent: a person who asked for quiet still hears it.
    expect(seen.find((e) => e.line === 'No pull requests are open.')!.urgent).toBe(true);
  });

  test('a reply the transcript shows before the hooks end its turn is the answer too: urgent, before the end, once', async () => {
    const path = file();
    writeFileSync(path, userLine('are there open pull requests?'));
    const s = await setup({ transcriptOf: () => path, pollMs: null });
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    s.hooks('running'); s.push();
    await until(() => seen.some((e) => e.kind === 'turn-start'));
    await wait(80);
    // The transcript is read before the Stop hook's update reaches the bridge.
    appendFileSync(path, replyLine('No pull requests are open.'));
    await wait(200);
    s.hooks('done'); s.push();
    await until(() => seen.some((e) => e.kind === 'turn-end'));
    await wait(80);
    const replies = seen.filter((e) => e.line === 'No pull requests are open.');
    expect(replies).toHaveLength(1);
    expect(replies[0]!.urgent).toBe(true);
    expect(seen.map((e) => e.kind).filter((k) => k === 'reply' || k === 'turn-end')).toEqual(['reply', 'turn-end']);
  });

  test('a turn that starts as the last one ends: its start comes after that end, and its replies are routine', async () => {
    const path = file();
    writeFileSync(path, userLine('run the tests'));
    const s = await setup({ transcriptOf: () => path, pollMs: null });
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    s.hooks('running'); s.push();
    await until(() => seen.some((e) => e.kind === 'turn-start'));
    await wait(80);
    // The turn ends and a message waiting its turn starts the next one at once.
    appendFileSync(path, replyLine('All tests pass.'));
    s.hooks('done'); s.push();
    s.hooks('running'); s.push();
    await until(() => seen.filter((e) => e.kind === 'turn-start').length === 2);
    await until(() => seen.some((e) => e.kind === 'turn-end'));
    expect(seen.map((e) => e.kind).filter((k) => k === 'turn-start' || k === 'turn-end')).toEqual(['turn-start', 'turn-end', 'turn-start']);
    // The ended turn's answer is still its answer: urgent, before its end.
    expect(seen.find((e) => e.line === 'All tests pass.')?.urgent).toBe(true);
    expect(seen.findIndex((e) => e.line === 'All tests pass.')).toBeLessThan(seen.findIndex((e) => e.kind === 'turn-end'));
    appendFileSync(path, replyLine('Now the lint.'));
    await until(() => seen.some((e) => e.line === 'Now the lint.'));
    expect(seen.find((e) => e.line === 'Now the lint.')!.urgent).toBe(false);
  });

  test('a reply read just after its turn ended is urgent: the person hears the answer now, not with the next batch', async () => {
    const path = file();
    writeFileSync(path, userLine('is the build green?'));
    const s = await setup({ transcriptOf: () => path, pollMs: null });
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    s.hooks('running'); s.push();
    await until(() => seen.some((e) => e.kind === 'turn-start'));
    await wait(80);
    appendFileSync(path, replyLine('Let me check.'));
    await until(() => seen.some((e) => e.line === 'Let me check.'));
    s.hooks('done'); s.push();
    await until(() => seen.some((e) => e.kind === 'turn-end'));
    appendFileSync(path, replyLine('Yes, it is green.'));
    await until(() => seen.some((e) => e.line === 'Yes, it is green.'));
    // A reply in the middle of a turn is routine; the one after its end is the answer.
    expect(seen.find((e) => e.line === 'Let me check.')!.urgent).toBe(false);
    expect(seen.find((e) => e.line === 'Yes, it is green.')!.urgent).toBe(true);
  });

  test('a question Claude asks is narrated with the wait it belongs to', async () => {
    const path = file();
    writeFileSync(path, userLine('pick a colour'));
    const s = await setup({ transcriptOf: () => path });
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    await wait(80);
    s.hooks('question');
    const ask = { type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] }] } };
    appendFileSync(path, `${JSON.stringify({ type: 'assistant', timestamp: stamp, message: { role: 'assistant', content: [ask] } })}\n`);
    await until(() => seen.some((e) => e.kind === 'question'));
    expect(seen.find((e) => e.kind === 'question')).toMatchObject({ line: expect.stringContaining('Which colour?'), ask: s.control.asks.keyOf(s.term()) });
    expect(s.control.asks.keyOf(s.term())).toBeTruthy();
  });

  test('a question narrated while the hooks show another agent\'s permission on top carries no wait: hearing it is not hearing that', async () => {
    const path = file();
    writeFileSync(path, userLine('pick a colour'));
    const s = await setup({ transcriptOf: () => path });
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    await wait(80);
    s.hooks('bash');
    const ask = { type: 'tool_use', id: 'toolu_q2', name: 'AskUserQuestion', input: { questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] }] } };
    appendFileSync(path, `${JSON.stringify({ type: 'assistant', timestamp: stamp, message: { role: 'assistant', content: [ask] } })}\n`);
    await until(() => seen.some((e) => e.kind === 'question'));
    expect(s.control.asks.keyOf(s.term())).toBeTruthy();
    expect(seen.find((e) => e.kind === 'question')).not.toHaveProperty('ask');
  });

  test('one subagent the main agent waits on (its call still running in the transcript): the dialog is that subagent\'s, and a choice goes', async () => {
    const path = file();
    const agent = { type: 'tool_use', id: 'toolu_a1', name: 'Agent', input: { description: 'Run the checks', prompt: 'go', subagent_type: 'general-purpose' } };
    writeFileSync(path, userLine('check it') + `${JSON.stringify({ type: 'assistant', timestamp: stamp, message: { role: 'assistant', content: [agent] } })}\n`);
    const s = await setup({ transcriptOf: () => path });
    s.terms.mode = 'bash'; s.hooks('bash', { subagents: 1 });
    expect(await s.bridge.state()).not.toHaveProperty('manyWaits');
    expect(await s.bridge.act({ do: 'choose', n: 1 }, await keyOf(s.bridge))).toEqual({ phrase: 'approved' });
  });

  test('chat() renders the conversation, keeping one cursor, to its last 40 000 characters', async () => {
    const path = file();
    writeFileSync(path, userLine('first question') + replyLine('first answer'));
    const s = await setup({ transcriptOf: () => path });
    const one = await s.bridge.chat();
    expect(one).toContain('first question');
    expect(one).toContain('first answer');
    appendFileSync(path, userLine('second question'));
    expect(await s.bridge.chat()).toContain('second question');
    for (let i = 0; i < 60; i++) appendFileSync(path, userLine(`${i} ${'x'.repeat(2000)}`));
    expect((await s.bridge.chat()).length).toBeLessThanOrEqual(40_000);
  });

  test('chat() is empty with no transcript', async () => {
    const s = await setup();
    expect(await s.bridge.chat()).toBe('');
  });
});

describe('ended', () => {
  test('a session that ends calls onEnded; a terminal listed again by an atelierd reconnect does not', async () => {
    const s = await setup();
    let ended = 0;
    s.bridge.onEnded(() => { ended++; });
    s.relist();
    s.hooks('running');
    await wait(40);
    expect(ended).toBe(0);
    s.remove();
    await until(() => ended === 1);
    await wait(30);
    expect(ended).toBe(1);
  });

  test('one transient frame without the session does not end it; a gap of endMs does', async () => {
    const s = await setup({ endMs: 100 });
    let ended = 0;
    s.bridge.onEnded(() => { ended++; });
    s.remove();
    await wait(40);
    s.back();
    await wait(150);
    expect(ended).toBe(0);
    s.remove();
    await until(() => ended === 1);
  });

  test('dispose stops everything: no callback after it', async () => {
    const s = await setup();
    let ended = 0;
    const seen: BridgeEvent[] = [];
    s.bridge.onEnded(() => { ended++; });
    s.bridge.onEvents((e) => seen.push(...e));
    s.bridge.dispose();
    s.hooks('running');
    s.remove();
    await wait(40);
    expect(ended).toBe(0);
    expect(seen).toEqual([]);
    expect(await s.bridge.state()).toEqual({ kind: 'ended' });
  });
});
