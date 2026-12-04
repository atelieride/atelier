// Text to speech for voice mode, by ElevenLabs with the user's own API key. This is the only file that talks to that
// service: only the sentences that are spoken leave the machine, each one is deleted from the service's history once
// its audio has been read, and the key goes nowhere but the `xi-api-key` header of a request to an allowed host.
import { net, session, type Session } from 'electron';
import type { Settings } from '../../shared/settings';
import type { VoiceLang } from '../../shared/voice/languages';
import { devEnv } from '../dev-env';
import { eventChunks } from '../update-download';

export interface StreamResponse { status: number; headers: Record<string, string>; body: AsyncIterable<Uint8Array> }
export type StreamTransport = (
  req: { url: string; method: 'GET' | 'POST' | 'DELETE'; headers: Record<string, string>; body?: string },
  signal: AbortSignal
) => Promise<StreamResponse>;

export const ELEVEN_HOST = 'api.elevenlabs.io';
export const ELEVEN_BASE = `https://${ELEVEN_HOST}`;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** The hosts voice mode may reach: the service, plus the loopback host of the test server when a test sets one. */
export function voiceAllowHosts(): string[] {
  const hosts = [ELEVEN_HOST];
  const test = devEnv('ATELIER_TEST_VOICE_TTS_URL');
  if (test) {
    try {
      const u = new URL(test);
      if (LOOPBACK.has(u.hostname)) hosts.push(u.hostname);
    } catch { /* a malformed test URL allows nothing extra */ }
  }
  return hosts;
}

/**
 * The body, with `release` run once it ends in any way: read to the end, stopped early by the consumer, or failed. A
 * request nobody reads any more must be closed, or the server keeps generating audio for it.
 */
export async function* releaseOnEnd(body: AsyncIterable<Uint8Array>, release: () => void): AsyncGenerator<Uint8Array> {
  try {
    for await (const chunk of body) yield chunk;
  } finally {
    release();
  }
}

/**
 * Electron's net in a session of its own (`atelier-voice`): no cookies, cache or credentials shared with anything else,
 * every permission denied, and every request to a host outside `allowHosts` cancelled. Plain http only to a loopback
 * host. Redirects are not followed.
 */
export function electronStreamTransport(o: { allowHosts: readonly string[]; partition?: string }): StreamTransport {
  let ses: Session | null = null;
  const allowed = (raw: string): boolean => {
    try {
      const u = new URL(raw);
      if (!o.allowHosts.includes(u.hostname)) return false;
      return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname));
    } catch { return false; }
  };
  const voiceSession = () => {
    if (ses) return ses;
    ses = session.fromPartition(o.partition ?? 'atelier-voice', { cache: false });
    ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !allowed(d.url) }));
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
    return ses;
  };
  return (r, signal) => new Promise((resolve, reject) => {
    if (!allowed(r.url)) { reject(new Error('host not allowed')); return; }
    const req = net.request({
      url: r.url, method: r.method, redirect: 'manual', credentials: 'omit', useSessionCookies: false, cache: 'no-store',
      session: voiceSession()
    });
    for (const [k, v] of Object.entries(r.headers)) req.setHeader(k, v);
    let settled = false;
    // The abort hook stays after the response arrives: it closes the request under a body still being read.
    const onAbort = () => { req.abort(); settle(() => reject(new Error('aborted'))); };
    const settle = (f: () => void) => {
      if (settled) return;
      settled = true;
      f();
    };
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort, { once: true });
    req.on('redirect', (status) => {
      signal.removeEventListener('abort', onAbort);
      settle(() => resolve({ status, headers: {}, body: (async function* () { /* empty */ })() }));
      req.abort();
    });
    req.on('response', (res) => {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
      const body = releaseOnEnd(eventChunks(res, signal), () => { signal.removeEventListener('abort', onAbort); req.abort(); });
      settle(() => resolve({ status: res.statusCode, headers, body }));
    });
    req.on('error', () => { signal.removeEventListener('abort', onAbort); settle(() => reject(new Error('network error'))); });
    req.end(r.body);
  });
}

export type TtsError = 'key-rejected' | 'quota' | 'rate-limited' | 'network' | 'server';
export class TtsFailure extends Error {
  constructor(readonly code: TtsError) { super(`text to speech failed: ${code}`); this.name = 'TtsFailure'; }
}

const DELETE_FIRST_MS = 2000;
const DELETE_EVERY_MS = 2000;
const DELETE_TRIES = 6;
/** Each DELETE gives up on its own after this long. */
const DELETE_TIMEOUT_MS = 5000;
/** Once voice mode closes, deletions get this long overall. */
const FLUSH_CAP_MS = 10000;
/** How much of an error body is read to look for the quota marker. */
const ERROR_BODY_MAX = 8192;
/** A request whose response headers take longer than this has failed (a stalled network, a captive portal). */
const HEADERS_MS = 5000;
/** The voice list and the warm-up get this long overall, their bodies included. */
const READ_MS = 8000;

export interface ElevenLabsOptions {
  key: () => string | null;
  transport: StreamTransport;
  base: string;
  log: (m: string) => void;
  schedule?: (fn: () => void, ms: number) => void;
  /** The clock deletion times are measured on (default Date.now). */
  now?: () => number;
}

interface PendingDelete { done: Promise<void>; flush: (cap: AbortSignal) => void }

/**
 * A sentence whose stream has started and not ended: its history item, if any, is known only once it ends. A flush that
 * finds it in flight gives it its cap (`cap`), and `done` settles once the stream ended and its deletion with it.
 */
interface Flight { cap: AbortSignal | null; done: Promise<void>; land: (deleted: Promise<void> | null) => void }

function defaultSchedule(fn: () => void, ms: number): void {
  const t = setTimeout(fn, ms);
  t.unref?.();
}

async function readText(body: AsyncIterable<Uint8Array>, max: number): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const c of body) {
      parts.push(Buffer.from(c));
      size += c.length;
      if (size >= max) break;
    }
  } catch { /* a body that fails to arrive is read as what we have */ }
  return Buffer.concat(parts).toString('utf8');
}

async function discard(body: AsyncIterable<Uint8Array>): Promise<void> {
  try { for await (const c of body) void c; } catch { /* nothing to keep */ }
}

/** The error a failed response stands for. A body naming `quota_exceeded` wins over the status. */
function classify(status: number, body: string): TtsError {
  if ((status === 401 || status === 402 || status === 429) && body.includes('quota_exceeded')) return 'quota';
  if (status === 401 || status === 403) return 'key-rejected';
  if (status === 402) return 'quota';
  if (status === 429) return 'rate-limited';
  return 'server';
}

export class ElevenLabs {
  private readonly schedule: (fn: () => void, ms: number) => void;
  private readonly now: () => number;
  private readonly pending = new Set<PendingDelete>();
  private readonly flights = new Set<Flight>();

  constructor(private readonly o: ElevenLabsOptions) {
    this.schedule = o.schedule ?? defaultSchedule;
    this.now = o.now ?? Date.now;
  }

  /** The request's headers, with `key` when the caller took it already, else the key as it is now. */
  private headers(json: boolean, given?: string | null): Record<string, string> {
    const key = given === undefined ? this.o.key() : given;
    if (!key) throw new TtsFailure('key-rejected');
    return json ? { 'xi-api-key': key, 'content-type': 'application/json' } : { 'xi-api-key': key };
  }

  /**
   * One request. It runs on a controller of its own that the caller's abort reaches, and so does its deadline: headers
   * that don't arrive in 5 s abort it and fail it as a network error, even through a transport that never answers.
   * `holdAbort`: the caller's abort reaches it only once its headers are in (a sentence's headers carry the history id
   * it is deleted by); the deadline still bounds the wait.
   */
  private async call(
    method: 'GET' | 'POST' | 'DELETE', path: string, signal: AbortSignal, body?: string,
    o: { key?: string | null; holdAbort?: boolean } = {}
  ): Promise<StreamResponse> {
    const headers = this.headers(method === 'POST', o.key);
    const ac = new AbortController();
    let forward = o.holdAbort !== true;
    if (signal.aborted) { if (forward) ac.abort(); } else signal.addEventListener('abort', () => { if (forward) ac.abort(); }, { once: true });
    let answered = false;
    let late = false;
    const deadline = new Promise<never>((_, reject) => {
      this.schedule(() => {
        if (answered) return;
        late = true;
        ac.abort();
        reject(new TtsFailure('network'));
      }, HEADERS_MS);
    });
    let res: StreamResponse;
    try {
      res = await Promise.race([this.o.transport({ url: `${this.o.base}${path}`, method, headers, body }, ac.signal), deadline]);
    } catch (e) {
      if (late) { this.o.log(`tts ${method} failed: no answer in time`); throw new TtsFailure('network'); }
      if (signal.aborted) throw e;
      this.o.log(`tts ${method} failed: network`);
      throw new TtsFailure('network');
    } finally {
      answered = true;
      // From here on the caller's abort closes the request; one that came while the headers were on their way, now.
      forward = true;
      if (signal.aborted) ac.abort();
    }
    if (res.status >= 200 && res.status < 300) return res;
    const text = await readText(res.body, ERROR_BODY_MAX);
    const code = classify(res.status, text);
    this.o.log(`tts ${method} ${path.startsWith('/v1/history') ? 'history' : path.split('?')[0]!.split('/').slice(0, 3).join('/')} status ${res.status}: ${code}`);
    throw new TtsFailure(code);
  }

  speak(
    text: string,
    o: { voice: string; model: Settings['voiceElevenModel']; lang: VoiceLang; previous?: string; next?: string },
    signal: AbortSignal
  ): AsyncIterable<Uint8Array> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return (async function* () {
      // A sentence hushed before it was asked for is never sent.
      if (signal.aborted) return;
      let historyId: string | undefined;
      let started = false;
      // The key the sentence is made with is the one its history item is deleted with: removing the key from Settings
      // right after a conversation still lets the deletions go through.
      const key = self.o.key();
      const flight = self.fly();
      try {
        const path = `/v1/text-to-speech/${encodeURIComponent(o.voice)}/stream?output_format=pcm_24000&enable_logging=false`;
        // A hush while the headers are on their way waits for them (5 s at most): they carry the history id, so the
        // sentence can be deleted. Its audio is then closed unread.
        // The sentences heard just before and coming just after are context, not spoken: with them the voice carries a
        // reply's tone across its requests instead of starting each one afresh.
        const body: Record<string, string> = { text, model_id: o.model, language_code: o.lang };
        if (o.previous) body.previous_text = o.previous;
        if (o.next) body.next_text = o.next;
        const res = await self.call('POST', path, signal, JSON.stringify(body), { key, holdAbort: true });
        started = true;
        historyId = res.headers['history-item-id'];
        if (!historyId) self.o.log('tts: the response carried no history item id; nothing to delete');
        if (signal.aborted) return;
        try {
          for await (const chunk of res.body) yield chunk;
        } catch (e) {
          if (signal.aborted) return;
          self.o.log('tts stream failed: network');
          throw new TtsFailure('network');
        }
      } finally {
        flight.land(started && historyId && key ? self.deleteLater(historyId, key, flight.cap) : null);
      }
    })();
  }

  /** Whether anything is left to delete: a deletion waiting, or a sentence still streaming that will leave one. */
  hasPendingDeletes(): boolean { return this.pending.size > 0 || this.flights.size > 0; }

  async voices(): Promise<{ id: string; name: string; langs: string[] }[]> {
    const ac = new AbortController();
    return this.within(ac, async () => {
      const res = await this.call('GET', '/v1/voices', ac.signal);
      let json: unknown;
      try { json = JSON.parse(await readText(res.body, 4 * 1024 * 1024)); } catch { throw new TtsFailure('server'); }
      return this.voiceList(json);
    });
  }

  private voiceList(json: unknown): { id: string; name: string; langs: string[] }[] {
    const list = (json as { voices?: unknown })?.voices;
    if (!Array.isArray(list)) throw new TtsFailure('server');
    const out: { id: string; name: string; langs: string[] }[] = [];
    for (const v of list as Record<string, unknown>[]) {
      if (typeof v?.voice_id !== 'string') continue;
      const langs: string[] = [];
      const add = (l: unknown) => { if (typeof l === 'string' && l && !langs.includes(l)) langs.push(l); };
      add((v.labels as { language?: unknown } | undefined)?.language);
      const verified = v.verified_languages;
      if (Array.isArray(verified)) for (const e of verified) add((e as { language?: unknown } | null)?.language);
      out.push({ id: v.voice_id, name: typeof v.name === 'string' ? v.name : v.voice_id, langs });
    }
    return out;
  }

  /** Opens the connection with a cheap read of the voice. Best effort: a failure here is the first speak's to report. */
  async warm(voice: string): Promise<void> {
    const ac = new AbortController();
    try {
      await this.within(ac, async () => {
        const res = await this.call('GET', `/v1/voices/${encodeURIComponent(voice)}`, ac.signal);
        await discard(res.body);
      });
    } catch { /* logged by call */ }
  }

  /** Runs `job` with 8 s overall: past that `ac` is aborted and it fails as a network error, whatever it waits on. */
  private within<T>(ac: AbortController, job: () => Promise<T>): Promise<T> {
    let over = false;
    const deadline = new Promise<never>((_, reject) => {
      this.schedule(() => {
        if (over) return;
        ac.abort();
        this.o.log('tts read failed: no answer in time');
        reject(new TtsFailure('network'));
      }, READ_MS);
    });
    return Promise.race([job(), deadline]).finally(() => { over = true; });
  }

  /** A sentence's stream has started: it is pending until it ends and its deletion, if it leaves one, is done. */
  private fly(): Flight {
    const f = { cap: null } as Flight;
    f.done = new Promise<void>((resolve) => {
      f.land = (deleted) => { this.flights.delete(f); resolve(deleted ?? undefined); };
    });
    this.flights.add(f);
    return f;
  }

  /**
   * Closes the pending deletions: they stop waiting on the scheduler but keep their timing (a history item appears a
   * second or two after its audio ends, so an earlier try would only get a 404): the first try no earlier than 2 s
   * after its stream ended, later ones 2 s apart. A sentence still streaming now (cut a moment ago, its request winding
   * down) joins: its deletion, registered when its stream ends, runs under this flush. Everything stops 10 s after this
   * call. Resolves when every deletion is done or the cap is reached.
   */
  async flushDeletes(): Promise<void> {
    const all = [...this.pending];
    const flying = [...this.flights];
    if (all.length === 0 && flying.length === 0) return;
    const cap = new AbortController();
    this.schedule(() => cap.abort(), FLUSH_CAP_MS);
    for (const p of all) p.flush(cap.signal);
    for (const f of flying) f.cap ??= cap.signal;
    const capped = new Promise<void>((r) => cap.signal.addEventListener('abort', () => r(), { once: true }));
    await Promise.race([Promise.all([...all.map((p) => p.done), ...flying.map((f) => f.done)]), capped]);
    cap.abort();
  }

  /** Deletes the history item later, with `key`; under a flush's cap (`cap`) at once, keeping the timing. */
  private deleteLater(id: string, key: string, cap: AbortSignal | null = null): Promise<void> {
    const endedAt = this.now();
    const st: { cap: AbortSignal | null } = { cap: null };
    let wake: (() => void) | null = null;
    const entry: PendingDelete = {
      flush: (c) => { st.cap = c; c.addEventListener('abort', () => wake?.(), { once: true }); wake?.(); },
      done: (async () => {
        let lastStatus = 0;
        let due = endedAt + DELETE_FIRST_MS;
        for (let n = 1; n <= DELETE_TRIES; n++) {
          // Wait through the scheduler; a flush cuts the wait short, then only what is left of the time is waited.
          const wait = (ms: number) => new Promise<void>((r) => { wake = r; this.schedule(r, ms); });
          await wait(n === 1 ? DELETE_FIRST_MS : DELETE_EVERY_MS);
          wake = null;
          while (st.cap && !st.cap.aborted && due - this.now() > 0) await wait(due - this.now());
          wake = null;
          if (st.cap?.aborted) break;
          const tryStart = this.now();
          due = tryStart + DELETE_EVERY_MS;
          const ac = new AbortController();
          const stop = () => ac.abort();
          st.cap?.addEventListener('abort', stop, { once: true });
          this.schedule(stop, DELETE_TIMEOUT_MS);
          let status = 0;
          try {
            const res = await this.o.transport({
              url: `${this.o.base}/v1/history/${encodeURIComponent(id)}`, method: 'DELETE', headers: this.headers(false, key)
            }, ac.signal);
            status = res.status;
            await discard(res.body);
          } catch { /* retried below */ }
          st.cap?.removeEventListener('abort', stop);
          lastStatus = status;
          this.o.log(`tts history ${id} delete try ${n}: status ${status}`);
          if (status >= 200 && status < 300) return;
        }
        this.o.log(`tts history ${id} not deleted: gave up, last status ${lastStatus}`);
      })().catch(() => undefined).finally(() => { this.pending.delete(entry); })
    };
    this.pending.add(entry);
    if (cap) entry.flush(cap);
    return entry.done;
  }
}
