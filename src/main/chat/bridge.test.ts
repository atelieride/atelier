import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FromBridge, Hello, ToBridge } from '@shared/chat/bridge';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPosix, posixTest, useMachinePlatform, winTest } from '../../../tests/support/platform';
import { BridgeServer } from './bridge';
import { chatSock, signOf } from './sock';

useMachinePlatform();

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const HELLO = { t: 'hello', v: 1, terminal: 't1', session: 's1', version: '2.1.358', can: [], code: true };
const NOW: FromBridge = { t: 'now', status: 'idle', turn: null, step: null };

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

/** The other end of a line: what it was told, and whether it is over. */
class End {
  readonly told: ToBridge[] = [];
  over = false;
  constructor(readonly s: Socket) {
    let buf = '';
    s.setEncoding('utf8');
    s.on('data', (d: string) => { buf += d; const lines = buf.split('\n'); buf = lines.pop()!; for (const l of lines) this.told.push(JSON.parse(l) as ToBridge); });
    s.on('close', () => { this.over = true; });
    s.on('error', () => {});
  }
  say(...m: unknown[]) { this.s.write(m.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)) + '\n').join('')); return this; }
  async welcomed() { await vi.waitFor(() => expect(this.told).toHaveLength(1)); return this.told[0] as Extract<ToBridge, { t: 'welcome' }>; }
  async closed() { await vi.waitFor(() => expect(this.over).toBe(true)); }
}

async function setup(o: { sock?: string; sign?: string; firstMs?: number; sessionMs?: number; again?: number; missedMs?: number } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'b-')), sock = o.sock ?? chatSock(home);
  const sessions = new Map<string, string | null>([['t1', 's1'], ['t2', 's2']]);
  const secrets = new Map<string, string>(), said: [string, FromBridge][] = [], bridges: [string, Hello | null][] = [], asks: [string, string][] = [], log: string[] = [];
  /** Whose Claude Atelier gave no bridge; where one was started with it by hand; and for whom that was looked for. */
  const without = new Set<string>(), byHand = new Set<string>(), looks: string[] = [];
  const server = new BridgeServer({
    sock, sign: o.sign ?? signOf(home, sock),
    sessionOf: (id) => sessions.get(id),
    secretOf: (id) => (without.has(id) ? null : secrets.get(id)),
    find: async (id) => {
      looks.push(id);
      await new Promise((r) => setTimeout(r, 20));
      if (!byHand.has(id)) return false;
      without.delete(id); secrets.delete(id);
      return true;
    },
    keep: (id, h) => { secrets.set(id, h); },
    bridge: (id, h) => { bridges.push([id, h]); },
    said: (id, list) => { for (const m of list) said.push([id, m]); },
    ask: (line, id, said) => {
      const ask: [string, string] = [id, said];
      asks.push(ask);
      // It is whole with its newline, or with the end of what is said: a pipe of Windows' has no end for one side alone.
      const whole = () => setTimeout(() => line.end(`${ask[1].trimEnd().length}\n`), 30);
      line.on('data', (d: string) => { ask[1] += d; if (d.endsWith('\n')) whole(); });
      line.on('end', whole);
    },
    log: (m) => { log.push(m); }
  }, { firstMs: o.firstMs ?? 2000, sessionMs: o.sessionMs ?? 5000, againMs: o.again ?? 10_000, missedMs: o.missedMs ?? 3000 });
  cleanup.push(() => server.listen(false));
  await server.listen(true);
  const line = async () => {
    const s = connect(sock);
    cleanup.push(() => s.destroy());
    await new Promise<void>((resolve, reject) => { s.once('connect', () => resolve()); s.once('error', reject); });
    return new End(s);
  };
  return { home, sock, server, sessions, secrets, without, byHand, looks, said, bridges, asks, log, line };
}

describe('the chat’s line to Claude Code', () => {
  posixTest('is there for this user alone, only while the chat is on', async () => {
    const home = mkdtempSync(join(tmpdir(), 'b-')), sock = join(home, 'chat.sock');
    // What an Atelier that crashed left behind.
    writeFileSync(sock, 'old');
    const { server, line, bridges } = await setup({ sock });
    expect(statSync(sock).isSocket()).toBe(true);
    expect(statSync(sock).mode & 0o777).toBe(0o600);
    const { ino } = statSync(sock);
    await server.listen(true);
    expect(statSync(sock).ino).toBe(ino);
    const one = await line();
    await one.say(HELLO).welcomed();
    await server.listen(false);
    await one.closed();
    expect(existsSync(sock)).toBe(false);
    expect(bridges.map(([id, h]) => [id, h?.session ?? null])).toEqual([['t1', 's1'], ['t1', null]]);
    // Turned on and off faster than it can listen.
    await Promise.all([server.listen(true), server.listen(false), server.listen(true)]);
    await (await line()).say(HELLO).welcomed();
    for (let i = 0; i < 2; i++) {
      await Promise.all([server.listen(true), server.listen(false)]);
      expect(existsSync(sock)).toBe(false);
    }
  });

  it('and can be seen to be there: nobody calls when nobody is', async () => {
    const { home, sock, server } = await setup(), sign = signOf(home, sock);
    expect(existsSync(sign)).toBe(true);
    await server.listen(false);
    expect(existsSync(sign)).toBe(false);
    await Promise.all([server.listen(true), server.listen(false), server.listen(true)]);
    expect(existsSync(sign)).toBe(true);
  });

  posixTest('tries again when it can’t listen, and says why once', async () => {
    const home = mkdtempSync(join(tmpdir(), 'b-')), sock = join(home, 'no', 'chat.sock');
    writeFileSync(join(home, 'no'), '');
    const { server, log } = await setup({ sock, again: 20 });
    await vi.waitFor(() => expect(log).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^the bridge's socket: /);
    rmSync(join(home, 'no'));
    await vi.waitFor(() => expect(statSync(sock).isSocket()).toBe(true));
    await server.listen(false);
    // Not after the chat is off.
    writeFileSync(join(home, 'no2'), '');
    const other = await setup({ sock: join(home, 'no2', 'chat.sock'), again: 20 });
    await other.server.listen(false);
    rmSync(join(home, 'no2'));
    await new Promise((r) => setTimeout(r, 60));
    expect(existsSync(join(home, 'no2'))).toBe(false);
  });

  winTest('is there only while the chat is on; with another there it waits for its turn, and says why once', async () => {
    const pipe = chatSock(mkdtempSync(join(tmpdir(), 'b-'))), before = createServer();
    await new Promise<void>((up) => { before.listen(pipe, up); });
    const { server, line, log } = await setup({ sock: pipe, again: 20 });
    await new Promise((r) => setTimeout(r, 100));
    expect(log).toEqual([expect.stringMatching(/^the bridge's socket: /)]);
    await new Promise((r) => before.close(r));
    await vi.waitFor(async () => { await (await line()).say(HELLO).welcomed(); });
    await server.listen(false);
    await expect(line()).rejects.toThrow('ENOENT');
    // Turned on and off faster than it can listen.
    await Promise.all([server.listen(true), server.listen(false), server.listen(true)]);
    await (await line()).say(HELLO).welcomed();
  });

  it('is let in once it says who it is, and is heard from then on', async () => {
    const { line, said, bridges } = await setup(), one = await line();
    const welcome = await one.say(HELLO).welcomed();
    expect(welcome).toEqual({ t: 'welcome', secret: expect.stringMatching(/^[\w-]{40,}$/) });
    expect(bridges).toEqual([['t1', HELLO]]);
    one.say(NOW, { t: 'text', i: 0, s: 'Hé' });
    await vi.waitFor(() => expect(said).toEqual([['t1', NOW], ['t1', { t: 'text', i: 0, s: 'Hé' }]]));
    one.s.end();
    await one.closed();
    await vi.waitFor(() => expect(bridges.at(-1)).toEqual(['t1', null]));
  });

  it('closes on whoever doesn’t say it: at once when it is something else, and when nothing comes', async () => {
    const { line, bridges, asks, said, sessions, server } = await setup({ firstMs: 150 }), patient = await setup({ firstMs: 60_000 });
    for (const first of ['GET / HTTP/1.1', '{}', '[1]', { ...HELLO, v: 2 }, { ...HELLO, terminal: '' }, { ...HELLO, session: undefined }, { t: 'text', i: 0, s: 'x' }, { ...HELLO, version: 'x'.repeat(70_000) }]) await (await line()).say(first).closed();
    const mute = await line();
    mute.s.write(JSON.stringify(HELLO).slice(0, 20));
    await mute.closed();
    // Never a line at all.
    const long = await patient.line();
    long.s.write('x'.repeat(70_000));
    await long.closed();
    // Something more before it is welcomed, in one piece with who it is or in another.
    await (await line()).say(HELLO, NOW).closed();
    const half = await line();
    half.s.write(`${JSON.stringify(HELLO)}\n{`);
    await half.closed();
    sessions.set('t1', null);
    const early = await line();
    early.say(HELLO);
    await new Promise((r) => setTimeout(r, 30));
    await early.say(NOW).closed();
    sessions.set('t1', 's1');
    server.sessions();
    expect([bridges, asks, said, patient.bridges]).toEqual([[], [], [], []]);
  });

  it('waits a little for the hooks to tell the same session', async () => {
    const { line, sessions, server, bridges } = await setup({ sessionMs: 200 });
    sessions.set('t1', null);
    const early = await line();
    early.say(HELLO);
    await new Promise((r) => setTimeout(r, 50));
    expect([early.told, early.over]).toEqual([[], false]);
    sessions.set('t1', 's0');
    server.sessions();
    expect(early.told).toEqual([]);
    sessions.set('t1', 's1');
    server.sessions();
    await early.welcomed();
    expect(bridges).toHaveLength(1);

    const never = await line();
    await never.say({ ...HELLO, terminal: 't2', session: 'other' }).closed();
    const nowhere = await line();
    await nowhere.say({ ...HELLO, terminal: 'gone' }).closed();
    expect([never.told, nowhere.told, bridges.length]).toEqual([[], [], 1]);
  });

  it('is one for each terminal: the first stays', async () => {
    const { line, said, sessions, secrets, server } = await setup({ sessionMs: 200 });
    const first = await line(), second = await line(), other = await line();
    await first.say(HELLO).welcomed();
    await second.say(HELLO).closed();
    await other.say({ ...HELLO, terminal: 't2', session: 's2' }).welcomed();
    first.say(NOW);
    await vi.waitFor(() => expect(said).toEqual([['t1', NOW]]));
    expect(second.told).toEqual([]);
    // Two that wait together, at another Claude's start: one gets in.
    await server.listen(false);
    await server.listen(true);
    secrets.clear();
    sessions.set('t1', null);
    const a = await line(), b = await line();
    a.say(HELLO); b.say(HELLO);
    await new Promise((r) => setTimeout(r, 50));
    sessions.set('t1', 's1');
    server.sessions();
    await vi.waitFor(() => expect([a.over, b.over].filter(Boolean)).toHaveLength(1));
    expect(a.told.length + b.told.length).toBe(1);
  });

  it('comes back only with what it was given, of which a hash is kept', async () => {
    const { line, secrets, said, bridges } = await setup();
    const one = await line(), secret = (await one.say(HELLO).welcomed()).secret!;
    // Not before it has shown it was welcomed: a line cut in between would be out for good.
    expect(secrets.size).toBe(0);
    one.say(NOW);
    await vi.waitFor(() => expect([...secrets]).toEqual([['t1', hash(secret)]]));
    one.s.destroy();
    await vi.waitFor(() => expect(bridges.at(-1)).toEqual(['t1', null]));
    await (await line()).say(HELLO).closed();
    await (await line()).say({ ...HELLO, secret: 'other' }).closed();
    const back = await line();
    expect(await back.say({ ...HELLO, secret }).welcomed()).toEqual({ t: 'welcome' });
    back.say(NOW);
    await vi.waitFor(() => expect(said).toHaveLength(2));
    expect([...secrets]).toEqual([['t1', hash(secret)]]);
    back.s.destroy();
    await vi.waitFor(() => expect(bridges.at(-1)).toEqual(['t1', null]));
    // Another Claude started there: nothing to show yet, and a new one to keep.
    secrets.clear();
    const another = await line(), given = (await another.say({ ...HELLO, secret }).welcomed()).secret!;
    expect(given).not.toBe(secret);
    another.say(NOW);
    await vi.waitFor(() => expect([...secrets]).toEqual([['t1', hash(given)]]));
  });

  it('keeps out whoever says to be there for a Claude that was given none', async () => {
    const { line, without, looks, said, bridges, log, server } = await setup();
    without.add('t1');
    const all = [await line(), await line()];
    for (const one of all) one.say(HELLO);
    server.sessions();
    for (const one of all) await one.closed();
    await (await line()).say({ ...HELLO, secret: 'x' }).closed();
    expect([all.map((one) => one.told), said, bridges]).toEqual([[[], []], [], []]);
    expect(log).toEqual(['the bridge of terminal t1: kept out, its Claude was started without one']);
    // What runs there is looked at once in a while, however many come.
    expect(looks).toEqual(['t1']);
  });

  it('but not the one of a Claude that was started with it by hand: it is known from then on', async () => {
    const { line, without, byHand, looks, secrets, sessions, server, bridges } = await setup();
    without.add('t1'); byHand.add('t1'); sessions.set('t1', null);
    const one = await line();
    one.say(HELLO);
    await new Promise((r) => setTimeout(r, 50));
    // Its hooks first.
    expect([one.told, one.over, looks]).toEqual([[], false, []]);
    sessions.set('t1', 's1'); server.sessions(); server.sessions();
    const secret = (await one.welcomed()).secret!;
    one.say(NOW);
    await vi.waitFor(() => expect([...secrets]).toEqual([['t1', hash(secret)]]));
    one.s.destroy();
    await vi.waitFor(() => expect(bridges.at(-1)).toEqual(['t1', null]));
    await (await line()).say(HELLO).closed();
    expect(await (await line()).say({ ...HELLO, secret }).welcomed()).toEqual({ t: 'welcome' });
    expect(looks).toEqual(['t1']);
  });

  it('is another Claude’s when the session is another and the one before had gone, if that one was started with it too', async () => {
    const { line, secrets, sessions, server, bridges, byHand } = await setup();
    const one = await line(), secret = (await one.say(HELLO).welcomed()).secret!;
    one.say(NOW);
    await vi.waitFor(() => expect(secrets.size).toBe(1));
    // Another conversation of the same Claude: whoever else comes stays out, with its line there and with it gone.
    sessions.set('t1', null); server.sessions();
    sessions.set('t1', 's9'); server.sessions();
    await (await line()).say({ ...HELLO, session: 's9' }).closed();
    // It ends, and its hooks say so before or after its line does.
    sessions.set('t1', null); server.sessions();
    one.s.destroy();
    await vi.waitFor(() => expect(bridges.at(-1)).toEqual(['t1', null]));
    sessions.set('t1', 's9'); server.sessions();
    await (await line()).say({ ...HELLO, session: 's9' }).closed();
    sessions.set('t1', 's10'); server.sessions();
    await (await line()).say({ ...HELLO, session: 's10', secret: 'x' }).closed();
    byHand.add('t1');
    const other = await line(), given = (await other.say({ ...HELLO, session: 's10' }).welcomed()).secret!;
    expect(given).toMatch(/^[\w-]{40,}$/);
    expect(given).not.toBe(secret);
    other.say(NOW);
    await vi.waitFor(() => expect([...secrets]).toEqual([['t1', hash(given)]]));
  });

  it('and so it is when that one was there for so short a time that nothing told of it; with none of its own nobody gets in', async () => {
    const { line, secrets, sessions, bridges, byHand } = await setup(), one = await line();
    await one.say(HELLO).welcomed();
    one.say(NOW);
    await vi.waitFor(() => expect(secrets.size).toBe(1));
    one.s.destroy();
    await vi.waitFor(() => expect(bridges.at(-1)).toEqual(['t1', null]));
    sessions.set('t1', 's7');
    byHand.add('t1');
    const two = await line();
    expect((await two.say({ ...HELLO, session: 's7' }).welcomed()).secret).toBeDefined();
    two.say(NOW);
    await vi.waitFor(() => expect(secrets.size).toBe(1));
    two.s.destroy();
    await vi.waitFor(() => expect(bridges.at(-1)).toEqual(['t1', null]));
    sessions.set('t1', 's8');
    byHand.clear();
    await (await line()).say({ ...HELLO, session: 's8' }).closed();
    expect(secrets.size).toBe(1);
  });

  it('is closed when it says too much', async () => {
    const { line } = await setup();
    const long = await line();
    await long.say(HELLO).welcomed();
    long.say({ t: 'text', i: 0, s: 'x'.repeat(1_000_100) });
    await long.closed();
    const unfinished = await line();
    await unfinished.say({ ...HELLO, terminal: 't2', session: 's2' }).welcomed();
    unfinished.s.write('x'.repeat(1_100_000));
    await unfinished.closed();
  });

  it('is closed when it says it too fast', async () => {
    const { line, said, sessions } = await setup();
    const fast = await line();
    await fast.say(HELLO).welcomed();
    for (let i = 0; i < 50; i++) fast.say({ t: 'text', i, s: 'x'.repeat(100_000) });
    await fast.closed();
    expect(said.length).toBeLessThan(50);
    // However little it says each time.
    said.length = 0;
    const often = await line();
    await often.say({ ...HELLO, terminal: 't2', session: 's2' }).welcomed();
    for (let i = 0; i < 30; i++) often.say(...Array.from({ length: 1000 }, () => ({ t: 'state', status: 'busy' })));
    await often.closed();
    expect(said.length).toBeLessThan(15_000);
    // One second doesn't count for the next.
    said.length = 0;
    sessions.set('t3', 's3');
    const steady = await line();
    await steady.say({ ...HELLO, terminal: 't3', session: 's3' }).welcomed();
    for (const all of [6000, 12_000]) {
      steady.say(...Array.from({ length: 6000 }, () => ({ t: 'state', status: 'busy' })));
      await vi.waitFor(() => expect(said).toHaveLength(all), { timeout: 5000 });
      await new Promise((r) => setTimeout(r, 1100));
    }
    expect(steady.over).toBe(false);
  });

  it('takes away what says that it listens when it stops', async () => {
    const sign = join(mkdtempSync(join(tmpdir(), 'b-')), 'listening'), { server } = await setup({ sign });
    writeFileSync(sign, '');
    await server.listen(false);
    expect(existsSync(sign)).toBe(false);
  });

  it('skips what it doesn’t know, or can’t be right, and hears the rest in order', async () => {
    const { line, said, log } = await setup(), one = await line();
    await one.say(HELLO).welcomed();
    const good: FromBridge[] = [
      { t: 'now', status: 'busy', for: 'x', mode: 'plan', turn: { id: 'a', line: 'p' }, step: { n: 3, blocks: [{ i: 0, kind: 'text', s: 'a', row: 'r' }, { i: 1, kind: 'tool', tool: 'Read', id: 'c', s: '{' }] }, retry: 1 },
      { t: 'state', status: 'waiting', for: 'permission prompt' }, { t: 'mode', mode: 'acceptEdits' }, { t: 'turn', id: 'a', line: null }, { t: 'step', n: 1 },
      { t: 'block', i: 2, kind: 'tool', tool: 'Edit', id: 'c' }, { t: 'text', i: 2, s: '' }, { t: 'row', n: 1, i: 2, id: 'u' }, { t: 'retry', n: 2 }, { t: 'end', how: 'answer', ms: 12 },
      { t: 'did', n: 1, ok: true }, { t: 'did', n: 2, ok: false, why: 'changed', text: 'a draft\nof two lines' }, { t: 'did', n: 3, ok: true, commands: [{ name: 'tools:tidy', about: '', from: 'plugin' }] },
      { t: 'box', by: 'history' }, { t: 'heard' }, { t: 'heard', waits: true }, { t: 'stray', text: '' }
    ];
    const bad = ['', 'nope', '7', 'null', '{"t":"what"}', '{"t":"text","i":-1,"s":"a"}', '{"t":"text","i":0,"s":7}', '{"t":"state","status":"dancing"}', { t: 'mode', mode: 'x'.repeat(500) }, { t: 'block', i: 0, kind: 'song' }, HELLO];
    // All mixed, and cut anywhere.
    const all = good.flatMap((m, i) => [bad[i % bad.length]!, m]).concat(bad).map((m) => (typeof m === 'string' ? m : JSON.stringify(m)) + '\n').join('');
    for (let i = 0; i < all.length; i += 37) { one.s.write(all.slice(i, i + 37)); if (i % 370 === 0) await new Promise((r) => setTimeout(r, 1)); }
    await vi.waitFor(() => expect(said.map(([, m]) => m)).toEqual(good));
    // What a later one adds is left out.
    one.say({ t: 'step', n: 9, later: true });
    await vi.waitFor(() => expect(said.at(-1)).toEqual(['t1', { t: 'step', n: 9 }]));
    // A command that can't be right doesn't take the others with it.
    const tidy = { name: 'tidy', about: '', from: 'project' };
    one.say({ t: 'did', n: 4, ok: true, commands: [{ ...tidy, name: '' }, tidy, { ...tidy, name: 'x'.repeat(300) }, { name: 'bare' }, null] });
    await vi.waitFor(() => expect(said.at(-1)).toEqual(['t1', { t: 'did', n: 4, ok: true, commands: [tidy] }]));
    expect(log).toEqual([]);
  });

  it('hands over a request of Claude Code’s, on a line of its own, with all it said', async () => {
    const { line, asks, bridges } = await setup({ firstMs: 100 }), all = '{"hook_event_name":"PermissionRequest",\n"tool_name":"Bash"}\n and more';
    // However it comes: with its first line, in pieces, after it; however it ends.
    const ends = [...(isPosix ? [''] : []), '\n'], ways = ends.flatMap((end) => [0, 5, 45, all.length].map((at) => ({ end, at })));
    for (const { end, at } of ways) {
      const one = await line();
      one.s.write(`${JSON.stringify({ ask: 1, terminal: 't1' })}\n${all.slice(0, at)}`);
      // For as long as it takes.
      await new Promise((r) => setTimeout(r, 150));
      if (end) one.s.write(all.slice(at) + end); else one.s.end(all.slice(at));
      expect(await one.welcomed()).toBe(all.length);
      await one.closed();
    }
    await (await line()).say({ ask: 1 }).closed();
    await (await line()).say({ ask: 1, terminal: 'gone' }).closed();
    expect([asks, bridges]).toEqual([ways.map(({ end }) => ['t1', all + end]), []]);
  });

  it('ends with its terminal', async () => {
    const { line, sessions, server } = await setup(), one = await line();
    await one.say(HELLO).welcomed();
    // Another conversation there (/clear), or none for a moment: the line is the same Claude's.
    sessions.set('t1', null); server.sessions();
    sessions.set('t1', 's9'); server.sessions();
    one.say(NOW);
    await new Promise((r) => setTimeout(r, 50));
    expect(one.over).toBe(false);
    sessions.delete('t1');
    server.sessions();
    await one.closed();
  });

  it('keeps going when what is told of it fails, and leaves no word of a conversation in the log', async () => {
    const { server, line, log, said } = await setup(), one = await line();
    await one.say(HELLO).welcomed();
    vi.spyOn(server['d'], 'said').mockImplementationOnce(() => { throw new Error('no window'); });
    one.say({ t: 'text', i: 0, s: 'my secret plan' });
    await vi.waitFor(() => expect(log).toEqual(['the bridge of terminal t1: no window']));
    one.say({ t: 'step', n: 1 });
    await vi.waitFor(() => expect(said).toEqual([['t1', { t: 'step', n: 1 }]]));
    expect(log.join()).not.toContain('secret');
  });

  it('says in the log that a line went while its session goes on, and when it is back; nothing of one that ends with it, or is back at once', async () => {
    const { line, log, sessions, secrets, bridges, server } = await setup({ missedMs: 150 });
    const comes = async (hello: object) => { const l = await line(); await l.say(hello).welcomed(); l.say(NOW); return l; };
    const goes = async (l: End) => { const n = bridges.length; l.s.destroy(); await vi.waitFor(() => expect(bridges).toHaveLength(n + 1)); };
    const one = await line(), secret = (await one.say(HELLO).welcomed()).secret!;
    one.say(NOW);
    await vi.waitFor(() => expect(secrets.size).toBe(1));
    await goes(one);
    const two = await comes({ ...HELLO, secret });
    await new Promise((r) => setTimeout(r, 250));
    expect(log).toEqual([]);
    await goes(two);
    await vi.waitFor(() => expect(log).toEqual([expect.stringMatching(/^the bridge of terminal t1: gone after \d+ s, and its session goes on$/)]));
    const three = await comes({ ...HELLO, secret });
    await vi.waitFor(() => expect(log.slice(1)).toEqual([expect.stringMatching(/^the bridge of terminal t1: back after \d+ s$/)]));
    // Its Claude ends, and says so a moment later; then the chat is turned off with the other one's there.
    await comes({ ...HELLO, terminal: 't2', session: 's2' });
    await goes(three);
    sessions.set('t1', null);
    server.sessions();
    await server.listen(false);
    await new Promise((r) => setTimeout(r, 250));
    expect(log).toHaveLength(2);
  });

  it('and why one was cut or kept out, once, with no word of what it said', async () => {
    const { server, line, log, secrets, sessions, bridges } = await setup({ sessionMs: 60 });
    const one = await line(), secret = (await one.say(HELLO).welcomed()).secret!;
    one.say(NOW);
    await vi.waitFor(() => expect(secrets.size).toBe(1));
    await (await line()).say({ ...HELLO, secret }).closed();
    expect(log).toEqual(['the bridge of terminal t1: another one kept out, one is there']);
    one.say({ t: 'text', i: 0, s: 'my secret plan '.repeat(80_000) });
    await one.closed();
    await vi.waitFor(() => expect(bridges.at(-1)).toEqual(['t1', null]));
    expect(log.slice(1)).toEqual(['the bridge of terminal t1: cut, it said too much at once']);
    for (let i = 0; i < 3; i++) await (await line()).say({ ...HELLO, secret: 'other' }).closed();
    expect(log.slice(2)).toEqual(['the bridge of terminal t1: kept out, it doesn’t have what it was given']);
    await (await line()).say({ ...HELLO, terminal: 't2', session: 'nobody’s' }).closed();
    expect(log.slice(3)).toEqual(['the bridge of terminal t2: kept out, its hooks tell another session']);
    // Whoever says to be of a terminal that isn't there is of no interest to anybody.
    await (await line()).say({ ...HELLO, terminal: 'nowhere' }).closed();
    expect(log).toHaveLength(4);
    // What was said of a terminal goes with it.
    sessions.delete('t2');
    server.sessions();
    sessions.set('t2', 's2');
    await (await line()).say({ ...HELLO, terminal: 't2', session: 'nobody’s' }).closed();
    expect(log.slice(4)).toEqual(['the bridge of terminal t2: kept out, its hooks tell another session']);
  });

  it('is told things by its terminal, while it is there', async () => {
    const { server, line } = await setup(), one = await line();
    expect(server.say('t1', { t: 'welcome' })).toBe(false);
    await one.say(HELLO).welcomed();
    expect(server.say('t1', { t: 'welcome' })).toBe(true);
    await vi.waitFor(() => expect(one.told).toHaveLength(2));
  });
});
