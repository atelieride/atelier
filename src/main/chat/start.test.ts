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
import { commandRows } from '../../../tests/support/chat-dialogs';
import { InThread } from '../../../tests/support/chat-thread';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { isWin, useMachinePlatform } from '../../../tests/support/platform';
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
/** Where nothing says what is in front of a terminal, that its Claude is over is known only once its processes have been looked at. */
const soon = (is: () => void) => vi.waitFor(is, { timeout: 5000 });

function setup(on = false, home = mkdtempSync(join(tmpdir(), 'atl-start-'))) {
  const sock = chatSock(home), setting = { on, first: false }, its: { organization: 'free' | 'refused' } = { organization: 'free' };
  const terminals = new Map<string, TerminalInfo>(), lists: (() => void)[] = [], shown: (() => void)[] = [], asked: string[] = [], reads = { n: 0 };
  /** The Claude in each terminal, once it is there; what the windows were told. */
  const claudes = new Map<string, ClaudeBox>(), told: ChatEvent[] = [];
  /** What each terminal's shell started, by its command line. */
  const runs = new Map<string, string>();
  /** The phones' own typing, which so many prompts of theirs wait for; what is scheduled. */
  const theirs = { waits: 1 }, answers = new AnswerBook(), schedules: ScheduledPrompt[] = [];
  /** How many messages were said to be left behind, each time the chat was turned off with some. */
  const left: number[] = [];
  const phones = { answers, asks: { keyOf: () => null }, outbox: { waiting: () => theirs.waits, type: async () => null }, terms: { lastWindowInput: () => null } } as unknown as SessionControl;
  const hub: ChatTerminals = {
    bridge: null, words: null, last: null,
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
    wakeSession: async (id) => { asked.push(`wake ${id}`); throw new Error('asleep'); },
    conversationOf: async (project, id, account) => { asked.push(`${[project, id, account]}`); return existsSync(fileOf(id)) ? { sessionId: id, cwd: `${project}/api`, title: 'Past', prompt: 'Hello', branch: null, at: 1, path: fileOf(id), size: 1, mtimeMs: 1 } : null; }
  };
  const chat = last = startChat({
    home, userHome: null, on: () => setting.on, first: () => setting.first, lists: () => true, hub, program: null,
    version: async () => { asked.push('version'); return '2.1.358'; },
    managed: async () => { asked.push('managed'); return its.organization; },
    configOf: () => claudeConfigRoots({}, home),
    procs: {
      tree: async () => { asked.push('processes'); return new Map([[1, [...terminals.values()].map((t) => t.pid!)], ...[...runs.keys()].map((id): [number, number[]] => [terminals.get(id)!.pid!, [terminals.get(id)!.pid! + 1]])]); },
      args: async (pids) => [...runs].flatMap(([id, args]) => { const pid = terminals.get(id)!.pid! + 1; return pids.includes(pid) ? [{ pid, ppid: pid - 1, args }] : []; })
    },
    transcriptOf: (t) => { asked.push(`transcript of ${t.id}`); return t.session ? fileOf(t.session.sessionId) : null; },
    spawn: () => { asked.push('thread'); return new InThread(); },
    emit: (_, e) => { asked.push('window'); told.push(e); }, log: (m) => { asked.push(m); }, left: (count) => { left.push(count); },
    control: () => { asked.push('phones'); return phones; }
  });
  const fileOf = (session: string) => join(home, `${session}.jsonl`);
  /** atelierd's list: a terminal with a session (null: a shell). */
  const list = (id: string, session: string | null, front = session ? 'claude' : 'zsh') => {
    terminals.set(id, { id, projectRoot: '/Users/me/shop', cwd: '/Users/me/shop', title: id, name: null, foreground: front, pid: SHELL + 10 * Number(id.slice(1)), session: session && { sessionId: session, state: 'running', activity: null, updatedAt: 1 } } as unknown as TerminalInfo);
    // The windows' list first, as the hub does.
    for (const cb of [...shown, ...lists]) cb();
  };
  /** What each terminal's bridge was given, and its line. */
  const secrets = new Map<string, string>(), lines = new Map<string, Socket>();
  /** It is cut. */
  const cut = async (id: string) => { lines.get(id)!.destroy(); await vi.waitFor(() => expect(chat.chats.live(id).bridge).toBe('away')); };
  /** A Claude is started in a terminal as Atelier does it, with the chat's bridge. */
  const starts = async (id: string) => { (await hub.bridge!.start('/Users/me/.claude', id)).in(id, 'claude'); };
  /** That one is there, at rest. `secret`: the same one's as before, whose line was cut. */
  const claudeIn = async (id: string, session: string, secret?: string) => {
    if (secret === undefined) await starts(id);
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
  /** The hook of a request of a session's says it, as its program does on each system; and what it is given to print, once its line is closed. */
  const asks = (id: string, session: string, more: object = {}) => {
    const line = connect({ path: sock, allowHalfOpen: true }), text = `${JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: session, cwd: '/Users/me/shop', tool_name: 'Bash', tool_input: { command: 'npm run seed' }, ...more })}\n`;
    line.on('error', () => {});
    line.write(`{"ask":1,"terminal":"${id}"}\n`);
    if (isWin) line.write(text); else line.end(text);
    return new Promise<string>((r) => { let printed = ''; line.on('data', (d) => { printed += String(d); }); line.on('end', () => line.end()); line.on('close', () => r(printed)); });
  };
  /** The setting is another. */
  const turn = (to: boolean) => { setting.on = to; chat.changed(); };
  /** A folder of the plugin's that nobody has asked for in a long time; a picture as old. */
  const old = () => { const dir = join(home, 'chat', 'plugin-0123456789ab'); mkdirSync(dir, { recursive: true }); utimesSync(dir, 1, 1); return dir; };
  const oldPicture = (name = 'OLD') => { const dir = join(home, 'chat', 'images'), path = join(dir, `clipboard-2026-01-01-090000-${name}.png`); mkdirSync(dir, { recursive: true }); writeFileSync(path, 'x'); utimesSync(path, 1, 1); return path; };
  return Object.assign(its, { home, sock, sign: signOf(home, sock), hub, chat, setting, terminals, asked, reads, told, fileOf, list, runs, starts, claudeIn, asks, lines, cut, secrets, turn, old, oldPicture, theirs, answers, schedules, lists, left });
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
    c.hub.last!.typed('t1', 'x'); c.hub.last!.comes('t1');
    expect([c.hub.words!.apply(all) === all, c.hub.last!.apply(all) === all]).toEqual([true, true]);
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
    await c.starts('t1');
    await vi.waitFor(() => expect(existsSync(c.sign)).toBe(true));
    const line = connect(c.sock), said = (...all: FromBridge[]) => { line.write(all.map((m) => `${JSON.stringify(m)}\n`).join('')); };
    let told = '', closed = false;
    line.on('data', (d) => { told += String(d); }); line.on('close', () => { closed = true; }); line.on('error', () => {});
    said({ t: 'hello', v: 1, terminal: 't1', session: 's1', version: '2.1.358', can: [] });
    await vi.waitFor(() => expect(told).toContain('welcome'));
    said({ t: 'now', status: 'busy', mode: 'plan', turn: { id: 'T', line: 'p' }, step: { n: 1, blocks: [{ i: 0, kind: 'text', s: 'Hello' }] } });
    await vi.waitFor(() => expect(c.chat.chats.live('t1')).toMatchObject({ bridge: 'on', mode: 'plan', blocks: [{ item: { md: 'Hello' } }] }));
    // It is known again by this Atelier's successor.
    await vi.waitFor(() => expect(readFileSync(join(c.home, 'chat', 'bridges.json'), 'utf8')).toMatch(/"t1":\{"dir":"[^"]+plugin-[0-9a-f]{12}","why":null,"secret":"[0-9a-f]{64}"\}/));
    c.turn(false);
    await vi.waitFor(() => expect([existsSync(c.sign), closed]).toEqual([false, true]));
    expect(c.chat.chats.live('t1')).toEqual(NOT_LIVE);
  });

  it('only a Claude that was started with a bridge has one: a program that merely connects is nobody’s', async () => {
    const c = setup(true), HELLO = { t: 'hello', v: 1, version: '2.1.358', can: ['write'] }, dir = join(c.home, 'chat', 'plugin-0123456789ab');
    c.list('t1', 's1'); c.list('t2', 's2'); c.list('t3', 's3');
    /** Whether whoever says to be there for that session is let in. */
    const calls = async (terminal: string, session: string) => {
      await vi.waitFor(() => expect(existsSync(c.sign)).toBe(true));
      const line = connect(c.sock);
      line.on('error', () => {});
      line.write(`${JSON.stringify({ ...HELLO, terminal, session })}\n`);
      return new Promise<Socket | null>((done) => { line.on('data', () => done(line)); line.on('close', () => done(null)); });
    };
    // Typed by hand, before the chat was on or with nothing of it. Started by Atelier, where an organization takes no plugins.
    c.runs.set('t1', 'claude --resume x');
    expect(await calls('t1', 's1')).toBeNull();
    c.organization = 'refused';
    await c.starts('t2');
    expect(await calls('t2', 's2')).toBeNull();
    expect([c.chat.chats.live('t1').bridge, c.chat.chats.live('t2').bridge]).toEqual(['restart', 'managed']);
    expect(await c.chat.does.say('t1', words('Hello'))).not.toMatchObject({ ok: true, waits: null });
    // The whole command run again from the shell's history; not one that has a folder with less in it.
    c.runs.set('t3', `claude --plugin-dir ${dir}`);
    mkdirSync(join(dir, 'hooks'), { recursive: true });
    expect(await calls('t3', 's3')).toBeNull();
    writeFileSync(join(dir, 'hooks', 'register.js'), '');
    c.list('t4', 's4');
    c.runs.set('t4', c.runs.get('t3')!);
    (await calls('t4', 's4'))!.write(`${JSON.stringify({ t: 'now', status: 'idle', turn: null, step: null } satisfies FromBridge)}\n`);
    await vi.waitFor(() => expect(c.chat.chats.live('t4').bridge).toBe('on'));
    // Its folder is in use from now on.
    await vi.waitFor(() => expect(JSON.parse(readFileSync(join(c.home, 'chat', 'bridges.json'), 'utf8'))).toMatchObject({ terminals: { t4: { dir, why: null, secret: expect.any(String) } } }));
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
    expect(await does.unwait('t1')).toEqual({ ok: false, why: 'idle' });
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
    // One it doesn't have isn't typed. (A command waits until no turn has gone on for a moment.)
    await quiet();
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

  it('a conversation whose Claude is over is told with its terminal, read as before, and what is written there is to start it again', async () => {
    const c = setup(true), over = (x: typeof c) => x.hub.last!.apply([...x.terminals.values()]).map((t) => t.over), s1 = { sessionId: 's1', title: 't1', cwd: '/Users/me/shop' };
    writeFileSync(c.fileOf('s1'), `${JSON.stringify({ type: 'user', uuid: 'p', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { role: 'user', content: 'Hello' } })}\n`);
    c.list('t1', 's1'); c.list('t2', null);
    expect(over(c)).toEqual([undefined, undefined]);
    await vi.waitFor(async () => expect((await c.chat.chats.open(1, 't1'))?.turns).toHaveLength(1));
    c.list('t1', null);
    await soon(() => expect(over(c)).toEqual([s1, undefined]));
    // What it said last is read, by a window that was there and by one that comes later.
    c.told.length = 0;
    appendFileSync(c.fileOf('s1'), `${JSON.stringify({ type: 'user', uuid: 'q', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { role: 'user', content: 'Goodbye' } })}\n`);
    c.list('t1', null);
    await vi.waitFor(() => expect(c.told.some((e) => e.e === 'grown' && e.patches.some((x) => x.turn.prompt?.text === 'Goodbye'))).toBe(true), { timeout: 3000 });
    expect(await c.chat.does.say('t1', words('And the build'))).toEqual({ ok: true, waits: 'over' });
    c.chat.quit();

    const next = setup(true, c.home);
    next.list('t1', null); next.list('t2', null);
    await soon(() => expect(over(next)).toEqual([s1, undefined]));
    expect(await next.chat.chats.open(1, 't1')).toMatchObject({ key: 's1', turns: [{ prompt: { text: 'Hello' } }, { prompt: { text: 'Goodbye' } }], pending: [{ text: 'And the build', is: 'stopped' }] });
    expect(await next.chat.chats.open(1, 't2')).toBeNull();
    // Closed, it leaves nothing; turned off, what was known isn't any more.
    next.terminals.delete('t1');
    next.list('t2', 's2');
    const kept = () => Object.keys((JSON.parse(readFileSync(join(c.home, 'chat', 'last.json'), 'utf8')) as { terminals: object }).terminals);
    await vi.waitFor(() => expect(kept()).toEqual(['t2']));
    next.turn(false);
    await vi.waitFor(() => expect(kept()).toEqual([]));
  });

  it('one that ended since the chat was turned on is known, though nothing else changed before', async () => {
    const c = setup();
    c.list('t1', 's1');
    c.turn(true);
    c.list('t1', null);
    await soon(() => expect(c.hub.last!.apply([...c.terminals.values()])[0]!.over).toMatchObject({ sessionId: 's1' }));
  });

  it('where a shell is always said to be in front, one is over as soon as nothing runs from it any more', async () => {
    try {
      initPlatform('win32');
      const c = setup(true);
      (await c.hub.bridge!.start('/Users/me/.claude')).in('t1', 'claude');
      c.list('t1', 's1');
      c.list('t1', null);
      const over = () => c.hub.last!.apply([...c.terminals.values()])[0]!.over;
      expect(over()).toBeUndefined();
      await vi.waitFor(() => expect(over()).toMatchObject({ sessionId: 's1' }), { timeout: 1000 });
      expect(c.asked).toContain('processes');
    } finally { resetPlatformForTests(); }
  });

  it('where what is in front is told, a shell that was there since before its Claude doesn’t say that this one left', async () => {
    try {
      initPlatform('darwin');
      const c = setup(true), over = () => c.hub.last!.apply([...c.terminals.values()])[0]!.over;
      (await c.hub.bridge!.start('/Users/me/.claude')).in('t1', 'claude');
      c.list('t1', 's1', 'zsh');
      c.list('t1', null);
      await quiet();
      expect(over()).toBeUndefined();
    } finally { resetPlatformForTests(); }
  });

  it('one that is resumed in another terminal goes there with what waits', async () => {
    const c = setup(true), path = join(c.home, 'elsewhere.jsonl');
    writeFileSync(path, `${JSON.stringify({ type: 'user', uuid: 'p', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { role: 'user', content: 'Hello' } })}\n`);
    c.list('t1', 's1'); c.list('t1', null);
    await soon(() => expect(c.hub.last!.of('t1')).toMatchObject({ is: 'over' }));
    expect(await c.chat.does.say('t1', words('And the build'))).toEqual({ ok: true, waits: 'over' });
    c.terminals.set('t9', { ...c.terminals.get('t1')!, id: 't9' });
    c.hub.last!.comes('t9', { sessionId: 's1', title: 'Fix the cart', cwd: '/Users/me/shop', path });
    expect(c.hub.last!.apply([...c.terminals.values()]).map((t) => t.over)).toEqual([null, { sessionId: 's1', title: 'Fix the cart', cwd: '/Users/me/shop', comes: true }]);
    expect(await c.chat.chats.open(1, 't9')).toMatchObject({ key: 's1', turns: [{ prompt: { text: 'Hello' } }], pending: [{ text: 'And the build', is: 'waking' }] });
    expect(await c.chat.chats.open(1, 't1')).toBeNull();
  });

  it('a new session has its chat before it is there: empty, and what is written in it goes in as it begins', async () => {
    const c = setup(true), its = () => c.hub.last!.apply([...c.terminals.values()])[0]!, begins = () => { c.hub.last!.begins(c.terminals.get('t1')!); };
    // Those open in their terminal unless it is chosen.
    c.list('t1', null);
    begins();
    expect([its().over, its().opens, await c.chat.chats.open(1, 't1')]).toEqual([undefined, undefined, null]);
    c.setting.first = true;
    begins();
    expect([its().over, its().opens]).toEqual([{ sessionId: null, title: 't1', cwd: '/Users/me/shop', comes: true }, 'chat']);
    expect(await c.chat.chats.open(1, 't1')).toMatchObject({ key: 'new:t1', turns: [], older: false, pending: [] });
    // A window shows it.
    expect(its().opens).toBeUndefined();
    expect(await c.chat.does.say('t1', words('Hello'))).toEqual({ ok: true, waits: 'waking' });
    // Nothing is looked for on the disk meanwhile, nor kept there but what waits.
    expect(c.asked.filter((x) => x.startsWith('transcript'))).toEqual([]);
    c.list('t1', 's9');
    const claude = await c.claudeIn('t1', 's9');
    await vi.waitFor(() => expect(claude.went).toEqual(['Hello']));
    await vi.waitFor(() => expect(c.told.find((e) => e.e === 'view')).toMatchObject({ view: { key: 's9', turns: [] } }), { timeout: 3000 });
    expect(its().over).toBeUndefined();
  });

  it('one that never comes leaves what was written for it to its person, who is told so at once; nobody else in that terminal gets it', async () => {
    const c = setup(true);
    c.setting.first = true;
    c.list('t1', null);
    c.hub.last!.begins(c.terminals.get('t1')!);
    await c.chat.chats.open(1, 't1');
    expect(await c.chat.does.say('t1', words('For the new one'))).toEqual({ ok: true, waits: 'waking' });
    c.told.length = 0;
    // Its command came to nothing: its shell is at its prompt again.
    c.hub.last!.comesNot('t1');
    await vi.waitFor(() => expect(c.told.findLast((e) => e.e === 'pending')).toMatchObject({ pending: [{ text: 'For the new one', is: 'stopped' }] }), { timeout: 400 });
    c.list('t1', 'another');
    const claude = await c.claudeIn('t1', 'another');
    await quiet();
    expect([claude.went, c.chat.chats.live('t1').bridge, waiting(c.home).t1]).toMatchObject([[], 'on', [{ m: { text: 'For the new one' } }]]);
  });

  it('one of the project’s history is read with no terminal: as it grows, by its window, and with nothing asked of a terminal', async () => {
    const c = setup(true), said = (text: string) => `${JSON.stringify({ type: 'user', uuid: text, timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { role: 'user', content: text } })}\n`;
    writeFileSync(c.fileOf('s7'), said('Hello'));
    expect(await c.chat.past.find(1, '/Users/me/shop', 's8')).toBeNull();
    const name = (await c.chat.past.find(1, '/Users/me/shop', 's7', 'work'))!.id;
    expect(await c.chat.chats.open(1, name)).toMatchObject({ key: 's7', turns: [{ prompt: { text: 'Hello' }, end: null }], pending: [] });
    // Another list of the terminals takes nothing from it.
    c.list('t1', 's1');
    c.told.length = 0;
    appendFileSync(c.fileOf('s7'), said('Goodbye'));
    await vi.waitFor(() => expect(c.told.some((e) => e.terminalId === name && e.e === 'grown' && e.patches.some((x) => x.turn.prompt?.text === 'Goodbye'))).toBe(true), { timeout: 3000 });
    expect(c.asked.filter((x) => /^(transcript|screen|rows|run|key|wake)/.test(x))).toEqual([]);
    expect(await c.chat.does.say(name, words('And the build'))).toMatchObject({ ok: false, why: 'gone' });
    // Turned off, nothing is read by that name any more.
    c.turn(false); c.turn(true);
    expect([await c.chat.chats.open(1, name), c.chat.past.all()]).toEqual([null, []]);
  });

  it('there a turn that nothing closed is one that was cut short', async () => {
    const c = setup(true), then = new Date(Date.now() - 3_600_000), path = c.fileOf('s7');
    writeFileSync(path, `${JSON.stringify({ type: 'user', uuid: 'p', timestamp: then.toISOString(), origin: { kind: 'human' }, message: { role: 'user', content: 'Hello' } })}\n`);
    utimesSync(path, then, then);
    const name = (await c.chat.past.find(1, '/Users/me/shop', 's7'))!.id;
    expect(await c.chat.chats.open(1, name)).toMatchObject({ turns: [{ prompt: { text: 'Hello' }, end: { how: 'lost' } }] });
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

  it('turned off with messages still waiting, it says how many, of every session; with none, or as Atelier quits, nothing', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    c.list('t2', 's2');
    c.turn(false);
    expect(c.left).toEqual([]);
    c.turn(true);
    for (const [id, text] of [['t1', 'One'], ['t1', 'Two'], ['t2', 'Three']] as const) expect(await c.chat.does.say(id, words(text))).toEqual({ ok: true, waits: 'busy' });
    c.turn(false);
    expect(c.left).toEqual([3]);
    // They are still there, and as much left behind, the next time.
    c.turn(true);
    c.list('t1', 's1');
    await c.chat.does.takeBack('t1', (await c.chat.chats.open(1, 't1'))!.pending[0]!.key);
    c.turn(false);
    expect(c.left).toEqual([3, 2]);
    const d = setup(true);
    d.list('t1', 's1');
    await d.chat.does.say('t1', words('One'));
    d.chat.quit();
    expect(d.left).toEqual([]);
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

  it('what Claude asks is told to its windows, and what is answered there goes back to who asked', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    writeFileSync(c.fileOf('s1'), `${JSON.stringify({ type: 'user', uuid: 'p', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { role: 'user', content: 'Hello' } })}\n`);
    const claude = await c.claudeIn('t1', 's1'), { does, chats } = c.chat, last = () => c.told.filter((e) => e.e === 'asks').at(-1);
    await vi.waitFor(async () => expect((await chats.open(1, 't1'))?.turns).toHaveLength(1));
    const asks = async () => { const printed = c.asks('t1', 's1'); claude.opens('permission prompt'); await vi.waitFor(() => expect(last()).toMatchObject({ asks: [{ k: 'permission', what: { command: 'npm run seed' } }] })); return { printed, n: last()!.asks[0]!.n }; };
    const one = await asks();
    expect((await chats.open(1, 't1'))?.asks).toEqual(last()!.asks);
    expect(await does.answer('t1', one.n, { a: 'once' })).toEqual({ ok: true });
    expect(JSON.parse(await one.printed)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    expect(last()).toMatchObject({ asks: [], was: { n: one.n, in: 'chat' } });
    claude.over = false;
    claude.works('Hello');
    await quiet();
    // Answered elsewhere, and stopped from here: nothing is said to who asked.
    const two = await asks();
    c.answers.end('t1', { ask: 'its wait' }, true, true, 'phone');
    claude.over = false;
    claude.works('Hello');
    expect([await two.printed, last()]).toEqual(['', expect.objectContaining({ asks: [], was: { n: two.n, in: 'phone' } })]);
    expect(await does.answer('t1', two.n, { a: 'once' })).toEqual({ ok: false, why: 'gone', in: 'phone' });
    const three = await asks();
    await vi.waitFor(() => expect(claude.over).toBe(true));
    expect(await does.stop('t1', 'stop')).toEqual({ ok: true });
    expect([await three.printed, last()]).toEqual(['', expect.objectContaining({ asks: [], was: { n: three.n, in: 'over' } })]);
    // The next one isn't: it was answered there.
    claude.works('Hello');
    const next = await asks();
    claude.over = false;
    claude.works('Hello');
    expect([await next.printed, last()]).toEqual(['', expect.objectContaining({ asks: [], was: { n: next.n, in: 'terminal' } })]);
    // Another session is in that terminal.
    const four = await asks();
    c.list('t1', 's2');
    expect([await four.printed, (await does.answer('t1', four.n, { a: 'once' })).ok]).toEqual(['', false]);
  });

  it('an agent’s request is let go, found where the terminal draws it, and answered there with its digit', async () => {
    const c = setup(true);
    c.list('t1', 's1');
    writeFileSync(c.fileOf('s1'), `${JSON.stringify({ type: 'user', uuid: 'p', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { role: 'user', content: 'Hello' } })}\n`);
    const claude = await c.claudeIn('t1', 's1'), { does, chats } = c.chat, last = () => c.told.filter((e) => e.e === 'asks').at(-1);
    await vi.waitFor(async () => expect((await chats.open(1, 't1'))?.turns).toHaveLength(1));
    const printed = c.asks('t1', 's1', { agent_id: 'a1', agent_type: 'reviewer' });
    expect(await printed).toBe('');
    claude.opens('permission prompt');
    // Long above it, as after a day's work: no look goes through all of that.
    const typed: string[] = [], rows = [...Array.from({ length: 5000 }, (_, i) => `row ${i}`), ...commandRows({ command: 'npm run seed', who: 'reviewer' })];
    let first = Infinity;
    claude.screen = () => new Proxy(rows, { get: (of, at) => { if (typeof at === 'string' && /^\d+$/.test(at)) first = Math.min(first, Number(at)); return Reflect.get(of, at) as unknown; } });
    claude.key = (key) => { typed.push(key); claude.over = false; claude.screen = () => []; claude.works('Hello'); };
    await vi.waitFor(() => expect(last()).toMatchObject({ asks: [{ k: 'permission', by: 'screen', who: 'reviewer', what: { command: 'npm run seed' } }] }), 3000);
    const { n } = last()!.asks[0]!;
    await new Promise((r) => { setTimeout(r, 250); });
    expect(await does.answer('t1', n, { a: 'once' })).toEqual({ ok: true });
    expect([typed, last(), first]).toMatchObject([['1'], { asks: [], was: { n, in: 'chat' } }, rows.length - 1000]);
  });

  it('with no bridge there, what Claude asks is found among its calls, and answered once nobody else types', async () => {
    const c = setup(true), { does, chats } = c.chat, last = () => c.told.filter((e) => e.e === 'asks').at(-1), typed: string[] = [];
    const line = (o: object) => `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`;
    writeFileSync(c.fileOf('s1'), line({ type: 'user', uuid: 'p', origin: { kind: 'human' }, message: { role: 'user', content: 'Hello' } })
      + line({ type: 'assistant', uuid: 'a', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'npm run seed' } }] } }));
    let rows = commandRows({ command: 'npm run seed' }), at = 0;
    c.hub.screenView = async () => ({ lines: rows, undimmed: [], cols: 80, bracketedPaste: true });
    c.hub.answerKey = (_, key) => { typed.push(key); rows = []; };
    c.hub.lastWindowInput = () => at;
    c.list('t1', 's1');
    Object.assign(c.terminals.get('t1')!.session!, { state: 'waiting', waitingFor: 'permission' });
    c.lists.forEach((tell) => { tell(); });
    await chats.open(1, 't1');
    await vi.waitFor(() => expect(last()).toMatchObject({ asks: [{ k: 'permission', by: 'screen', who: null, what: { command: 'npm run seed' } }] }), 3000);
    at = Date.now() - 1000;
    await new Promise((r) => { setTimeout(r, 250); });
    const answer = does.answer('t1', last()!.asks[0]!.n, { a: 'once' });
    await quiet();
    expect(typed).toEqual([]);
    expect([await answer, typed]).toEqual([{ ok: true }, ['1']]);
    // Atelier quits that very moment: its row says so once it is back, and nothing but which call it was is written down.
    c.chat.quit();
    const kept = join(c.home, 'chat', 'answers.json');
    expect(JSON.parse(readFileSync(kept, 'utf8'))).toEqual({ v: 1, terminals: { s1: [{ call: 'toolu_1', a: 'once', from: 'chat', at: expect.any(Number) }] } });
    const again = setup(true, c.home);
    again.list('t1', 's1');
    expect((await again.chat.chats.open(1, 't1'))!.turns[0]!.items).toMatchObject([{ id: 'toolu_1', decision: { by: 'you', yes: 'once' } }]);
  });

  it('nobody answers for the person once it is off, or Atelier quits: Claude Code asks in its terminal', async () => {
    for (const over of ['off', 'quit'] as const) {
      const c = setup(true);
      c.list('t1', 's1');
      const claude = await c.claudeIn('t1', 's1'), printed = c.asks('t1', 's1');
      claude.opens('permission prompt');
      const { n } = await vi.waitFor(async () => { const [one] = (await c.chat.chats.open(1, 't1'))!.asks; expect(one).toBeDefined(); return one!; });
      if (over === 'off') c.turn(false); else c.chat.quit();
      expect([over, await c.chat.does.answer('t1', n, { a: 'once' }), await printed]).toEqual([over, { ok: false, why: 'gone', in: 'over' }, '']);
    }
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
    c.list('t1', 's1');
    c.chat.quit();
    const kept = (name: string) => JSON.parse(readFileSync(join(c.home, 'chat', name), 'utf8')) as unknown;
    expect([kept('bridges.json'), kept('last.json')]).toMatchObject([{ terminals: { t1: { dir: start.flags[0]![1], why: null } } }, { terminals: { t1: { sessionId: 's1' } } }]);
    await null; await null;
    expect(existsSync(c.sign)).toBe(false);
  });
});
