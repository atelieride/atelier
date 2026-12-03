import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import { ElevenLabs, TtsFailure, releaseOnEnd, type StreamResponse, type StreamTransport } from './tts-eleven';

const KEY = 'test-key-not-a-real-secret';
const TEXT = 'A sentence that must never reach a log.';

/** A test-only transport on Node's fetch: streams the body as it arrives and releases the request when the reader stops. */
const fetchTransport: StreamTransport = async (req, signal) => {
  const ac = new AbortController();
  const onAbort = () => ac.abort();
  if (signal.aborted) ac.abort(); else signal.addEventListener('abort', onAbort, { once: true });
  let res: Response;
  try { res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: ac.signal }); }
  catch (e) { signal.removeEventListener('abort', onAbort); throw e; }
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  const reader = res.body?.getReader();
  const body = (async function* () {
    if (!reader) return;
    for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; }
  })();
  return { status: res.status, headers, body: releaseOnEnd(body, () => { signal.removeEventListener('abort', onAbort); ac.abort(); }) };
};

interface Seen { method: string; url: string; headers: IncomingMessage['headers']; body: string }

let server: Server | null = null;
afterEach(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); server = null; });

async function serve(handler: (req: IncomingMessage, res: ServerResponse, seen: Seen) => void): Promise<{ base: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const s = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      seen.push(s);
      handler(req, res, s);
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

/** Real sockets, virtual waiting: a 2 s wait fires at once and moves the clock by 2 s; longer timeouts never fire. */
function make(base: string, over: { key?: () => string | null } = {}) {
  const logs: string[] = [];
  const delays: number[] = [];
  let t = 0;
  const tts = new ElevenLabs({
    key: over.key ?? (() => KEY), transport: fetchTransport, base, log: (m) => logs.push(m), now: () => t,
    schedule: (fn, ms) => { if (ms <= 2000) { delays.push(ms); setTimeout(() => { t += ms; fn(); }, 0); } }
  });
  return { tts, logs, delays };
}

async function drain(it: AsyncIterable<Uint8Array>): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for await (const c of it) out.push(c);
  return out;
}

const opts = { voice: 'voice-1', model: 'eleven_flash_v2_5', lang: 'it' } as const;

describe('ElevenLabs speak', () => {
  test('the request shape: path, query, the key only in its header, the body', async () => {
    const { base, seen } = await serve((_req, res, s) => {
      if (s.method === 'DELETE') { res.writeHead(200).end('{}'); return; }
      res.writeHead(200, { 'history-item-id': 'h1' }).end(Buffer.from([1, 2, 3, 4]));
    });
    const { tts, logs } = make(base);
    await drain(tts.speak(TEXT, opts, new AbortController().signal));
    await tts.flushDeletes();
    const post = seen[0]!;
    expect(post.method).toBe('POST');
    expect(post.url).toBe('/v1/text-to-speech/voice-1/stream?output_format=pcm_24000&enable_logging=false');
    expect(post.headers['xi-api-key']).toBe(KEY);
    expect(post.headers['content-type']).toBe('application/json');
    expect(JSON.parse(post.body)).toEqual({ text: TEXT, model_id: 'eleven_flash_v2_5', language_code: 'it' });
    expect(post.url).not.toContain(KEY);
    expect(post.body).not.toContain(KEY);
    expect(logs.join('\n')).not.toContain(KEY);
  });

  test('the sentences said just before and just after go with the text, so the voice carries on across requests', async () => {
    const { base, seen } = await serve((_req, res, s) => {
      if (s.method === 'DELETE') { res.writeHead(200).end('{}'); return; }
      res.writeHead(200, { 'history-item-id': 'h1' }).end(Buffer.from([1, 2]));
    });
    const { tts } = make(base);
    await drain(tts.speak(TEXT, { ...opts, previous: 'Before it.', next: 'After it.' }, new AbortController().signal));
    await drain(tts.speak(TEXT, { ...opts, previous: 'Only before.' }, new AbortController().signal));
    await drain(tts.speak(TEXT, { ...opts, previous: '', next: '' }, new AbortController().signal));
    await tts.flushDeletes();
    const posts = seen.filter((x) => x.method === 'POST').map((x) => JSON.parse(x.body) as Record<string, string>);
    expect(posts[0]).toEqual({ text: TEXT, model_id: 'eleven_flash_v2_5', language_code: 'it', previous_text: 'Before it.', next_text: 'After it.' });
    expect(posts[1]).toEqual({ text: TEXT, model_id: 'eleven_flash_v2_5', language_code: 'it', previous_text: 'Only before.' });
    expect(posts[2]).toEqual({ text: TEXT, model_id: 'eleven_flash_v2_5', language_code: 'it' });
  });

  test('audio streams as it arrives: the first chunk comes before the response ends', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { base } = await serve((_req, res, s) => {
      if (s.method === 'DELETE') { res.writeHead(200).end('{}'); return; }
      res.writeHead(200, { 'history-item-id': 'h2' });
      res.write(Buffer.alloc(8, 1));
      void gate.then(() => res.end(Buffer.alloc(8, 2)));
    });
    const { tts } = make(base);
    const it = tts.speak(TEXT, opts, new AbortController().signal)[Symbol.asyncIterator]();
    const first = await it.next();
    expect(first.done).toBe(false);
    expect(first.value[0]).toBe(1);
    release();
    let bytes = first.value.length;
    for (let n = await it.next(); !n.done; n = await it.next()) bytes += n.value.length;
    expect(bytes).toBe(16);
    await tts.flushDeletes();
  });

  test('the history item is deleted after the audio: retried on 404 until 200, nothing logged with text or key', async () => {
    let deletes = 0;
    const { base, seen } = await serve((_req, res, s) => {
      if (s.method === 'DELETE') { deletes += 1; res.writeHead(deletes < 3 ? 404 : 200).end('{}'); return; }
      res.writeHead(200, { 'history-item-id': 'hist-42' }).end(Buffer.from([0, 0]));
    });
    const { tts, logs, delays } = make(base);
    await drain(tts.speak(TEXT, opts, new AbortController().signal));
    await tts.flushDeletes();
    const dels = seen.filter((s) => s.method === 'DELETE');
    expect(dels).toHaveLength(3);
    expect(dels[0]!.url).toBe('/v1/history/hist-42');
    expect(dels[0]!.headers['xi-api-key']).toBe(KEY);
    expect(delays[0]).toBe(2000);
    expect(delays.every((d) => d === 2000)).toBe(true);
    const log = logs.join('\n');
    expect(log).toContain('hist-42');
    expect(log).not.toContain(KEY);
    expect(log).not.toContain('sentence');
  });

  test('a deletion gives up after 6 tries', async () => {
    const { base, seen } = await serve((_req, res, s) => {
      if (s.method === 'DELETE') { res.writeHead(404).end('{}'); return; }
      res.writeHead(200, { 'history-item-id': 'h3' }).end(Buffer.from([0, 0]));
    });
    const { tts } = make(base);
    await drain(tts.speak(TEXT, opts, new AbortController().signal));
    await tts.flushDeletes();
    expect(seen.filter((s) => s.method === 'DELETE')).toHaveLength(6);
  });

  test('an aborted stream still deletes its history item', async () => {
    const { base, seen } = await serve((_req, res, s) => {
      if (s.method === 'DELETE') { res.writeHead(200).end('{}'); return; }
      res.writeHead(200, { 'history-item-id': 'h5' });
      res.write(Buffer.alloc(4, 1));
    });
    const { tts } = make(base);
    const ac = new AbortController();
    const it = tts.speak(TEXT, opts, ac.signal)[Symbol.asyncIterator]();
    await it.next();
    ac.abort();
    await it.next().catch(() => undefined);
    await tts.flushDeletes();
    expect(seen.filter((s) => s.method === 'DELETE')).toHaveLength(1);
  });

  test('a missing history id is logged and nothing is deleted', async () => {
    const { base, seen } = await serve((_req, res) => { res.writeHead(200).end(Buffer.from([0, 0])); });
    const { tts, logs } = make(base);
    await drain(tts.speak(TEXT, opts, new AbortController().signal));
    await tts.flushDeletes();
    expect(seen.filter((s) => s.method === 'DELETE')).toHaveLength(0);
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.join('\n')).not.toContain('sentence');
  });
});

describe('ElevenLabs errors', () => {
  async function failure(status: number, body: string): Promise<string> {
    const { base } = await serve((_req, res) => { res.writeHead(status, { 'content-type': 'application/json' }).end(body); });
    const { tts } = make(base);
    try { await drain(tts.speak(TEXT, opts, new AbortController().signal)); } catch (e) {
      expect(e).toBeInstanceOf(TtsFailure);
      return (e as TtsFailure).code;
    }
    return 'none';
  }

  test('401 with a quota body is quota', async () => {
    expect(await failure(401, '{"detail":{"status":"quota_exceeded","message":"x"}}')).toBe('quota');
  });
  test('402 with a quota body is quota', async () => {
    expect(await failure(402, '{"detail":{"status":"quota_exceeded"}}')).toBe('quota');
  });
  test('a plain 401 is key-rejected', async () => {
    expect(await failure(401, '{"detail":{"status":"invalid_api_key"}}')).toBe('key-rejected');
  });
  test('429 is rate-limited', async () => {
    expect(await failure(429, '{"detail":{"status":"too_many_concurrent_requests"}}')).toBe('rate-limited');
  });
  test('503 is server', async () => {
    expect(await failure(503, 'unavailable')).toBe('server');
  });
  test('no key is key-rejected, without a request', async () => {
    const { base, seen } = await serve((_req, res) => { res.writeHead(200).end(); });
    const { tts } = make(base, { key: () => null });
    await expect(drain(tts.speak(TEXT, opts, new AbortController().signal))).rejects.toMatchObject({ code: 'key-rejected' });
    expect(seen).toHaveLength(0);
  });
  test('a refused connection is network', async () => {
    const { base } = await serve(() => { /* unused */ });
    await new Promise<void>((r) => server!.close(() => r()));
    server = null;
    const { tts } = make(base);
    await expect(drain(tts.speak(TEXT, opts, new AbortController().signal))).rejects.toMatchObject({ code: 'network' });
  });
});

describe('ElevenLabs voices and warm', () => {
  test('voices maps id, name and languages', async () => {
    const { base, seen } = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ voices: [
        { voice_id: 'a', name: 'Alba', labels: { language: 'it' }, verified_languages: [{ language: 'en' }, { language: 'it' }] },
        { voice_id: 'b', name: 'Bruno', labels: { accent: 'x' } }
      ] }));
    });
    const { tts } = make(base);
    expect(await tts.voices()).toEqual([
      { id: 'a', name: 'Alba', langs: ['it', 'en'] },
      { id: 'b', name: 'Bruno', langs: [] }
    ]);
    expect(seen[0]!.url).toBe('/v1/voices');
    expect(seen[0]!.headers['xi-api-key']).toBe(KEY);
  });

  test('voices failure carries the mapped code', async () => {
    const { base } = await serve((_req, res) => { res.writeHead(401).end('{}'); });
    const { tts } = make(base);
    await expect(tts.voices()).rejects.toMatchObject({ code: 'key-rejected' });
  });

  test('warm reads the voice and never throws', async () => {
    const { base, seen } = await serve((_req, res) => { res.writeHead(500).end('{}'); });
    const { tts } = make(base);
    await expect(tts.warm('voice-1')).resolves.toBeUndefined();
    expect(seen[0]!.method).toBe('GET');
    expect(seen[0]!.url).toBe('/v1/voices/voice-1');
  });
});

describe('a stream cut early releases its request', () => {
  function endless() {
    let closed!: () => void;
    const serverClosed = new Promise<void>((r) => { closed = r; });
    const handler = (_req: IncomingMessage, res: ServerResponse, s: Seen) => {
      if (s.method === 'DELETE') { res.writeHead(200).end('{}'); return; }
      res.writeHead(200, { 'history-item-id': 'h9' });
      const t = setInterval(() => res.write(Buffer.alloc(1024, 1)), 5);
      res.on('close', () => { clearInterval(t); closed(); });
    };
    return { serverClosed, handler };
  }
  const within = (p: Promise<void>, ms: number) =>
    Promise.race([p.then(() => 'closed'), new Promise<string>((r) => setTimeout(() => r('open'), ms))]);

  test('the consumer stopping early closes the response on the server', async () => {
    const { serverClosed, handler } = endless();
    const { base } = await serve(handler);
    const { tts } = make(base);
    const it = tts.speak(TEXT, opts, new AbortController().signal)[Symbol.asyncIterator]();
    await it.next();
    await it.return!(undefined);
    expect(await within(serverClosed, 2000)).toBe('closed');
    await tts.flushDeletes();
  });

  test('aborting the signal mid-stream closes the response on the server', async () => {
    const { serverClosed, handler } = endless();
    const { base } = await serve(handler);
    const { tts } = make(base);
    const ac = new AbortController();
    const it = tts.speak(TEXT, opts, ac.signal)[Symbol.asyncIterator]();
    await it.next();
    ac.abort();
    await it.next().catch(() => undefined);
    expect(await within(serverClosed, 2000)).toBe('closed');
    await tts.flushDeletes();
  });

  test('releaseOnEnd releases on completion, early return and throw, once each', async () => {
    const run = async (src: AsyncIterable<number>, take: number): Promise<number> => {
      let n = 0;
      const it = releaseOnEnd(src as AsyncIterable<Uint8Array>, () => { n += 1; })[Symbol.asyncIterator]();
      try { for (let i = 0; i < take; i++) await it.next(); await it.return!(undefined); } catch { /* the throw case */ }
      return n;
    };
    const gen = async function* () { yield 1; yield 2; yield 3; };
    expect(await run(gen(), 1)).toBe(1);
    expect(await run(gen(), 4)).toBe(1);
    expect(await run((async function* () { yield 1; throw new Error('x'); })(), 3)).toBe(1);
  });
});

/** A clock the tests move by hand; every timer set through it fires in order as time is advanced. */
function virtualClock() {
  let t = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r)); };
  return {
    now: () => t,
    schedule: (fn: () => void, ms: number) => { timers.push({ at: t + ms, fn }); },
    async advance(ms: number) {
      const target = t + ms;
      await settle();
      for (;;) {
        const next = timers.filter((x) => x.at <= target).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.splice(timers.indexOf(next), 1);
        t = Math.max(t, next.at);
        next.fn();
        await settle();
      }
      t = target;
      await settle();
    }
  };
}

function deleteRig(onDelete: (n: number, at: number, signal: AbortSignal) => Promise<number>) {
  const clock = virtualClock();
  const times: number[] = [];
  const logs: string[] = [];
  const signals: AbortSignal[] = [];
  const transport: StreamTransport = async (req, signal): Promise<StreamResponse> => {
    if (req.method === 'DELETE') {
      times.push(clock.now());
      signals.push(signal);
      const status = await onDelete(times.length, clock.now(), signal);
      return { status, headers: {}, body: (async function* () { /* empty */ })() };
    }
    return { status: 200, headers: { 'history-item-id': 'hq' }, body: (async function* () { yield new Uint8Array(2); })() };
  };
  const tts = new ElevenLabs({ key: () => KEY, transport, base: 'http://x', log: (m) => logs.push(m), schedule: clock.schedule, now: clock.now });
  return { clock, times, logs, signals, tts };
}

describe('closing voice mode deletes what is pending', () => {
  test('after a flush the tries keep their spacing: first 2 s after the stream ended, then 2 s apart', async () => {
    const r = deleteRig(async (n) => (n <= 3 ? 404 : 200));
    for await (const c of r.tts.speak(TEXT, opts, new AbortController().signal)) void c;
    await r.clock.advance(500);
    let done = false;
    const p = r.tts.flushDeletes().then(() => { done = true; });
    await r.clock.advance(100);
    expect(r.times).toEqual([]);
    await r.clock.advance(7400);
    await p;
    expect(done).toBe(true);
    expect(r.times).toEqual([2000, 4000, 6000, 8000]);
    expect(r.logs.join('\n')).not.toContain(KEY);
  });

  test('a DELETE that never answers is aborted at the cap, and the flush resolves', async () => {
    const r = deleteRig((_n, _at, signal) => new Promise<number>((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))));
    for await (const c of r.tts.speak(TEXT, opts, new AbortController().signal)) void c;
    await r.clock.advance(3000);
    let done = false;
    const p = r.tts.flushDeletes().then(() => { done = true; });
    await r.clock.advance(9900);
    expect(done).toBe(false);
    await r.clock.advance(200);
    await p;
    expect(done).toBe(true);
    expect(r.signals.at(-1)!.aborted).toBe(true);
    expect(r.logs.join('\n')).toContain('hq');
  });

  test('each DELETE times out on its own after 5 s', async () => {
    const r = deleteRig((_n, _at, signal) => new Promise<number>((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))));
    for await (const c of r.tts.speak(TEXT, opts, new AbortController().signal)) void c;
    await r.clock.advance(2000);
    expect(r.signals[0]!.aborted).toBe(false);
    await r.clock.advance(5000);
    expect(r.signals[0]!.aborted).toBe(true);
    expect(r.times.length).toBeGreaterThanOrEqual(1);
  });
});

describe('a stalled network never holds voice mode', () => {
  /** A transport that never answers and ignores the abort, as a captive portal can. */
  const silent = (seen: AbortSignal[]): StreamTransport => (_req, signal) => { seen.push(signal); return new Promise<StreamResponse>(() => {}); };

  test('a request whose headers do not come in 5 s fails as a network error, and is aborted', async () => {
    const clock = virtualClock();
    const seen: AbortSignal[] = [];
    const tts = new ElevenLabs({ key: () => KEY, transport: silent(seen), base: 'http://x', log: () => {}, schedule: clock.schedule, now: clock.now });
    let result = 'pending';
    void drain(tts.speak(TEXT, opts, new AbortController().signal)).then(() => { result = 'spoke'; }, (e: unknown) => { result = e instanceof TtsFailure ? e.code : 'other'; });
    await clock.advance(4900);
    expect(result).toBe('pending');
    await clock.advance(200);
    expect(result).toBe('network');
    expect(seen[0]!.aborted).toBe(true);
  });

  test('the voices list and the warm-up give up after 8 s overall, even with the headers in', async () => {
    const clock = virtualClock();
    const seen: AbortSignal[] = [];
    // The headers arrive at once; the body never ends.
    const transport: StreamTransport = async (_req, signal) => {
      seen.push(signal);
      return { status: 200, headers: {}, body: (async function* () { await new Promise(() => {}); yield new Uint8Array(0); })() };
    };
    const tts = new ElevenLabs({ key: () => KEY, transport, base: 'http://x', log: () => {}, schedule: clock.schedule, now: clock.now });
    let voices = 'pending';
    void tts.voices().then(() => { voices = 'listed'; }, (e: unknown) => { voices = e instanceof TtsFailure ? e.code : 'other'; });
    let warmed = false;
    void tts.warm('voice-1').then(() => { warmed = true; });
    await clock.advance(7900);
    expect(warmed).toBe(false);
    expect(voices).toBe('pending');
    await clock.advance(200);
    expect(voices).toBe('network');
    expect(warmed).toBe(true);
    expect(seen.every((s) => s.aborted)).toBe(true);
  });
});

describe('quitting right after a cut sentence', () => {
  test('a stream aborted just before the flush has its history item deleted by that flush', async () => {
    const clock = virtualClock();
    const deletes: string[] = [];
    let close!: () => void;
    const transport: StreamTransport = async (req, signal) => {
      if (req.method === 'DELETE') { deletes.push(req.url); return { status: 200, headers: {} as Record<string, string>, body: (async function* () { /* empty */ })() }; }
      const closed = new Promise<void>((r) => { close = r; signal.addEventListener('abort', () => r(), { once: true }); });
      return {
        status: 200, headers: { 'history-item-id': 'h-cut' },
        // One chunk, then the response stays open until the request is aborted.
        body: (async function* () { yield new Uint8Array(2); await closed; })()
      };
    };
    const tts = new ElevenLabs({ key: () => KEY, transport, base: 'http://x', log: () => {}, schedule: clock.schedule, now: clock.now });
    const ac = new AbortController();
    const it = tts.speak(TEXT, opts, ac.signal)[Symbol.asyncIterator]();
    await it.next();
    // The voice is cut and the app quits in the same moment: the flush starts before the stream has wound down.
    ac.abort();
    const next = it.next().catch(() => undefined);
    let flushed = false;
    const flush = tts.flushDeletes().then(() => { flushed = true; });
    await next;
    await clock.advance(1900);
    expect(flushed).toBe(false);
    await clock.advance(200);
    await flush;
    expect(deletes).toEqual(['http://x/v1/history/h-cut']);
    expect(tts.hasPendingDeletes()).toBe(false);
    void close;
  });

  test('a sentence still streaming or a deletion still waiting counts as pending', async () => {
    const clock = virtualClock();
    const transport: StreamTransport = async (req) => (req.method === 'DELETE'
      ? { status: 200, headers: {} as Record<string, string>, body: (async function* () { /* empty */ })() }
      : { status: 200, headers: { 'history-item-id': 'h-p' }, body: (async function* () { yield new Uint8Array(2); })() });
    const tts = new ElevenLabs({ key: () => KEY, transport, base: 'http://x', log: () => {}, schedule: clock.schedule, now: clock.now });
    const it = tts.speak(TEXT, opts, new AbortController().signal)[Symbol.asyncIterator]();
    await it.next();
    expect(tts.hasPendingDeletes()).toBe(true);
    await it.next();
    expect(tts.hasPendingDeletes()).toBe(true);
    await clock.advance(2100);
    expect(tts.hasPendingDeletes()).toBe(false);
  });

  test('nothing in flight and nothing to delete: nothing pending', () => {
    const tts = new ElevenLabs({ key: () => KEY, transport: async () => ({ status: 200, headers: {}, body: (async function* () { /* empty */ })() }), base: 'http://x', log: () => {} });
    expect(tts.hasPendingDeletes()).toBe(false);
  });
});

describe('a sentence cut before its audio arrives', () => {
  /** A transport whose answer to the sentence waits for `answer`; what it was asked and how it was closed is recorded. */
  function slowHeaders() {
    const log: string[] = [];
    let answer!: () => void;
    const headersIn = new Promise<void>((r) => { answer = r; });
    let requestSignal: AbortSignal | null = null;
    const transport: StreamTransport = async (req, signal) => {
      if (req.method === 'DELETE') {
        log.push(`DELETE ${req.url.split('/').pop()} key=${req.headers['xi-api-key']}`);
        return { status: 200, headers: {} as Record<string, string>, body: (async function* () { /* empty */ })() };
      }
      requestSignal = signal;
      signal.addEventListener('abort', () => log.push('aborted'), { once: true });
      await headersIn;
      log.push('headers');
      return {
        status: 200, headers: { 'history-item-id': 'h-early' },
        body: (async function* () {
          try { yield new Uint8Array(2); await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true })); }
          finally { log.push('body closed'); }
        })()
      };
    };
    return { log, answer, transport, aborted: () => requestSignal?.aborted === true };
  }

  test('a hush while the headers are on their way waits for them, then closes the body and deletes the history item', async () => {
    const clock = virtualClock();
    const t = slowHeaders();
    const tts = new ElevenLabs({ key: () => KEY, transport: t.transport, base: 'http://x', log: () => {}, schedule: clock.schedule, now: clock.now });
    const ac = new AbortController();
    const chunks: Uint8Array[] = [];
    const done = (async () => { for await (const c of tts.speak(TEXT, opts, ac.signal)) chunks.push(c); })().catch(() => undefined);
    await clock.advance(10);
    ac.abort();
    await clock.advance(10);
    // The request is not cut before its headers: they carry the id the sentence is deleted by.
    expect(t.aborted()).toBe(false);
    expect(t.log).toEqual([]);
    t.answer();
    await done;
    expect(chunks).toEqual([]);
    expect(t.aborted()).toBe(true);
    expect(tts.hasPendingDeletes()).toBe(true);
    await clock.advance(2100);
    expect(t.log.filter((l) => l.startsWith('DELETE'))).toEqual([`DELETE h-early key=${KEY}`]);
    expect(tts.hasPendingDeletes()).toBe(false);
  });

  test('headers that never come are still given up at 5 s, hushed or not', async () => {
    const clock = virtualClock();
    const t = slowHeaders();
    const tts = new ElevenLabs({ key: () => KEY, transport: t.transport, base: 'http://x', log: () => {}, schedule: clock.schedule, now: clock.now });
    const ac = new AbortController();
    let result = 'pending';
    void drain(tts.speak(TEXT, opts, ac.signal)).then(() => { result = 'ended'; }, () => { result = 'failed'; });
    await clock.advance(10);
    ac.abort();
    await clock.advance(4900);
    expect(t.aborted()).toBe(false);
    await clock.advance(200);
    expect(t.aborted()).toBe(true);
    expect(result).not.toBe('pending');
    expect(tts.hasPendingDeletes()).toBe(false);
  });

  test('a sentence hushed before it was asked for is never sent', async () => {
    const t = slowHeaders();
    const tts = new ElevenLabs({ key: () => KEY, transport: t.transport, base: 'http://x', log: () => {} });
    const ac = new AbortController();
    ac.abort();
    expect(await drain(tts.speak(TEXT, opts, ac.signal))).toEqual([]);
    expect(t.log).toEqual([]);
    expect(tts.hasPendingDeletes()).toBe(false);
  });
});

describe('the key a deletion uses', () => {
  test('a history item is deleted with the key its sentence was made with, even after the key is removed', async () => {
    const clock = virtualClock();
    const deletes: string[] = [];
    const transport: StreamTransport = async (req) => {
      if (req.method === 'DELETE') { deletes.push(String(req.headers['xi-api-key'])); return { status: 200, headers: {} as Record<string, string>, body: (async function* () { /* empty */ })() }; }
      return { status: 200, headers: { 'history-item-id': 'h-k' }, body: (async function* () { yield new Uint8Array(2); })() };
    };
    let key: string | null = KEY;
    const tts = new ElevenLabs({ key: () => key, transport, base: 'http://x', log: () => {}, schedule: clock.schedule, now: clock.now });
    await drain(tts.speak(TEXT, opts, new AbortController().signal));
    // The key is removed in Settings right after the conversation.
    key = null;
    await clock.advance(2100);
    expect(deletes).toEqual([KEY]);
    expect(tts.hasPendingDeletes()).toBe(false);
  });
});
