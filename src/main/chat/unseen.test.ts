import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { screenView, type ScreenView } from '../remote/prompt';
import { WaitBook } from '../remote/rows';
import { AnswerBook } from '../session-control/answers';
import { SessionControl } from '../session-control/control';
import type { ConversationTiming } from '../session-control/host';
import type { Outgoing } from './send';
import { unseen } from './unseen';

const SCREENS = join(__dirname, '../../../tests/fixtures/claude-2.1.332/screens');
const screens = Object.fromEntries(await Promise.all(['idle', 'working', 'bash', 'model'].map(async (name) => [name, await screenView(readFileSync(join(SCREENS, `${name}.ans`), 'utf8'), { cols: 120, rows: 40 })] as const)));
const T = 'a1', PASTE = (text: string) => `\x1b[200~${text.replaceAll('\n', '\r')}\x1b[201~`;

/** A terminal with a Claude nobody hears: what is pasted shows in its box until the Enter. */
function terminal(timing: Partial<ConversationTiming> = {}) {
  const c = {
    keys: [] as string[], shows: 'idle' as keyof typeof screens, held: '', shell: false, typedAt: 0, pictures: true,
    /** Once something is in its box; what an Enter does there. */
    then: (): void => {}, enter: (): void => { c.held = ''; c.shell = false; },
    term: { id: T, foreground: 'claude', session: { sessionId: 's', state: 'idle' } } as unknown as TerminalInfo | undefined
  };
  const draw = (v: ScreenView): ScreenView => {
    if (c.held === '' && !c.shell) return v;
    const at = v.lines.findLastIndex((l) => l.startsWith('❯')), put = (rows: string[]) => rows.map((r, i) => (i === at ? `${c.shell ? '!' : '❯'} ${c.held}` : r.replace(' · esc to interrupt', '')));
    return { ...v, lines: put(v.lines), undimmed: put(v.undimmed) };
  };
  const answers = new AnswerBook();
  const control = new SessionControl({
    host: { terminal: () => c.term, listed: () => c.term !== undefined, claude: () => c.term?.foreground === 'claude', asks: new WaitBook(), answers, statusChanged: () => {}, log: () => {} },
    terms: {
      screenView: async () => { const v = screens[c.shows]; if (!v) throw new Error('no screen'); return c.shows === 'bash' || c.shows === 'model' ? v : draw(v); },
      answerKey: (_, key) => {
        c.keys.push(key);
        const pasted = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(key)?.[1]!.replaceAll('\r', ' ');
        if (pasted === undefined) { if (key === '\r') c.enter(); return; }
        c.shell ||= pasted.startsWith('!') && c.held === '';
        c.held += c.shell ? pasted.slice(1) : c.pictures && pasted.startsWith('/tmp/') ? `[Image #${c.keys.length}]` : pasted;
        c.then();
      },
      lastWindowInput: () => c.typedAt, canGuardSubmit: () => false, guardedSubmit: async () => 'unsupported', wakeSession: async () => {}
    },
    timing: { chatMs: 0, keyMs: 5, enterMs: 5, enterCapMs: 60, imageCapMs: 60, typingCapMs: 500, ...timing }, outbox: { retryMs: 10_000, slowMs: 10_000, staleMs: 10_000 }, book: {} as never, allowed: () => true, changed: () => {}
  });
  const by = unseen(() => control);
  return { c, control, answers, say: (text: string, more: Partial<Outgoing> = {}) => by.say(T, { text, as: 'words', images: [], ...more }), stop: () => by.stop(T) };
}
afterEach(() => { vi.useRealTimers(); });
const waits = (waitingFor: string) => ({ id: T, foreground: 'claude', session: { sessionId: 's', state: 'waiting', waitingFor } }) as unknown as TerminalInfo;

describe('a message for a Claude that nobody hears', () => {
  it('is typed as it is, and sent once its box shows all of it', async () => {
    const t = terminal();
    expect(await t.say('Fix the tests\nand the build  \n')).toEqual({ ok: true });
    expect(t.c.keys).toEqual([PASTE('Fix the tests\nand the build '), '\r']);
    // Not taken for anything else: a path, and words that begin as a command for the shell does.
    t.c.keys.length = 0;
    expect([await t.say('/usr/bin/env is where?'), await t.say('!important is a word')]).toEqual([{ ok: true }, { ok: true }]);
    expect(t.c.keys).toEqual([PASTE(' /usr/bin/env is where? '), '\r', PASTE(' !important is a word '), '\r']);
  });

  it('without marks of direction, after which the Enter would only ask for another', async () => {
    const t = terminal();
    expect([await t.say('\u202aFix\u202c the \u2067tests\u2069'), await t.say('ls \u200e-la', { as: 'shell' })]).toEqual([{ ok: true }, { ok: true }]);
    expect(t.c.keys).toEqual([PASTE('Fix the tests '), '\r', PASTE('!ls -la '), '\r']);
  });

  it('a command goes as one, and so does a line for the shell', async () => {
    const t = terminal();
    expect([await t.say('/compact keep the names', { as: 'command' }), await t.say('ls -la', { as: 'shell' })]).toEqual([{ ok: true }, { ok: true }]);
    expect(t.c.keys).toEqual([PASTE('/compact keep the names '), '\r', PASTE('!ls -la '), '\r']);
  });

  it('with its pictures before it, or alone', async () => {
    const t = terminal();
    expect(await t.say('What is this?', { images: ['/tmp/a.png'] })).toEqual({ ok: true });
    expect(t.c.keys).toEqual([PASTE('/tmp/a.png'), PASTE(' What is this? '), '\r']);
    t.c.keys.length = 0;
    expect(await t.say('', { images: ['/tmp/b.png'] })).toEqual({ ok: true });
    expect(t.c.keys).toEqual([PASTE('/tmp/b.png'), '\r']);
    // Of a command behind it: before it they would make words of it.
    t.c.keys.length = 0;
    expect(await t.say('/tidy the cart', { as: 'command', images: ['/tmp/a.png', '/tmp/b.png'] })).toEqual({ ok: true });
    expect(t.c.keys).toEqual([PASTE('/tidy the cart '), PASTE('/tmp/a.png'), PASTE('/tmp/b.png'), '\r']);
    // One that isn't taken is no reason to press Enter on the rest.
    t.c.keys.length = 0;
    t.c.pictures = false;
    expect(await t.say('/tidy the cart', { as: 'command', images: ['/tmp/a.png'] })).toEqual({ ok: false, why: 'image' });
    expect(t.c.keys).toEqual([PASTE('/tidy the cart '), PASTE('/tmp/a.png')]);
  });

  it('words that Claude Code would take for a command of its own aren’t typed: nothing would stop it', async () => {
    const t = terminal();
    for (const text of ['/compact is slow', '  /clear', 'exit', ' quit ', ':q!']) expect([text, await t.say(text)]).toEqual([text, { ok: false, why: 'command' }]);
    // What is long enough to be a label there is none, whatever it begins with.
    const code = `/** The total\n${' * of the cart\n'.repeat(3)} */`;
    expect(await t.say(code)).toEqual({ ok: true });
    expect(await t.say('exit codes, please')).toEqual({ ok: true });
    expect(t.c.keys).toHaveLength(4);
    // Behind a picture they are words.
    expect(await t.say('/compact is slow', { images: ['/tmp/a.png'] })).toEqual({ ok: true });
  });

  it('nothing is typed while something is in the way, and it says what', async () => {
    const t = terminal(), why = async (change: () => void) => { change(); const r = await t.say('One'); return r.ok || r.why; };
    expect(await why(() => { t.c.shows = 'working'; })).toBe('working');
    expect(await why(() => { t.c.shows = 'model'; })).toBe('menu');
    expect(await why(() => { t.c.shows = 'bash'; t.c.term = waits('permission'); })).toBe('request');
    expect(await why(() => { t.c.shows = 'idle'; t.c.term = waits('question'); })).toBe('request');
    expect(await why(() => { t.c.term = { ...waits('input'), session: { sessionId: 's', state: 'idle' } } as TerminalInfo; t.c.held = 'A draft'; })).toBe('draft');
    expect(await why(() => { t.c.held = ''; t.c.shell = true; })).toBe('menu');
    // Somebody was typing there a moment ago: what they typed may not show yet.
    expect(await why(() => { t.c.shell = false; t.c.typedAt = Date.now(); })).toBe('busy');
    expect(await why(() => { t.c.typedAt = 0; t.c.shows = 'none'; })).toBe('silent');
    expect(await why(() => { t.c.shows = 'idle'; t.answers.hold(T); })).toBe('busy');
    t.answers.release(T);
    expect(await why(() => { t.c.term!.foreground = 'zsh'; })).toBe('gone');
    expect(await why(() => { t.c.term = undefined; })).toBe('gone');
    expect(t.c.keys).toEqual([]);
  });

  it('goes after what waits there from a phone', async () => {
    const t = terminal();
    t.c.shows = 'working';
    expect(await t.control.outbox.say({ kind: 'phone', device: 'p' }, T, 'From the phone')).toBe('queued');
    t.c.shows = 'idle';
    expect(await t.say('One')).toEqual({ ok: false, why: 'busy' });
    t.control.outbox.clear('phone');
    expect(await t.say('One')).toEqual({ ok: true });
    t.control.outbox.dispose();
  });

  it('has gone in once its box lets go of it, and the next one’s turn comes once Claude is seen to work', async () => {
    vi.useFakeTimers();
    const said = async (p: Promise<unknown>, its: { shows: string }) => { const r = p.then((x) => [x, its.shows]); await vi.advanceTimersByTimeAsync(1000); return r; };
    const t = terminal();
    t.c.enter = () => { setTimeout(() => { t.c.held = ''; setTimeout(() => { t.c.shows = 'working'; }, 5); }, 30); };
    expect(await said(t.say('One'), t.c)).toEqual([{ ok: true }, 'working']);
    // Something else took the Enter.
    for (const more of [{}, { as: 'shell' }, { images: ['/tmp/a.png'] }] as const) {
      const u = terminal();
      u.c.enter = () => {};
      expect([more, (await said(u.say('One', more), u.c))[0], u.c.keys.at(-1)]).toEqual([more, { ok: false, why: 'typed' }, '\r']);
    }
    // Nobody can tell.
    const u = terminal();
    u.c.enter = () => { u.c.shows = 'none'; };
    expect((await said(u.say('One'), u.c))[0]).toEqual({ ok: false, why: 'unsure' });
  });

  it('no later than Claude is seen to, nor before the box has let go for good', async () => {
    vi.useFakeTimers();
    const t = terminal({ chatMs: 100, enterMs: 400, enterCapMs: 2000 }), came: unknown[] = [];
    t.c.enter = () => { t.c.held = ''; setTimeout(() => { t.c.shows = 'working'; }, 150); };
    void t.say('One').then((r) => came.push(r));
    await vi.advanceTimersByTimeAsync(400 + 400);
    expect([t.c.keys.at(-1), came]).toEqual(['\r', [{ ok: true }]]);
    // Somebody stopped Claude at once: it is in the box again.
    const u = terminal({ chatMs: 100, enterMs: 400, enterCapMs: 2000 });
    u.c.enter = () => { u.c.held = ''; setTimeout(() => { u.c.held = 'One '; }, 300); };
    void u.say('One').then((r) => came.push(r));
    await vi.advanceTimersByTimeAsync(4000);
    expect(came.slice(1)).toEqual([{ ok: false, why: 'typed' }]);
  });

  it('what is in the way once it is typed: it isn’t sent, and it is there', async () => {
    for (const change of [
      (c: ReturnType<typeof terminal>['c']) => { c.shows = 'bash'; }, (c) => { c.term = { ...c.term!, session: { ...c.term!.session!, state: 'running' } }; },
      (c) => { c.held += 'and more'; }, (c) => { c.typedAt = Date.now() + 1000; }, (c) => { c.shows = 'none'; }
    ] as ((c: ReturnType<typeof terminal>['c']) => void)[]) {
      const t = terminal();
      t.c.then = () => change(t.c);
      expect([await t.say('One'), t.c.keys]).toEqual([{ ok: false, why: 'typed' }, [PASTE('One ')]]);
      // The terminal is anybody's again.
      expect(t.answers.hold(T)).toBeNull();
    }
    const t = terminal();
    t.c.pictures = false;
    expect(await t.say('What is this?', { images: ['/tmp/a.txt'] })).toEqual({ ok: false, why: 'image' });
    // Its session went meanwhile, and its box with it.
    const gone = terminal();
    gone.c.then = () => { gone.c.term = undefined; };
    expect(await gone.say('One')).toEqual({ ok: false, why: 'gone' });
  });
});

describe('a Claude that nobody hears is stopped', () => {
  it('by an Esc, where its screen shows that it works', async () => {
    const t = terminal();
    t.c.shows = 'working';
    expect([await t.stop(), t.c.keys]).toEqual([{ ok: true }, ['\x1b']]);
  });

  it('not where the Esc would do something else', async () => {
    const t = terminal(), why = async (change: () => void) => { change(); const r = await t.stop(); return r.ok || r.why; };
    expect(await why(() => {})).toBe('idle');
    expect(await why(() => { t.c.shows = 'working'; t.c.typedAt = Date.now(); })).toBe('busy');
    t.c.typedAt = 0;
    expect(await why(() => { t.c.shows = 'working'; t.c.held = 'A draft'; })).toBe('draft');
    expect(await why(() => { t.c.held = ''; t.c.shows = 'model'; })).toBe('menu');
    expect(await why(() => { t.c.shows = 'bash'; t.c.term = waits('permission'); })).toBe('request');
    expect(await why(() => { t.c.shows = 'none'; })).toBe('silent');
    expect(await why(() => { t.answers.hold(T); })).toBe('busy');
    t.answers.release(T);
    expect(await why(() => { t.c.term = undefined; })).toBe('gone');
    expect(t.c.keys).toEqual([]);
  });
});
