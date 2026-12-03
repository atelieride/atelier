import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { posixTest } from '../../../tests/support/platform';
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings';
import type { DictationStatus, LiveDictationEvent } from '@shared/dictation';
import type { SpeechCommand, SpeechErrorCode, SpeechEvent } from '@shared/speech/protocol';
import type { SpeechHelper } from '../speech/helper';
import { DictationService, type ServiceDeps } from './service';
import { vocabularyWords } from './vocabulary';

const FAKE = resolve(__dirname, '../../../tests/fixtures/fake-whisper.mjs');
const services: DictationService[] = [];
afterEach(() => { for (const s of services.splice(0)) s.dispose(); delete process.env.FAKE_WHISPER_NOSPEECH; delete process.env.FAKE_WHISPER_CRASH_ALWAYS; });

/** Home with a fake model already verified (file + .ok marker consistent with the spec). */
function home(withModel = true) {
  const h = mkdtempSync(join(tmpdir(), 'atl-dict-'));
  const spec = { file: 'm.bin', url: 'http://127.0.0.1:9/m.bin', size: 3, sha256: 'a'.repeat(64) };
  if (withModel) {
    mkdirSync(join(h, 'models'), { recursive: true });
    writeFileSync(join(h, 'models', 'm.bin'), 'abc');
    writeFileSync(join(h, 'models', 'm.bin.ok'), spec.sha256);
  }
  return { h, spec };
}

const NO_SPEECH: ServiceDeps['speech'] = { helper: null, supported: false, systemLocale: () => 'en-US' };

function make(o: { settings?: Partial<Settings>; withModel?: boolean; polish?: (s: string) => Promise<string>; claude?: string | null; speech?: ServiceDeps['speech']; mic?: DictationStatus['mic']; voiceLive?: () => boolean } = {}) {
  const { h, spec } = home(o.withModel ?? true);
  const statuses: DictationStatus[] = [];
  const settings: Settings = { ...DEFAULT_SETTINGS, dictationEnabled: true, ...o.settings };
  const s = new DictationService({
    home: h, settings: () => settings, binPath: FAKE, modelSpec: spec,
    micStatus: () => o.mic ?? 'granted', askMic: async () => true,
    claudeBin: () => (o.claude === undefined ? '/fake/claude' : o.claude),
    polishRun: async (_b, _a, input) => (o.polish ?? (async (x) => x.toUpperCase()))(/<dictation>\n([\s\S]*)\n<\/dictation>/.exec(input)![1]!),
    onStatus: (st) => statuses.push(st),
    speech: o.speech ?? NO_SPEECH,
    ...(o.voiceLive ? { voiceLive: o.voiceLive } : {})
  });
  services.push(s);
  return { s, statuses, settings };
}

const ctx = { sessions: ['Fix login'], branch: 'main', files: ['src/a.ts'], identifiers: ['parseLine'] };
const second = new Int16Array(16000);

test('status: microphone, model ready, engine off until needed, polish available', () => {
  const { s } = make();
  expect(s.status()).toEqual({ mic: 'granted', model: { state: 'ready' }, engine: 'off', polish: 'available', engineKind: 'whisper', apple: { available: false, locale: null, model: 'unknown' } });
  expect(make({ withModel: false }).s.status().model.state).toBe('missing');
  expect(make({ claude: null }).s.status().polish).toBe('unavailable');
});

// POSIX: POSIX account fixtures and #! fake binaries.
posixTest('the polish runs with the Claude account it is given', async () => {
  const dirs: (string | undefined)[] = [];
  const { h, spec } = home(true);
  const s = new DictationService({
    home: h, settings: () => ({ ...DEFAULT_SETTINGS, dictationEnabled: true }), binPath: FAKE, modelSpec: spec,
    micStatus: () => 'granted', askMic: async () => true, claudeBin: () => '/fake/claude',
    polishRun: async (_b, _a, input, _t, dir) => { dirs.push(dir); return /<dictation>\n([\s\S]*)\n<\/dictation>/.exec(input)![1]!; },
    onStatus: () => {},
    speech: NO_SPEECH
  });
  services.push(s);
  await s.transcribe(second, false, ctx, null, '/Users/x/.claude_ops');
  await s.transcribe(second, false, ctx);
  expect(dirs).toEqual(['/Users/x/.claude_ops', undefined]);
});

// POSIX: POSIX account fixtures and #! fake binaries.
posixTest('transcribes with the vocabulary as a hint and polishes', async () => {
  const { s } = make({ settings: { dictationLanguage: 'it' } });
  const r = await s.transcribe(second, false, ctx);
  expect(r).toEqual({ text: 'LANG=IT N=16000 PROMPT=PARSELINE, SRC, A.TS, FIX LOGIN, MAIN, ATELIER, CLAUDE.MD, CLAUDE', polished: true });
});

test('raw on request, or with polish off: no call to Claude', async () => {
  let calls = 0;
  const polish = async (x: string) => { calls++; return x; };
  expect((await make({ polish }).s.transcribe(second, true, ctx)).polished).toBe(false);
  expect((await make({ polish, settings: { dictationPolish: false } }).s.transcribe(second, false, ctx)).polished).toBe(false);
  expect(calls).toBe(0);
});

// POSIX: POSIX account fixtures and #! fake binaries.
posixTest('polish failed: raw text with a warning', async () => {
  const r = await make({ polish: async () => { throw new Error('boom'); } }).s.transcribe(second, false, ctx);
  expect(r.polished).toBe(false);
  expect(r.warning).toBe('not-polished');
  expect(r.text).toMatch(/^lang= n=16000/);
});

// POSIX: POSIX account fixtures and #! fake binaries.
posixTest('silence: no text, no-speech warning', async () => {
  process.env.FAKE_WHISPER_NOSPEECH = '0.9';
  expect(await make().s.transcribe(second, false, ctx)).toEqual({ text: '', polished: false, warning: 'no-speech' });
});

test('engine that always crashes: engine-error warning, no exceptions', async () => {
  process.env.FAKE_WHISPER_CRASH_ALWAYS = '1';
  const r = await make().s.transcribe(second, false, ctx);
  expect(r).toEqual({ text: '', polished: false, warning: 'engine-error' });
});

// POSIX: POSIX account fixtures and #! fake binaries.
posixTest('long dictation with a silent window: the speech is kept, not everything thrown away', async () => {
  process.env.FAKE_WHISPER_SEGMENTS = JSON.stringify([{ text: ' Prima parte.', noSpeech: 0.02 }, { text: ' you', noSpeech: 0.95 }, { text: ' Seconda parte.', noSpeech: 0.1 }]);
  try {
    const r = await make({ settings: { dictationPolish: false } }).s.transcribe(second, false, ctx);
    expect(r).toEqual({ text: 'Prima parte. Seconda parte.', polished: false });
  } finally {
    delete process.env.FAKE_WHISPER_SEGMENTS;
  }
});

// Apple's live engine, through a fake speech helper that answers in order, as the real one does: each command's answer
// comes a tick later, after the answers to the commands sent before it.
type Model = 'installed' | 'supported' | 'unsupported';
class FakeHelper implements Pick<SpeechHelper, 'on' | 'send' | 'prepare' | 'assets' | 'installAssets' | 'capturing' | 'quit' | 'leased' | 'lease'> {
  sent: SpeechCommand[] = [];
  prepared: string[] = [];
  asked: string[] = [];
  installs: string[] = [];
  quits = 0;
  private leases = 0;
  /** Languages macOS lists as installed that the recognizer still refuses to load (prepare answers assets-missing). */
  refused = new Set<string>();
  /** Set: every prepare answers this error. */
  prepareFails: SpeechErrorCode | null = null;
  /** Set: an install waits for the test to report progress and finish it. */
  hold = false;
  install: { progress: (p: number) => void; done: (ok: boolean, message?: string) => void } | null = null;
  private listeners = new Set<(e: SpeechEvent) => void>();
  private isCapturing = false;
  constructor(public models: Record<string, Model>) {}
  on(l: (e: SpeechEvent) => void): () => void { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  send(c: SpeechCommand): void {
    this.sent.push(c);
    if (c.t === 'start') this.later(() => this.emit({ t: 'listening' }));
    if (c.t === 'stop' || c.t === 'cancel') this.later(() => this.emit({ t: 'stopped', cancelled: c.t === 'cancel' }));
  }
  prepare(locale: string): Promise<'ready' | SpeechErrorCode> {
    this.prepared.push(locale);
    const m = this.models[locale];
    const answer = this.prepareFails ?? (this.isCapturing ? 'busy' : m === 'installed' && !this.refused.has(locale) ? 'ready' : m === 'unsupported' || !m ? 'locale-unsupported' : 'assets-missing');
    return new Promise((r) => this.later(() => r(answer)));
  }
  assets(locale: string): Promise<Model> { this.asked.push(locale); return Promise.resolve(this.models[locale] ?? 'unsupported'); }
  installAssets(locale: string, onProgress: (p: number) => void, onError?: (text: string) => void): Promise<boolean> {
    this.installs.push(locale);
    return new Promise((resolve) => {
      const done = (ok: boolean, message?: string) => { if (!ok && message) onError?.(message); if (ok) { this.models[locale] = 'installed'; this.refused.delete(locale); } this.install = null; resolve(ok); };
      if (this.hold) this.install = { progress: onProgress, done };
      else done(true);
    });
  }
  capturing(): boolean { return this.isCapturing; }
  // As the real helper: a quit is no quit while a lease is held.
  quit(): void { if (this.leases === 0) this.quits++; }
  lease(): () => void { this.leases++; let done = false; return () => { if (!done) { done = true; this.leases--; } }; }
  leased(): boolean { return this.leases > 0; }
  emit(...events: SpeechEvent[]): void {
    for (const e of events) {
      if (e.t === 'listening') this.isCapturing = true;
      if (e.t === 'stopped') this.isCapturing = false;
      for (const l of [...this.listeners]) l(e);
    }
  }
  private later(f: () => void): void { setTimeout(f, 0); }
}

const apple = (h: FakeHelper, systemLocale = 'it-IT'): ServiceDeps['speech'] => ({ helper: h as unknown as SpeechHelper, supported: true, systemLocale: () => systemLocale });
const settle = () => new Promise((r) => setTimeout(r, 20));

/** A service on Apple's engine, its first look at the models done and its warm-up through. */
async function onApple(o: Parameters<typeof make>[0] & { models?: Record<string, Model> } = {}) {
  const { models, settings, ...rest } = o;
  const h = new FakeHelper(models ?? { 'it-IT': 'installed' });
  const m = make({ ...rest, settings: { dictationLanguage: 'it', ...settings }, speech: apple(h) });
  m.s.warmIfReady();
  await vi.waitFor(() => expect(m.s.status().engineKind).toBe('apple'));
  await settle();
  h.sent = [];
  h.prepared = [];
  return { ...m, h };
}

posixTest('status: Apple when available and installed, whisper meanwhile, unsupported locale falls back', async () => {
  // The system's language has no model at Apple: the next candidate, Italian, is installed and taken.
  const h = new FakeHelper({ 'de-DE': 'unsupported', 'it-IT': 'installed' });
  const { s } = make({ speech: apple(h, 'de-DE') });
  // Until Apple has answered, whisper (ready) is the engine.
  expect(s.status()).toMatchObject({ engineKind: 'whisper', apple: { available: true, locale: null, model: 'unknown' } });
  s.warmIfReady();
  await vi.waitFor(() => expect(s.status().engineKind).toBe('apple'));
  expect(h.asked).toEqual(['de-DE', 'it-IT']);
  expect(s.status().apple).toEqual({ available: true, locale: 'it-IT', model: 'installed' });
  // The warm-up loads Apple's language instead of whisper.
  await vi.waitFor(() => expect(h.prepared).toEqual(['it-IT']));
  expect(h.prepared).toEqual(['it-IT']);
  expect(s.status().engine).toBe('off');

  // Nothing Apple supports: no language, and whisper (ready) stays the engine.
  const none = make({ speech: apple(new FakeHelper({}), 'de-DE') }).s;
  none.warmIfReady();
  await vi.waitFor(() => expect(none.status().apple).toEqual({ available: true, locale: null, model: 'unsupported' }));
  expect(none.status().engineKind).toBe('whisper');

  // A supported language whose model is missing, with whisper chosen: whisper, and Apple is not asked at all.
  const w = new FakeHelper({ 'it-IT': 'supported' });
  const chosen = make({ settings: { dictationEngine: 'whisper' }, speech: apple(w) }).s;
  chosen.warmIfReady();
  await settle();
  expect(chosen.status().engineKind).toBe('whisper');
  expect(w.asked).toEqual([]);

  // No helper, or a macOS without Apple's recognizer: Apple is not available and never asked.
  expect(make({ speech: { helper: null, supported: true, systemLocale: () => 'it-IT' } }).s.status()).toMatchObject({ engineKind: 'whisper', apple: { available: false, locale: null, model: 'unknown' } });
  const old = new FakeHelper({ 'it-IT': 'installed' });
  const o = make({ speech: { ...apple(old), supported: false } }).s;
  o.warmIfReady();
  await settle();
  expect(o.status()).toMatchObject({ engineKind: 'whisper', apple: { available: false, model: 'unknown' } });
  expect(old.asked).toEqual([]);
});

test('auto with whisper ready and Apple\'s model missing installs Apple\'s model once per run, then moves to Apple', async () => {
  const h = new FakeHelper({ 'it-IT': 'supported' });
  h.hold = true;
  const { s, statuses } = make({ settings: { dictationLanguage: 'it' }, speech: apple(h) });
  s.warmIfReady();
  await vi.waitFor(() => expect(h.installs).toEqual(['it-IT']));
  // Meanwhile whisper keeps dictating.
  expect(s.status()).toMatchObject({ engineKind: 'whisper', apple: { locale: 'it-IT', model: 'installing' } });
  h.install!.progress(0.4);
  expect(statuses.at(-1)!.apple).toEqual({ available: true, locale: 'it-IT', model: 'installing', progress: 0.4 });
  h.install!.done(true);
  await vi.waitFor(() => expect(s.status().engineKind).toBe('apple'));
  expect(s.status().apple).toEqual({ available: true, locale: 'it-IT', model: 'installed' });
  await vi.waitFor(() => expect(h.prepared).toEqual(['it-IT']));
  s.warmIfReady();
  await settle();
  expect(h.installs).toEqual(['it-IT']);

  // An install that failed is not tried again in this run: whisper stays.
  const f = new FakeHelper({ 'it-IT': 'supported' });
  f.hold = true;
  const t = make({ settings: { dictationLanguage: 'it' }, speech: apple(f) }).s;
  t.warmIfReady();
  await vi.waitFor(() => expect(f.installs).toEqual(['it-IT']));
  f.install!.done(false);
  await vi.waitFor(() => expect(t.status().apple.model).toBe('missing'));
  t.warmIfReady();
  await settle();
  expect(f.installs).toEqual(['it-IT']);
  expect(t.status().engineKind).toBe('whisper');

  // Whisper not ready (a new user) or Apple chosen: nothing installs by itself; Apple's step is the engine's.
  for (const o of [{ withModel: false }, { settings: { dictationLanguage: 'it' as const, dictationEngine: 'apple' as const } }]) {
    const n = new FakeHelper({ 'it-IT': 'supported' });
    const u = make({ settings: { dictationLanguage: 'it' }, ...o, speech: apple(n) }).s;
    u.warmIfReady();
    await vi.waitFor(() => expect(u.status().apple.model).toBe('missing'));
    await settle();
    expect(n.installs).toEqual([]);
    expect(u.status().engineKind).toBe('apple');
    // Settings' Install: the model goes in and Apple is ready.
    await u.installAppleModel();
    expect(n.installs).toEqual(['it-IT']);
    expect(u.status().apple).toEqual({ available: true, locale: 'it-IT', model: 'installed' });
  }
});

test('a failed install of Apple\'s model says why in the status, until an install works', async () => {
  const h = new FakeHelper({ 'it-IT': 'supported' });
  h.hold = true;
  const { s } = make({ settings: { dictationLanguage: 'it', dictationEngine: 'apple' }, speech: apple(h) });
  s.warmIfReady();
  await vi.waitFor(() => expect(s.status().apple.model).toBe('missing'));
  expect(s.status().apple.error).toBeUndefined();
  const first = s.installAppleModel();
  await vi.waitFor(() => expect(h.install).not.toBeNull());
  h.install!.done(false, 'No space left on device');
  await first;
  expect(s.status().apple).toEqual({ available: true, locale: 'it-IT', model: 'missing', error: 'No space left on device' });
  // A new try starts clean; one that fails without a message still fails, with an empty one.
  const second = s.installAppleModel();
  await vi.waitFor(() => expect(h.install).not.toBeNull());
  expect(s.status().apple.error).toBeUndefined();
  h.install!.done(false);
  await second;
  expect(s.status().apple.error).toBe('');
  const third = s.installAppleModel();
  await vi.waitFor(() => expect(h.install).not.toBeNull());
  h.install!.done(true);
  await third;
  expect(s.status().apple).toEqual({ available: true, locale: 'it-IT', model: 'installed' });
});

posixTest('whisper stays loaded only while it is the engine: once Apple takes over, keep-loaded always no longer holds it', async () => {
  const h = new FakeHelper({ 'it-IT': 'supported' });
  h.hold = true;
  const { s } = make({ settings: { dictationLanguage: 'it', dictationKeepLoaded: 'always' }, speech: apple(h) });
  s.warmIfReady();
  await vi.waitFor(() => expect(h.installs).toEqual(['it-IT']));
  await vi.waitFor(() => expect(s.status().engine).toBe('ready'));
  h.install!.done(true);
  await vi.waitFor(() => expect(s.status().engineKind).toBe('apple'));
  await vi.waitFor(() => expect(s.status().engine).toBe('off'));
});

test('an install that ends after dictation was turned off leaves the helper stopped', async () => {
  const h = new FakeHelper({ 'it-IT': 'supported' });
  h.hold = true;
  const { s, settings } = make({ settings: { dictationLanguage: 'it', dictationEngine: 'apple' }, speech: apple(h) });
  s.warmIfReady();
  await vi.waitFor(() => expect(s.status().apple.model).toBe('missing'));
  const install = s.installAppleModel();
  await vi.waitFor(() => expect(h.install).not.toBeNull());
  const prev = { ...settings };
  settings.dictationEnabled = false;
  s.settingsChanged(prev);
  const asked = h.asked.length;
  h.install!.done(true);
  await install;
  await settle();
  expect(h.asked).toHaveLength(asked);
  expect(h.prepared).toEqual([]);
});

test('a model macOS lists but the recognizer refuses to load is offered for install again, until the install reserves it', async () => {
  const h = new FakeHelper({ 'it-IT': 'installed' });
  h.refused.add('it-IT');
  const { s } = make({ settings: { dictationLanguage: 'it', dictationEngine: 'apple' }, speech: apple(h) });
  s.warmIfReady();
  await vi.waitFor(() => expect(s.status().apple).toEqual({ available: true, locale: 'it-IT', model: 'missing' }));
  // The next look still says installed: it is not believed.
  s.warmIfReady();
  await settle();
  expect(s.status().apple.model).toBe('missing');
  expect(await s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual({ ok: false, reason: 'not-ready' });
  await s.installAppleModel();
  expect(s.status().apple.model).toBe('installed');
  await settle();
  expect(await s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual({ ok: true });
});

test('liveStart sends the vocabulary as context, then start; volatile/final/level/stopped arrive as pending/firm/level/ended', async () => {
  const { s, h } = await onApple();
  const got: LiveDictationEvent[] = [];
  expect(await s.liveStart({ send: (e) => got.push(e), context: ctx, project: 'atelier' })).toEqual({ ok: true });
  // The language is (re)loaded first: the helper may have quit while idle.
  expect(h.prepared).toEqual(['it-IT']);
  const words = vocabularyWords({ project: 'atelier', ...ctx });
  expect(words.slice(-4)).toEqual(['atelier', 'Atelier', 'CLAUDE.md', 'Claude']);
  expect(h.sent).toEqual([{ t: 'context', words }, { t: 'start', mode: 'dictation' }]);
  await settle();
  h.emit({ t: 'mic', device: 'Mic', rate: 48000 }, { t: 'level', db: -35 }, { t: 'volatile', text: 'apri una' }, { t: 'final', text: 'Apri una pull request.' });
  s.liveStop();
  expect(h.sent.at(-1)).toEqual({ t: 'stop' });
  h.emit({ t: 'final', text: 'E basta.' });
  await settle();
  expect(got).toEqual([
    { kind: 'level', level: 0.5 }, { kind: 'pending', text: 'apri una' }, { kind: 'firm', text: 'Apri una pull request.' },
    { kind: 'firm', text: 'E basta.' }, { kind: 'ended', cancelled: false }
  ]);
});

test('a prepare that fails with an internal error is an error on the pill, not a missing step', async () => {
  const { s, h } = await onApple();
  h.prepareFails = 'internal';
  const got: LiveDictationEvent[] = [];
  expect(await s.liveStart({ send: (e) => got.push(e), context: ctx, project: null })).toEqual({ ok: true });
  expect(got).toEqual([{ kind: 'error', code: 'internal' }, { kind: 'ended', cancelled: false }]);
  expect(h.sent).toEqual([]);
  // Anything else the language load says is still a step to take.
  h.prepareFails = 'locale-unsupported';
  expect(await s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual({ ok: false, reason: 'not-ready' });
});

test('a second liveStart while live is busy; cancel ends with cancelled; polish never runs with Apple', async () => {
  let polished = 0;
  const { s, h } = await onApple({ polish: async (x) => { polished++; return x; } });
  const got: LiveDictationEvent[] = [];
  expect(await s.liveStart({ send: (e) => got.push(e), context: ctx, project: null })).toEqual({ ok: true });
  expect(await s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual({ ok: false, reason: 'busy' });
  expect(h.sent.filter((c) => c.t === 'start')).toHaveLength(1);
  await settle();
  h.emit({ t: 'final', text: 'Resta.' });
  s.liveCancel();
  expect(h.sent.at(-1)).toEqual({ t: 'cancel' });
  await settle();
  expect(got).toEqual([{ kind: 'firm', text: 'Resta.' }, { kind: 'ended', cancelled: true }]);
  expect(polished).toBe(0);
});

test('a late stopped from a cancelled dictation never ends the next one', async () => {
  const { s, h } = await onApple();
  const first: LiveDictationEvent[] = [];
  await s.liveStart({ send: (e) => first.push(e), context: ctx, project: null });
  // Cancelled before the helper has even said it listens: its listening and stopped are still to come.
  s.liveCancel();
  const next: LiveDictationEvent[] = [];
  expect(await s.liveStart({ send: (e) => next.push(e), context: ctx, project: null })).toEqual({ ok: true });
  await settle();
  expect(next).toEqual([]);
  s.liveStop();
  await settle();
  expect(next).toEqual([{ kind: 'ended', cancelled: false }]);
  expect(first).toEqual([{ kind: 'ended', cancelled: true }]);
  expect(h.sent.map((c) => c.t)).toEqual(['context', 'start', 'cancel', 'context', 'start', 'stop']);
});

posixTest('not ready (model missing) → not-ready, nothing sent to the helper', async () => {
  const h = new FakeHelper({ 'it-IT': 'supported' });
  const { s } = make({ settings: { dictationLanguage: 'it', dictationEngine: 'apple' }, speech: apple(h) });
  s.warmIfReady();
  await vi.waitFor(() => expect(s.status().apple.model).toBe('missing'));
  await settle();
  h.sent = [];
  h.prepared = [];
  expect(await s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual({ ok: false, reason: 'not-ready' });
  expect(h.sent).toEqual([]);
  expect(h.prepared).toEqual([]);

  // Nor without the microphone, with dictation off, on whisper, or without a helper.
  const notReady = { ok: false, reason: 'not-ready' };
  const noMic = await onApple({ mic: 'denied' });
  expect(await noMic.s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual(notReady);
  expect([noMic.h.sent, noMic.h.prepared]).toEqual([[], []]);

  const off = await onApple();
  const prev = { ...off.settings };
  off.settings.dictationEnabled = false;
  off.s.settingsChanged(prev);
  expect(await off.s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual(notReady);
  expect([off.h.sent, off.h.prepared]).toEqual([[], []]);

  const wh = new FakeHelper({ 'it-IT': 'installed' });
  const ws = make({ settings: { dictationEngine: 'whisper' }, speech: apple(wh) }).s;
  ws.warmIfReady();
  await settle();
  expect(await ws.liveStart({ send: () => {}, context: ctx, project: null })).toEqual(notReady);
  expect([wh.sent, wh.prepared]).toEqual([[], []]);

  expect(await make().s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual(notReady);
});

test('a change of engine, language or dictation on/off looks at Apple\'s models again; other settings don\'t', async () => {
  const { s, h, settings } = await onApple({ models: { 'it-IT': 'installed', 'en-US': 'installed' } });
  h.asked = [];
  let prev = { ...settings };
  settings.dictationLanguage = 'en';
  s.settingsChanged(prev);
  await vi.waitFor(() => expect(s.status().apple.locale).toBe('en-US'));
  expect(h.asked).toEqual(['en-US']);
  await vi.waitFor(() => expect(h.prepared).toEqual(['en-US']));
  prev = { ...settings };
  settings.dictationAutoSend = !settings.dictationAutoSend;
  s.settingsChanged(prev);
  await settle();
  expect(h.asked).toEqual(['en-US']);

  // Dictation off: a live dictation is cancelled and the helper leaves.
  const got: LiveDictationEvent[] = [];
  await s.liveStart({ send: (e) => got.push(e), context: ctx, project: null });
  prev = { ...settings };
  settings.dictationEnabled = false;
  s.settingsChanged(prev);
  expect(got).toEqual([{ kind: 'ended', cancelled: true }]);
  expect(h.quits).toBe(1);
});

test('a settings change while voice is live leaves the helper running and its language loaded', async () => {
  const { s, h, settings } = await onApple({ models: { 'it-IT': 'installed', 'en-US': 'installed' } });
  const release = h.lease();
  const prev = { ...settings };
  settings.dictationEnabled = false;
  s.settingsChanged(prev);
  await settle();
  expect(h.quits).toBe(0);
  // Dictation back on, in another language: the model is looked at, but the helper is not told to load it over voice's.
  const off = { ...settings };
  settings.dictationEnabled = true;
  settings.dictationLanguage = 'en';
  s.settingsChanged(off);
  await settle();
  expect(h.prepared).toEqual([]);
  expect(h.sent).toEqual([]);
  release();
  s.warmIfReady();
  await vi.waitFor(() => expect(h.prepared).toEqual(['en-US']));
});

test('liveStart answers voice while voice mode is live, before anything is sent to the helper', async () => {
  let live = true;
  const { h, s } = await onApple({ voiceLive: () => live });
  expect(await s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual({ ok: false, reason: 'voice' });
  expect([h.sent, h.prepared]).toEqual([[], []]);
  live = false;
  expect(await s.liveStart({ send: () => {}, context: ctx, project: null })).toEqual({ ok: true });
});

test('dictation keeps the speech helper wanted only while it is on with Apple\'s engine', async () => {
  const { s, settings } = await onApple();
  expect(s.wantsHelper()).toBe(true);
  settings.dictationEngine = 'whisper';
  expect(s.wantsHelper()).toBe(false);
  settings.dictationEngine = 'apple';
  settings.dictationEnabled = false;
  expect(s.wantsHelper()).toBe(false);
  expect(make().s.wantsHelper()).toBe(false);
});
