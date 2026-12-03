import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import { ElevenLabs, TtsFailure, type StreamTransport } from './tts-eleven';

const KEY = 'test-key-not-a-real-secret';
const TEXT = 'A sentence that must never reach a log.';

/** A test-only transport on Node's fetch: streams the body as it arrives. */
const fetchTransport: StreamTransport = async (req, signal) => {
  const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  const reader = res.body?.getReader();
  const body = (async function* () {
    if (!reader) return;
    for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; }
  })();
  return { status: res.status, headers, body };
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

function make(base: string, over: { key?: () => string | null; schedule?: (fn: () => void, ms: number) => void } = {}) {
  const logs: string[] = [];
  const delays: number[] = [];
  const tts = new ElevenLabs({
    key: over.key ?? (() => KEY), transport: fetchTransport, base, log: (m) => logs.push(m),
    schedule: over.schedule ?? ((fn, ms) => { delays.push(ms); setTimeout(fn, 0); })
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

  test('flushDeletes runs a pending deletion now, without waiting for the schedule', async () => {
    const { base, seen } = await serve((_req, res, s) => {
      if (s.method === 'DELETE') { res.writeHead(200).end('{}'); return; }
      res.writeHead(200, { 'history-item-id': 'h4' }).end(Buffer.from([0, 0]));
    });
    const { tts } = make(base, { schedule: () => { /* never fires */ } });
    await drain(tts.speak(TEXT, opts, new AbortController().signal));
    expect(seen.filter((s) => s.method === 'DELETE')).toHaveLength(0);
    await tts.flushDeletes();
    expect(seen.filter((s) => s.method === 'DELETE')).toHaveLength(1);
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
