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
import type { ConversationHost, SessionTerminals } from '../session-control/host';
import { SessionBridge, type BridgeEvent } from './bridge';

const SCREENS = join(__dirname, '../../../tests/fixtures/claude-2.1.332/screens');
const fixture = (name: string) => screenView(readFileSync(join(SCREENS, `${name}.ans`), 'utf8'), { cols: 120, rows: 40 });
const PASTE = (text: string) => `\x1b[200~${text.replace(/\n/g, '\r')}\x1b[201~`;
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
    const at = v.undimmed.map((l) => l.trimEnd()).lastIndexOf('❯');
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
    // Text the person typed on the computer is another refusal: say it again later.
    s.terms.held = 'my own draft';
    expect((await s.bridge.act({ do: 'send', text: 'hello', midTurn: false })).phrase).toBe('repeat');
    expect(s.terms.keys).toEqual([]);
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

  test('Claude is not working: nothing to stop; the follow-up still goes', async () => {
    const s = await setup();
    expect((await s.bridge.act({ do: 'interrupt' })).phrase).toBe('nothingToStop');
    expect((await s.bridge.act({ do: 'interrupt', then: 'do this' })).phrase).toBe('stopping');
    expect(s.terms.keys).toEqual([PASTE('do this'), '\r']);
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
  test('answerFirst names the dialog\'s question', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const r = await s.bridge.act({ do: 'send', text: 'hello', midTurn: false });
    expect(r.phrase).toBe('answerFirst');
    expect(r.args?.question).toContain('Do you want to proceed?');
  });

  test('answerFirst falls back to what the hooks name when no dialog is drawn yet', async () => {
    const s = await setup();
    s.hooks('bash');
    expect(await s.bridge.act({ do: 'send', text: 'hello', midTurn: false })).toEqual({ phrase: 'answerFirst', args: { question: 'Bash touch made-by-bash.txt' } });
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
});

describe('choose', () => {
  test('types the option\'s digit only after the page is checked unchanged; never Enter', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    expect(await s.bridge.act({ do: 'choose', n: 1 })).toEqual({ phrase: 'approved' });
    expect(s.terms.keys).toEqual(['1']);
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

  test('a No is declined', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    expect(await s.bridge.act({ do: 'choose', n: 4 })).toEqual({ phrase: 'declined' });
    expect(s.terms.keys).toEqual(['4']);
  });

  test('a voice choice marks the wait answered, so it is not answered twice', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const ask = s.control.asks.keyOf(s.term())!;
    expect(s.control.answers.isAnswered('t', ask)).toBe(false);
    await s.bridge.act({ do: 'choose', n: 1 });
    expect(s.control.answers.isAnswered('t', ask)).toBe(true);
    expect((await s.bridge.act({ do: 'choose', n: 1 })).phrase).toBe('repeat');
    expect(s.terms.keys).toEqual(['1']);
  });

  test('a voice choice and a phone\'s in flight at once never type together: the second is refused as busy', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('bash');
    const ask = s.control.asks.keyOf(s.term())!;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // The phone's answer holds the terminal until released.
    const phone = s.control.answering('t', { ask, page: 'x' }, async () => { await gate; return null; });
    expect((await s.bridge.act({ do: 'choose', n: 1 })).phrase).toBe('repeat');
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
    expect(await s.bridge.act({ do: 'choose', n: first!.n })).toEqual({ phrase: 'ok' });
    expect(s.terms.keys).toEqual([String(first!.n)]);
  });

  test('a menu (no hook explains the dialog): needsScreen, nothing typed', async () => {
    const s = await setup();
    s.terms.mode = 'bash'; s.hooks('idle');
    expect(await s.bridge.act({ do: 'choose', n: 1 })).toEqual({ phrase: 'needsScreen' });
    expect(s.terms.keys).toEqual([]);
  });

  test('no dialog on screen: nothing is typed', async () => {
    const s = await setup();
    expect((await s.bridge.act({ do: 'choose', n: 1 })).phrase).toBe('repeat');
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
    // The lead alone, for the voice to open with ahead of the brain's own words.
    expect(p.lead).toBe('Bash, touch made-by-bash.txt:');
    expect(p.line).toContain('Do you want to proceed?');
    s.terms.mode = 'idle'; s.hooks('done');
    await until(() => seen.some((e) => e.kind === 'turn-end'));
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

  test('the second net stays quiet when a voice choice answered the dialog', async () => {
    const s = await setup();
    s.terms.capable = true; s.terms.mode = 'working'; s.hooks('running');
    const seen: BridgeEvent[] = [];
    s.bridge.onEvents((e) => seen.push(...e));
    await s.bridge.act({ do: 'send', text: 'also add a test', midTurn: true });
    s.terms.mode = 'bash'; s.hooks('bash');
    await wait(30);
    expect(await s.bridge.act({ do: 'choose', n: 1 })).toEqual({ phrase: 'approved' });
    s.terms.mode = 'working'; s.hooks('running');
    await wait(60);
    expect(seen.some((e) => e.kind === 'outcome')).toBe(false);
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
    expect(await s.bridge.act({ do: 'choose', n: 1 })).toEqual({ phrase: 'approved' });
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
