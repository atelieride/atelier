import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromBridge, ToBridge } from '@shared/chat/bridge';
import { NOT_LIVE } from '@shared/chat/live';
import type { Written } from '@shared/chat/pending';
import type { ChatEvent } from '@shared/chat/types';
import type { TerminalInfo } from '@shared/protocol';
import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import { ClaudeBox } from '../../../tests/support/chat-box';
import { InThread } from '../../../tests/support/chat-thread';
import { isWin } from '../../../tests/support/platform';
import { claudeConfigRoots } from '../claude-config';
import { toOut } from '../cpath';
import type { ScreenView } from '../remote/prompt';
import { AnswerBook } from '../session-control/answers';
import type { SessionControl } from '../session-control/control';
import { chatSock, signOf } from './sock';
import { startChat, type ChatMain, type ChatTerminals } from './start';

// This machine's paths, from before the modules load: what a message that was kept may hold is told by a schema made then.
await vi.hoisted(async () => { (await import('@shared/platform')).setTestDefaultPlatform(null); });

let last: ChatMain | null = null;
beforeEach(() => { last = null; });
afterEach(() => { vi.useRealTimers(); last?.quit(); });
const SHELL = 700;
/** Whatever was under way has come to its end. */
const quiet = () => new Promise((r) => { setTimeout(r, 60); });

function setup(on = false, home = mkdtempSync(join(tmpdir(), 'atl-start-'))) {
  const sock = chatSock(home), setting = { on };
  const terminals = new Map<string, TerminalInfo>(), lists: (() => void)[] = [], shown: (() => void)[] = [], asked: string[] = [], reads = { n: 0 };
  /** The Claude in each terminal, once it is there; what the windows were told. */
  const claudes = new Map<string, ClaudeBox>(), told: ChatEvent[] = [];
  /** The phones' own typing, which so many prompts of theirs wait for; what is scheduled. */
  const theirs = { waits: 1 }, answers = new AnswerBook(), schedules: ScheduledPrompt[] = [];
  const phones = { answers, outbox: { waiting: () => theirs.waits, type: async () => null }, terms: { lastWindowInput: () => null } } as unknown as SessionControl;
  const hub: ChatTerminals = {
    bridge: null, words: null,
    allTerminals: () => { reads.n++; return [...terminals.values()]; },
    onTerminals: (cb) => { lists.push(cb); return () => {}; },
    onShown: (cb) => { shown.push(cb); return () => {}; },
    screenView: async (id) => { asked.push(`screen of ${id}`); return { lines: claudes.get(id)?.screen() ?? [], undimmed: [], cols: 80, bracketedPaste: true } as unknown as ScreenView; },
    permissionScreen: async (id) => { asked.push(`rows of ${id}`); return []; },
    runInShell: (id) => { asked.push(`run in ${id}`); },
    sessionsOf: () => ({ attributions: [], terminals: [] }),
    wordsChanged: () => { asked.push('words'); },
    answerKey: (id, key) => { asked.push(`key in ${id}`); claudes.get(id)?.key(key); },
    lastWindowInput: () => 0,
    scheduledPrompts: () => { asked.push('schedules'); return schedules; },
    wakeSession: async (id) => { asked.push(`wake ${id}`); throw new Error('asleep'); }
  };
  const chat = last = startChat({
    home, userHome: null, on: () => setting.on, hub, program: null,
    version: async () => { asked.push('version'); return '2.1.358'; },
    managed: async () => { asked.push('managed'); return 'free'; },
    // Nothing runs from the shell of any terminal.
    configOf: () => claudeConfigRoots({}, home),
    procs: { tree: async () => { asked.push('processes'); return new Map([[1, [SHELL]]]); }, args: async () => [] },
    transcriptOf: (t) => { asked.push(`transcript of ${t.id}`); return t.session ? fileOf(t.session.sessionId) : null; },
    spawn: () => { asked.push('thread'); return new InThread(); },
    emit: (_, e) => { asked.push('window'); told.push(e); }, log: (m) => { asked.push(m); },
    control: () => { asked.push('phones'); return phones; }
  });
  const fileOf = (session: string) => join(home, `${session}.jsonl`);
  /** atelierd's list: a terminal with a session (null: a shell). */
  const list = (id: string, session: string | null) => {
    terminals.set(id, { id, projectRoot: '/Users/me/shop', cwd: '/Users/me/shop', title: id, name: null, foreground: session ? 'claude' : 'zsh', pid: SHELL, session: session && { sessionId: session, state: 'running', activity: null, updatedAt: 1 } } as unknown as TerminalInfo);
    for (const cb of [...shown, ...lists]) cb();
  };
  /** What each terminal's bridge was given, and its line. */
  const secrets = new Map<string, string>(), lines = new Map<string, Socket>();
  /** It is cut. */
  const cut = async (id: string) => { lines.get(id)!.destroy(); await vi.waitFor(() => expect(chat.chats.live(id).bridge).toBe('away')); };
  /** A Claude with the chat's bridge is in a terminal, at rest. `secret`: the same one's as before, whose line was cut. */
  const claudeIn = async (id: string, session: string, secret?: string) => {
    await vi.waitFor(() => expect(existsSync(signOf(home, sock))).toBe(true));
    const line = connect(sock), say = (...all: FromBridge[]) => { line.write(all.map((m) => `${JSON.stringify(m)}\n`).join('')); }, claude = new ClaudeBox(say);
    let rest = '';
    lines.set(id, line);
    line.on('error', () => {});
    line.on('data', (d) => {
      const all = (rest + String(d)).split('\n');
      rest = all.pop()!;
      for (const m of all.map((x) => JSON.parse(x) as ToBridge)) {
        if (m.t !== 'welcome') { claude.order(m); continue; }
        if (m.secret) secrets.set(id, m.secret);
        say({ t: 'now', status: 'idle', mode: 'default', turn: null, step: null });
      }
    });
    claudes.set(id, claude);
    say({ t: 'hello', v: 1, terminal: id, session, version: '2.1.358', can: ['write'], ...(secret ? { secret } : {}) });
    await vi.waitFor(() => expect(chat.chats.live(id).bridge).toBe('on'));
    return claude;
  };
  /** The setting is another. */
  const turn = (to: boolean) => { setting.on = to; chat.changed(); };
  /** A folder of the plugin's that nobody has asked for in a long time; a picture as old. */
  const old = () => { const dir = join(home, 'chat', 'plugin-0123456789ab'); mkdirSync(dir, { recursive: true }); utimesSync(dir, 1, 1); return dir; };
  const oldPicture = (name = 'OLD') => { const dir = join(home, 'chat', 'images'), path = join(dir, `clipboard-2026-01-01-090000-${name}.png`); mkdirSync(dir, { recursive: true }); writeFileSync(path, 'x'); utimesSync(path, 1, 1); return path; };
  return { home, sock, sign: signOf(home, sock), hub, chat, terminals, asked, reads, told, fileOf, list, claudeIn, lines, cut, secrets, turn, old, oldPicture, theirs, answers, schedules, lists };
}
const words = (text: string): Written => ({ text, as: 'words', images: [] });
const waiting = (home: string) => JSON.parse(readFileSync(join(home, 'chat', 'waiting.json'), 'utf8')).terminals as Record<string, { key: string; m: Written }[]>;

describe('the chat’s parts, put together', () => {
  it('off, there is nothing of them: no file, no socket, nothing asked of a terminal, of Claude Code or of the computer', async () => {
    const c = setup();
    c.list('t1', 's1');
    c.chat.changed();
    expect((await c.hub.bridge!.start('/Users/me/.claude', 't1')).flags).toEqual([]);
    c.hub.bridge!.typed('t1', 'x'); c.hub.bridge!.failed('t1');
    c.list('t1', null); c.list('t1', 's2');
    const all = [...c.terminals.values()];
    expect(c.hub.words!.apply(all)).toBe(all);
    expect(await c.chat.chats.open(1, 't1')).toBeNull();
    await quiet();
    c.chat.quit();
    await quiet();
    expect([readdirSync(c.home), c.asked, c.reads.n]).toEqual([[], [], 0]);
  });

  it('on, the bridges of sessions are heard; off again, nobody is there and nothing of what they told is left', async () => {
    const c = setup();
    c.list('t1', 's1');
    c.turn(true);
    await vi.waitFor(() => expect(existsSync(c.sign)).toBe(true));
    const line = connect(c.sock), said = (...all: FromBridge[]) => { line.write(all.map((m) => `${JSON.stringify(m)}\n`).join('')); };
    let told = '', closed = false;
    line.on('data', (d) => { told += String(d); }); line.on('close', () => { closed = true; }); line.on('error', () => {});
    said({ t: 'hello', v: 1, terminal: 't1', session: 's1', version: '2.1.358', can: [] });
    await vi.waitFor(() => expect(told).toContain('welcome'));
    said({ t: 'now', status: 'busy', mode: 'plan', turn: { id: 'T', line: 'p' }, step: { n: 1, blocks: [{ i: 0, kind: 'text', s: 'Hello' }] } });
    await vi.waitFor(() => expect(c.chat.chats.live('t1')).toMatchObject({ bridge: 'on', mode: 'plan', blocks: [{ item: { md: 'Hello' } }] }));
    // It is known again by this Atelier's successor.
    await vi.waitFor(() => expect(readFileSync(join(c.home, 'chat', 'bridges.json'), 'utf8')).toMatch(/"t1":\{"dir":null,"why":null,"secret":"[0-9a-f]{64}"\}/));
    c.turn(false);
    await vi.waitFor(() => expect([existsSync(c.sign), closed]).toEqual([false, true]));
    expect(c.chat.chats.live('t1')).toEqual(NOT_LIVE);
  });

  it('what is written in the chat goes in through the session’s bridge, and all else that is done there', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    const claude = await c.claudeIn('t1', 's1'), { does } = c.chat;
    expect(await does.say('t1', words('Fix the tests'))).toEqual({ ok: true, waits: null });
    expect(claude.went).toEqual(['Fix the tests']);
    expect([await does.mode('t1', 'plan'), claude.mode]).toEqual([{ ok: true }, 'plan']);
    claude.text = 'My own draft';
    expect([await does.draft('t1', true), claude.text]).toEqual([{ text: 'My own draft', shell: false }, '']);
    claude.opens('dialog open');
    await vi.waitFor(() => expect(claude.over).toBe(true));
    expect([await does.closeMenu('t1'), claude.over, claude.answered]).toEqual([{ ok: true }, false, ['\x1b']]);
    claude.works('Fix the tests');
    expect([await does.stop('t1', 'stop'), claude.at]).toEqual([{ ok: true }, null]);
    // Not while what went in is still on its way into the conversation.
    await vi.waitFor(async () => expect(await does.leave('t1')).toEqual({ ok: true }), 5000);
    expect(claude.went.at(-1)).toBe('/exit');
    expect(await does.keep(Buffer.from('GIF89a and more'))).toMatchObject({ path: expect.stringMatching(/\/chat\/images\/.*\.gif$/) });
  });

  it('a session’s commands are those its bridge tells; else those known, and in the person’s files', async () => {
    const c = setup(true), { does } = c.chat, names = async (id: string) => (await does.commands(id))?.all.map((x) => x.name);
    mkdirSync(join(c.home, '.claude', 'commands'), { recursive: true });
    writeFileSync(join(c.home, '.claude', 'commands', 'mine.md'), 'Say hello');
    c.list('t1', 's1'); c.list('t2', 's2');
    const claude = await c.claudeIn('t1', 's1');
    claude.commands = [{ name: 'tidy', about: 'Tidies up', from: 'user' }];
    expect(await does.commands('t1')).toEqual({ whole: true, all: [{ name: 'tidy', about: 'Tidies up', own: true }] });
    // One it doesn't have isn't typed.
    expect(await does.say('t1', { ...words('/mine'), as: 'command' })).toMatchObject({ ok: false, why: 'unknown' });
    expect(await does.say('t1', { ...words('/tidy my cart'), as: 'command' })).toEqual({ ok: true, waits: null });
    expect(claude.went).toEqual(['/tidy my cart']);
    // It doesn't answer: there is something to choose from all the same, and nothing is typed on a guess.
    claude.instead('commands', () => ({ why: 'x' }));
    expect(await names('t1')).toEqual(expect.arrayContaining(['mine', 'compact']));
    claude.instead('commands', () => ({ why: 'x' }));
    expect(await does.say('t1', { ...words('/mine'), as: 'command' })).toMatchObject({ waits: 'waking' });
    // No bridge there.
    expect([(await does.commands('t2'))?.whole, await names('t2'), await does.commands('t3')]).toEqual([false, expect.arrayContaining(['mine', 'compact']), null]);
    expect(await does.say('t2', { ...words('/yours'), as: 'command' })).toMatchObject({ ok: false, why: 'unlisted' });
    // Where its session is now, and above that up to the project's folder.
    const shop = join(c.home, 'shop'), t = c.terminals.get('t2')!;
    for (const [path, name] of [['shop', 'all'], ['shop/api', 'its'], ['', 'none']] as const) { mkdirSync(join(c.home, path, '.claude', 'commands'), { recursive: true }); writeFileSync(join(c.home, path, '.claude', 'commands', `${name}.md`), 'x'); }
    c.terminals.set('t2', { ...t, projectRoot: shop, cwd: shop, session: { ...t.session!, cwd: join(shop, 'api') } });
    expect((await does.commands('t2'))!.all.filter((x) => x.own).map((x) => x.name)).toEqual(['all', 'its', 'mine', 'none']);
  });

  it('what waits is told to its windows, kept for after a restart, and the person’s again then', async () => {
    const c = setup(true);
    c.list('t1', 's1'); c.list('t2', 's2');
    writeFileSync(c.fileOf('s1'), `${JSON.stringify({ type: 'user', uuid: 'p', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { role: 'user', content: 'Hello' } })}\n`);
    const claude = await c.claudeIn('t1', 's1'), { does } = c.chat;
    await vi.waitFor(async () => expect((await c.chat.chats.open(1, 't1'))?.turns).toHaveLength(1));
    claude.opens('permission prompt');
    await vi.waitFor(() => expect(c.chat.chats.live('t1').status).toBe('waiting'));
    expect([await does.say('t1', words('And the build')), await does.say('t2', words('Never seen'))]).toEqual([{ ok: true, waits: 'answer' }, { ok: true, waits: 'busy' }]);
    expect((await c.chat.chats.open(1, 't1'))?.pending).toMatchObject([{ text: 'And the build', is: 'answer' }]);
    expect(c.told.filter((e) => e.e === 'pending').at(-1)).toMatchObject({ pending: [{ text: 'And the build', is: 'answer' }] });
    c.chat.quit();
    const kept = waiting(c.home);
    expect(kept).toMatchObject({ t1: [{ m: words('And the build') }], t2: [{ m: words('Never seen') }] });

    // t2 is closed meanwhile.
    const next = setup(true, c.home);
    await quiet();
    expect(waiting(c.home)).toEqual(kept);
    next.list('t1', 's1');
    await vi.waitFor(() => expect(Object.keys(waiting(c.home))).toEqual(['t1']));
    expect(await next.chat.does.takeBack('t1', kept.t1![0]!.key)).toEqual({ ok: true, message: words('And the build') });
    await vi.waitFor(() => expect(waiting(c.home)).toEqual({}));
  });

  it('goes in as soon as the session’s bridge says that it can, and isn’t another session’s', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    const claude = await c.claudeIn('t1', 's1'), { does, chats } = c.chat;
    const asks = async () => { claude.opens('permission prompt'); await vi.waitFor(() => expect([claude.over, chats.live('t1').status]).toEqual([true, 'waiting'])); };
    await asks();
    expect(await does.say('t1', words('One'))).toEqual({ ok: true, waits: 'answer' });
    claude.over = false;
    claude.is('idle');
    await vi.waitFor(() => expect(claude.went).toEqual(['One']));
    await asks();
    expect(await does.say('t1', words('Two'))).toEqual({ ok: true, waits: 'answer' });
    c.list('t1', 's2');
    expect((await chats.open(1, 't1'))?.pending).toMatchObject([{ text: 'Two', is: 'stopped' }]);
  });

  it('what was in the line of a Claude that ended is the person’s once another is there; the same one’s goes on, its bridge only cut', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    const { does, chats } = c.chat, is = async () => (await chats.open(1, 't1'))?.pending.map((m) => `${m.is}: ${m.text}`);
    /** One message goes in the line of the Claude there. */
    const inLine = async (claude: ClaudeBox, text: string) => {
      claude.works('Slow');
      await vi.waitFor(() => expect(chats.live('t1').status).toBe('busy'));
      expect(await does.say('t1', words(text))).toEqual({ ok: true, waits: 'step' });
    };
    await inLine(await c.claudeIn('t1', 's1'), 'One');
    await c.cut('t1');
    await c.claudeIn('t1', 's1', c.secrets.get('t1'));
    expect(await is()).toEqual(['step: One']);
    // The same conversation, in a Claude that Atelier started again.
    await c.cut('t1');
    (await c.hub.bridge!.start('/Users/me/.claude')).in('t1', 'claude --resume s1');
    const next = await c.claudeIn('t1', 's1');
    expect(await is()).toEqual(['stopped: One']);
    // Another one, begun there by hand.
    await inLine(next, 'Two');
    await c.cut('t1');
    c.list('t1', 's2');
    await c.claudeIn('t1', 's2');
    expect(await is()).toEqual(['stopped: One', 'stopped: Two']);
  });

  it('what is on its way still is when the bridge is cut, and nothing tells of it any more', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    const { does, chats } = c.chat;
    await c.claudeIn('t1', 's1');
    expect(await does.say('t1', words('One'))).toEqual({ ok: true, waits: null });
    // A hook looks at it: no turn has begun yet.
    c.lines.get('t1')!.write('{"t":"state","status":"busy"}\n');
    await vi.waitFor(() => expect(chats.live('t1').status).toBe('busy'));
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3000 });
    await c.cut('t1');
    expect((await chats.open(1, 't1'))?.pending).toMatchObject([{ text: 'One', is: 'going' }]);
  });

  it('waits for whoever has the terminal, and nothing else is done there meanwhile', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    const claude = await c.claudeIn('t1', 's1'), { does } = c.chat;
    c.answers.hold('t1');
    expect([await does.say('t1', words('One')), await does.mode('t1', 'plan')]).toEqual([{ ok: true, waits: 'busy' }, { ok: false, why: 'busy' }]);
    c.answers.release('t1');
    await vi.waitFor(() => expect(claude.went).toEqual(['One']));
    c.schedules.push({ id: 'p', terminalId: 't1', status: 'armed', armedUntil: Date.now() } as ScheduledPrompt);
    expect([await does.mode('t1', 'plan'), claude.mode]).toEqual([{ ok: false, why: 'schedule', from: 'default' }, 'default']);
  });

  it('nothing is typed into a session that sleeps, though its bridge be there still', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    await c.claudeIn('t1', 's1');
    Object.assign(c.terminals.get('t1')!, { asleep: { since: 1 } });
    expect(await c.chat.does.mode('t1', 'plan')).toMatchObject({ ok: false, why: 'gone' });
    expect(c.asked.filter((x) => x === 'key in t1')).toEqual([]);
  });

  it('once it is off, or Atelier quits, nothing goes any more: turned on again it is the person’s', async () => {
    for (const over of ['off', 'quit'] as const) {
      const c = setup(true);
      c.list('t1', 's1');
      expect(await c.chat.does.say('t1', words('One'))).toEqual({ ok: true, waits: 'busy' });
      if (over === 'off') { c.turn(false); c.turn(true); c.list('t1', 's1'); } else c.chat.quit();
      c.theirs.waits = 0;
      c.asked.length = 0;
      await new Promise((r) => { setTimeout(r, 700); });
      expect([over, c.asked.filter((x) => x === 'phones')]).toEqual([over, []]);
      if (over === 'off') expect((await c.chat.chats.open(1, 't1'))?.pending).toMatchObject([{ text: 'One', is: 'stopped' }]);
    }
  });

  it('a draft that is out of its box as Atelier quits, or the chat is turned off, is there the next time', async () => {
    for (const over of ['off', 'quit'] as const) {
      const c = setup(true);
      c.list('t1', 's1');
      const claude = await c.claudeIn('t1', 's1');
      claude.text = 'My own draft';
      claude.before('expect', () => { if (over === 'off') c.turn(false); else c.chat.quit(); });
      void c.chat.does.say('t1', words('One'));
      await vi.waitFor(() => expect([over, waiting(c.home)['t1']?.map((k) => k.m.text)]).toEqual([over, ['One', 'My own draft']]));
    }
  });

  it('where there is no bridge it is typed as a phone’s message is, behind those that wait there', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    expect(await c.chat.does.say('t1', words('Fix the tests'))).toEqual({ ok: true, waits: 'busy' });
    expect(c.asked).toContain('phones');
  });

  it('nobody waits for an answer once it is off', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    const claude = await c.claudeIn('t1', 's1'), { does } = c.chat;
    claude.instead('hold', () => {});
    const said = does.say('t1', words('Fix the tests'));
    await vi.waitFor(() => expect(claude.got).toContain('hold'));
    c.turn(false);
    const { key } = await said as { key: string };
    expect(await said).toEqual({ ok: false, why: 'gone', key });
  });

  it('only that setting counts, and only when it is another: what sessions are at is said anew then', () => {
    const c = setup();
    c.turn(true); c.chat.changed(); c.chat.changed();
    expect(c.asked).toEqual(['words']);
    c.turn(false); c.chat.changed();
    expect(c.asked).toEqual(['words', 'words']);
  });

  it('what the last Atelier left is looked through once the terminals are known: what is of none goes, and what is old; with the chat off too', async () => {
    for (const on of [true, false]) {
      const c = setup(on), dir = join(c.home, 'chat'), old = [c.old(), c.oldPicture(), join(dir, 'waiting.json.0123abcd.tmp'), join(dir, 'bridges.json.0123abcd.tmp')];
      const put = (name: string, of: unknown) => writeFileSync(join(dir, name), JSON.stringify({ v: 1, terminals: { t1: of, t2: of } })), has = (name: string) => Object.keys(JSON.parse(readFileSync(join(dir, name), 'utf8')).terminals);
      put('bridges.json', { dir: null, why: 'old' }); put('waiting.json', [{ key: 'k', m: words('One') }]);
      for (const x of old.slice(2)) writeFileSync(x, 'x');
      const there = () => [on, old.map((x) => existsSync(x)), has('bridges.json'), has('waiting.json')];
      await quiet();
      expect(there()).toEqual([on, [true, true, true, true], ['t1', 't2'], ['t1', 't2']]);
      c.list('t1', 's1');
      await vi.waitFor(() => expect(there()).toEqual([on, [false, false, false, false], ['t1'], ['t1']]));
      if (!on) expect([c.asked, existsSync(c.sign)]).toEqual([[], false]);
      // Once in a run. With the chat off nothing at all is looked at after that.
      c.old(); c.oldPicture(); c.terminals.clear(); c.list('t3', 's3');
      await quiet();
      await vi.waitFor(() => expect(there()).toEqual([on, [true, true, false, false], ...(on ? [[], []] : [['t1'], ['t1']])]));
    }
  });

  it('nothing goes when what they were started with can’t be read', async () => {
    const c = setup(true), old = c.old();
    writeFileSync(join(c.home, 'chat', 'bridges.json'), 'not json');
    c.list('t1', 's1');
    await quiet();
    expect(existsSync(old)).toBe(true);
  });

  it('a picture stays as long as its message waits', async () => {
    const c = setup(true), dir = join(c.home, 'chat'), [used, old] = [c.oldPicture('USED'), c.oldPicture()];
    writeFileSync(join(dir, 'waiting.json'), JSON.stringify({ v: 1, terminals: { t1: [{ key: 'k', m: { ...words('One'), images: [{ path: toOut(used), name: 'a.png', thumb: null }] } }] } }));
    c.list('t1', 's1');
    await vi.waitFor(() => expect([existsSync(used), existsSync(old)]).toEqual([true, false]));
  });

  it('once it is off, no picture stays that no message can be waiting for', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    await quiet();
    const kept = await c.chat.does.keep(Buffer.from('GIF89a and more')) as { path: string }, old = c.oldPicture();
    c.turn(false);
    await vi.waitFor(() => expect([existsSync(old), existsSync(kept.path)]).toEqual([false, true]));
  });

  it('a start that was followed isn’t any more once it is off', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const c = setup(true);
    c.list('t1', null);
    (await c.hub.bridge!.start('/Users/me/.claude')).in('t1', 'claude');
    await vi.advanceTimersByTimeAsync(1000);
    // Windows doesn't say what is in front of a terminal: its processes do.
    expect(c.asked.splice(0)).toEqual(['words', 'managed', 'version', ...(isWin ? ['processes'] : []), 'screen of t1']);
    c.turn(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(c.asked).toEqual(['words']);
  });

  it('what isn’t written yet when Atelier quits is written then, and nobody listens any more', async () => {
    const c = setup(true);
    await vi.waitFor(() => expect(existsSync(c.sign)).toBe(true));
    c.list('t1', null);
    const start = await c.hub.bridge!.start('/Users/me/.claude');
    start.in('t1', 'claude');
    c.chat.quit();
    expect(JSON.parse(readFileSync(join(c.home, 'chat', 'bridges.json'), 'utf8'))).toMatchObject({ terminals: { t1: { dir: start.flags[0]![1], why: null } } });
    await null; await null;
    expect(existsSync(c.sign)).toBe(false);
  });
});
