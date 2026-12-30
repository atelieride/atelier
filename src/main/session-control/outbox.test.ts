import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { folds } from '@shared/chat/text';
import type { TerminalInfo } from '@shared/protocol';
import { screenView, type ScreenView } from '../remote/prompt';
import { WaitBook } from '../remote/rows';
import { AnswerBook } from './answers';
import type { ConversationHost, SessionTerminals } from './host';
import { PromptOutbox, type Sender } from './outbox';

const SCREENS = join(__dirname, '../../../tests/fixtures/claude-2.1.332/screens');
const fixture = (name: string) => screenView(readFileSync(join(SCREENS, `${name}.ans`), 'utf8'), { cols: 120, rows: 40 });
const PASTE = (text: string) => `\x1b[200~${text.replace(/\n/g, '\r')} \x1b[201~`;

const phone: Sender = { kind: 'phone', device: 'p1' };
const voice: Sender = { kind: 'voice' };

type Mode = 'idle' | 'working' | 'bash';
type Guard = 'sent' | 'waiting' | 'unsupported' | 'gone';

/**
 * A terminal `t` showing Claude idle, working or in a permission dialog; what is pasted into its prompt shows there
 * until Enter, a long text as its label. Text typed while Claude works takes the place of its "esc to interrupt" hint, as on the real screen.
 */
class FakeTerminals implements SessionTerminals {
  keys: string[] = [];
  mode: Mode = 'idle';
  /** Modes the next screen reads show, one each, before `mode` takes over again. */
  script: Mode[] = [];
  held = '';
  capable = false;
  /** The answers to the next guarded submits; `sent` once it runs out. */
  guards: Guard[] = [];
  guarded: number[] = [];
  /** What happened, in order: `seq` (the terminal's wait counter read), `screen`, `guard`. */
  events: string[] = [];
  /** Runs at the start of each screen read (its number, from 1) and of each guarded submit (`guard`). */
  onRead: ((n: number) => void) | null = null;
  onGuard: (() => void) | null = null;
  private reads = 0;
  constructor(private readonly screens: Record<Mode, ScreenView>) {}
  async screenView(): Promise<ScreenView> {
    this.events.push('screen');
    this.onRead?.(++this.reads);
    const mode = this.script.shift() ?? this.mode;
    const v = this.screens[mode];
    if (this.held === '' || mode === 'bash') return v;
    const at = v.lines.findLastIndex((l, i) => l.startsWith('❯') && /^❯?\s*$/.test(v.undimmed[i]!));
    const put = (ls: string[]) => ls.map((l, i) => (i === at ? `❯ ${this.held}` : mode === 'working' ? l.replace(' · esc to interrupt', '') : l));
    return { ...v, lines: put(v.lines), undimmed: put(v.undimmed) };
  }
  answerKey(_id: string, key: string): void {
    this.keys.push(key);
    const m = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(key);
    if (m) { const its = m[1]!.replace(/\r/g, '\n'), breaks = its.split('\n').length - 1; this.held += folds(its) ? `[Pasted text #1${breaks > 0 ? ` +${breaks} lines` : ''}]` : its.replace(/\n/g, ' '); }
    else if (key === '\r' || key === '\x15') this.held = '';
  }
  lastWindowInput(): number { return 0; }
  /** The wakes asked for, each settled by the test. */
  wakes: { resolve(): void; reject(e: Error): void }[] = [];
  wakeSession(): Promise<void> { return new Promise((resolve, reject) => { this.wakes.push({ resolve, reject }); }); }
  canGuardSubmit(): boolean { return this.capable; }
  async guardedSubmit(_id: string, sinceSeq: number): Promise<Guard> {
    this.events.push('guard');
    this.onGuard?.();
    this.guarded.push(sinceSeq);
    const r = this.guards.shift() ?? 'sent';
    if (r === 'sent') this.held = '';
    return r;
  }
}

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(ok()).toBe(true);
};

async function setup(allowed: (s: Sender) => boolean, staleMs = 400) {
  const term: TerminalInfo = {
    id: 't', projectRoot: '/work/app', cwd: '/work/app', title: 't', name: null, color: '#fff', foreground: 'claude', createdAt: 1,
    session: { sessionId: 's', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 1 } as never
  };
  const terms = new FakeTerminals({ idle: await fixture('idle'), working: await fixture('working'), bash: await fixture('bash') });
  // The wait counter the guard compares against: reading it is an event, so a test can tell it came before the screen.
  Object.defineProperty(term, 'waitSeq', { get: () => { terms.events.push('seq'); return 7; } });
  const settled: Array<[Sender, string, string]> = [];
  const host: ConversationHost = {
    terminal: (id) => (id === 't' ? term : undefined), listed: (id) => id === 't', claude: (id) => id === 't',
    asks: new WaitBook(), answers: new AnswerBook(), statusChanged: () => {}, log: () => {}
  };
  const outbox = new PromptOutbox({
    host, terms, allowed, changed: () => {}, settled: (who, id, outcome) => { settled.push([who, id, outcome]); },
    timing: { chatMs: 0, keyMs: 5, enterMs: 5, enterCapMs: 150, imageCapMs: 300, typingCapMs: 500 },
    outbox: { retryMs: 5, slowMs: 20, staleMs }
  });
  return { outbox, terms, term, settled, host };
}

let live: PromptOutbox | null = null;
afterEach(() => { live?.dispose(); live = null; });
const made = async (allowed: (s: Sender) => boolean, staleMs?: number) => { const s = await setup(allowed, staleMs); live = s.outbox; return s; };

describe('PromptOutbox: the text as it is typed', () => {
  test('ends with one space, so that nothing Claude Code offers for its last word takes the Enter', async () => {
    const s = await made(() => true);
    expect(await s.outbox.say(phone, 't', 'va bene :+1')).toBe('sent');
    expect(await s.outbox.say(voice, 't', 'ends with a backslash \\  \n')).toBe('sent');
    expect(s.terms.keys).toEqual(['\x1b[200~va bene :+1 \x1b[201~', '\r', '\x1b[200~ends with a backslash \\ \x1b[201~', '\r']);
  });

  test('is known by its label where it is long, with the blank at its end and without the breaks there', async () => {
    const s = await made(() => true), all = ['x'.repeat(800), 'a\nb\nc\nd\n', 'a\nb\nc\n'];
    for (const text of all) expect([text.length, await s.outbox.say(phone, 't', text)]).toEqual([text.length, 'sent']);
    expect(s.terms.keys).toEqual(all.flatMap((text) => [PASTE(text.trimEnd()), '\r']));
    // One that waits typed for its Enter is known the same way.
    s.terms.capable = true;
    s.terms.mode = 'working';
    s.terms.guards = ['waiting', 'sent'];
    expect(await s.outbox.say(voice, 't', 'a\nb\nc\nd\n', [], { midTurn: true })).toBe('queued');
    s.host.terminal('t')!.session!.state = 'running';
    await until(() => s.settled.length > 0);
    expect(s.settled).toEqual([[voice, 't', 'sent-guarded']]);
  });

  test('is words where it begins with the shell’s mark: from a phone, or said, nothing is asked of the shell', async () => {
    const s = await made(() => true);
    for (const who of [phone, voice]) expect(await s.outbox.say(who, 't', '!ls -la')).toBe('sent');
    expect(await s.outbox.say(phone, 't', '  !important\nthe cart')).toBe('sent');
    expect(s.terms.keys).toEqual([PASTE(' !ls -la'), '\r', PASTE(' !ls -la'), '\r', PASTE('  !important\nthe cart'), '\r']);
    // Said while Claude works, and waiting there for its Enter.
    s.terms.keys.length = 0;
    s.terms.capable = true;
    s.terms.mode = 'working';
    s.terms.guards = ['waiting', 'sent'];
    expect(await s.outbox.say(voice, 't', '!ls -la', [], { midTurn: true })).toBe('queued');
    s.host.terminal('t')!.session!.state = 'running';
    await until(() => s.settled.length > 0);
    expect([s.settled, s.terms.keys]).toEqual([[[voice, 't', 'sent-guarded']], [PASTE(' !ls -la')]]);
  });

  test('a command that long goes behind its own name: all in one it would be words', async () => {
    const s = await made(() => true), type = (key: string) => { s.terms.answerKey('t', key); }, long = 'the cart\nand\nthe\ntotal';
    for (const text of [`/tidy ${long}`, `/tidy\n${long}\n`]) expect(await s.outbox.type('t', text, [], type, true)).toBe(null);
    expect(s.terms.keys).toEqual([PASTE('/tidy'), PASTE(long), '\r', PASTE('/tidy'), PASTE(long), '\r']);
    s.terms.keys.length = 0;
    expect([await s.outbox.type('t', '/tidy the\ncart', [], type, true), await s.outbox.type('t', `/tidy ${long}`, [], type)]).toEqual([null, null]);
    expect(s.terms.keys).toEqual([PASTE('/tidy the\ncart'), '\r', PASTE(`/tidy ${long}`), '\r']);
  });

  test('has no mark of direction: after a paste with one the Enter would only ask for another', async () => {
    const s = await made(() => true);
    expect(await s.outbox.say(phone, 't', '\u202ava \u2066bene\u2069\u200e\u202c')).toBe('sent');
    expect(await s.outbox.say(phone, 't', '\u200f\u061c')).toEqual({ code: 'failed', message: 'The text didn\'t reach Claude\'s prompt.' });
    expect(s.terms.keys).toEqual(['\x1b[200~va bene \x1b[201~', '\r']);
  });
});

describe('PromptOutbox senders', () => {
  test('a voice sender is not gated by iPhone access', async () => {
    const s = await made((who) => who.kind === 'voice');
    expect(await s.outbox.say(voice, 't', 'run the tests')).toBe('sent');
    expect(s.terms.keys).toEqual([PASTE('run the tests'), '\r']);
    // A phone, with iPhone access off, is not let type.
    s.terms.keys.length = 0;
    expect(await s.outbox.say(phone, 't', 'and then')).not.toBe('sent');
    expect(s.terms.keys).toEqual([]);
  });

  test('clear(\'phone\') keeps the voice\'s queued prompt', async () => {
    const s = await made(() => true);
    s.terms.mode = 'working';
    expect(await s.outbox.say(phone, 't', 'from the phone')).toBe('queued');
    expect(await s.outbox.say(voice, 't', 'from the voice')).toBe('queued');
    s.outbox.clear('phone');
    expect(s.outbox.waiting('t')).toBe(1);
    s.terms.mode = 'idle';
    await until(() => s.terms.keys.includes('\r'));
    expect(s.terms.keys).toEqual([PASTE('from the voice'), '\r']);
  });

  test('a phone prompt and a voice prompt for the same terminal go in the order they were said', async () => {
    const s = await made(() => true);
    s.terms.mode = 'working';
    expect(await s.outbox.say(voice, 't', 'first')).toBe('queued');
    expect(await s.outbox.say(phone, 't', 'second')).toBe('queued');
    expect(await s.outbox.say(voice, 't', 'third')).toBe('queued');
    s.terms.mode = 'idle';
    await until(() => s.terms.keys.includes('\r'));
    expect(s.terms.keys).toEqual([PASTE('first\n\nsecond\n\nthird'), '\r']);
  });

  test('drop removes only that sender\'s prompt', async () => {
    const s = await made(() => true);
    s.terms.mode = 'working';
    expect(await s.outbox.say(phone, 't', 'keep me')).toBe('queued');
    expect(await s.outbox.say(voice, 't', 'drop me')).toBe('queued');
    expect(s.outbox.drop(voice, 't')).toBe(true);
    expect(s.outbox.drop(voice, 't')).toBe(false);
    expect(s.outbox.waiting('t')).toBe(1);
    s.terms.mode = 'idle';
    await until(() => s.terms.keys.includes('\r'));
    expect(s.terms.keys).toEqual([PASTE('keep me'), '\r']);
  });
});

describe('PromptOutbox mid-turn voice messages', () => {
  const MID = { midTurn: true };
  /** Claude working by its hooks and its screen, atelierd able to guard the Enter. */
  const working = async (staleMs?: number) => {
    const s = await made(() => true, staleMs);
    s.terms.mode = 'working';
    s.terms.capable = true;
    s.term.session!.state = 'running';
    return s;
  };
  const waiting = (n: number): Guard[] => Array.from({ length: n }, () => 'waiting');

  test('voice mid-turn with the capability: paste, then the guarded Enter with the seq read before the screen', async () => {
    const s = await working();
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('sent');
    // Only the paste is typed: the Enter is atelierd's.
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.terms.guarded).toEqual([7]);
    // The counter is read once, and the next thing is a screen read, never the guard.
    expect(s.terms.events.filter((e) => e === 'seq')).toHaveLength(1);
    expect(s.terms.events[s.terms.events.indexOf('seq') + 1]).toBe('screen');
    expect(s.terms.events.at(-1)).toBe('guard');
    expect(s.outbox.waiting('t')).toBe(0);
  });

  test('a dialog drawn after the paste: the guard is not asked; once it is gone and the prompt holds the text, only the guarded Enter goes', async () => {
    const s = await working();
    // Reads: the first look, the mid-turn check, the wait for the paste to show, then the dialog.
    s.terms.script = ['working', 'working', 'working', 'bash'];
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.terms.guarded).toEqual([]);
    expect(s.outbox.waiting('t')).toBe(1);
    // The dialog goes: Claude still works, the text is still in the prompt.
    await until(() => s.settled.length === 1);
    expect(s.terms.guarded).toEqual([7]);
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.settled).toEqual([[voice, 't', 'sent-guarded']]);
    expect(s.outbox.waiting('t')).toBe(0);
  });

  test('a guard that says waiting leaves the text typed: nothing is pasted again, the next try presses Enter through the guard', async () => {
    const s = await working();
    s.terms.guards = ['waiting', 'waiting', 'sent'];
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    await until(() => s.settled.length === 1);
    expect(s.terms.guarded).toEqual([7, 7, 7]);
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.settled).toEqual([[voice, 't', 'sent-guarded']]);
  });

  test('the person edited the waiting text: nothing is typed, settled says dropped-edited', async () => {
    const s = await working();
    s.terms.guards = ['waiting'];
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    s.terms.held = 'also add a test, and more';
    await until(() => s.settled.length === 1);
    expect(s.settled).toEqual([[voice, 't', 'dropped-edited']]);
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.terms.guarded).toEqual([7]);
    expect(s.outbox.waiting('t')).toBe(0);
  });

  test('hooks say idle with the text still typed: the checked plain Enter goes, never the guard', async () => {
    const s = await working();
    s.terms.guards = ['waiting'];
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    // The turn ended: hooks say idle, the prompt still holds the text.
    s.terms.mode = 'idle';
    s.term.session!.state = 'idle';
    await until(() => s.settled.length === 1);
    expect(s.settled).toEqual([[voice, 't', 'sent']]);
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\r']);
    expect(s.terms.guarded).toEqual([7]);
  });

  test('hooks say idle and a dialog shows: no Enter at all', async () => {
    const s = await working();
    s.terms.guards = ['waiting'];
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    s.terms.mode = 'bash';
    s.term.session!.state = 'idle';
    await new Promise((r) => setTimeout(r, 80));
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.settled).toEqual([]);
    expect(s.outbox.waiting('t')).toBe(1);
  });

  test('typed text while hooks say running and the capability is gone: nothing is pressed', async () => {
    const s = await working();
    s.terms.guards = ['waiting'];
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    s.terms.capable = false;
    await new Promise((r) => setTimeout(r, 80));
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.terms.guarded).toEqual([7]);
    expect(s.settled).toEqual([]);
  });

  test('a guard that cannot guard after the paste: the text is in the prompt, so the entry waits typed and nothing is pasted again', async () => {
    const s = await working();
    s.terms.guards = Array.from({ length: 60 }, () => 'unsupported');
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    await new Promise((r) => setTimeout(r, 60));
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.outbox.waiting('t')).toBe(1);
  });

  test('a guard that says the terminal is gone: dropped-stale', async () => {
    const s = await working();
    s.terms.guards = ['waiting', 'gone'];
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    await until(() => s.settled.length === 1);
    expect(s.settled).toEqual([[voice, 't', 'dropped-stale']]);
    expect(s.outbox.waiting('t')).toBe(0);
  });

  test('the terminal goes while a message waits typed: dropped-stale', async () => {
    const s = await working();
    s.terms.guards = waiting(8);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    s.outbox.terminalsChanged([]);
    expect(s.settled).toEqual([[voice, 't', 'dropped-stale']]);
  });

  test('without the capability: nothing typed while Claude works; sent at idle as before', async () => {
    const s = await made(() => true);
    s.terms.mode = 'working';
    s.term.session!.state = 'running';
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    expect(s.terms.keys).toEqual([]);
    s.terms.mode = 'idle';
    s.term.session!.state = 'idle';
    await until(() => s.terms.keys.includes('\r'));
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\r']);
    expect(s.terms.guarded).toEqual([]);
  });

  test('a phone sender never goes mid-turn, even with the capability', async () => {
    const s = await working();
    expect(await s.outbox.say(phone, 't', 'from the phone', [], MID)).toBe('queued');
    expect(s.terms.keys).toEqual([]);
    expect(s.terms.guarded).toEqual([]);
  });

  test('a voice message with images never goes mid-turn', async () => {
    const s = await working();
    const image = { path: '/pasted/a.png', sum: 'a' } as never;
    expect(await s.outbox.say(voice, 't', 'look', [image], MID)).toBe('queued');
    expect(s.terms.keys).toEqual([]);
  });

  test('text typed in the prompt on the computer: nothing is pasted mid-turn, the message waits', async () => {
    const s = await working();
    s.terms.held = 'my own draft';
    // Refused as typed on the computer, as for any prompt.
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toMatchObject({ code: 'busy' });
    expect(s.terms.keys).toEqual([]);
    expect(s.terms.guarded).toEqual([]);
  });

  test('Claude idle: a midTurn message goes as any other', async () => {
    const s = await made(() => true);
    s.terms.capable = true;
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('sent');
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\r']);
    expect(s.terms.guarded).toEqual([]);
  });

  test('a phone prompt waits behind a typed voice message, and the computer is not blamed for the wait', async () => {
    const s = await working(60);
    s.terms.guards = waiting(60);
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    expect(await s.outbox.say(phone, 't', 'from the phone')).toBe('queued');
    // Longer than staleMs: the phone's prompt is not dropped as kept out by the computer.
    await new Promise((r) => setTimeout(r, 150));
    expect(s.outbox.waiting('t')).toBe(2);
    s.terms.guards = [];
    await until(() => s.settled.length === 1);
    // The voice's Enter went; then Claude idles and the phone's prompt goes.
    s.terms.mode = 'idle';
    s.term.session!.state = 'idle';
    await until(() => s.terms.keys.at(-1) === '\r');
    expect(s.terms.keys).toEqual([PASTE('also add a test'), PASTE('from the phone'), '\r']);
  });

  test('discardTyped clears a typed message with Ctrl+U, when the prompt holds exactly its text', async () => {
    const s = await working();
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    expect(s.outbox.typed('t')).toBe(true);
    expect(await s.outbox.discardTyped('t')).toBe(true);
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\x15']);
    expect(s.outbox.waiting('t')).toBe(0);
    expect(s.outbox.typed('t')).toBe(false);
  });

  test('discardTyped leaves a prompt the person edited alone', async () => {
    const s = await working();
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    s.terms.held = 'something else';
    expect(await s.outbox.discardTyped('t')).toBe(false);
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
  });

  test('discardTyped leaves the text alone while the hooks say a request waits for an answer, whatever the screen shows', async () => {
    const s = await working();
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    Object.assign(s.term.session!, { state: 'waiting', waitingFor: 'permission', activity: 'waiting: Bash npm test' });
    expect(await s.outbox.discardTyped('t')).toBe(false);
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
  });

  test('discardTyped that could not clear (a read right after Esc caught a redraw) still ends the message: no Enter ever goes for it', async () => {
    const s = await working();
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    s.terms.script = ['bash'];
    expect(await s.outbox.discardTyped('t')).toBe(false);
    // The interrupt took: Claude idles, the text still in the prompt.
    s.terms.mode = 'idle';
    s.term.session!.state = 'idle';
    await new Promise((r) => setTimeout(r, 80));
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.outbox.typed('t')).toBe(false);
    expect(s.outbox.waiting('t')).toBe(0);
    expect(s.settled).toEqual([]);
  });

  test('discardTyped while the terminal is held tries again until it is free, and no Enter of the message goes meanwhile', async () => {
    const s = await working();
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    expect(s.host.answers.hold('t')).toBeNull();
    const discarding = s.outbox.discardTyped('t');
    await new Promise((r) => setTimeout(r, 20));
    s.host.answers.release('t');
    expect(await discarding).toBe(true);
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\x15']);
  });

  test('drop does not take a typed message: the text is in the prompt, only discardTyped clears it', async () => {
    const s = await working();
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    expect(s.outbox.drop(voice, 't')).toBe(false);
    expect(s.outbox.typed('t')).toBe(true);
  });

  test('clear(\'voice\') ends a typed message and clears its text from the prompt, so a stop leaves none behind', async () => {
    const s = await working();
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    s.outbox.clear('voice');
    s.terms.guards = [];
    await until(() => s.settled.length === 1);
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\x15']);
    expect(s.settled).toEqual([[voice, 't', 'dropped']]);
    expect(s.outbox.waiting('t')).toBe(0);
  });

  test('clear(\'voice\') leaves a prompt the person edited alone, and still ends the entry', async () => {
    const s = await working();
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    s.terms.held = 'something else';
    s.outbox.clear('voice');
    await until(() => s.settled.length === 1);
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.settled).toEqual([[voice, 't', 'dropped']]);
    expect(s.outbox.waiting('t')).toBe(0);
  });

  test('clear(\'voice\') with the voice no longer allowed still clears the prompt before ending the entry', async () => {
    let on = true;
    const s = await made((who) => who.kind !== 'voice' || on);
    s.terms.mode = 'working';
    s.terms.capable = true;
    s.term.session!.state = 'running';
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    on = false;
    s.outbox.clear('voice');
    await until(() => s.settled.length === 1);
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\x15']);
    expect(s.settled).toEqual([[voice, 't', 'dropped']]);
    expect(s.outbox.waiting('t')).toBe(0);
  });

  test('a typed message whose sender may type no more is settled as dropped', async () => {
    let on = true;
    const s = await made((who) => who.kind !== 'voice' || on);
    s.terms.mode = 'working';
    s.terms.capable = true;
    s.term.session!.state = 'running';
    s.terms.guards = waiting(60);
    await s.outbox.say(voice, 't', 'also add a test', [], MID);
    on = false;
    await until(() => s.settled.length === 1);
    expect(s.settled).toEqual([[voice, 't', 'dropped']]);
  });

  test('the hooks flip to idle between the last screen read and the guard: no guard call, the plain path submits next', async () => {
    const s = await working();
    // Reads: the first look, the mid-turn check, the wait for the paste, the last one before the guard.
    s.terms.onRead = (n) => { if (n === 4) s.term.session!.state = 'idle'; };
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    expect(s.terms.guarded).toEqual([]);
    await until(() => s.settled.length === 1);
    expect(s.settled).toEqual([[voice, 't', 'sent']]);
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\r']);
    expect(s.terms.guarded).toEqual([]);
  });

  test('a typed message is enqueued even when the queue filled up during the hold', async () => {
    const s = await working();
    s.terms.guards = waiting(60);
    const big = 'x'.repeat(16380);
    let other: Promise<unknown> | null = null;
    // While the paste's Enter is asked for, a phone's prompt fills the queue (the terminal is held, so it waits).
    s.terms.onGuard = () => { s.terms.onGuard = null; other = s.outbox.say(phone, 't', big); };
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    await other;
    expect(s.outbox.typed('t')).toBe(true);
    expect(s.outbox.waiting('t')).toBe(2);
  });
});

describe('PromptOutbox: a typed message after a request was answered', () => {
  const MID = { midTurn: true };
  /** A voice message typed in the prompt while Claude works, its Enter refused once by the guard. */
  const typed = async () => {
    const s = await made(() => true);
    s.terms.mode = 'working';
    s.terms.capable = true;
    s.term.session!.state = 'running';
    s.terms.guards = ['waiting'];
    expect(await s.outbox.say(voice, 't', 'also add a test', [], MID)).toBe('queued');
    return s;
  };
  /**
   * The session waits for a permission, answered by one of ours (`goesOn`: the answer let the turn go on). Until the
   * tool has run no hook comes, so the hooks keep waiting under the same ask while Claude runs it.
   */
  const answered = (s: Awaited<ReturnType<typeof typed>>, goesOn: boolean) => {
    Object.assign(s.term.session!, { state: 'waiting', waitingFor: 'permission', activity: 'waiting: Bash npm test', updatedAt: 2 });
    const ask = s.host.asks.keyOf(s.term)!;
    expect(s.host.answers.begin('t', { ask, page: 'p' })).toBeNull();
    s.host.answers.end('t', { ask, page: 'p' }, true, goesOn);
  };

  test('a Yes given: Claude runs the tool under the same wait, so only the guarded Enter goes, never a plain one', async () => {
    const s = await typed();
    s.terms.guards = ['waiting', 'waiting'];
    answered(s, true);
    await until(() => s.settled.length === 1);
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.terms.guarded.length).toBeGreaterThanOrEqual(3);
    expect(s.settled).toEqual([[voice, 't', 'sent-guarded']]);
  });

  test('a Yes given and no guard to ask: nothing is pressed until the hooks say Claude waits for a prompt', async () => {
    const s = await typed();
    s.terms.capable = false;
    answered(s, true);
    await new Promise((r) => setTimeout(r, 80));
    expect(s.terms.keys).toEqual([PASTE('also add a test')]);
    expect(s.settled).toEqual([]);
    // The tool ran and the turn ended: the checked plain Enter.
    Object.assign(s.term.session!, { state: 'done', waitingFor: null, activity: null });
    s.terms.mode = 'idle';
    await until(() => s.settled.length === 1);
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\r']);
    expect(s.settled).toEqual([[voice, 't', 'sent']]);
  });

  test('a plain No given: Claude stopped at its prompt, so the checked plain Enter goes', async () => {
    const s = await typed();
    answered(s, false);
    s.terms.mode = 'idle';
    await until(() => s.settled.length === 1);
    expect(s.terms.keys).toEqual([PASTE('also add a test'), '\r']);
    expect(s.settled).toEqual([[voice, 't', 'sent']]);
  });
});

describe('a sleeping session', () => {
  const quiet = () => new Promise((r) => setTimeout(r, 40));

  test('its prompts wake it, and go in order once its Claude is back; nothing is typed before', async () => {
    const s = await made(() => true);
    s.term.asleep = { since: 1 };
    expect(await s.outbox.say(phone, 't', 'first')).toBe('queued');
    expect(await s.outbox.say(voice, 't', 'second')).toBe('queued');
    await quiet();
    expect(s.terms.wakes).toHaveLength(1);
    expect(s.terms.keys).toEqual([]);
    expect(s.terms.events).not.toContain('screen');
    delete s.term.asleep;
    s.terms.wakes[0]!.resolve();
    s.outbox.terminalsChanged([s.term]);
    await until(() => s.outbox.waiting('t') === 0);
    expect(s.terms.keys).toEqual([PASTE('first\n\nsecond'), '\r']);
  });

  test('one that does not wake keeps what waits for it: it goes once the session is awake, or with the next try', async () => {
    const s = await made(() => true);
    s.term.asleep = { since: 1 };
    await s.outbox.say(phone, 't', 'first');
    s.terms.wakes[0]!.reject(new Error('Claude did not come back'));
    s.term.asleep = { since: 1, failed: true };
    s.outbox.terminalsChanged([s.term]);
    await quiet();
    // Not woken over and over.
    expect(s.terms.wakes).toHaveLength(1);
    expect(s.outbox.waiting('t')).toBe(1);
    // Another prompt is another try.
    await s.outbox.say(phone, 't', 'second');
    await quiet();
    expect(s.terms.wakes).toHaveLength(2);
    s.terms.wakes[1]!.reject(new Error('Claude did not come back'));
    await quiet();
    // Woken by hand.
    delete s.term.asleep;
    s.outbox.terminalsChanged([s.term]);
    await until(() => s.outbox.waiting('t') === 0);
    expect(s.terms.keys).toEqual([PASTE('first\n\nsecond'), '\r']);
  });

  test('fallen asleep with a prompt waiting: woken for it', async () => {
    const s = await made(() => true);
    s.terms.mode = 'working';
    expect(await s.outbox.say(phone, 't', 'later')).toBe('queued');
    s.terms.mode = 'idle';
    s.term.asleep = { since: 1 };
    s.outbox.terminalsChanged([s.term]);
    await until(() => s.terms.wakes.length === 1);
    expect(s.terms.keys).toEqual([]);
  });
});
