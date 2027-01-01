import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromBridge } from '@shared/chat/bridge';
import source from './register.js?raw';

/** Claude Code as the module sees it: what it may call, and the events it hears. */
type Hook = ($: unknown, e: unknown, next: unknown) => unknown;
/** A child it started: the line to Atelier. */
interface Line { argv: string[]; sent: string[]; waiting: object[]; reader: ((piece: object) => void) | null; over: boolean; closes: number; late: number }

let copies = 0;
async function claude(o: { terminal?: string; mode?: string; there?: boolean; kept?: string | null; code?: string } = {}) {
  const host = {
    terminal: 'terminal' in o ? o.terminal : 't1', mode: (o.mode ?? 'default') as string | null, opens: true, session: 's1', slow: false, sends: true, asked: null as Promise<void> | null,
    /** Whether there is somebody to call (null: it can't tell), and when that was looked at. */
    there: o.there ?? true as boolean | null, looks: [] as [string, number][],
    /** What the module keeps outside of itself (null: it can't), and all it was asked to keep. */
    kept: o.kept as string | null | undefined, sets: [] as unknown[],
    /** Whether it can be told to do something later. */
    clock: true
  };
  const hooks = new Map<string, [unknown, Hook]>(), lines: Line[] = [], held: (() => void)[] = [], other: string[] = [];
  /** Claude's prompt box, what may be open over it, the turn that runs, the session's commands. */
  const box = { text: '', cursor: 0, over: null as string | null, commands: [] as object[], slow: null as Promise<void> | null };
  const line = (token: number) => { const l = lines[token]; if (!l || l.over) throw new Error('the token is over'); return l; };
  const give = (l: Line, piece: object) => { const r = l.reader; l.reader = null; if (r) r(piece); else l.waiting.push(piece); };
  const $ = {
    env: { get: async (name: string) => (name === 'ATELIER_TERMINAL_ID' ? host.terminal : name === 'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE' ? o.code : undefined) },
    session: { id: async () => host.session, version: async () => ({ version: '2.1.358' }) },
    state: {
      get: async ({ plugin, key }: { plugin: string; key: string }) => {
        const value = plugin === 'engine' && key === 'mode' ? host.mode : plugin === 'atelier-chat' && key === 'secret' ? host.kept : undefined;
        if (plugin === 'engine') await host.asked;
        if (value === null) throw new Error('it cannot tell');
        return { value, version: 1 };
      },
      set: async (ref: { plugin: string; key: string }, value: string) => {
        expect(ref).toEqual({ plugin: 'atelier-chat', key: 'secret' });
        host.sets.push(value);
        if (host.kept === null) throw new Error('it cannot keep it');
        host.kept = value;
        return { isSet: true, version: 1 };
      }
    },
    fs: { exists: async (path: string) => { host.looks.push([path, Date.now()]); if (host.there === null) throw new Error('it cannot look'); return host.there; } },
    clock: { sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), after: (ms: number, fn: () => void) => { if (host.clock) setTimeout(fn, ms); else throw new Error('no clock'); } },
    prompt: {
      read: async () => { await box.slow; return { text: box.over ? '' : box.text, cursor: box.cursor }; },
      fill: async ({ text, mode = 'replace' }: { text: string; mode?: string }) => {
        if (typeof text !== 'string') throw new Error('no text');
        if (box.over) return { isFilled: false, refusal: box.over, text: '', cursor: 0 };
        box.text = mode === 'append' ? box.text + text : mode === 'insert' ? box.text.slice(0, box.cursor) + text + box.text.slice(box.cursor) : text;
        if (mode !== 'insert') box.cursor = box.text.length;
        return { isFilled: true, text: box.text, cursor: box.cursor };
      }
    },
    command: { list: async () => box.commands },
    process: {
      open: async ({ argv }: { argv: string[] }) => {
        if (!host.opens) throw new Error('it cannot start');
        lines.push({ argv, sent: [], waiting: [], reader: null, over: false, closes: 0, late: 0 });
        return { token: lines.length - 1 };
      },
      send: async ({ token, text }: { token: number; text: string }) => {
        if (lines[token]?.over) lines[token].late++;
        const l = line(token);
        if (host.slow) await new Promise<void>((r) => { held.push(r); });
        if (!host.sends) throw new Error('it cannot send');
        l.sent.push(text);
      },
      read: ({ token }: { token: number }) => { const l = line(token), piece = l.waiting.shift(); return piece ? Promise.resolve(piece) : new Promise((r) => { l.reader = r; }); },
      close: async ({ token }: { token: number }) => { if (lines[token]) lines[token].closes++; const l = line(token); give(l, { exit: {} }); l.over = true; }
    }
  };
  // Whatever else it asks for it doesn't get, and it is known.
  const guarded: unknown = new Proxy($, { get: (t, k) => { if (!(k in t)) other.push(String(k)); return t[k as keyof typeof t]; } });
  const { register } = await import(`data:text/javascript,${encodeURIComponent(`${source.replace(/^const LINE = .*$/m, "const LINE = ['/usr/bin/nc', '-U', '/h/chat.sock'];").replace(/^const SIGN = .*$/m, "const SIGN = '/h/listening';")}\n// ${++copies}`)}`) as { register: (on: unknown) => void };
  register((name: string, a: unknown, b?: Hook) => { hooks.set(name, b ? [a, b] : [null, a as Hook]); });
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const events = {
    /** An event, and what is beneath the module's hook for it; gives what comes out on top. */
    fire: async (name: string, e: object, beneath: unknown = { ok: name }) => {
      const hook = hooks.get(name), { door } = (hook?.[0] ?? {}) as { door?: string[] };
      if (!hook || (door && 'door' in e && !door.includes(e.door as string))) return beneath;
      const next = vi.fn(async (_e: unknown) => beneath), given = Object.freeze({ ...e });
      const out = await hook[1](guarded, given, next);
      expect(next.mock.calls).toEqual([[given]]);
      expect(next.mock.calls[0]![0]).toBe(given);
      await settle();
      return out;
    },
    /** A step of Claude's; its pieces come one at a time. */
    step: (e: object) => {
      const pieces: (object | null)[] = [], result = { answer: 'x' };
      let wake = () => {};
      const beneath = (async function* () {
        for (;;) {
          while (pieces.length === 0) await new Promise<void>((r) => { wake = r; });
          const p = pieces.shift();
          if (!p) return result;
          if (p instanceof Error) throw p;
          yield p;
        }
      })();
      let done: (r: unknown) => void = () => {}, broke: (e: unknown) => void = () => {};
      const whole = new Promise((r, j) => { done = r; broke = j; });
      whole.catch(() => {});
      const stream = Object.assign({ next: async () => { try { const r = await beneath.next(); if (r.done) done(r.value); return r; } catch (x) { broke(x); throw x; } }, return: (v: never) => beneath.return(v), throw: (x: unknown) => beneath.throw(x), [Symbol.asyncIterator]() { return this; } }, { result: whole });
      const hook = hooks.get('turn.step'), out: object[] = [];
      const top = (hook ? hook[1](guarded, Object.freeze({ index: 0, ...e }), () => stream) : stream) as AsyncGenerator<object, unknown>;
      const ended = (async () => { for (;;) { const r = await top.next(); if (r.done) return r.value; out.push(r.value); } })();
      return { piece: async (...ps: object[]) => { pieces.push(...ps.map((p) => (p instanceof Error ? p : Object.freeze(p)))); wake(); await settle(); }, out, end: async () => { pieces.push(null); wake(); return ended; }, fail: async (x: Error) => { pieces.push(x); wake(); return ended; }, result };
    }
  };
  /** An event a hook may answer in place of what is beneath it: what comes out, and how often it got there. */
  const judge = async (name: string, e: object, beneath: unknown = { ok: name }) => {
    const next = vi.fn(async (_e: unknown) => beneath), given = Object.freeze({ ...e });
    let out: unknown;
    const done = (async () => { out = await hooks.get(name)![1](guarded, given, next); })();
    await settle();
    return { out: () => out, went: () => next.mock.calls.length, done, given: () => next.mock.calls[0]?.[0] === given };
  };
  /** What Atelier says on the last line. */
  const tell = async (m: object | string) => { give(lines.at(-1)!, { stream: 'stdout', text: typeof m === 'string' ? m : `${JSON.stringify(m)}\n` }); await settle(); };
  /** The line is cut. */
  const cut = async () => { const l = lines.at(-1)!; give(l, { exit: { code: 1, signal: null } }); l.over = true; await settle(); };
  /** All that was said on a line since it was last asked. */
  const said = (n = lines.length - 1) => { const l = lines[n]; const all = (l?.sent.splice(0) ?? []).join(''); expect(all === '' || all.endsWith('\n')).toBe(true); return all.split('\n').filter(Boolean).map((x) => JSON.parse(x) as FromBridge); };
  return {
    host, hooks, lines, other, box, settle, tell, cut, said, judge, ...events,
    /** Something Atelier asks, and all that is said because of it. */
    ask: async (m: object) => { await tell(m); return said(); },
    /** It is cut, and comes back: how things stand then. */
    back: async () => { await cut(); await vi.advanceTimersByTimeAsync(100); await tell({ t: 'welcome' }); return said().at(-1); },
    give, flow: async () => { host.slow = false; for (const h of held.splice(0)) h(); await settle(); }
  };
}
type Claude = Awaited<ReturnType<typeof claude>>;
const start = async (o?: Parameters<typeof claude>[0]) => { const c = await claude(o); await c.fire('session.start', { cwd: '/w', surface: 'tui', isInteractive: true }); return c; };
const welcomed = async (o?: Parameters<typeof claude>[0]) => { const c = await start(o); await c.tell({ t: 'welcome', secret: 'k' }); c.said(); return c; };
const row = (door: string, uuid: string, message: object = { type: 'user', content: [] }, o: object = {}) => ({ door, uuid, origin: { kind: 'composer' }, message, ...o });
const answer = (uuid: string, block: object, o: object = {}) => row('response', uuid, { type: 'assistant', content: [block] }, { origin: { kind: 'model', model: 'm' }, ...o });
const begin = async (c: Claude, turnId = 'a', uuid = `p-${turnId}`) => { await c.fire('session.append', row('prompt', uuid)); await c.fire('turn.start', { turnId, text: 'Do it' }); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('the bridge says who it is', () => {
  it('on a line to Atelier’s socket, and nothing else until it is welcomed', async () => {
    const c = await start();
    expect(c.lines.map((l) => l.argv)).toEqual([['/usr/bin/nc', '-U', '/h/chat.sock']]);
    expect(c.said()).toEqual([{ t: 'hello', v: 1, terminal: 't1', session: 's1', version: '2.1.358', can: ['write'] }]);
    await begin(c);
    const step = c.step({ turnId: 'a' });
    await step.piece({ kind: 'text', index: 0, text: 'Hi' });
    expect(c.said()).toEqual([]);
    await c.tell({ t: 'welcome', secret: 'k' });
    expect(c.said()).toEqual([{ t: 'now', status: 'idle', mode: 'default', turn: { id: 'a', line: 'p-a' }, step: { n: 1, blocks: [{ i: 0, kind: 'text', s: 'Hi' }] } }]);
  });
});

it('says when what Claude calls may come from code it writes, as its environment has it', async () => {
  for (const [code, says] of [['1', { code: true }], ['true', { code: true }], ['0', {}], ['false', {}], ['', {}]] as const) {
    expect((await start({ code })).said()).toEqual([{ t: 'hello', v: 1, terminal: 't1', session: 's1', version: '2.1.358', can: ['write'], ...says }]);
  }
});

describe('what it tells', () => {
  const now = (o: object = {}) => ({ t: 'now', status: 'idle', mode: 'default', turn: null, step: null, ...o });

  it('Claude’s answer as it is written: of thinking only that there is some', async () => {
    const c = await welcomed();
    await c.fire('session.state', { status: 'busy' });
    await begin(c);
    const step = c.step({ turnId: 'a' });
    await step.piece({ kind: 'engine', ref: 1 }, { kind: 'thinking', index: 0, text: 'hmm' });
    await step.piece({ kind: 'thinking', index: 0, text: ' yes' });
    await step.piece({ kind: 'text', index: 1, text: 'I’ll ' });
    await step.piece({ kind: 'text', index: 1, text: 'look.' });
    await step.piece({ kind: 'tool', index: 2, id: 'c1', name: 'Read' });
    await step.piece({ kind: 'input', index: 2, json: '{"file_path":' });
    await step.piece({ kind: 'input', index: 2, json: '"a.ts"}' }, { kind: 'stop', stopReason: 'tool_use', usage: null });
    expect(c.said()).toEqual([
      { t: 'state', status: 'busy' }, { t: 'turn', id: 'a', line: 'p-a' }, { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'thinking' }, { t: 'block', i: 1, kind: 'text' },
      { t: 'text', i: 1, s: 'I’ll ' }, { t: 'text', i: 1, s: 'look.' }, { t: 'block', i: 2, kind: 'tool', tool: 'Read', id: 'c1' }, { t: 'text', i: 2, s: '{"file_path":' }, { t: 'text', i: 2, s: '"a.ts"}' }
    ]);
    await step.end();
    const next = c.step({ turnId: 'a', index: 1 });
    await next.piece({ kind: 'text', index: 0, text: 'Done.' });
    await next.end();
    await c.fire('turn.complete', { turnId: 'a', reason: 'answer', durationMs: 1200 });
    expect(c.said()).toEqual([{ t: 'step', n: 2 }, { t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: 'Done.' }, { t: 'end', how: 'answer', ms: 1200 }]);
    // Then there is nothing of it to tell to who comes.
    await c.fire('session.state', { status: 'idle' });
    expect(await c.back()).toEqual(now());
  });

  it('which line of the transcript each block has become', async () => {
    const c = await welcomed();
    await begin(c);
    const step = c.step({ turnId: 'a' });
    await step.piece({ kind: 'thinking', index: 0, text: 'x' });
    await c.fire('session.append', answer('r0', { type: 'thinking', thinking: '', signature: 's' }));
    await step.piece({ kind: 'text', index: 1, text: 'One' });
    await step.piece({ kind: 'text', index: 2, text: 'Two' });
    await step.piece({ kind: 'tool', index: 3, id: 'c1', name: 'Read' }, { kind: 'tool', index: 4, id: 'c2', name: 'Read' });
    c.said();
    for (const [uuid, block] of [['r1', { type: 'text', text: 'One' }], ['r2', { type: 'text', text: 'Two' }], ['r4', { type: 'tool_use', id: 'c2', name: 'Read', input: {} }], ['r3', { type: 'tool_use', id: 'c1', name: 'Read', input: {} }]] as const) await c.fire('session.append', answer(uuid, block));
    // None of its own: more words than there are blocks, a call that isn't there, something else.
    for (const block of [{ type: 'text', text: 'Three' }, { type: 'tool_use', id: 'c9' }, { type: 'tool_use', id: 'c1' }, { type: 'server_tool_use', id: 'c1' }]) await c.fire('session.append', answer('no', block));
    expect(c.said()).toEqual([{ t: 'row', n: 1, i: 1, id: 'r1' }, { t: 'row', n: 1, i: 2, id: 'r2' }, { t: 'row', n: 1, i: 4, id: 'r4' }, { t: 'row', n: 1, i: 3, id: 'r3' }]);
    // To who comes back, with the blocks.
    expect(await c.back()).toMatchObject({ step: { n: 1, blocks: [{ i: 0, row: 'r0' }, { i: 1, row: 'r1' }, { i: 2, row: 'r2' }, { i: 3, row: 'r3' }, { i: 4, row: 'r4' }] } });
  });

  it('which calls have come back, whatever came of them', async () => {
    const c = await welcomed(), result = (...ids: string[]) => row('tool-result', 'r', { type: 'user', content: ids.map((id) => ({ type: 'tool_result', tool_use_id: id, content: 'ok' })) }, { origin: { kind: 'tool', tool: 'Read' } });
    // Before there is an answer, there is none to tell of.
    await c.fire('session.append', result('c1'));
    await begin(c);
    const step = c.step({ turnId: 'a' });
    await step.piece({ kind: 'text', index: 0, text: 'One' }, { kind: 'tool', index: 1, id: 'c1', name: 'Read' }, { kind: 'tool', index: 2, id: 'c2', name: 'Bash' }, { kind: 'tool', index: 3, id: 'c3', name: 'Bash' });
    c.said();
    await c.fire('session.append', result('c2'));
    await c.fire('session.append', result('c1', 'c9'));
    await c.fire('session.append', row('tool-result', 'r', { type: 'user', content: 'nothing' }));
    await c.fire('session.append', { ...result('c3'), agentId: 'g' });
    expect(c.said()).toEqual([{ t: 'done', id: 'c2' }, { t: 'done', id: 'c1' }]);
    expect(await c.back()).toMatchObject({ step: { blocks: [{ i: 0 }, { id: 'c1', done: true }, { id: 'c2', done: true }, { id: 'c3' }] } });
    await c.fire('session.append', result('c3'));
    expect(c.said()).toEqual([{ t: 'done', id: 'c3' }]);
  });

  it('two blocks on one line of the transcript', async () => {
    const c = await welcomed();
    await begin(c);
    await c.step({ turnId: 'a' }).piece({ kind: 'text', index: 0, text: 'One' }, { kind: 'tool', index: 1, id: 'c', name: 'Read' });
    c.said();
    await c.fire('session.append', row('response', 'r', { type: 'assistant', content: [{ type: 'text', text: 'One' }, { type: 'tool_use', id: 'c' }] }, { origin: { kind: 'model', model: 'm' } }));
    expect(c.said()).toEqual([{ t: 'row', n: 1, i: 0, id: 'r' }, { t: 'row', n: 1, i: 1, id: 'r:1' }]);
  });

  it('what Claude Code says in the answer’s place is no block of it', async () => {
    const c = await welcomed();
    await begin(c);
    await c.step({ turnId: 'a' }).piece({ kind: 'text', index: 0, text: 'And' });
    c.said();
    await c.fire('session.append', answer('no', { type: 'text', text: 'API Error: Connection lost mid-response.' }, { origin: { kind: 'model', model: '<synthetic>' } }));
    expect(c.said()).toEqual([]);
  });

  it('thinking nobody can read is thinking', async () => {
    const c = await welcomed();
    await begin(c);
    await c.step({ turnId: 'a' }).piece({ kind: 'thinking', index: 0, text: '' });
    c.said();
    await c.fire('session.append', answer('r0', { type: 'redacted_thinking', data: '' }));
    expect(c.said()).toEqual([{ t: 'row', n: 1, i: 0, id: 'r0' }]);
  });

  it('the prompt its answers go after in the transcript', async () => {
    const c = await welcomed(), queued = { type: 'attachment', name: 'queued_command', isMeta: true, content: [] };
    // One that went nowhere, then a command.
    for (const [door, id] of [['prompt', 'p'], ['command', 'x'], ['attachment', 'a'], ['hook-context', 'h'], ['note', 'n'], ['queue', 'q']] as const) await c.fire('session.append', row(door, id));
    await c.fire('turn.start', { turnId: 'a', text: '' });
    expect(c.said()).toEqual([{ t: 'turn', id: 'a', line: 'x' }]);
    // Said while Claude works: its answers go after that one from here on, whether it was typed here or on a phone.
    for (const [id, kind] of [['d1', 'composer'], ['d2', 'bridge'], ['d3', 'sdk']] as const) await c.fire('session.append', row('delivery', id, queued, { origin: { kind } }));
    expect(c.said()).toEqual(['d1', 'd2', 'd3'].map((id) => ({ t: 'turn', id: 'a', line: id })));
    // The end of a task, or what another session says: Claude goes on with what it was at.
    for (const kind of ['task-notification', 'peer', 'channel']) await c.fire('session.append', row('delivery', kind, queued, { origin: { kind } }));
    await c.fire('session.append', row('tool-result', 't'));
    expect(c.said()).toEqual([]);
    await c.fire('turn.complete', { turnId: 'a', reason: 'aborted', durationMs: 5 });
    await c.fire('turn.start', { turnId: 'b', text: '' });
    expect(c.said()).toEqual([{ t: 'end', how: 'aborted', ms: 5 }, { t: 'turn', id: 'b', line: null }]);
    await c.fire('turn.complete', { turnId: 'b', reason: 'answer', durationMs: 5 });
    // The next one's line comes before it begins.
    await begin(c, 'c');
    expect(c.said().slice(1)).toEqual([{ t: 'turn', id: 'c', line: 'p-c' }]);
  });

  it('the state and the mode, once it is so', async () => {
    const c = await welcomed({ mode: 'plan' });
    await c.fire('session.state', { status: 'waiting', waitingFor: 'permission prompt' });
    await c.fire('state.set', { plugin: 'engine', key: 'mode', value: 'acceptEdits', previous: 'plan' }, { isSet: true, version: 2 });
    await c.fire('state.set', { plugin: 'engine', key: 'mode', value: undefined }, { isSet: true, version: 3 });
    expect(c.said()).toEqual([{ t: 'state', status: 'waiting', for: 'permission prompt' }, { t: 'mode', mode: 'acceptEdits' }]);
    expect(c.hooks.get('state.set')![0]).toEqual({ plugin: 'engine', key: 'mode' });
    // Another write was there before it: nothing changed.
    await c.fire('state.set', { plugin: 'engine', key: 'mode', value: 'plan' }, { isSet: false, version: 3 });
    // Refused beneath: it stays as it was.
    const refuse = c.hooks.get('state.set')![1]({}, { plugin: 'engine', key: 'mode', value: 'auto' }, async () => { throw new Error('no'); });
    await expect(refuse).rejects.toThrow('no');
    expect(c.said()).toEqual([]);
    c.host.mode = 'acceptEdits';
    expect(await c.back()).toEqual(now({ status: 'waiting', for: 'permission prompt', mode: 'acceptEdits' }));
    // It changes while it is asked for.
    let answer = () => {};
    c.host.asked = new Promise((r) => { answer = r; });
    await c.back();
    await c.fire('state.set', { plugin: 'engine', key: 'mode', value: 'auto' });
    answer();
    await c.settle();
    expect(c.said()).toEqual([now({ status: 'waiting', for: 'permission prompt', mode: 'auto' })]);
    // It can't be told: the last one heard.
    c.host.mode = null;
    expect(await c.back()).toMatchObject({ mode: 'auto' });
  });

  it('an answer that begins again after the API couldn’t', async () => {
    const c = await welcomed(), error = row('notice', 'e', { type: 'system', name: 'api_error', content: [] }, { origin: { kind: 'engine' } });
    // Not in an answer: nothing to begin again.
    await c.fire('session.append', error);
    await begin(c);
    const step = c.step({ turnId: 'a' });
    await c.fire('session.append', row('notice', 'e', { type: 'system', name: 'informational', content: [] }));
    await c.fire('session.append', error);
    await step.piece({ kind: 'text', index: 0, text: 'Hel' });
    await c.fire('session.append', error);
    expect(c.said()).toEqual([
      { t: 'turn', id: 'a', line: 'p-a' }, { t: 'step', n: 1 }, { t: 'retry', n: 1 }, { t: 'step', n: 2 }, { t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: 'Hel' }, { t: 'retry', n: 2 }, { t: 'step', n: 3 }
    ]);
    expect(await c.back()).toMatchObject({ step: { n: 3, blocks: [] }, retry: 2 });
    await step.piece({ kind: 'text', index: 0, text: 'Hello' });
    await c.fire('session.append', answer('r', { type: 'text', text: 'Hello' }));
    expect(c.said()).toEqual([{ t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: 'Hello' }, { t: 'row', n: 3, i: 0, id: 'r' }]);
    expect(await c.back()).toEqual(now({ turn: { id: 'a', line: 'p-a' }, step: { n: 3, blocks: [{ i: 0, kind: 'text', s: 'Hello', row: 'r' }] } }));
    await step.end();
    const second = c.step({ turnId: 'a', index: 1 });
    await c.fire('session.append', error);
    expect(c.said()).toEqual([{ t: 'step', n: 4 }, { t: 'retry', n: 1 }, { t: 'step', n: 5 }]);
    // It came to nothing, and so did the turn: whoever comes then hears of no try.
    await second.end();
    c.step({ turnId: 'a', index: 2 });
    expect(await c.back()).not.toHaveProperty('retry');
    await c.fire('session.append', error);
    await c.fire('turn.complete', { turnId: 'a', reason: 'error', durationMs: 1 });
    expect(await c.back()).toEqual(now());
  });

  it('nothing of what agents do, nor of an answer that isn’t the turn’s', async () => {
    const c = await welcomed(), agentId = 'g';
    await begin(c);
    c.said();
    await c.fire('session.append', row('prompt', 'x', undefined, { agentId }));
    await c.fire('turn.start', { turnId: 'g1', text: 'Look', agentId });
    for (const e of [{ turnId: 'g1', agentId }, { turnId: 'a', agentId }, { turnId: 'other' }]) { const s = c.step(e); await s.piece({ kind: 'text', index: 0, text: 'x' }); await s.end(); }
    await c.fire('session.append', answer('r', { type: 'text', text: 'x' }, { agentId }));
    await c.fire('session.append', row('notice', 'e', { type: 'system', name: 'api_error', content: [] }, { agentId }));
    await c.fire('turn.complete', { turnId: 'g1', reason: 'answer', durationMs: 1, agentId });
    await c.fire('turn.complete', { turnId: 'other', reason: 'answer', durationMs: 1 });
    expect(c.said()).toEqual([]);
    const s = c.step({ turnId: 'a' });
    await s.piece({ kind: 'text', index: 0, text: 'mine' });
    expect(c.said()).toHaveLength(3);
  });
});

describe('what Atelier asks of it', () => {
  it('to say what is in Claude’s box, and whether something is open over it', async () => {
    const c = await welcomed();
    c.box.text = 'a draft';
    c.box.cursor = 3;
    expect(await c.ask({ t: 'read', n: 1 })).toEqual([{ t: 'did', n: 1, ok: true, text: 'a draft' }]);
    expect(c.box).toMatchObject({ text: 'a draft', cursor: 3 });
    c.box.over = 'dialog';
    expect(await c.ask({ t: 'read', n: 2 })).toEqual([{ t: 'did', n: 2, ok: false, why: 'dialog' }]);
  });

  it('to put a text there, in place of what there is or after it, and to say what there is then', async () => {
    const c = await welcomed();
    c.box.text = 'a draft';
    expect(await c.ask({ t: 'fill', n: 3, text: 'Do it ' })).toEqual([{ t: 'did', n: 3, ok: true, text: 'Do it ' }]);
    expect(await c.ask({ t: 'fill', n: 4, text: 'now ', add: true })).toEqual([{ t: 'did', n: 4, ok: true, text: 'Do it now ' }]);
    c.box.over = 'dialog';
    expect(await c.ask({ t: 'fill', n: 5, text: 'x' })).toEqual([{ t: 'did', n: 5, ok: false, why: 'dialog' }]);
    expect(c.box.text).toBe('Do it now ');
    // Nothing goes in for that: an Enter is a key, and it has none.
    expect(c.other).toEqual([]);
  });

  it('to say which commands there are', async () => {
    const c = await welcomed();
    c.box.commands = [{ name: 'clear', description: 'Start over', source: 'built-in', plugin: undefined }, { name: 'tools:tidy', description: 'x'.repeat(5000), source: 'plugin', plugin: 'tools' }, { name: 'bare', source: 'project' }];
    expect(await c.ask({ t: 'commands', n: 6 })).toEqual([{ t: 'did', n: 6, ok: true, commands: [{ name: 'clear', about: 'Start over', from: 'built-in' }, { name: 'tools:tidy', about: 'x'.repeat(300), from: 'plugin' }, { name: 'bare', about: '', from: 'project' }] }]);
    c.box.commands = Array.from({ length: 2100 }, (_, i) => ({ name: `c${i}`, description: '', source: 'user' }));
    const [did] = await c.ask({ t: 'commands', n: 7 });
    expect((did as { commands: object[] }).commands).toHaveLength(2000);
  });

  it('says so when it can’t, or when there is too much to say', async () => {
    const c = await welcomed();
    expect(await c.ask({ t: 'fill', n: 1 })).toEqual([{ t: 'did', n: 1, ok: false, why: 'no text' }]);
    const { commands } = c.box;
    Object.defineProperty(c.box, 'commands', { configurable: true, get: () => { throw new Error('x'.repeat(5000)); } });
    expect(await c.ask({ t: 'commands', n: 2 })).toEqual([{ t: 'did', n: 2, ok: false, why: 'x'.repeat(300) }]);
    Object.defineProperty(c.box, 'commands', { value: commands });
    c.box.text = '"'.repeat(500_000);
    expect(await c.ask({ t: 'read', n: 2 })).toEqual([{ t: 'did', n: 2, ok: false, why: 'long' }]);
    c.box.text = 'x'.repeat(400_000);
    expect(await c.ask({ t: 'read', n: 3 })).toMatchObject([{ n: 3, ok: true }]);
  });

  it('nothing it doesn’t know, nothing before the welcome, and again on a line that comes back', async () => {
    const c = await start();
    c.said();
    await c.tell({ t: 'fill', n: 1, text: 'x' });
    expect([c.box.text, c.said()]).toEqual(['', []]);
    await c.tell({ t: 'welcome' });
    c.said();
    for (const m of ['nope\n', 'null\n', '7\n', '{}\n', '{"t":"toString","n":1}\n', '{"t":"submit","n":2,"text":"x"}\n']) expect(await c.ask(m as unknown as object)).toEqual([]);
    await c.back();
    expect(await c.ask({ t: 'read', n: 4 })).toEqual([{ t: 'did', n: 4, ok: true, text: '' }]);
  });

  it('which of its changes to the box are Claude Code’s own: taken by an Enter, a prompt from before, a line taken back', async () => {
    const c = await welcomed(), change = (kind: string) => c.fire('prompt.change', { text: 'secret words', cursor: 0, origin: { kind } });
    for (const kind of ['clear', 'history', 'engine', 'plugin', 'app', 'undo']) await change(kind);
    expect(c.said()).toEqual([{ t: 'box', by: 'clear' }, { t: 'box', by: 'history' }, { t: 'box', by: 'engine' }]);
  });
});

describe('while Atelier holds the checks', () => {
  const check = (c: Claude, decision = 'allow', o: object = {}) => c.judge('tool.check', { tool: 'Bash', input: { command: 'ls' }, ...o }, { decision });

  it('each waits, an agent’s too, and goes on as it came once they are let go', async () => {
    const c = await welcomed();
    expect(await c.ask({ t: 'hold', n: 1 })).toEqual([{ t: 'did', n: 1, ok: true }]);
    const one = await check(c), two = await check(c, 'ask', { agentId: 'g' });
    await vi.advanceTimersByTimeAsync(4999);
    expect([one.went(), two.went()]).toEqual([0, 0]);
    expect(await c.ask({ t: 'free' })).toEqual([]);
    await Promise.all([one.done, two.done]);
    expect([one.out(), two.out()]).toEqual([{ decision: 'allow' }, { decision: 'ask' }]);
    expect([one.given(), two.given()]).toEqual([true, true]);
    const three = await check(c);
    expect(three.went()).toBe(1);
  });

  it('not for longer than five seconds: then what would have been allowed is asked', async () => {
    const c = await welcomed();
    await c.tell({ t: 'hold', n: 1 });
    const all = await Promise.all(['allow', 'ask', 'deny'].map((d) => check(c, d)));
    // Atelier isn't even there any more.
    await c.cut();
    await vi.advanceTimersByTimeAsync(4999);
    expect(all.map((x) => x.went())).toEqual([0, 0, 0]);
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all(all.map((x) => x.done));
    expect(all.map((x) => x.out())).toEqual([{ decision: 'ask', reason: expect.stringMatching(/^Atelier /) }, { decision: 'ask' }, { decision: 'deny' }]);
    expect((await check(c)).out()).toEqual({ decision: 'allow' });
  });

  it('nor as if nothing had happened where Atelier left off half way: what would have been allowed is asked then too', async () => {
    const c = await welcomed();
    await c.tell({ t: 'hold', n: 1 });
    const all = await Promise.all(['allow', 'ask', 'deny'].map((d) => check(c, d)));
    await c.tell({ t: 'free', late: true });
    await Promise.all(all.map((x) => x.done));
    expect(all.map((x) => x.out())).toEqual([{ decision: 'ask', reason: expect.stringMatching(/^Atelier /) }, { decision: 'ask' }, { decision: 'deny' }]);
    // The next hold is one of its own.
    await c.tell({ t: 'hold', n: 2 });
    const next = await check(c);
    await c.tell({ t: 'free' });
    await next.done;
    expect([next.out(), (await check(c)).out()]).toEqual([{ decision: 'allow' }, { decision: 'allow' }]);
  });

  it('not at all when there is no telling when it would end', async () => {
    const c = await welcomed();
    c.host.clock = false;
    expect(await c.ask({ t: 'hold', n: 1 })).toEqual([{ t: 'did', n: 1, ok: false, why: 'no clock' }]);
    expect((await check(c)).out()).toEqual({ decision: 'allow' });
  });

  it('asked for again, it begins again; and a check waits for all of them', async () => {
    const c = await welcomed();
    await c.tell({ t: 'hold', n: 1 });
    const one = await check(c);
    await vi.advanceTimersByTimeAsync(3000);
    await c.tell({ t: 'hold', n: 2 });
    await vi.advanceTimersByTimeAsync(4999);
    expect(one.went()).toBe(0);
    // Let go and held in the same breath: it is still held.
    await c.tell('{"t":"free"}\n{"t":"hold","n":3}\n');
    await vi.advanceTimersByTimeAsync(4999);
    expect(one.went()).toBe(0);
    await c.tell({ t: 'free' });
    await one.done;
    expect(one.out()).toEqual({ decision: 'allow' });
  });
});

describe('what goes in from Claude’s box, when Atelier has said what it will be', () => {
  const typed = { kind: 'composer' };
  /** Atelier's text is in the box, and it says what it expects of it. */
  type Expects = { text: string; whole?: string; pasted?: true; as: string; name?: string; args?: string };
  const expects = async (c: Claude, m: Expects, box = m.text) => {
    c.box.text = box;
    await c.tell({ t: 'hold', n: 1 });
    c.said();
    return c.ask({ t: 'expect', n: 2, ...m });
  };
  const expecting = async (m: Expects, box?: string) => { const c = await welcomed(); return { c, did: await expects(c, m, box) }; };
  /** An Enter: the box is empty by the time anything goes in. */
  const enters = async (c: Claude, name: 'prompt.submit' | 'command.run', e: object) => { c.box.text = ''; const j = await c.judge(name, { origin: typed, ...e }); await j.done; return { out: j.out(), went: j.went(), said: c.said() }; };
  const STOPPED = expect.stringMatching(/^Atelier /) as string;

  it('the words it is go in, and it says so: at once, or in line', async () => {
    const { c, did } = await expecting({ text: ' /usr/bin fails ', as: 'words' });
    expect(did).toEqual([{ t: 'did', n: 2, ok: true }]);
    expect(await enters(c, 'prompt.submit', { text: '/usr/bin fails', wait: false })).toEqual({ out: { ok: 'prompt.submit' }, went: 1, said: [{ t: 'heard' }] });
    // Said once: what goes in after it is nobody's business.
    expect(await enters(c, 'prompt.submit', { text: 'typed by hand', wait: false })).toEqual({ out: { ok: 'prompt.submit' }, went: 1, said: [] });
    c.box.text = 'more ';
    await c.ask({ t: 'expect', n: 3, text: 'more ', as: 'words' });
    expect(await enters(c, 'prompt.submit', { text: 'more', turnId: 'a', wait: false })).toMatchObject({ went: 1, said: [{ t: 'heard', waits: true }] });
  });

  it('of a long text the box shows a part: all of it goes in, and not that part alone', async () => {
    const long = { text: 'Do it [...Truncated text #1 +3 lines...] now ', whole: 'Do it\na\nb\nc now ', as: 'words' };
    const { c, did } = await expecting(long);
    expect(did).toEqual([{ t: 'did', n: 2, ok: true }]);
    expect(await enters(c, 'prompt.submit', { text: 'Do it\na\nb\nc now', wait: false })).toEqual({ out: { ok: 'prompt.submit' }, went: 1, said: [{ t: 'heard' }] });
    const other = await expecting(long);
    expect(await enters(other.c, 'prompt.submit', { text: long.text.trim(), wait: false })).toMatchObject({ went: 0, said: [{ t: 'stray' }] });
  });

  it('the tags Claude Code puts around what is pasted, when somebody writes them: it marks them, and the words are the same', async () => {
    const text = 'What is <pasted_content id="a1b2">\nthis\n</pasted_content id="a1b2"> and <system-reminder> for?';
    const { c } = await expecting({ text: `${text} `, as: 'words' });
    expect(await enters(c, 'prompt.submit', { text: text.replaceAll('pasted', '\\pasted').replace('/\\', '\\/'), wait: false })).toMatchObject({ went: 1, said: [{ t: 'heard' }] });
    const other = await expecting({ text: '<b>x</b> ', as: 'words' });
    expect(await enters(other.c, 'prompt.submit', { text: '<\\b>x</b>', wait: false })).toMatchObject({ went: 0, said: [{ t: 'stray' }] });
  });

  it('something pasted, which the box shows a label of: it goes in between tags, whatever blanks come with them, and nothing else does', async () => {
    const pasted = { text: 'Look: [Pasted text #3 +3 lines] and tell me ', whole: 'Look: a    b\u200b\nc\n<pasted_content id="1">\nd and tell me ', pasted: true as const, as: 'words' };
    const told = 'Look: \n\n<pasted_content id="3c1f">\na    b\nc\n<\\pasted_content id="1">\nd\n</pasted_content id="3c1f">\n\n and tell me';
    const { c, did } = await expecting(pasted);
    expect(did).toEqual([{ t: 'did', n: 2, ok: true }]);
    expect(await enters(c, 'prompt.submit', { text: told, wait: false })).toEqual({ out: { ok: 'prompt.submit' }, went: 1, said: [{ t: 'heard' }] });
    // Another letter, one less, the label for what it stands for; and never where nothing was pasted.
    for (const [m, text] of [[pasted, told.replace('tell', 'yell')], [pasted, told.replace('c\n<', '\n<')], [pasted, pasted.text.trim()], [{ ...pasted, pasted: undefined }, told]] as const) {
      const other = await expecting(m);
      expect(await enters(other.c, 'prompt.submit', { text, wait: false })).toMatchObject({ went: 0, said: [{ t: 'stray', text }] });
    }
  });

  it('anything else is stopped and given back, once', async () => {
    const { c } = await expecting({ text: 'Do it ', as: 'words' });
    expect(await enters(c, 'prompt.submit', { text: 'Do itx', wait: false })).toEqual({ out: { drop: STOPPED }, went: 0, said: [{ t: 'stray', text: 'Do itx' }] });
    expect(await enters(c, 'prompt.submit', { text: 'Do itx', wait: false })).toMatchObject({ went: 1, said: [] });
    const other = await expecting({ text: 'Do it ', as: 'words' });
    expect(await enters(other.c, 'command.run', { command: 'clear', args: '' })).toEqual({ out: { text: STOPPED }, went: 0, said: [{ t: 'stray', text: '/clear' }] });
    // Too long to be told, it is stopped all the same.
    const long = await expecting({ text: 'Do it ', as: 'words' });
    expect(await enters(long.c, 'prompt.submit', { text: '"'.repeat(500_000), wait: false })).toMatchObject({ went: 0, said: [{ t: 'stray', text: '' }] });
  });

  it('a command with its words, and nothing else in its place', async () => {
    const tidy = { text: '/tidy all  of it ', as: 'command', name: 'tidy', args: 'all  of it' }, { c } = await expecting(tidy);
    expect(await enters(c, 'command.run', { command: 'tidy', args: 'all  of it ' })).toEqual({ out: { ok: 'command.run' }, went: 1, said: [{ t: 'heard' }] });
    // One that asks Claude something goes in as a prompt after that.
    expect(await enters(c, 'prompt.submit', { text: '/tidy all  of it', command: { name: 'tidy', args: 'all  of it' }, wait: false })).toMatchObject({ went: 1, said: [] });
    for (const [name, e, text] of [['command.run', { command: 'compact', args: 'all  of it' }, '/compact all  of it'], ['command.run', { command: 'tidy', args: '' }, '/tidy'], ['prompt.submit', { text: '/tidy all  of it', wait: false }, '/tidy all  of it']] as const) {
      const { c } = await expecting(tidy);
      expect(await enters(c, name, e)).toMatchObject({ went: 0, said: [{ t: 'stray', text }] });
    }
  });

  it('nothing at all when it is a line for the shell, which goes another way', async () => {
    for (const [name, e] of [['prompt.submit', { text: 'ls', wait: false }], ['command.run', { command: 'ls', args: '' }]] as const) {
      const { c } = await expecting({ text: 'ls ', as: 'shell' });
      expect(await enters(c, name, e)).toMatchObject({ went: 0, said: [{ t: 'stray' }] });
    }
  });

  it('what comes from elsewhere, or was in line since before, isn’t it', async () => {
    const { c } = await expecting({ text: 'Do it ', as: 'words' });
    for (const kind of ['bridge', 'sdk', 'plugin', 'task-notification', 'scheduled-trigger']) expect(await enters(c, 'prompt.submit', { text: 'x', origin: { kind }, wait: false })).toMatchObject({ went: 1, said: [] });
    // The box still holds Atelier's text: nobody has pressed Enter yet.
    c.box.text = 'Do it ';
    const queued = await c.judge('command.run', { command: 'context', args: '', origin: typed });
    await queued.done;
    expect([queued.went(), c.said()]).toEqual([1, []]);
    // Atelier's own goes in while the box is being looked at for another: that one isn't it, and isn't stopped.
    let looked = () => {};
    c.box.slow = new Promise((r) => { looked = r; });
    const before = await c.judge('command.run', { command: 'context', args: '', origin: typed });
    expect(await enters(c, 'prompt.submit', { text: 'Do it', wait: false })).toMatchObject({ went: 1, said: [{ t: 'heard' }] });
    looked();
    await before.done;
    expect([before.went(), c.said()]).toEqual([1, []]);
  });

  it('what was in line goes in as it is once Claude rests: the Enter that emptied the box for Atelier’s is over', async () => {
    const box = (c: Claude, kind: string) => c.fire('prompt.change', { text: '', cursor: 0, origin: { kind } }), at = (c: Claude, status: string) => c.fire('session.state', { status });
    // Of these nothing more may be told than an emptied box: a line for the shell, and what goes behind one that runs.
    for (const m of [{ text: 'ls ', as: 'shell' }, { text: 'And then this ', as: 'words' }, { text: '/tidy ', as: 'command', name: 'tidy', args: '' }]) for (const [name, e] of [['prompt.submit', { text: 'First of all', wait: false }], ['command.run', { command: 'context', args: '' }]] as const) {
      const { c } = await expecting(m);
      await box(c, 'clear');
      await at(c, 'busy');
      await at(c, 'idle');
      c.said();
      expect(await enters(c, name, e)).toEqual({ out: { ok: name }, went: 1, said: [] });
    }
    // With agents behind it Claude never rests: what was in line goes in as its turn is over.
    for (const [name, e] of [['prompt.submit', { text: 'First of all', wait: false }], ['command.run', { command: 'context', args: '' }]] as const) {
      const c = await welcomed(), over = (turnId: string) => c.fire('turn.complete', { turnId, reason: 'answer', durationMs: 5 });
      await begin(c);
      await expects(c, { text: 'ls ', as: 'shell' });
      await over('a');
      c.box.text = '';
      await box(c, 'clear');
      // The end of another's, or one there was before that Enter, says nothing of it.
      await begin(c, 'b');
      await over('a');
      c.said();
      expect([name, await enters(c, name, e)]).toMatchObject([name, { went: 0, said: [{ t: 'stray' }] }]);
      await expects(c, { text: 'ls ', as: 'shell' });
      c.box.text = '';
      await box(c, 'clear');
      await over('b');
      c.said();
      expect([name, await enters(c, name, e)]).toEqual([name, { out: { ok: name }, went: 1, said: [] }]);
    }
    // Not before that Enter, nor for as long as Claude goes on: until then what comes is of it.
    for (const before of [['idle'], ['idle', 'clear'], ['clear', 'busy'], ['clear', 'waiting']]) {
      const { c } = await expecting({ text: 'Do it ', as: 'words' });
      for (const what of before) await (what === 'clear' ? box : at)(c, what);
      c.said();
      expect([before, await enters(c, 'prompt.submit', { text: 'Do itx', wait: false })]).toMatchObject([before, { went: 0, said: [{ t: 'stray' }] }]);
    }
    // Emptied by something else, it wasn't an Enter.
    const { c } = await expecting({ text: 'Do it ', as: 'words' });
    for (const kind of ['history', 'engine', 'undo', 'plugin']) await box(c, kind);
    await at(c, 'idle');
    c.said();
    expect(await enters(c, 'prompt.submit', { text: 'Do itx', wait: false })).toMatchObject({ went: 0, said: [{ t: 'stray' }] });
  });

  it('is there as soon as it goes in, wherever the box is with it', async () => {
    const { c } = await expecting({ text: 'Do it ', as: 'words' });
    const own = await c.judge('prompt.submit', { text: 'Do it', wait: false, origin: typed });
    await own.done;
    expect([c.box.text, own.went(), c.said()]).toEqual(['Do it ', 1, [{ t: 'heard' }]]);
  });

  it('only while the checks are held, and of a text that is there', async () => {
    const refused = async (c: Claude, why: string, text?: string) => expect(await c.ask({ t: 'expect', n: 5, text: 'Do it ', as: 'words' })).toEqual([{ t: 'did', n: 5, ok: false, why, ...(text === undefined ? {} : { text }) }]);
    const c = await welcomed();
    c.box.text = 'Do it ';
    await refused(c, 'free');
    await c.tell({ t: 'hold', n: 1 });
    c.said();
    c.box.text = 'Do it x';
    await refused(c, 'changed', 'Do it x');
    c.box.over = 'dialog';
    await refused(c, 'dialog');
    c.box.over = null;
    // Let go, or held for too long: it is over with it.
    for (const over of [() => c.tell({ t: 'free' }), () => vi.advanceTimersByTimeAsync(5000)]) {
      await c.tell({ t: 'hold', n: 6 });
      c.box.text = 'Do it ';
      await c.tell({ t: 'expect', n: 7, text: 'Do it ', as: 'words' });
      await over();
      c.said();
      expect(await enters(c, 'prompt.submit', { text: 'something else', wait: false })).toMatchObject({ went: 1, said: [] });
    }
  });
});

describe('Claude Code goes on as without it', () => {
  it('and the module is what Claude Code can read without running it: plain, short, with nothing to start but the line', () => {
    expect(source.split('\n').length).toBeLessThan(330);
    expect(source).not.toMatch(/\bimport\b|\brequire\b|\bfetch\b|\beval\b|Function\(|classic\./);
    const events = [...source.matchAll(/^ {2}on\('([\w.]+)', /gm)].map((m) => m[1]);
    expect(source.match(/\bon\(/g)).toHaveLength(events.length);
    // What gets its `$` is a function called by its name: of any other Claude Code can't tell what becomes of it, and loads nothing.
    expect(source).not.toMatch(/[\])]\(\$[,)]|\.(?:call|apply|bind)\(|\.\.\.\$|= \$[;,]/);
    expect([...new Set(source.match(/\$\.[\w.]+/g))].sort()).toEqual(['$.clock.after', '$.clock.sleep', '$.command.list', '$.env.get', '$.fs.exists', '$.process.close', '$.process.open', '$.process.read', '$.process.send', '$.prompt.fill', '$.prompt.read', '$.session.id', '$.session.version', '$.state.get', '$.state.set']);
    expect(source.match(/argv: .*/g)).toEqual(['argv: LINE });']);
    expect(source.match(/.*\bLINE\b.*/g)).toEqual(["const LINE = ['/usr/bin/nc', '-U', 'ATELIER_CHAT_SOCK'];", '  const { token } = await $.process.open({ argv: LINE });']);
  });

  it('of the lines of the conversation only those it tells of are asked for', async () => {
    const c = await welcomed();
    expect(c.hooks.get('session.append')![0]).toEqual({ door: ['prompt', 'command', 'delivery', 'response', 'tool-result', 'notice'] });
  });

  it('every event goes on as it came, and what comes of it too', async () => {
    const c = await welcomed();
    expect([...c.hooks.keys()].sort()).toEqual(['command.run', 'prompt.change', 'prompt.submit', 'session.append', 'session.start', 'session.state', 'state.set', 'tool.check', 'turn.complete', 'turn.start', 'turn.step']);
    for (const name of c.hooks.keys()) if (name !== 'turn.step') { const beneath = { of: name }; expect(await c.fire(name, { message: {}, status: 'busy' }, beneath)).toBe(beneath); }
    await begin(c);
    const step = c.step({ turnId: 'a' }), pieces = [{ kind: 'engine', ref: 1 }, { kind: 'text', index: 0, text: 'a' }, { kind: 'later', index: 0 }, { kind: 'stop', stopReason: 'end_turn', usage: null }];
    await step.piece(...pieces);
    expect(step.out).toHaveLength(4);
    step.out.forEach((p, i) => { expect(p).toBe(pieces[i]); });
    expect(await step.end()).toBe(step.result);
  });

  it('and what goes wrong beneath goes wrong the same', async () => {
    const c = await welcomed();
    for (const [name, [, hook]] of c.hooks) if (name !== 'turn.step') await expect((async () => hook({}, { message: {} }, async () => { throw new Error(name); }))(), name).rejects.toThrow(name);
    await begin(c);
    await expect(c.step({ turnId: 'a' }).fail(new Error('gone'))).rejects.toThrow('gone');
    // Stopped by whoever reads it: so is what is beneath.
    let closed = false;
    const beneath = (async function* () { try { for (;;) yield { kind: 'text', index: 0, text: 'x' }; } finally { closed = true; } })();
    const top = c.hooks.get('turn.step')![1]({}, { turnId: 'a' }, () => Object.assign(beneath, { result: Promise.resolve() })) as AsyncGenerator;
    await top.next();
    await top.return(undefined);
    expect(closed).toBe(true);
  });

  it('whatever an event holds, and with nobody at the other end', async () => {
    const c = await welcomed();
    c.host.slow = true;
    await begin(c);
    const odd = c.step({ turnId: 'a' });
    await odd.piece({}, { kind: 'text' }, { kind: 'input', index: 4, json: '{' }, { kind: 'text', index: 0, text: 7 }, { kind: 'tool', index: -1, id: {}, name: null });
    expect(odd.out).toHaveLength(5);
    await odd.end();
    for (const e of [{}, { message: null }, { door: 'response', message: { content: null } }, { door: 'response', message: { content: [null] } }, { door: 'tool-result', message: {} }, { door: 'tool-result', message: { content: [null] } }, { door: 'prompt', uuid: 7 }, { door: 'notice' }]) await c.fire('session.append', e);
    for (const name of ['session.state', 'turn.start', 'turn.complete', 'state.set', 'prompt.change', 'prompt.submit', 'command.run', 'tool.check']) await c.fire(name, {});
    expect(c.other).toEqual([]);
  });

  it('outside Atelier it does nothing at all', async () => {
    const c = await start({ terminal: undefined });
    await begin(c);
    const step = c.step({ turnId: 'a' });
    await step.piece({ kind: 'text', index: 0, text: 'Hi' });
    expect(await step.end()).toBe(step.result);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(c.lines).toEqual([]);
  });
});

describe('the line', () => {
  it('is there however the module came in: loaded again, it hears no start', async () => {
    const c = await claude();
    expect(c.lines).toEqual([]);
    await c.fire('session.state', { status: 'idle' });
    await c.fire('session.state', { status: 'busy' });
    expect(c.lines).toHaveLength(1);
    expect(c.said()).toMatchObject([{ t: 'hello' }]);
  });

  it('comes back when it is cut: it shows what it was given and tells how things stand', async () => {
    const c = await welcomed();
    await begin(c);
    const step = c.step({ turnId: 'a' });
    await step.piece({ kind: 'text', index: 0, text: 'One ' });
    await c.cut();
    await step.piece({ kind: 'text', index: 0, text: 'two' }, { kind: 'tool', index: 1, id: 'c', name: 'Bash' }, { kind: 'input', index: 1, json: '{"command"' });
    c.host.session = 's2';
    await vi.advanceTimersByTimeAsync(99);
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]!.late).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(c.lines).toHaveLength(2);
    expect(c.said()).toEqual([{ t: 'hello', v: 1, terminal: 't1', session: 's2', version: '2.1.358', can: ['write'], secret: 'k' }]);
    await c.tell({ t: 'welcome' });
    await step.piece({ kind: 'text', index: 0, text: '!' });
    expect(c.said()).toEqual([
      { t: 'now', status: 'idle', mode: 'default', turn: { id: 'a', line: 'p-a' }, step: { n: 1, blocks: [{ i: 0, kind: 'text', s: 'One two' }, { i: 1, kind: 'tool', tool: 'Bash', id: 'c', s: '{"command"' }] } }, { t: 'text', i: 0, s: '!' }
    ]);
    // What it was given last is what it shows.
    await c.cut();
    await vi.advanceTimersByTimeAsync(100);
    expect(c.said()).toMatchObject([{ t: 'hello', secret: 'k' }]);
    await c.tell({ t: 'welcome', secret: 'k2' });
    await c.cut();
    await vi.advanceTimersByTimeAsync(100);
    expect(c.said()).toMatchObject([{ t: 'hello', secret: 'k2' }]);
  });

  it('starts no program while nobody is there: it only looks, and comes soon after somebody is', async () => {
    const c = await claude({ there: false }), from = Date.now(), at = () => c.host.looks.map(([, ms]) => ms - from);
    await c.fire('session.start', {});
    await vi.advanceTimersByTimeAsync(30_000);
    expect([c.lines.length, at()]).toEqual([0, [0, 100, 300, 700, 1500, 3100, 6300, 11_300, 16_300, 21_300, 26_300]]);
    expect(new Set(c.host.looks.map(([path]) => path))).toEqual(new Set(['/h/listening']));
    // At once when a turn begins.
    await begin(c);
    expect([c.lines.length, at().at(-1)]).toEqual([0, 30_000]);
    c.host.there = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.lines).toHaveLength(1);
    await c.tell({ t: 'welcome', secret: 'k' });
    // Gone again: the program is over with it, and none is started.
    c.host.there = false;
    await c.cut();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(c.lines).toHaveLength(1);
    c.host.there = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.lines).toHaveLength(2);
    // Where it can't look, it calls.
    const blind = await claude();
    blind.host.there = null;
    await blind.fire('session.start', {});
    expect(blind.lines).toHaveLength(1);
  });

  it('is called less and less often when whoever was there went without a word, and at once when a turn begins', async () => {
    const c = await start(), at: number[] = [], from = Date.now();
    let known = 1;
    await c.cut();
    for (let ms = 0; ms < 60_000; ms += 100) {
      await vi.advanceTimersByTimeAsync(100);
      if (c.lines.length > known) { known = c.lines.length; at.push(Date.now() - from); await c.cut(); }
    }
    expect(at).toEqual([100, 300, 700, 1500, 3100, 6300, 12_700, 25_500, 40_500, 55_500]);
    await begin(c);
    expect(c.lines).toHaveLength(known + 1);
    await c.tell({ t: 'welcome' });
    await c.cut();
    await vi.advanceTimersByTimeAsync(100);
    expect(c.lines).toHaveLength(known + 2);
    // Nor does it matter why it can't.
    c.host.opens = false;
    await c.cut();
    await vi.advanceTimersByTimeAsync(5000);
    c.host.opens = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(c.lines).toHaveLength(known + 3);
    c.host.sends = false;
    await c.tell({ t: 'welcome' });
    expect(c.lines.at(-1)!.over).toBe(true);
    c.host.sends = true;
    await vi.advanceTimersByTimeAsync(100);
    expect(c.lines).toHaveLength(known + 4);
  });

  it('leaves what it was given to the copy that takes its place, should the thread it runs in be started again', async () => {
    const c = await start();
    await c.fire('session.state', { status: 'idle' });
    expect(c.host.sets).toEqual([]);
    await c.tell({ t: 'welcome', secret: 'k' });
    expect(c.host.kept).toBe('k');
    // A conversation cleared takes that away with it.
    c.host.kept = undefined;
    await c.fire('session.state', { status: 'busy' });
    expect(c.host.kept).toBeUndefined();
    await c.fire('session.state', { status: 'idle' });
    expect(c.host.kept).toBe('k');

    const next = await start({ kept: 'k' });
    expect(next.said()).toMatchObject([{ t: 'hello', secret: 'k' }]);
    await next.tell({ t: 'welcome' });
    await next.cut();
    await vi.advanceTimersByTimeAsync(100);
    expect(next.said().at(-1)).toMatchObject({ t: 'hello', secret: 'k' });
    // With nothing kept, or no way to keep it, it goes on without.
    for (const kept of [undefined, null]) {
      const none = await claude();
      none.host.kept = kept;
      await none.fire('session.start', {});
      expect(none.said()).toEqual([{ t: 'hello', v: 1, terminal: 't1', session: 's1', version: '2.1.358', can: ['write'] }]);
      await none.tell({ t: 'welcome', secret: 'k' });
      await none.fire('session.state', { status: 'idle' });
      await none.cut();
      await vi.advanceTimersByTimeAsync(100);
      expect(none.said().at(-1)).toMatchObject({ t: 'hello', secret: 'k' });
    }
  });

  it('hears Atelier in whatever pieces, and only what it knows', async () => {
    const c = await start(), welcome = JSON.stringify({ t: 'welcome', secret: 'k' });
    c.said();
    c.give(c.lines[0]!, { stream: 'stderr', text: `${welcome}\n` });
    await c.tell('nope\n{"t":"dance"}\nnull\n7\n');
    expect(c.said()).toEqual([]);
    await c.tell(welcome.slice(0, 9));
    await c.tell(welcome.slice(9));
    expect(c.said()).toEqual([]);
    await c.tell('\n');
    expect(c.said()).toMatchObject([{ t: 'now' }]);
    await c.tell({ t: 'welcome' });
    expect(c.said()).toEqual([]);
  });

  it('gathers what comes while it speaks, in order', async () => {
    const c = await welcomed();
    c.host.slow = true;
    await begin(c);
    const step = c.step({ turnId: 'a' });
    await step.piece(...['a', 'b', 'c'].map((text) => ({ kind: 'text', index: 0, text })), { kind: 'text', index: 1, text: 'd' }, { kind: 'text', index: 0, text: 'e' });
    expect(c.lines[0]!.sent).toEqual([]);
    await c.flow();
    expect(c.lines[0]!.sent).toHaveLength(2);
    expect(c.said()).toEqual([
      { t: 'turn', id: 'a', line: 'p-a' }, { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: 'abc' }, { t: 'block', i: 1, kind: 'text' }, { t: 'text', i: 1, s: 'd' }, { t: 'text', i: 0, s: 'e' }
    ]);
  });

  it('says a long piece in several messages', async () => {
    const c = await welcomed();
    await begin(c);
    c.said();
    const long = 'x'.repeat(150_000), step = c.step({ turnId: 'a' });
    await step.piece({ kind: 'text', index: 0, text: long });
    const said = c.said().flatMap((m) => (m.t === 'text' ? [m.s] : []));
    expect(said.join('')).toBe(long);
    expect(Math.max(...said.map((s) => s.length))).toBeLessThanOrEqual(65_536);
  });

  it('is begun again when too much waits to be said', async () => {
    const c = await welcomed();
    await begin(c);
    const step = c.step({ turnId: 'a' });
    await step.piece({ kind: 'text', index: 0, text: 'Hi' });
    c.host.slow = true;
    await step.piece(...Array.from({ length: 40 }, () => ({ kind: 'input', index: 1, json: 'x'.repeat(50_000) })));
    expect(c.lines[0]!.over).toBe(true);
    // Once, and once more when it is over.
    expect(c.lines[0]!.closes).toBe(2);
    c.host.slow = false;
    await vi.advanceTimersByTimeAsync(100);
    await c.tell({ t: 'welcome' });
    // Too long to be told again: the rest of it is on its way as before.
    expect(c.said()).toMatchObject([{ t: 'hello', secret: 'k' }, { t: 'now', turn: { id: 'a' }, step: null }]);
    await step.end();
    const next = c.step({ turnId: 'a', index: 1 });
    await next.piece({ kind: 'text', index: 0, text: 'Done' });
    expect(c.said()).toEqual([{ t: 'step', n: 2 }, { t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: 'Done' }]);
    await c.cut();
    await vi.advanceTimersByTimeAsync(100);
    await c.tell({ t: 'welcome' });
    expect(c.said().at(-1)).toMatchObject({ step: { n: 2, blocks: [{ s: 'Done' }] } });
  });

  it('is begun again also when what waits has no words', async () => {
    const c = await welcomed(), state = c.hooks.get('session.state')![1];
    c.host.slow = true;
    for (let i = 0; i < 9000; i++) state({}, { status: 'busy' }, () => {});
    expect(c.lines[0]!.closes).toBe(0);
    for (let i = 0; i < 2000; i++) state({}, { status: 'busy' }, () => {});
    expect(c.lines[0]!.closes).toBe(1);
  });

  it('stays however much it is told, as long as somebody listens, and however much came before', async () => {
    const c = await start(), much = Array.from({ length: 40 }, () => ({ kind: 'text', index: 0, text: 'x'.repeat(50_000) }));
    await begin(c);
    await c.step({ turnId: 'a' }).piece(...much);
    await c.tell({ t: 'welcome' });
    await c.fire('session.state', { status: 'busy' });
    expect(c.said().slice(1)).toMatchObject([{ t: 'now', step: null }, { t: 'state' }]);
    const next = c.step({ turnId: 'a', index: 1 });
    for (const p of much) await next.piece(p);
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]!.over).toBe(false);
  });

  it('nor is told again what would be too long once written', async () => {
    const c = await welcomed();
    await begin(c);
    await c.step({ turnId: 'a' }).piece({ kind: 'text', index: 0, text: '\u0001'.repeat(200_000) });
    expect(await c.back()).toMatchObject({ t: 'now', step: null });
  });
});
