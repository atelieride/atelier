import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { screenView, type ScreenView } from '../remote/prompt';
import { WaitBook } from '../remote/rows';
import { AnswerBook } from './answers';
import type { ConversationHost, SessionTerminals } from './host';
import { PromptOutbox, type Sender } from './outbox';

const SCREENS = join(__dirname, '../../../tests/fixtures/claude-2.1.332/screens');
const fixture = (name: string) => screenView(readFileSync(join(SCREENS, `${name}.ans`), 'utf8'), { cols: 120, rows: 40 });
const PASTE = (text: string) => `\x1b[200~${text.replace(/\n/g, '\r')}\x1b[201~`;

const phone: Sender = { kind: 'phone', device: 'p1' };
const voice: Sender = { kind: 'voice' };

/** A terminal `t` showing Claude idle or working; what is pasted into its prompt shows there until Enter. */
class FakeTerminals implements SessionTerminals {
  keys: string[] = [];
  mode: 'idle' | 'working' = 'idle';
  private held = '';
  constructor(private readonly screens: { idle: ScreenView; working: ScreenView }) {}
  async screenView(): Promise<ScreenView> {
    const v = this.screens[this.mode];
    if (this.held === '') return v;
    const at = v.undimmed.map((l) => l.trimEnd()).lastIndexOf('❯');
    const put = (ls: string[]) => [...ls.slice(0, at), `❯ ${this.held}`, ...ls.slice(at + 1)];
    return { ...v, lines: put(v.lines), undimmed: put(v.undimmed) };
  }
  answerKey(_id: string, key: string): void {
    this.keys.push(key);
    const m = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(key);
    if (m) this.held = m[1]!.replace(/\r/g, ' ');
    else if (key === '\r') this.held = '';
  }
  lastWindowInput(): number { return 0; }
}

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(ok()).toBe(true);
};

async function setup(allowed: (s: Sender) => boolean) {
  const term: TerminalInfo = {
    id: 't', projectRoot: '/work/app', cwd: '/work/app', title: 't', name: null, color: '#fff', foreground: 'claude', createdAt: 1,
    session: { sessionId: 's', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 1 } as never
  };
  const host: ConversationHost = {
    terminal: (id) => (id === 't' ? term : undefined), listed: (id) => id === 't', claude: (id) => id === 't',
    asks: new WaitBook(), answers: new AnswerBook(), statusChanged: () => {}, log: () => {}
  };
  const terms = new FakeTerminals({ idle: await fixture('idle'), working: await fixture('working') });
  const outbox = new PromptOutbox({
    host, terms, allowed, changed: () => {},
    timing: { chatMs: 0, keyMs: 5, enterMs: 5, enterCapMs: 150, imageCapMs: 300, typingCapMs: 500 },
    outbox: { retryMs: 5, slowMs: 20, staleMs: 400 }
  });
  return { outbox, terms };
}

let live: PromptOutbox | null = null;
afterEach(() => { live?.dispose(); live = null; });
const made = async (allowed: (s: Sender) => boolean) => { const s = await setup(allowed); live = s.outbox; return s; };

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
