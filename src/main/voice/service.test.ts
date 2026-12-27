import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { VoiceView } from '@shared/api';
import type { TerminalInfo } from '@shared/protocol';
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings';
import type { SpeechEvent } from '@shared/speech/protocol';
import { phrase } from '@shared/voice/phrases';
import type { Header } from '@shared/voice/reply';
import type { Action, LiveState } from '@shared/voice/route';
import { SpeechHelper } from '../speech/helper';
import type { BridgeEvent } from './bridge';
import { helperVoiceIO, type VoiceIO } from './io';
import { TtsFailure } from './tts-eleven';
import { VoiceService, type VoiceBrain, type VoiceBridge, type VoiceDeps } from './service';

// The service runs on in-process fakes under fake timers, so its timing is exact; two tests at the end run it for real
// over the fake helper and the fake brain process.

const FAKE_SPEECH = resolve(__dirname, '../../../tests/fixtures/fake-speech.mjs');
const FAKE_BRAIN = resolve(__dirname, '../../../tests/fixtures/fake-voice-brain.mjs');
const win = process.platform === 'win32';

class FakeIO implements VoiceIO {
  calls: string[] = [];
  plays: { id: string; at: number; bytes: number }[] = [];
  says: { id: string; text: string }[] = [];
  started: { locale: string; voiceProcessing: boolean; words?: string[]; signal?: AbortSignal }[] = [];
  startError: string | null = null;
  /** The microphone fails while it opens: the helper says it is lost, then the start fails, as the real one does. */
  startLost = false;
  startDelayMs = 0;
  cueNeverPlays = false;
  /** The voice's own audio never ends by itself: it plays until something cuts it. */
  voiceNeverEnds = false;
  /** The voice's own audio says nothing by itself: the test tells when each clause starts and ends playing. */
  manualPlayback = false;
  /** Whether the helper process is up. */
  alive = true;
  private listeners = new Set<(e: SpeechEvent) => void>();
  private open = new Set<string>();
  /** What the helper says of the microphone it opened (whether the echo canceller is on), if anything. */
  mic: SpeechEvent | null = null;
  async start(o: { locale: string; voiceProcessing: boolean; words?: string[]; signal?: AbortSignal }): Promise<void> {
    this.calls.push('start');
    this.started.push(o);
    if (this.startDelayMs) await new Promise((r) => setTimeout(r, this.startDelayMs));
    if (this.startLost) {
      this.emit({ t: 'error', code: 'mic-lost', text: 'the microphone did not start' });
      throw new Error('speech helper error: mic-lost');
    }
    if (this.startError) throw new Error(this.startError);
    if (this.mic) this.emit(this.mic);
  }
  stop(): void { this.calls.push('stop'); }
  mute(muted: boolean, o?: { send?: boolean }): void { this.calls.push(muted ? (o?.send ? 'mute:send' : 'mute') : 'unmute'); }
  cue(id: string): void {
    this.calls.push(`cue:${id}`);
    if (this.cueNeverPlays) return;
    setTimeout(() => this.emit({ t: 'playing', id }), 0);
    setTimeout(() => this.emit({ t: 'played', id }), 40);
  }
  play(id: string, pcm: Uint8Array): void {
    this.calls.push(`play:${id}`);
    this.plays.push({ id, at: Date.now(), bytes: pcm.length });
    // The helper answers `playing` once an id's audio starts.
    if (!this.open.has(id) && !(this.manualPlayback && !id.startsWith('cue-'))) setTimeout(() => { if (this.open.has(id)) this.emit({ t: 'playing', id }); }, 0);
    this.open.add(id);
  }
  playEnd(id: string): void {
    this.calls.push(`playEnd:${id}`);
    if (this.cueNeverPlays && id.startsWith('cue-')) return;
    if ((this.voiceNeverEnds || this.manualPlayback) && !id.startsWith('cue-')) return;
    setTimeout(() => { if (this.open.delete(id)) this.emit({ t: 'played', id }); }, 40);
  }
  stopPlayback(): void { this.calls.push('stopPlayback'); for (const id of [...this.open]) { this.open.delete(id); this.emit({ t: 'played', id }); } }
  say(id: string, text: string): void {
    this.calls.push(`say:${id}`);
    this.says.push({ id, text });
    this.open.add(id);
    setTimeout(() => { if (this.open.has(id)) this.emit({ t: 'playing', id }); }, 0);
    setTimeout(() => { if (this.open.delete(id)) this.emit({ t: 'played', id }); }, 40);
  }
  context(): void { /* unused */ }
  running(): boolean { return this.alive; }
  systemVoices: { id: string; name: string; lang: string }[] = [
    { id: 'it.alice', name: 'Alice', lang: 'it-IT' }, { id: 'en.samantha', name: 'Samantha', lang: 'en-US' }, { id: 'it.luca', name: 'Luca', lang: 'it-IT' }
  ];
  async voices(): Promise<{ id: string; name: string; lang: string }[]> { this.calls.push('voices'); return this.systemVoices; }
  on(l: (e: SpeechEvent) => void): () => void { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  emit(e: SpeechEvent): void { for (const l of [...this.listeners]) l(e); }
  listening(): number { return this.listeners.size; }
  /** Plays that are not cues: the voice's own audio. */
  voicePlays() { return this.plays.filter((p) => !p.id.startsWith('cue-')); }
}

interface BrainRule { match?: RegExp; header: Header; speech?: string; delayMs?: number; error?: string; errorAfterHeader?: boolean }

class FakeBrain implements VoiceBrain {
  turns: { kind: 'user' | 'event'; text: string }[] = [];
  firstMessage = '';
  closed = false;
  tokens = 0;
  interrupted = 0;
  private exits = new Set<(code: number | null) => void>();
  private inFlight: { kind: 'user' | 'event'; interrupted: boolean; end: () => void } | null = null;
  constructor(private readonly rules: () => BrainRule[], private readonly startError?: string, private readonly startMs = 0) {}
  async start(first: string): Promise<void> {
    this.firstMessage = first;
    if (this.startMs) await new Promise((res) => setTimeout(res, this.startMs));
    if (this.startError) throw new Error(this.startError);
  }
  turn(kind: 'user' | 'event', text: string, cb: { onHeader(h: Header): void; onSpeech(s: string): void }) {
    this.turns.push({ kind, text });
    const rule = this.rules().find((r) => !r.match || r.match.test(text)) ?? { header: kind === 'user' ? { intent: 'unclear' as const } : { speak: false } };
    return new Promise<{ header: Header; speech: string; inputTokens: number }>((resolveTurn, reject) => {
      const t = { kind, interrupted: false, end: () => {} };
      this.inFlight = t;
      const finish = () => { this.inFlight = null; resolveTurn({ header: rule.header, speech: t.interrupted ? '' : rule.speech ?? '', inputTokens: this.tokens }); };
      t.end = finish;
      setTimeout(() => {
        if (this.closed) { reject(new Error("The voice's brain stopped")); return; }
        if (rule.error) { this.inFlight = null; reject(new Error(`The voice's brain failed: ${rule.error}`)); return; }
        if (t.interrupted) { finish(); return; }
        cb.onHeader(rule.header);
        if (rule.errorAfterHeader) { this.inFlight = null; reject(new Error('The voice\'s brain failed: cut off')); return; }
        if (rule.speech) cb.onSpeech(rule.speech);
        finish();
      }, rule.delayMs ?? 0);
    });
  }
  interruptEvent(): void { if (this.inFlight?.kind === 'event') { this.inFlight.interrupted = true; this.interrupted++; } }
  inputTokens(): number { return this.tokens; }
  close(): void { this.closed = true; }
  onExit(cb: (code: number | null) => void): () => void { this.exits.add(cb); return () => { this.exits.delete(cb); }; }
  exit(): void { for (const cb of [...this.exits]) cb(1); }
  users() { return this.turns.filter((t) => t.kind === 'user'); }
  events() { return this.turns.filter((t) => t.kind === 'event'); }
}

class FakeBridge implements VoiceBridge {
  state_: LiveState = { kind: 'idle', queued: false };
  acts: Action[] = [];
  outcome: { phrase: Parameters<typeof phrase>[1]; args?: Record<string, string> } = { phrase: 'ok' };
  disposed = false;
  stateMs = 0;
  /** How long an action takes before its outcome. */
  actMs = 0;
  actThrows = false;
  actShown: unknown[] = [];
  private onEv: ((e: BridgeEvent[]) => void) | null = null;
  private onEnd: (() => void) | null = null;
  async state(): Promise<LiveState> { if (this.stateMs) await new Promise((res) => setTimeout(res, this.stateMs)); return this.state_; }
  async chat(): Promise<string> { return 'USER: hello\nCLAUDE: hi'; }
  onEvents(cb: (e: BridgeEvent[]) => void): () => void { this.onEv = cb; return () => { this.onEv = null; }; }
  onEnded(cb: () => void): () => void { this.onEnd = cb; return () => { this.onEnd = null; }; }
  async act(a: Exclude<Action, { do: 'say' }>, shown?: unknown) {
    this.acts.push(a);
    this.actShown.push(shown);
    if (this.actMs) await new Promise((res) => setTimeout(res, this.actMs));
    if (this.actThrows) throw new Error('the terminal went away');
    return this.outcome;
  }
  dispose(): void { this.disposed = true; }
  events(...e: BridgeEvent[]): void { this.onEv?.(e); }
  end(): void { this.onEnd?.(); }
  watching(): boolean { return this.onEv !== null || this.onEnd !== null; }
}

/** A permission dialog on screen, shown with its key. */
const SHOWN = (ask: string, page: string, title = 'Bash npm test'): LiveState => ({
  kind: 'dialog', shown: { ask, page }, dialog: { wait: 'permission', title, several: false, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] }
});
/** The request in words, as the bridge tells it: its lead from the hooks, and the wait it belongs to. */
const permissionEvent = (ask: string): BridgeEvent => ({ at: Date.now(), urgent: true, kind: 'permission', line: 'Bash, npm test: Do you want to proceed?', lead: 'Bash, npm test:', ask });

const TERM = (id: string, title: string): TerminalInfo => ({
  id, projectRoot: '/work/acme', cwd: '/work/acme', title, name: null, color: '#fff', foreground: 'claude', createdAt: 0,
  session: { sessionId: id, state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 }
});

const PCM = new Uint8Array(4800);

interface Rig {
  svc: VoiceService;
  io: FakeIO;
  settings: Settings;
  brains: FakeBrain[];
  bridges: Map<string, FakeBridge>;
  rules: BrainRule[];
  views: VoiceView[];
  levels: { you: number; voice: number }[];
  /** What the voice asked the text-to-speech service for once the conversation was ready; what it asked before, `warmed`. */
  spoken: string[];
  warmed: string[];
  ttsDelayMs: number;
  ttsFail: TtsFailure | null;
  shortcut: { registered: string[]; unregistered: string[]; order: string[]; accept: boolean; press: (() => void) | null };
  outboxCleared: string[];
  dictationCancels: number;
  keyWrites: string[];
  hasKey: boolean;
  mic: 'granted' | 'denied';
  assets: 'installed' | 'supported' | 'unsupported';
  leases: { held: number; taken: number };
  logs: string[];
  deletes: number;
  terminals: Map<string, TerminalInfo>;
  brainStartError?: string;
  brainStartMs: number;
  bridgeThrows: boolean;
  /** The terminals a bridge was made for, in order. */
  made: string[];
  /** The state a new bridge starts with. */
  state0: LiveState;
  /** How long ElevenLabs' warm-up takes; null: it never answers. */
  warmMs: number | null;
  /** Deletions still waiting at ElevenLabs, and the flush that sends them (resolved by the test). */
  pendingDeletes: boolean;
  flushes: { resolve: () => void }[];
  /** The speech helper told to quit when unused, and whether dictation keeps it. */
  helperQuits: number;
  keepHelper: boolean;
  /** Starts a conversation and lets it get ready. */
  begin(id?: string): Promise<Awaited<ReturnType<VoiceService['start']>>>;
  /** The person says a sentence; `finalizeMs` is how long the recognizer took to settle it after they stopped. */
  say(text: string, finalizeMs?: number): void;
  advance(ms: number): Promise<void>;
}

function rig(o: { settings?: Partial<Settings>; supported?: boolean; helper?: boolean } = {}): Rig {
  const r = {
    io: new FakeIO(), settings: { ...DEFAULT_SETTINGS, voiceEnabled: true, voiceLanguage: 'en', voiceProvider: 'elevenlabs', ...o.settings } as Settings,
    brains: [] as FakeBrain[], bridges: new Map<string, FakeBridge>(), rules: [] as BrainRule[], views: [] as VoiceView[],
    levels: [] as { you: number; voice: number }[], spoken: [] as string[], warmed: [] as string[], ttsDelayMs: 100, ttsFail: null as TtsFailure | null,
    shortcut: { registered: [] as string[], unregistered: [] as string[], order: [] as string[], accept: true, press: null as (() => void) | null },
    outboxCleared: [] as string[], dictationCancels: 0, keyWrites: [] as string[], hasKey: true, mic: 'granted' as 'granted' | 'denied',
    assets: 'installed' as 'installed' | 'supported' | 'unsupported', leases: { held: 0, taken: 0 }, logs: [] as string[], deletes: 0,
    terminals: new Map<string, TerminalInfo>([['t1', TERM('t1', 'Fix login')], ['t2', TERM('t2', 'Billing')]]),
    brainStartError: undefined as string | undefined, brainStartMs: 0, bridgeThrows: false,
    made: [] as string[], state0: { kind: 'idle', queued: false } as LiveState, warmMs: 0 as number | null,
    pendingDeletes: false, flushes: [] as { resolve: () => void }[], helperQuits: 0, keepHelper: false
  };
  const deps: VoiceDeps = {
    settings: () => r.settings,
    speech: {
      helper: o.helper === false ? null : {
        assets: async () => r.assets,
        installAssets: async () => true,
        lease: () => { r.leases.held++; r.leases.taken++; let done = false; return () => { if (!done) { done = true; r.leases.held--; } }; },
        quitIfUnused: () => { r.helperQuits++; }
      },
      io: o.helper === false ? null : r.io, supported: o.supported ?? true, systemLocale: () => 'en-US',
      keepHelper: () => r.keepHelper
    },
    micStatus: () => r.mic,
    claudeBin: () => '/fake/claude',
    terminal: (id) => r.terminals.get(id),
    accountDir: () => undefined,
    bridge: (id) => { if (r.bridgeThrows) throw new Error('no bridge'); const b = new FakeBridge(); b.state_ = r.state0; r.bridges.set(id, b); r.made.push(id); return b; },
    outbox: { clear: (k) => { r.outboxCleared.push(k); } },
    tts: {
      speak: (text, _o, signal) => (async function* () {
        (r.views.at(-1)?.phase === 'starting' ? r.warmed : r.spoken).push(text);
        await new Promise((res) => setTimeout(res, r.ttsDelayMs));
        if (signal.aborted) return;
        if (r.ttsFail) throw r.ttsFail;
        yield PCM;
      })(),
      voices: async () => [{ id: 'v1', name: 'Violetta', langs: ['it'] }],
      warm: () => (r.warmMs === null ? new Promise<void>(() => {}) : r.warmMs === 0 ? Promise.resolve() : new Promise<void>((res) => setTimeout(res, r.warmMs!))),
      flushDeletes: () => { r.deletes++; return new Promise<void>((res) => { r.flushes.push({ resolve: () => { r.pendingDeletes = false; res(); } }); if (!r.pendingDeletes) res(); }); },
      hasPendingDeletes: () => r.pendingDeletes
    },
    key: { has: () => r.hasKey, write: (k) => { r.keyWrites.push(k); r.hasKey = true; }, remove: () => { r.hasKey = false; } },
    shortcut: {
      register: (a, press) => { if (!r.shortcut.accept) return false; r.shortcut.registered.push(a); r.shortcut.order.push(`+${a}`); r.shortcut.press = press; return true; },
      unregister: (a) => { r.shortcut.unregistered.push(a); r.shortcut.order.push(`-${a}`); }
    },
    cancelDictation: () => { r.dictationCancels++; },
    reveal: () => {},
    onView: (v) => { r.views.push(v); },
    onLevel: (l) => { r.levels.push(l); },
    log: (m) => { r.logs.push(m); },
    brain: () => { const b = new FakeBrain(() => r.rules, r.brainStartError, r.brainStartMs); r.brains.push(b); return b; }
  };
  const svc = new VoiceService(deps);
  const advance = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); };
  return Object.assign(r, {
    svc, advance,
    async begin(id = 't1') { const p = svc.start(id); await advance(1500); return p; },
    say(text: string, finalizeMs = 0) { r.io.emit({ t: 'utterance', text, speechEnd: 0, finalizeMs }); }
  }) as Rig;
}

/** The service, in the conversation's live state. */
const live = (r: Rig) => r.svc.live();
/** What the first start on a session says once it is ready. */
const GREETING = phrase('en', 'greeting');
const lastView = (r: Rig) => r.views[r.views.length - 1]!;
const errors = (r: Rig) => r.views.map((v) => v.error).filter((e): e is string => e !== null);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('starting and the setup it needs', () => {
  test('a conversation starts: the brain gets the chat, the helper the language and words, the lease is held and the cue plays', async () => {
    const r = rig();
    expect(await r.begin()).toEqual({ ok: true });
    expect(live(r)).toBe(true);
    expect(lastView(r)).toMatchObject({ phase: 'listening', terminalId: 't1', title: 'Fix login', muted: false, firstRun: true });
    expect(r.brains[0]!.firstMessage).toContain('USER: hello');
    expect(r.brains[0]!.firstMessage).toContain('LANGUAGE: English');
    expect(r.io.started[0]).toMatchObject({ locale: 'en-US', voiceProcessing: true });
    expect(r.io.started[0]!.words).toEqual(expect.arrayContaining(['Fix login', 'acme', 'Atelier']));
    expect(r.io.started[0]!.words!.slice(-3)).toEqual(['Atelier', 'CLAUDE.md', 'Claude']);
    expect(r.leases.held).toBe(1);
    expect(r.io.calls).toContain('cue:cue-start');
    expect(r.shortcut.registered).toEqual(['Control+Alt+M']);
    expect(r.dictationCancels).toBe(1);
  });

  test('it starts muted when the setting says so, with the microphone closed after the start', async () => {
    const r = rig({ settings: { voiceStartMuted: true } });
    await r.begin();
    expect(lastView(r).muted).toBe(true);
    expect(r.io.calls.indexOf('mute')).toBeGreaterThan(r.io.calls.indexOf('start'));
  });

  test('started muted, the microphone closes as soon as it opens, not once the brain is up', async () => {
    const r = rig({ settings: { voiceStartMuted: true } });
    r.brainStartMs = 3000;
    const started = r.svc.start('t1');
    await r.advance(100);
    expect(r.io.calls).toContain('start');
    expect(r.io.calls).toContain('mute');
    await r.advance(4000);
    expect(await started).toEqual({ ok: true });
    expect(r.io.calls.filter((c) => c === 'mute')).toHaveLength(1);
    expect(lastView(r).muted).toBe(true);
  });

  test('what is missing is answered setup, and nothing starts', async () => {
    for (const make of [
      () => rig({ settings: { voiceEnabled: false } }),
      () => { const r = rig(); r.mic = 'denied'; return r; },
      () => { const r = rig(); r.assets = 'supported'; return r; }
    ]) {
      const r = make();
      expect(await r.begin()).toEqual({ ok: false, reason: 'setup' });
      expect(live(r)).toBe(false);
      expect(r.io.calls).toEqual([]);
      expect(r.brains).toHaveLength(0);
      expect(r.leases.taken).toBe(0);
    }
  });

  test('this Mac\'s voice needs no key', async () => {
    const r = rig({ settings: { voiceProvider: 'system' } });
    r.hasKey = false;
    expect(await r.begin()).toEqual({ ok: true });
  });

  test('a terminal with no Claude session, an old system and a missing helper are told apart', async () => {
    const r = rig();
    r.terminals.set('plain', { ...TERM('plain', 'zsh'), session: null });
    expect(await r.begin('plain')).toEqual({ ok: false, reason: 'not-claude' });
    expect(await r.begin('nope')).toEqual({ ok: false, reason: 'not-claude' });
    expect(await rig({ supported: false }).begin()).toEqual({ ok: false, reason: 'unsupported' });
    expect(await rig({ helper: false }).begin()).toEqual({ ok: false, reason: 'unsupported' });
  });

  test('a microphone that will not open ends it with a notice that says why, and answers failed', async () => {
    const r = rig();
    r.io.startError = 'speech helper not ready: assets-missing';
    expect(await r.begin()).toEqual({ ok: false, reason: 'failed' });
    expect(live(r)).toBe(false);
    expect(errors(r).join(' ')).toMatch(/microphone/);
    expect(r.leases.held).toBe(0);
  });

  test('a microphone that fails while it opens says it could not be opened, not that it went away', async () => {
    const r = rig();
    r.io.startLost = true;
    expect(await r.begin()).toEqual({ ok: false, reason: 'failed' });
    expect(live(r)).toBe(false);
    expect(errors(r)).toEqual(['Voice mode could not open the microphone.']);
    expect(r.leases.held).toBe(0);
  });

  test('a brain that will not start ends it with a notice naming why', async () => {
    const r = rig();
    r.brainStartError = 'not signed in';
    expect(await r.begin()).toEqual({ ok: false, reason: 'failed' });
    expect(live(r)).toBe(false);
    expect(errors(r).join(' ')).toMatch(/not signed in/);
    expect(r.leases.held).toBe(0);
  });

  test('a mute shortcut that cannot be registered says so in a notice naming the setting, and the conversation goes on', async () => {
    const r = rig();
    r.shortcut.accept = false;
    await r.begin();
    expect(live(r)).toBe(true);
    expect(errors(r).join(' ')).toMatch(/shortcut.*Settings › Voice/);
  });

  test('status: the key only as a boolean, the model state, and nothing asked of the helper while voice is off', async () => {
    const r = rig();
    const s = await r.svc.status();
    expect(s).toEqual({ supported: true, helper: true, mic: 'granted', model: 'installed', locale: 'en-US', key: true, keyRejected: false });
    r.assets = 'supported';
    expect((await r.svc.status()).model).toBe('missing');
    const off = rig({ settings: { voiceEnabled: false } });
    expect((await off.svc.status()).model).toBe('unknown');
  });

  test('status: a helper that never answers about the model fails the read after a start\'s bound; one without the model never asks it', async () => {
    const r = rig();
    const helper = (r.svc as unknown as { d: VoiceDeps }).d.speech.helper!;
    let asked = 0;
    helper.assets = () => { asked++; return new Promise(() => {}); };
    let failed: unknown = null;
    void r.svc.status().catch((e: unknown) => { failed = e; });
    await r.advance(9_900);
    expect(failed).toBeNull();
    await r.advance(200);
    expect(String(failed)).toMatch(/did not answer/);
    // What this Mac can do at all is known without the helper: nothing is asked of it (it would start).
    expect(await r.svc.status({ model: false })).toEqual({ supported: true, helper: true, mic: 'granted', model: 'unknown', locale: 'en-US', key: true, keyRejected: false });
    expect(asked).toBe(1);
  });
});

describe('the key and the setup actions', () => {
  test('a saved key shows nowhere: not in the status, a view or the log', async () => {
    const r = rig();
    r.hasKey = false;
    const secret = 'sk_secretsecretsecretsecret';
    expect(r.svc.setKey(secret)).toBe(true);
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Hi.' });
    r.say('hello');
    await r.advance(1000);
    const everything = JSON.stringify([await r.svc.status(), r.views, r.svc.view(), r.logs]);
    expect(everything).not.toContain(secret);
    expect(JSON.stringify(await r.svc.status())).toContain('"key":true');
    r.svc.removeKey();
    expect((await r.svc.status()).key).toBe(false);
  });

  test('voices come from the account; a key the service refuses gives none and is flagged', async () => {
    const r = rig();
    expect(await r.svc.voices()).toEqual([{ id: 'v1', name: 'Violetta', langs: ['it'] }]);
    const gone = rig();
    gone.hasKey = false;
    expect(await gone.svc.voices()).toBeNull();
  });

  test('with This Mac chosen the voices are the Mac\'s own, of the voice language, by name; with ElevenLabs they stay the account\'s', async () => {
    const mac = rig({ settings: { voiceProvider: 'system', voiceLanguage: 'it' } });
    expect(await mac.svc.voices()).toEqual([{ id: 'it.alice', name: 'Alice', langs: ['it'] }, { id: 'it.luca', name: 'Luca', langs: ['it'] }]);
    expect(await rig({ settings: { voiceProvider: 'elevenlabs' } }).svc.voices()).toEqual([{ id: 'v1', name: 'Violetta', langs: ['it'] }]);
    // Voice off: nothing is asked of the helper.
    const off = rig({ settings: { voiceProvider: 'system', voiceEnabled: false } });
    expect(await off.svc.voices()).toBeNull();
    expect(off.io.calls).not.toContain('voices');
  });

  test('the test speaks a sample through the speakers, with the chosen voice, without a conversation', async () => {
    const r = rig();
    const done = r.svc.test();
    await r.advance(500);
    expect(await done).toBe(true);
    expect(r.spoken).toEqual([phrase('en', 'hello')]);
    expect(r.io.voicePlays()).toHaveLength(1);
    expect(r.io.calls).not.toContain('start');
    const mac = rig({ settings: { voiceProvider: 'system' } });
    expect(await mac.svc.test()).toBe(true);
    expect(mac.io.says[0]!.text).toBe(phrase('en', 'hello'));
  });

  test('each test is a stream of its own: two quick tests never share an id, so neither ends the other', async () => {
    const mac = rig({ settings: { voiceProvider: 'system' } });
    expect(await mac.svc.test()).toBe(true);
    expect(await mac.svc.test()).toBe(true);
    const ids = mac.io.says.map((x) => x.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    const r = rig();
    const one = r.svc.test();
    const two = r.svc.test();
    await r.advance(500);
    expect([await one, await two]).toEqual([true, true]);
    const played = [...new Set(r.io.voicePlays().map((p) => p.id))];
    expect(played).toHaveLength(2);
  });

  test('installing the speech model reports success and is refused while voice is off', async () => {
    expect(await rig().svc.installModel('it')).toBe(true);
    expect(await rig({ settings: { voiceEnabled: false } }).svc.installModel('it')).toBe(false);
  });
});

describe('a turn', () => {
  test('turn order: the brain gets the words and the state, the action follows the header, its line is said and the outcome told back', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'run the tests' }, speech: 'I\'ll run the tests.', delayMs: 200 });
    r.say('run the tests');
    await r.advance(1000);
    const brain = r.brains[0]!;
    expect(brain.users()[0]!.text).toContain('HEARD: run the tests');
    expect(brain.users()[0]!.text).toContain('STATE: idle');
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'send', text: 'run the tests', midTurn: false }]);
    expect(r.spoken).toEqual([GREETING, 'I\'ll run the tests.']);
    expect(lastView(r)).toMatchObject({ you: 'run the tests', firstRun: false });
    // The outcome becomes an event for the brain, which is not asked to say it again.
    await r.advance(10000);
    expect(brain.events().some((e) => e.text.includes('The person\'s request was carried out: their message went to the chat'))).toBe(true);
  });

  test('a stop or an answer is spoken from the phrase table only, never in the brain\'s words', async () => {
    const r = rig();
    await r.begin();
    r.bridges.get('t1')!.state_ = { kind: 'working' };
    r.bridges.get('t1')!.outcome = { phrase: 'stopping' };
    r.rules.push({ match: /HEARD/, header: { intent: 'stop' }, speech: 'Done, I stopped and reverted everything.', delayMs: 50 });
    r.say('stop');
    await r.advance(2000);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'stopping')]);
    // An answer with no dialog open goes to the chat as heard: the phrase table says so, not the brain's claim.
    r.bridges.get('t1')!.state_ = { kind: 'idle', queued: false };
    r.bridges.get('t1')!.outcome = { phrase: 'ok' };
    r.rules.unshift({ match: /HEARD[\s\S]*the first one/, header: { intent: 'answer', option: '1' }, speech: 'I picked the first one and deleted the branch.', delayMs: 50 });
    r.say('the first one');
    await r.advance(2000);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'stopping'), phrase('en', 'ok')]);
  });

  test('the outcome told back to the brain is never said in the brain\'s words, even if it answers speak:true', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS/, header: { speak: true }, speech: 'I have sent your message.' });
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'go' } });
    r.say('go');
    await r.advance(10_000);
    expect(r.brains[0]!.events().some((e) => e.text.includes('The person\'s request was carried out: their message went to the chat'))).toBe(true);
    // The brain wrote no line for the message: the phrase table's acknowledgement, never the outcome in its words.
    expect(r.spoken).toEqual([GREETING, phrase('en', 'ok')]);
  });

  test('an outcome that did nothing is told to the brain as not carried out', async () => {
    const r = rig();
    await r.begin();
    r.bridges.get('t1')!.outcome = { phrase: 'promptHasText' };
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'go' } });
    r.say('go');
    await r.advance(10_000);
    const told = r.brains[0]!.events().map((e) => e.text).join('\n');
    expect(told).toContain(`The person's request was not carried out: ${phrase('en', 'promptHasText')}`);
    expect(told).not.toContain('request was carried out');
  });

  test('an event turn whose brain returns an approving answer types nothing', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS/, header: { intent: 'answer', option: 'Yes' } as unknown as Header, speech: 'Approved!' });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'permission', line: 'Bash, rm -rf: delete', lead: 'Bash, rm -rf:' });
    await r.advance(3000);
    expect(r.brains[0]!.events().length).toBeGreaterThan(0);
    expect(r.bridges.get('t1')!.acts).toEqual([]);
    expect(r.spoken.join(' ')).not.toContain('Approved');
  });

  test('a user turn {intent: answer, option: Yes} on a heard "sì ma aspetta" types nothing and asks again', async () => {
    const r = rig({ settings: { voiceLanguage: 'it' } });
    await r.begin();
    r.bridges.get('t1')!.state_ = { kind: 'dialog', dialog: { wait: 'permission', title: 'Bash npm test', several: false, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] } };
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    r.say('sì ma aspetta');
    await r.advance(2000);
    expect(r.bridges.get('t1')!.acts).toEqual([]);
    expect(r.spoken.some((t) => t.startsWith('Quale opzione?'))).toBe(true);
  });

  test('a clear yes on a permission the voice has said does answer it, and the outcome says so', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    b.outcome = { phrase: 'approved' };
    b.events(permissionEvent('ask-1'));
    await r.advance(1000);
    expect(r.spoken).toContain('Bash, npm test:');
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    r.say('yes');
    await r.advance(2000);
    expect(b.acts).toEqual([{ do: 'choose', n: 1 }]);
    expect(b.actShown).toEqual([{ ask: 'ask-1', page: 'page-1' }]);
    expect(r.spoken).toContain(phrase('en', 'approved'));
  });

  test('a yes binds to the dialog the brain was told of: another one on screen by the time it acts gets no key, and is said', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    b.events(permissionEvent('ask-1'));
    await r.advance(1000);
    // The brain takes its time; meanwhile the first request is answered on the computer and another takes its place.
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' }, delayMs: 500 });
    r.say('yes');
    await r.advance(100);
    b.state_ = SHOWN('ask-2', 'page-2', 'Bash rm -rf dist');
    await r.advance(2000);
    expect(b.acts).toEqual([]);
    expect(r.spoken).toContain(phrase('en', 'stillOpen', { question: 'Bash rm -rf dist' }));
  });

  test('a yes to a dialog whose request was never said before the person spoke gets no key: the voice says the request', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    b.outcome = { phrase: 'approved' };
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    // The person starts speaking; the request arrives meanwhile, and its lead waits for them.
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'ok' });
    b.events(permissionEvent('ask-1'));
    await r.advance(500);
    r.say('ok');
    await r.advance(2000);
    expect(b.acts).toEqual([]);
    expect(r.spoken).toContain(phrase('en', 'stillOpen', { question: 'Bash npm test' }));
    // Said now: the next yes answers it.
    r.say('yes');
    await r.advance(2000);
    expect(b.acts).toEqual([{ do: 'choose', n: 1 }]);
  });

  test('an ask is answered in the brain\'s own words; an unclear with no words asks to repeat', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /where are you/, header: { intent: 'ask' }, speech: 'I am reading the login code.' });
    r.say('where are you');
    await r.advance(2000);
    expect(r.spoken).toContain('I am reading the login code.');
    r.rules.length = 0;
    r.rules.push({ match: /mumble/, header: { intent: 'unclear' } });
    r.say('mumble');
    await r.advance(2000);
    expect(r.spoken).toContain(phrase('en', 'repeat'));
  });

  test('the stop-then and the drop-queued actions come from the router, with the "after" phrase last', async () => {
    const r = rig();
    await r.begin();
    r.bridges.get('t1')!.state_ = { kind: 'dialog', dialog: { wait: 'question', title: 'Which one?', several: false, options: [{ n: 1, label: 'A' }, { n: 2, label: 'B' }] } };
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'The options are A and B.' });
    r.say('what are the options');
    await r.advance(2000);
    const order = r.spoken;
    expect(order).toHaveLength(3);
    expect(order[0]).toBe(GREETING);
    expect(order[1]).toBe('The options are A and B.');
    expect(order[2]).toContain('Which one?');
  });

  test('timings: with the header at 300 ms and the first byte at 100 ms the first play reaches the helper by t0 + 550 ms', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'go' }, delayMs: 300 });
    const t0 = Date.now();
    r.say('go');
    await r.advance(700);
    const first = r.io.voicePlays()[0];
    expect(first).toBeDefined();
    expect(first!.at - t0).toBeLessThanOrEqual(550);
  });

  test('a brain that fails a turn says it cannot think about it now', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'x' }, error: 'boom' });
    r.say('do it');
    await r.advance(2000);
    expect(r.spoken).toContain(phrase('en', 'brainFailed'));
    expect(r.bridges.get('t1')!.acts).toEqual([]);
  });
});

describe('narration', () => {
  test('a routine event reaches the brain in a batch and its speech is said; speak:false says nothing', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS/, header: { speak: true }, speech: 'I found the cause.' });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: false, kind: 'reply', line: 'Claude: the cause is the token' });
    await r.advance(10000);
    expect(r.spoken).toContain('I found the cause.');
    r.spoken.length = 0;
    r.rules.length = 0;
    r.rules.push({ match: /EVENTS/, header: { speak: false } });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: false, kind: 'reply', line: 'Claude: reading' });
    await r.advance(10000);
    expect(r.spoken).toEqual([]);
  });

  test('a permission is spoken as its fixed lead followed by the brain\'s line, a name\'s underscores as spaces', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS/, header: { speak: true }, speech: 'I am adding fifty credits. Go ahead?' });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'permission', line: 'acme_admin, add_credits: 50', lead: 'acme_admin, add_credits:' });
    await r.advance(3000);
    expect(r.spoken).toContain('acme admin, add credits: I am adding fifty credits. Go ahead?');
  });

  test('the second net\'s event is spoken from its phrase, not its line', async () => {
    const r = rig();
    await r.begin();
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'outcome', line: 'A request may have been answered by the Enter just sent', phrase: 'mayHaveAnswered' });
    await r.advance(1000);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'mayHaveAnswered', { tool: 'that request' })]);
  });

  test('no talking over the person: narration waits while they are heard, then is said if still fresh', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS/, header: { speak: true }, speech: 'The tests passed.' });
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'um' });
    expect(lastView(r).phase).toBe('hearing');
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: false, kind: 'turn-end', line: 'Turn ended' });
    await r.advance(3000);
    expect(r.brains[0]!.events().length).toBeGreaterThan(0);
    expect(r.spoken).toEqual([GREETING]);
    // They stop without a sentence: after a while the narration is said.
    await r.advance(7000);
    expect(r.spoken).toContain('The tests passed.');
  });

  test('narration held for a person who then speaks a sentence is said after the answer', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS/, header: { speak: true }, speech: 'It failed.' });
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'retry' } });
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'retry' });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'question', line: 'Claude asks: retry?' });
    await r.advance(3000);
    expect(r.spoken).toEqual([GREETING]);
    r.say('retry');
    await r.advance(3000);
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'send', text: 'retry', midTurn: false }]);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'ok'), 'It failed.']);
  });
});

describe('barge-in and interrupting', () => {
  test('energy alone keeps the voice; words hush it and the dropped clauses are never requested', async () => {
    const r = rig();
    await r.begin();
    r.ttsDelayMs = 400;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'First clause is here. Second clause is here.' });
    r.say('tell me');
    await r.advance(200);
    expect(r.spoken).toEqual([GREETING, 'First clause is here.']);
    const stops = r.io.calls.filter((c) => c === 'stopPlayback').length;
    // Energy alone: nothing is cut.
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: '' });
    expect(r.io.calls.filter((c) => c === 'stopPlayback').length).toBe(stops);
    // Words: the voice is cut at once, and the second clause is never requested.
    r.io.emit({ t: 'volatile', text: 'stop it' });
    expect(r.io.calls.filter((c) => c === 'stopPlayback').length).toBe(stops + 1);
    await r.advance(2000);
    expect(r.spoken).toEqual([GREETING, 'First clause is here.']);
    expect(r.brains[0]!.interrupted).toBe(0);
  });

  /** The reply's clauses, asked for and not played yet: the test plays them. */
  const replyClauses = async (r: Rig) => {
    r.io.manualPlayback = true;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'First clause is here. Second clause is here.' });
    r.say('tell me');
    await r.advance(2000);
    return [...new Set(r.io.voicePlays().map((p) => p.id))].slice(1);
  };
  const stops = (r: Rig) => r.io.calls.filter((c) => c === 'stopPlayback').length;
  const userTurns = (r: Rig) => r.brains[0]!.turns.filter((t) => t.kind === 'user').length;

  test('punctuation alone is no speech: over the voice or after it, it cuts nothing and makes no turn', async () => {
    const r = rig();
    await r.begin();
    const ids = await replyClauses(r);
    r.io.emit({ t: 'playing', id: ids[0]! });
    const before = stops(r);
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: '.' });
    r.say('.');
    await r.advance(100);
    expect(stops(r)).toBe(before);
    expect(userTurns(r)).toBe(1);
    expect(lastView(r).phase).toBe('speaking');
    r.io.emit({ t: 'played', id: ids[0]! });
    r.io.emit({ t: 'playing', id: ids[1]! });
    r.io.emit({ t: 'played', id: ids[1]! });
    await r.advance(3000);
    r.say('…?');
    await r.advance(1000);
    expect(userTurns(r)).toBe(1);
    expect(lastView(r).phase).toBe('listening');
  });

  test('the voice\'s own words heard back are not the person: no cut, no turn, also just after it stops', async () => {
    const r = rig();
    await r.begin();
    const ids = await replyClauses(r);
    r.io.emit({ t: 'playing', id: ids[0]! });
    const before = stops(r);
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'clause is' });
    r.say('First clause.');
    await r.advance(100);
    expect(stops(r)).toBe(before);
    expect(userTurns(r)).toBe(1);
    expect(lastView(r).you).toBe('tell me');
    r.io.emit({ t: 'played', id: ids[0]! });
    r.io.emit({ t: 'playing', id: ids[1]! });
    r.io.emit({ t: 'played', id: ids[1]! });
    // The recognizer gives the last clause's echo a moment after the voice stopped.
    await r.advance(300);
    r.say('Second clause is here.');
    await r.advance(100);
    expect(userTurns(r)).toBe(1);
    // Later, the same words are the person's.
    await r.advance(2000);
    r.say('Second clause.');
    await r.advance(100);
    expect(userTurns(r)).toBe(2);
  });

  test('a word the voice did not say cuts it, even among words it said', async () => {
    const r = rig();
    await r.begin();
    const ids = await replyClauses(r);
    r.io.emit({ t: 'playing', id: ids[0]! });
    const before = stops(r);
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'wait, the clause' });
    expect(stops(r)).toBe(before + 1);
  });

  test('the word still being heard over the voice cuts nothing yet: the recognizer\'s guess at it can be any word', async () => {
    const r = rig();
    await r.begin();
    const ids = await replyClauses(r);
    r.io.emit({ t: 'playing', id: ids[0]! });
    const before = stops(r);
    r.io.emit({ t: 'speechStart' });
    // The voice's echo, its last word guessed wrong while the recognizer still hears it.
    r.io.emit({ t: 'volatile', text: 'First clause in' });
    r.io.emit({ t: 'volatile', text: 'First clause is there' });
    expect(stops(r)).toBe(before);
    expect(lastView(r).you).toBe('tell me');
    // Once a word the voice did not say is followed by another, it is the person's.
    r.io.emit({ t: 'volatile', text: 'wait for' });
    expect(stops(r)).toBe(before + 1);
  });

  test('one word over the voice cuts it once its sentence ends, and is a turn', async () => {
    const r = rig();
    await r.begin();
    const ids = await replyClauses(r);
    r.io.emit({ t: 'playing', id: ids[0]! });
    const before = stops(r);
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'stop' });
    expect(stops(r)).toBe(before);
    r.say('Stop.');
    await r.advance(100);
    expect(stops(r)).toBe(before + 1);
    expect(userTurns(r)).toBe(2);
  });

  describe('a stop that cut the voice', () => {
    const stopRule = (r: Rig) => r.rules.unshift({ match: /HEARD[\s\S]*stop/i, header: { intent: 'stop' } });
    const nothing = phrase('en', 'nothingToStop');

    test('with nothing else to stop, the voice falling silent is its answer', async () => {
      const r = rig();
      await r.begin();
      stopRule(r);
      const ids = await replyClauses(r);
      r.io.emit({ t: 'playing', id: ids[0]! });
      r.io.emit({ t: 'speechStart' });
      r.say('Stop.');
      r.io.emit({ t: 'played', id: ids[0]! });
      await r.advance(2000);
      expect(userTurns(r)).toBe(2);
      expect(r.spoken).not.toContain(nothing);
      expect(lastView(r).phase).toBe('listening');
    });

    test('cut by its words in progress, settled once the voice is long silent: still the voice\'s stop', async () => {
      const r = rig();
      await r.begin();
      stopRule(r);
      const ids = await replyClauses(r);
      r.io.emit({ t: 'playing', id: ids[0]! });
      const before = stops(r);
      r.io.emit({ t: 'speechStart' });
      r.io.emit({ t: 'volatile', text: 'stop it' });
      expect(stops(r)).toBe(before + 1);
      r.io.emit({ t: 'played', id: ids[0]! });
      // A pause, and the sound starts again well after the voice stopped: only the words tell this sentence cut it.
      await r.advance(800);
      r.io.emit({ t: 'speechStart' });
      await r.advance(700);
      r.say('Stop it.');
      await r.advance(2000);
      expect(userTurns(r)).toBe(2);
      expect(r.spoken).not.toContain(nothing);
    });

    test('Claude found idle once the stop goes: nothing is said either', async () => {
      const r = rig();
      await r.begin();
      stopRule(r);
      const ids = await replyClauses(r);
      r.bridges.get('t1')!.state_ = { kind: 'working' };
      r.bridges.get('t1')!.outcome = { phrase: 'nothingToStop' };
      r.io.emit({ t: 'playing', id: ids[0]! });
      r.io.emit({ t: 'speechStart' });
      r.say('Stop.');
      await r.advance(2000);
      expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'interrupt' }]);
      expect(r.spoken).not.toContain(nothing);
    });

    test('a stop said with the voice silent still hears that there is nothing to stop', async () => {
      const r = rig();
      await r.begin();
      stopRule(r);
      const ids = await replyClauses(r);
      for (const id of ids) { r.io.emit({ t: 'playing', id }); r.io.emit({ t: 'played', id }); }
      await r.advance(3000);
      r.io.emit({ t: 'speechStart' });
      r.say('Stop.');
      await r.advance(2000);
      expect(r.spoken.at(-1)).toBe(nothing);
    });

    test.each([
      ['their sentence ended as the voice\'s echo', async (r: Rig) => { await r.advance(1500); r.say('First clause is here.'); }],
      ['they went quiet with no sentence', async (r: Rig) => { await r.advance(7000); }],
      ['a mute dropped them', async (r: Rig) => { r.svc.mute(true); r.svc.mute(false); }]
    ])('words that cut the voice make no later stop the voice\'s once %s', async (_, end) => {
      const r = rig();
      await r.begin();
      stopRule(r);
      const ids = await replyClauses(r);
      r.io.emit({ t: 'playing', id: ids[0]! });
      r.io.emit({ t: 'speechStart' });
      r.io.emit({ t: 'volatile', text: 'First clause wait is' });
      r.io.emit({ t: 'played', id: ids[0]! });
      await end(r);
      await r.advance(3000);
      r.io.emit({ t: 'speechStart' });
      r.say('Stop.');
      await r.advance(2000);
      expect(r.spoken.at(-1)).toBe(nothing);
    });
  });

  test('a sentence whose words cut the voice is judged as heard over it: its end, only the voice\'s echo, is no turn', async () => {
    const r = rig();
    await r.begin();
    const ids = await replyClauses(r);
    r.io.emit({ t: 'playing', id: ids[0]! });
    const before = stops(r);
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'First clause wait is' });
    expect(stops(r)).toBe(before + 1);
    // The recognizer settles the sentence well after the voice stopped, without the word it had guessed.
    await r.advance(1500);
    r.say('First clause is here.');
    await r.advance(100);
    expect(userTurns(r)).toBe(1);
  });

  test('words that cut the voice and end as its echo leave nothing hanging: it listens again, and what waited is said', async () => {
    const r = rig();
    await r.begin();
    const ids = await replyClauses(r);
    r.rules.push({ match: /EVENTS/, header: { speak: true }, speech: 'Claude is done.' });
    r.io.emit({ t: 'playing', id: ids[0]! });
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'First clause wait is' });
    r.io.emit({ t: 'played', id: ids[0]! });
    expect(lastView(r).phase).toBe('hearing');
    // Claude finishes while the words are heard: what it says waits for the person's sentence.
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'reply', line: 'Claude: done' });
    await r.advance(1500);
    expect(r.spoken).not.toContain('Claude is done.');
    r.say('First clause is here.');
    await r.advance(100);
    expect(lastView(r).you).toBe('');
    expect(lastView(r).phase).not.toBe('hearing');
    await r.advance(3000);
    expect(r.spoken).toContain('Claude is done.');
  });

  test('the echo of a clause settled long after the voice stopped is no turn: its sound began while the voice spoke', async () => {
    const r = rig();
    await r.begin();
    const ids = await replyClauses(r);
    r.io.emit({ t: 'playing', id: ids[0]! });
    r.io.emit({ t: 'played', id: ids[0]! });
    r.io.emit({ t: 'playing', id: ids[1]! });
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'played', id: ids[1]! });
    // The recognizer waits for its silence, or for the words to stop changing, before it settles them.
    await r.advance(1800);
    r.say('Second clause.');
    await r.advance(100);
    expect(userTurns(r)).toBe(1);
  });

  test('a sentence begun once the voice stopped is the person\'s, even in the voice\'s own words', async () => {
    const r = rig();
    await r.begin();
    const ids = await replyClauses(r);
    r.io.emit({ t: 'playing', id: ids[0]! });
    r.io.emit({ t: 'played', id: ids[0]! });
    r.io.emit({ t: 'playing', id: ids[1]! });
    r.io.emit({ t: 'played', id: ids[1]! });
    await r.advance(600);
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'Second clause' });
    await r.advance(300);
    r.say('Second clause.');
    await r.advance(100);
    expect(userTurns(r)).toBe(2);
  });

  test('a sentence over a narration being prepared interrupts that event turn and drops its speech', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS/, header: { speak: true }, speech: 'Long story.', delayMs: 1500 });
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Yes?' });
    // A routine event: what must be heard is said again later (its own test, under "what must be heard").
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'reply', line: 'Claude: done' });
    await r.advance(1000);
    r.say('wait');
    expect(r.brains[0]!.interrupted).toBe(1);
    await r.advance(3000);
    expect(r.spoken.join(' ')).not.toContain('Long story');
  });

  test('hush stops what is said, and an interrupted turn says nothing more', async () => {
    const r = rig();
    await r.begin();
    r.ttsDelayMs = 400;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'One. Two. Three.' });
    r.say('count');
    await r.advance(250);
    r.svc.hush();
    await r.advance(2000);
    expect(r.spoken).toEqual([GREETING, 'One.']);
    expect(lastView(r).phase).toBe('listening');
  });
});

describe('mute, hold and the shortcut', () => {
  test('mute closes the microphone with a cue, unmute reopens it; the shortcut toggles', async () => {
    const r = rig();
    await r.begin();
    r.svc.mute(true);
    expect(r.io.calls).toEqual(expect.arrayContaining(['mute', 'cue:cue-mute']));
    expect(lastView(r).muted).toBe(true);
    r.shortcut.press!();
    expect(lastView(r).muted).toBe(false);
    expect(r.io.calls.at(-1)).toBe('unmute');
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    expect(r.io.calls.at(-1)).toBe('cue:cue-unmute');
  });

  // A headset that switches profile as the microphone reopens loses what plays meanwhile: the unmute cue waits for the
  // helper's answer, which comes once the microphone gives sound. Only an unmute asked for plays it, on the answer to
  // the last unmute sent: not a hold's opening, not an answer that comes after the next mute, not without sounds.
  test('the unmute cue plays when the helper answers that the microphone is open again', async () => {
    const r = rig();
    await r.begin();
    const unmuteCues = () => r.io.calls.filter((c) => c === 'cue:cue-unmute').length;
    r.svc.mute(true);
    r.svc.mute(false);
    expect(lastView(r).muted).toBe(false);
    expect(unmuteCues()).toBe(0);
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    expect(unmuteCues()).toBe(1);
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    expect(unmuteCues()).toBe(1);
    // Held Space opens the microphone with no cue.
    r.svc.mute(true);
    r.svc.hold(true);
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    expect(unmuteCues()).toBe(1);
    r.svc.hold(false);
    // Muted again before the answer: the mute's cue was the last word.
    r.svc.mute(false);
    r.svc.mute(true);
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    r.io.emit({ t: 'muted', muted: true, by: 'app' });
    expect(unmuteCues()).toBe(1);
    // The system's own unmute (an AirPods stem) plays nothing: the headset has its own sound.
    r.io.emit({ t: 'muted', muted: false, by: 'system' });
    expect(lastView(r).muted).toBe(false);
    expect(unmuteCues()).toBe(1);
    // M pressed three times quickly from muted: the answer to the first unmute (sent as the mute closes the microphone)
    // plays nothing; the cue waits for the last unmute's own answer.
    r.svc.mute(true);
    r.svc.mute(false);
    r.svc.mute(true);
    r.svc.mute(false);
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    r.io.emit({ t: 'muted', muted: true, by: 'app' });
    expect(unmuteCues()).toBe(1);
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    expect(unmuteCues()).toBe(2);
    // A click while Space holds the microphone open is answered at once (it is open already): the cue waits for the
    // hold's answer, which comes with the microphone's sound.
    r.svc.mute(true);
    r.svc.hold(true);
    r.svc.mute(false);
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    expect(unmuteCues()).toBe(2);
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    expect(unmuteCues()).toBe(3);
    // Without sounds, nothing.
    r.settings.voiceSounds = false;
    r.svc.mute(true);
    r.svc.mute(false);
    r.io.emit({ t: 'muted', muted: false, by: 'app' });
    expect(unmuteCues()).toBe(3);
  });

  test('hold opens the microphone on a muted voice for as long as it is held', async () => {
    const r = rig();
    await r.begin();
    r.svc.hold(true);
    expect(r.io.calls).not.toContain('unmute');
    r.svc.mute(true);
    r.svc.hold(true);
    expect(r.io.calls.at(-1)).toBe('unmute');
    // The release ends the sentence the person was saying and sends it.
    r.svc.hold(false);
    expect(r.io.calls.at(-1)).toBe('mute:send');
  });

  test('a mute while the person is still speaking drops their words: the caption clears and nothing is asked to be sent', async () => {
    const r = rig();
    await r.begin();
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'cancella il branch di staging' });
    expect(lastView(r)).toMatchObject({ phase: 'hearing', you: 'cancella il branch di staging' });
    r.svc.mute(true);
    expect(r.io.calls.at(-2)).toBe('mute');
    expect(lastView(r)).toMatchObject({ phase: 'listening', you: '', muted: true });
    await r.advance(7000);
    expect(r.brains[0]!.users()).toEqual([]);
    // The system's own mute (an AirPods stem) does the same.
    r.svc.mute(false);
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'e anche quello di prova' });
    expect(lastView(r).you).toBe('e anche quello di prova');
    r.io.emit({ t: 'muted', muted: true, by: 'system' });
    expect(lastView(r)).toMatchObject({ phase: 'listening', you: '', muted: true });
  });

  test('a cue plays on a lane of its own: a mute while the voice speaks sounds at once, not after the reply', async () => {
    const r = rig();
    await r.begin();
    r.io.voiceNeverEnds = true;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'A long answer.' });
    r.say('tell me');
    await r.advance(1000);
    expect(lastView(r).phase).toBe('speaking');
    r.svc.mute(true);
    expect(r.io.calls).toContain('cue:cue-mute');
    expect(r.io.calls).not.toContain('play:cue-mute');
  });

  test('the system\'s own mute (an AirPods stem) shows in the view', async () => {
    const r = rig();
    await r.begin();
    r.io.emit({ t: 'muted', muted: true, by: 'system' });
    expect(lastView(r).muted).toBe(true);
  });

  test('with Sounds off no cue plays', async () => {
    const r = rig({ settings: { voiceSounds: false } });
    await r.begin();
    r.svc.mute(true);
    r.svc.stop('user');
    expect(r.io.calls.filter((c) => c.startsWith('cue:') || c.startsWith('play:cue'))).toEqual([]);
  });

  test('a click on the dialog\'s option answers it, with the key of the dialog the view showed', async () => {
    const r = rig();
    await r.begin();
    r.bridges.get('t1')!.state_ = SHOWN('ask-1', 'page-1');
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: false, kind: 'reply', line: 'x' });
    await r.advance(100);
    expect(lastView(r).dialog?.options).toHaveLength(2);
    expect(lastView(r).dialog?.key).toEqual({ ask: 'ask-1', page: 'page-1' });
    r.svc.choose(2, { ask: 'ask-1', page: 'page-1' });
    await r.advance(100);
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'choose', n: 2 }]);
    expect(r.bridges.get('t1')!.actShown).toEqual([{ ask: 'ask-1', page: 'page-1' }]);
    r.svc.choose(7, { ask: 'ask-1', page: 'page-1' });
    await r.advance(100);
    expect(r.bridges.get('t1')!.acts).toHaveLength(1);
  });

  test('a click with the key of a dialog that is no longer the one shown types nothing: the screen is asked for', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    b.events(routine());
    await r.advance(100);
    b.state_ = SHOWN('ask-2', 'page-2');
    b.events(routine());
    await r.advance(100);
    expect(lastView(r).dialog?.key).toEqual({ ask: 'ask-2', page: 'page-2' });
    r.svc.choose(1, { ask: 'ask-1', page: 'page-1' });
    await r.advance(500);
    expect(b.acts).toEqual([]);
    expect(r.spoken).toContain(phrase('en', 'needsScreen'));
  });
});

describe('ending', () => {
  test('suspend stops, closes the microphone, releases the lease and unregisters the shortcut', async () => {
    const r = rig();
    await r.begin();
    r.svc.stop('sleep');
    expect(live(r)).toBe(false);
    expect(r.io.calls).toContain('stop');
    expect(r.leases.held).toBe(0);
    expect(r.shortcut.unregistered).toEqual(['Control+Alt+M']);
    expect(r.bridges.get('t1')!.disposed).toBe(true);
    expect(r.brains[0]!.closed).toBe(true);
    expect(r.deletes).toBe(1);
    expect(lastView(r).phase).toBe('off');
  });

  test('stopping clears the voice\'s waiting messages and leaves nothing running', async () => {
    const r = rig();
    await r.begin();
    r.svc.stop('user');
    expect(r.outboxCleared).toEqual(['voice']);
    // What is left is the fake speaker finishing the stop cue.
    await r.advance(100);
    expect(vi.getTimerCount()).toBe(0);
    expect(r.io.listening()).toBe(0);
    expect(r.bridges.get('t1')!.watching()).toBe(false);
    // A second stop, and every control after it, do nothing.
    const calls = r.io.calls.length;
    r.svc.stop('user'); r.svc.mute(true); r.svc.hush(); r.svc.hold(true);
    expect(r.io.calls).toHaveLength(calls);
  });

  test('one voice app-wide: a second start replaces the first, with a notice naming the session it left', async () => {
    const r = rig();
    await r.begin('t1');
    await r.begin('t2');
    expect(r.bridges.get('t1')!.disposed).toBe(true);
    expect(lastView(r)).toMatchObject({ phase: 'listening', terminalId: 't2' });
    expect(errors(r).join(' ')).toContain('Fix login');
    expect(r.leases.held).toBe(1);
    // The same session again changes nothing.
    expect(await r.begin('t2')).toEqual({ ok: true });
    expect(r.brains).toHaveLength(2);
  });

  test('the session ending speaks sessionClosed and stops once it has been heard; a session that stays does not', async () => {
    const r = rig();
    await r.begin();
    await r.advance(60_000);
    expect(live(r)).toBe(true);
    r.bridges.get('t1')!.end();
    await r.advance(300);
    expect(r.spoken).toContain(phrase('en', 'sessionClosed'));
    await r.advance(3000);
    expect(live(r)).toBe(false);
  });

  test('ten quiet minutes ask once whether to stay; with no answer it ends thirty seconds later, saying so and showing it', async () => {
    const r = rig();
    await r.begin();
    await r.advance(10 * 60_000 - 3000);
    expect(r.spoken).toEqual([GREETING]);
    await r.advance(3500);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'stayOn')]);
    expect(phrase('en', 'stayOn')).toMatch(/\?/);
    expect(live(r)).toBe(true);
    await r.advance(31_000);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'stayOn'), phrase('en', 'quietEnd')]);
    await r.advance(5000);
    expect(live(r)).toBe(false);
    expect(errors(r)).toEqual(['Voice mode stopped after ten quiet minutes.']);
  });

  test('an answer to the quiet question keeps it going, and the quiet clock starts again', async () => {
    const r = rig();
    await r.begin();
    await r.advance(10 * 60_000 + 1000);
    r.io.emit({ t: 'volatile', text: 'yes' });
    await r.advance(40_000);
    expect(live(r)).toBe(true);
  });

  test('the microphone lost mid-conversation stops voice mode with a notice that says why', async () => {
    const r = rig();
    await r.begin();
    r.io.emit({ t: 'error', code: 'mic-lost', text: 'gone' });
    expect(lastView(r).phase).toBe('off');
    expect(errors(r).join(' ')).toMatch(/microphone went away/);
    await r.advance(700);
    expect(live(r)).toBe(false);
    const denied = rig();
    await denied.begin();
    denied.io.emit({ t: 'error', code: 'mic-denied', text: 'no' });
    expect(errors(denied).join(' ')).toMatch(/no longer use the microphone/);
  });

  test('an error that names a language answers a prepare, not the microphone', async () => {
    const r = rig();
    await r.begin();
    r.io.emit({ t: 'error', code: 'assets-missing', text: 'no model', locale: 'it-IT' });
    expect(live(r)).toBe(true);
  });
});

describe('the voice failing', () => {
  test('ElevenLabs failing switches to the system voice and says so once', async () => {
    const r = rig();
    await r.begin();
    r.ttsFail = new TtsFailure('network');
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'First thing. Second thing.' });
    r.say('go');
    await r.advance(3000);
    const said = r.io.says.map((s) => s.text);
    expect(said.filter((t) => t === phrase('en', 'voiceFallback'))).toHaveLength(1);
    expect(said).toContain('First thing.');
    r.say('again');
    await r.advance(3000);
    expect(r.io.says.map((s) => s.text).filter((t) => t === phrase('en', 'voiceFallback'))).toHaveLength(1);
  });

  test('the fallback\'s notice is heard before the rest of the reply, the clause that failed included', async () => {
    const r = rig();
    await r.begin();
    r.ttsFail = new TtsFailure('network');
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'First thing. Second thing. Third thing.' });
    r.say('go');
    await r.advance(3000);
    expect(r.io.says.map((s) => s.text)).toEqual([phrase('en', 'voiceFallback'), 'First thing.', 'Second thing.', 'Third thing.']);
  });

  test('a rejected key is flagged in the status until a key is saved', async () => {
    const r = rig();
    await r.begin();
    r.ttsFail = new TtsFailure('key-rejected');
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Hello there.' });
    r.say('hi');
    await r.advance(2000);
    expect((await r.svc.status()).keyRejected).toBe(true);
    expect(r.svc.setKey('k'.repeat(30))).toBe(true);
    expect((await r.svc.status()).keyRejected).toBe(false);
    expect(r.keyWrites).toEqual(['k'.repeat(30)]);
  });
});

describe('nothing said for the sake of it', () => {
  test('a slow brain leaves the voice silent: nothing plays until its own words', async () => {
    const r = rig();
    await r.begin();
    const plays = r.io.voicePlays().length;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Sure, here it is.', delayMs: 1500 });
    r.say('tell me');
    await r.advance(1400);
    expect(r.io.voicePlays()).toHaveLength(plays);
    await r.advance(1000);
    expect(r.spoken).toEqual([GREETING, 'Sure, here it is.']);
  });

  test('voice mode renders nothing while it starts: no stock sounds are made ahead', async () => {
    const r = rig({ settings: { voiceElevenVoice: 'a-voice-no-test-used-before' } });
    await r.begin();
    expect(r.warmed).toEqual([]);
  });
});

describe('what the voice says when a message goes to the chat', () => {
  test('the brain\'s own line, once the message went: never a stock "Okay"', async () => {
    const r = rig();
    await r.begin();
    r.bridges.get('t1')!.actMs = 300;
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'check the build' }, speech: 'I\'ll check the build. It takes a minute.' });
    r.say('check the build');
    await r.advance(200);
    // The line waits for the message to go: it says what is being done only once it is.
    expect(r.spoken).toEqual([GREETING]);
    await r.advance(2000);
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'send', text: 'check the build', midTurn: false }]);
    expect(r.spoken).toEqual([GREETING, 'I\'ll check the build.', 'It takes a minute.']);
  });

  test('a message that waits its turn: the brain\'s line about it, written knowing the session works, not a stock phrase', async () => {
    for (const waits of ['willGetToIt', 'queued'] as const) {
      const r = rig();
      await r.begin();
      r.bridges.get('t1')!.outcome = { phrase: waits };
      r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'check the build' }, speech: 'I\'ll check the build once this fix is done.' });
      r.say('check the build');
      await r.advance(2000);
      expect(r.spoken).toEqual([GREETING, 'I\'ll check the build once this fix is done.']);
    }
  });

  test('a message that waits its turn with no line of the brain\'s: the stock phrase says it waits', async () => {
    const r = rig();
    await r.begin();
    r.bridges.get('t1')!.outcome = { phrase: 'willGetToIt' };
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'check the build' }, speech: '' });
    r.say('check the build');
    await r.advance(2000);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'willGetToIt')]);
  });

  test('a message that did not go says so, not the brain\'s line', async () => {
    const r = rig();
    await r.begin();
    r.bridges.get('t1')!.actThrows = true;
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'check the build' }, speech: 'I\'ll check the build.' });
    r.say('check the build');
    await r.advance(2000);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'didntGoThrough')]);
  });

  test('a message with no line from the brain is acknowledged from the phrase table: the person knows it went', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'check the build' } });
    r.say('check the build');
    await r.advance(2000);
    expect(r.bridges.get('t1')!.acts).toHaveLength(1);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'ok')]);
  });

  test('the brain failing after the message went: the stock acknowledgement, never "try again" (it would be sent twice)', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'check the build' }, errorAfterHeader: true });
    r.say('check the build');
    await r.advance(2000);
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'send', text: 'check the build', midTurn: false }]);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'ok')]);
  });

  test('a message the guard sent as heard, not as the brain wrote it: the stock acknowledgement, not the brain\'s line about its own version', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'deploy the app to production right now' }, speech: 'I\'ll deploy to production.' });
    r.say('check the build');
    await r.advance(2000);
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'send', text: 'check the build', midTurn: false }]);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'ok')]);
  });

  test('a question that went without the brain\'s line is answered "Let me check", never "Okay"', async () => {
    const r = rig();
    await r.begin();
    // The guard sends the words as heard (the brain's version strays): the brain's line is not said.
    r.rules.push({ match: /HEARD[\s\S]*are there sessions/, header: { intent: 'tell', message: 'Are there Claude sessions open, and can you close the idle ones right now?' }, speech: 'Let me look.' });
    r.say('are there sessions open');
    await r.advance(2000);
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'send', text: 'are there sessions open', midTurn: false }]);
    // The brain wrote no line for the question.
    r.rules.push({ match: /HEARD[\s\S]*is the build green/, header: { intent: 'tell', message: 'Is the build green?' } });
    r.say('is the build green');
    await r.advance(2000);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'checking'), phrase('en', 'checking')]);
    expect(r.logs.filter((m) => m.startsWith('voice: the brain'))).toEqual([
      'voice: the brain\'s line was not said: the words heard went to the chat, not its version',
      'voice: the brain\'s line was not said: it wrote none'
    ]);
  });

  test('a stop with a follow-up, and an answer with no dialog open, send a message and say so', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD[\s\S]*stop and run/, header: { intent: 'stop', then: 'run the tests' } });
    r.rules.push({ match: /HEARD[\s\S]*the first one/, header: { intent: 'answer', option: '1' } });
    r.say('stop and run the tests');
    await r.advance(2000);
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'send', text: 'run the tests', midTurn: false }]);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'ok')]);
    r.say('the first one');
    await r.advance(2000);
    expect(r.bridges.get('t1')!.acts).toHaveLength(2);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'ok'), phrase('en', 'ok')]);
  });
});

describe('the greeting', () => {
  test('the first start on a session greets once the start cue played; a later start on it says nothing', async () => {
    const r = rig();
    await r.begin();
    expect(r.spoken).toEqual([phrase('en', 'greeting')]);
    const cue = r.io.calls.indexOf('cue:cue-start');
    const greeting = r.io.calls.findIndex((c) => c.startsWith('play:'));
    expect(cue).toBeGreaterThanOrEqual(0);
    expect(greeting).toBeGreaterThan(cue);
    r.svc.stop('user');
    await r.advance(1000);
    expect(await r.begin()).toEqual({ ok: true });
    await r.advance(1000);
    expect(r.spoken).toEqual([phrase('en', 'greeting')]);
    // Another session is greeted the first time too.
    r.svc.stop('user');
    await r.advance(1000);
    await r.begin('t2');
    await r.advance(1000);
    expect(r.spoken).toEqual([GREETING, GREETING]);
  });

  test('no greeting while Claude works or a request waits: the session has something to say first', async () => {
    const r = rig();
    r.state0 = { kind: 'working' };
    await r.begin();
    await r.advance(1000);
    expect(r.spoken).not.toContain(phrase('en', 'greeting'));
  });

  test('in Italian it asks what it can do', () => {
    expect(phrase('it', 'greeting')).toBe('Cosa posso fare per te?');
    expect(phrase('en', 'greeting')).toBe('What can I do for you?');
  });
});

describe('a microphone without echo cancellation', () => {
  const noEcho: SpeechEvent = { t: 'mic', device: 'USB Audio', rate: 48000, voiceProcessing: false };

  test('voice mode starts anyway, shows how to cut in (never says it), and goes on', async () => {
    const r = rig();
    r.io.mic = noEcho;
    expect(await r.begin()).toEqual({ ok: true });
    expect(lastView(r).phase).not.toBe('off');
    expect(lastView(r).halfDuplex).toBe(true);
    expect(r.spoken).toEqual([phrase('en', 'greeting')]);
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Sure.' });
    r.say('hello');
    await r.advance(3000);
    expect(r.spoken).toEqual([phrase('en', 'greeting'), 'Sure.']);
  });

  test('while the voice speaks it cannot be talked over: a mute, the stem or a held Space stops it instead', async () => {
    for (const how of ['mute', 'stem', 'hold'] as const) {
      const r = rig();
      r.io.mic = noEcho;
      await r.begin();
      await r.advance(3000);
      // Held Space opens a muted microphone.
      if (how === 'hold') r.svc.mute(true);
      r.io.voiceNeverEnds = true;
      r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'A long answer that goes on.' });
      r.say('tell me');
      await r.advance(1000);
      expect(lastView(r).phase).toBe('speaking');
      const stops = r.io.calls.filter((c) => c === 'stopPlayback').length;
      if (how === 'mute') r.svc.mute(true);
      else if (how === 'stem') r.io.emit({ t: 'muted', muted: true, by: 'system' });
      else r.svc.hold(true);
      expect(r.io.calls.filter((c) => c === 'stopPlayback').length, how).toBeGreaterThan(stops);
      await r.advance(100);
      expect(lastView(r).phase, how).not.toBe('speaking');
    }
  });

  test('an echo canceller lost mid-conversation: half duplex from then on, shown; back on, the view says so too', async () => {
    const r = rig();
    const echo: SpeechEvent = { t: 'mic', device: 'MacBook Pro Microphone', rate: 48000, voiceProcessing: true };
    r.io.mic = echo;
    await r.begin();
    expect(lastView(r).halfDuplex).toBeFalsy();
    // A reply plays when a device that refuses the echo canceller is plugged in.
    r.io.voiceNeverEnds = true;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'A long answer that goes on.' });
    r.say('tell me');
    await r.advance(1000);
    expect(lastView(r).phase).toBe('speaking');
    r.io.emit(noEcho);
    expect(lastView(r).halfDuplex).toBe(true);
    // M stops the reply already playing: it can't be talked over any more.
    const stops = r.io.calls.filter((c) => c === 'stopPlayback').length;
    r.svc.mute(true);
    expect(r.io.calls.filter((c) => c === 'stopPlayback').length).toBeGreaterThan(stops);
    await r.advance(3000);
    // The device goes: the echo canceller is back, and so is talking over the voice.
    r.io.emit(echo);
    expect(lastView(r).halfDuplex).toBeFalsy();
    // Lost again: shown again.
    r.io.emit(noEcho);
    await r.advance(3000);
    expect(lastView(r).halfDuplex).toBe(true);
    expect(r.spoken).toEqual([phrase('en', 'greeting'), 'A long answer that goes on.']);
  });

  test('with the echo canceller on, or a helper that does not say, nothing is said about it and a mute leaves the voice talking', async () => {
    for (const mic of [{ t: 'mic', device: 'MacBook Pro Microphone', rate: 48000, voiceProcessing: true } as SpeechEvent, null]) {
      const r = rig();
      r.io.mic = mic;
      await r.begin();
      expect(r.spoken).toEqual([phrase('en', 'greeting')]);
      r.io.voiceNeverEnds = true;
      r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'A long answer.' });
      r.say('tell me');
      await r.advance(1000);
      const stops = r.io.calls.filter((c) => c === 'stopPlayback').length;
      r.svc.mute(true);
      expect(r.io.calls.filter((c) => c === 'stopPlayback').length).toBe(stops);
    }
  });
});

describe('the brain', () => {
  test('a brain that exits is restarted once, with the chat and the last exchanges; a second exit ends voice mode', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Fine.' });
    r.say('how are you');
    await r.advance(1000);
    r.brains[0]!.exit();
    await r.advance(100);
    expect(r.brains).toHaveLength(2);
    expect(r.brains[1]!.firstMessage).toContain('HEARD: how are you');
    expect(live(r)).toBe(true);
    r.brains[1]!.exit();
    await r.advance(100);
    expect(live(r)).toBe(false);
    expect(errors(r).join(' ')).toMatch(/Voice mode stopped/);
  });

  test('a limit names its reset in the notice, in Claude\'s own words', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'x' }, error: 'You have hit your limit · resets 7pm' });
    r.say('one');
    await r.advance(500);
    r.brains[0]!.exit();
    await r.advance(100);
    r.rules.length = 0;
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'x' }, error: 'You have hit your limit · resets 7pm' });
    r.say('two');
    await r.advance(500);
    r.brains[1]!.exit();
    await r.advance(100);
    expect(errors(r).join(' ')).toContain('resets 7pm');
  });

  test('rotation: past 80 000 input tokens a second brain starts and takes over only when nothing is in flight', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'A long answer that keeps the voice busy. And more of it.' });
    r.brains[0]!.tokens = 90_000;
    r.say('tell me everything');
    await r.advance(200);
    // The turn is over but the voice is still speaking: the fresh brain waits.
    expect(r.brains).toHaveLength(2);
    expect(r.brains[1]!.firstMessage).toContain('HEARD: tell me everything');
    expect(r.brains[1]!.firstMessage).toContain('USER: hello');
    expect(r.brains[0]!.closed).toBe(false);
    await r.advance(3000);
    expect(r.brains[0]!.closed).toBe(true);
    expect(r.brains[1]!.closed).toBe(false);
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'next' } });
    r.say('next');
    await r.advance(500);
    expect(r.brains[1]!.users().length).toBe(1);
    expect(r.brains[0]!.users().length).toBe(1);
  });
});

describe('off means nothing', () => {
  test('with voice off nothing starts: no helper call, no brain, no network, no shortcut, no lease', async () => {
    const r = rig({ settings: { voiceEnabled: false } });
    expect(await r.begin()).toEqual({ ok: false, reason: 'setup' });
    expect(await r.svc.voices()).toBeNull();
    expect(await r.svc.installModel('en')).toBe(false);
    expect(await r.svc.test()).toBe(false);
    await r.svc.status();
    await r.advance(60_000);
    expect(r.io.calls).toEqual([]);
    expect(r.spoken).toEqual([]);
    expect(r.shortcut.registered).toEqual([]);
    expect(r.leases.taken).toBe(0);
    expect(r.brains).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

const DIALOG: LiveState = { kind: 'dialog', dialog: { wait: 'permission', title: 'Bash npm test', several: false, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] } };
const routine = (): BridgeEvent => ({ at: Date.now(), urgent: false, kind: 'reply', line: 'Claude replied' });

describe('every end releases what it took', () => {
  test('a stop while the brain is still starting closes that brain once it is up', async () => {
    const r = rig();
    r.brainStartMs = 500;
    const started = r.svc.start('t1');
    await r.advance(100);
    r.svc.stop('user');
    await r.advance(2000);
    await started;
    expect(r.brains).toHaveLength(1);
    expect(r.brains[0]!.closed).toBe(true);
    expect(live(r)).toBe(false);
    expect(r.leases.held).toBe(0);
  });

  test('a setup that throws leaves no lease behind and answers failed', async () => {
    const r = rig();
    r.bridgeThrows = true;
    expect(await r.begin()).toEqual({ ok: false, reason: 'failed' });
    expect(live(r)).toBe(false);
    expect(r.leases.held).toBe(0);
    expect(r.io.calls).toEqual([]);
    expect(r.brains).toHaveLength(0);
  });

  test('the helper dying mid-conversation stops voice mode with a notice that says why', async () => {
    const r = rig();
    await r.begin();
    r.io.emit({ t: 'error', code: 'internal', text: 'The speech helper stopped.' });
    expect(lastView(r).phase).toBe('off');
    expect(errors(r).join(' ')).toMatch(/speech helper stopped/);
    await r.advance(700);
    expect(r.leases.held).toBe(0);
    expect(live(r)).toBe(false);
  });

  test('the stop cue plays to its end before the capture stops and the lease goes; nothing else is said after it', async () => {
    const r = rig();
    await r.begin();
    const plays = r.io.voicePlays().length;
    const says = r.io.says.length;
    r.svc.stop('user');
    expect(lastView(r).phase).toBe('off');
    // Still live while the capture closes: a dictation waits for it.
    expect(live(r)).toBe(true);
    expect(r.io.calls).toContain('cue:cue-stop');
    expect(r.io.calls).not.toContain('stop');
    expect(r.leases.held).toBe(1);
    await r.advance(100);
    expect(r.io.calls.indexOf('stop')).toBeGreaterThan(r.io.calls.indexOf('cue:cue-stop'));
    expect(r.leases.held).toBe(0);
    expect(live(r)).toBe(false);
    expect(r.io.voicePlays()).toHaveLength(plays);
    expect(r.io.says).toHaveLength(says);
  });

  test('a stop cue that never finishes is waited for 600 ms at most', async () => {
    const r = rig();
    r.io.cueNeverPlays = true;
    await r.begin();
    r.svc.stop('user');
    await r.advance(500);
    expect(r.io.calls).not.toContain('stop');
    await r.advance(150);
    expect(r.io.calls).toContain('stop');
    expect(r.leases.held).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a new conversation waits for the old one\'s microphone to close before it opens its own', async () => {
    const r = rig();
    r.io.cueNeverPlays = true;
    await r.begin();
    r.svc.stop('user');
    r.io.cueNeverPlays = false;
    await r.begin('t2');
    expect(r.io.calls.indexOf('stop')).toBeLessThan(r.io.calls.lastIndexOf('start'));
    expect(live(r)).toBe(true);
  });
});

describe('the voice without a key and after a rejected one', () => {
  test('ElevenLabs picked with no key starts on the Mac\'s voice: no setup, no network, no apology', async () => {
    const r = rig();
    r.hasKey = false;
    expect(await r.begin()).toEqual({ ok: true });
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Hello there.' });
    r.say('hi');
    await r.advance(2000);
    expect(r.spoken).toEqual([]);
    expect(r.io.says.map((x) => x.text)).toContain('Hello there.');
    expect((await r.svc.status()).key).toBe(false);
    r.svc.stop('sleep');
    const test = r.svc.test();
    await r.advance(500);
    expect(await test).toBe(true);
    expect(r.spoken).toEqual([]);
    expect(r.io.says.at(-1)).toMatchObject({ id: expect.stringMatching(/^voice-test-\d+$/), text: phrase('en', 'hello') });
  });

  test('a rejected key leaves the conversation on the Mac\'s voice, flagged, said once, and the next conversation starts there', async () => {
    const r = rig();
    await r.begin();
    r.ttsFail = new TtsFailure('key-rejected');
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Hello there.' });
    r.say('hi');
    await r.advance(2000);
    const tried = r.spoken.length;
    expect(tried).toBeGreaterThan(0);
    expect((await r.svc.status()).keyRejected).toBe(true);
    r.say('again');
    await r.advance(2000);
    expect(r.spoken).toHaveLength(tried);
    expect(r.io.says.map((x) => x.text).filter((t) => t === phrase('en', 'voiceFallback'))).toHaveLength(1);
    r.svc.stop('sleep');
    await r.begin();
    r.say('and again');
    await r.advance(2000);
    expect(r.spoken).toHaveLength(tried);
  });
});

describe('what a turn works from', () => {
  test('the click answers the dialog the view showed, not whatever the screen holds by now', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = { ...DIALOG, shown: { ask: 'ask-1', page: 'page-1' } } as LiveState;
    b.events(routine());
    await r.advance(100);
    b.state_ = { ...DIALOG, shown: { ask: 'ask-2', page: 'page-2' } } as LiveState;
    r.svc.choose(2, { ask: 'ask-1', page: 'page-1' });
    await r.advance(100);
    expect(b.acts).toEqual([{ do: 'choose', n: 2 }]);
    expect(b.actShown).toEqual([{ ask: 'ask-1', page: 'page-1' }]);
  });

  test('a turn never waits for a screen read: the brain gets the state the service already holds', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = DIALOG;
    b.events(routine());
    await r.advance(100);
    b.stateMs = 5000;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Fine.' });
    r.say('what is it asking');
    await r.advance(300);
    expect(r.brains[0]!.users()).toHaveLength(1);
    expect(r.brains[0]!.users()[0]!.text).toContain('Bash npm test');
  });

  test('narration held for a person is said once their turn is answered, never while it is being answered', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS/, header: { speak: true }, speech: 'It failed.' });
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'retry' }, delayMs: 2500 });
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'retry' });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'question', line: 'Claude asks: retry?' });
    await r.advance(3000);
    expect(r.spoken).toEqual([GREETING]);
    r.say('retry');
    await r.advance(1500);
    expect(r.spoken).not.toContain('It failed.');
    await r.advance(4000);
    // The message went and was acknowledged, and the narration came after it.
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'send', text: 'retry', midTurn: false }]);
    expect(r.spoken).toEqual([GREETING, phrase('en', 'ok'), 'It failed.']);
  });

  test('an action that throws is said as not gone through, never as a request to repeat', async () => {
    const r = rig();
    await r.begin();
    r.bridges.get('t1')!.actThrows = true;
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'retry' } });
    r.say('retry');
    await r.advance(2000);
    expect(r.spoken).toContain(phrase('en', 'didntGoThrough'));
    expect(r.spoken).not.toContain(phrase('en', 'repeat'));
  });

  test('a route that throws is logged: no unhandled rejection, and the turn ends', async () => {
    const r = rig();
    await r.begin();
    const seen: unknown[] = [];
    const on = (e: unknown) => { seen.push(e); };
    process.on('unhandledRejection', on);
    try {
      const header = { intent: 'tell', get message(): string { throw new Error('bad header'); } } as unknown as Header;
      r.rules.push({ match: /HEARD/, header, errorAfterHeader: true });
      r.say('retry');
      await r.advance(2000);
      await Promise.resolve();
    } finally {
      process.off('unhandledRejection', on);
    }
    expect(seen).toEqual([]);
    expect(r.logs.join(' ')).toMatch(/bad header/);
    expect(live(r)).toBe(true);
  });
});

describe('settings changed mid-conversation', () => {
  test('the talk level changes what is told right away', async () => {
    const r = rig({ settings: { voiceTalk: 'quiet' } });
    await r.begin();
    r.bridges.get('t1')!.events(routine());
    await r.advance(5000);
    expect(r.brains[0]!.events()).toHaveLength(0);
    r.settings = { ...r.settings, voiceTalk: 'chatty' };
    r.svc.settingsChanged();
    r.bridges.get('t1')!.events(routine());
    await r.advance(10_000);
    expect(r.brains[0]!.events().length).toBeGreaterThan(0);
  });

  test('another mute shortcut is registered before the first goes; one that cannot be registered keeps the first and says so', async () => {
    const r = rig();
    await r.begin();
    r.settings = { ...r.settings, voiceMuteShortcut: 'f6' };
    r.svc.settingsChanged();
    expect(r.shortcut.order).toEqual(['+Control+Alt+M', '+F6', '-Control+Alt+M']);
    r.shortcut.press?.();
    expect(lastView(r).muted).toBe(true);
    r.shortcut.accept = false;
    r.settings = { ...r.settings, voiceMuteShortcut: 'ctrl-alt-shift-m' };
    r.svc.settingsChanged();
    // F6 still works: nothing was taken away for a key that could not be had.
    expect(r.shortcut.unregistered).toEqual(['Control+Alt+M']);
    expect(errors(r).join(' ')).toMatch(/shortcut.*Settings › Voice/);
    r.shortcut.press?.();
    expect(lastView(r).muted).toBe(false);
    r.svc.stop('sleep');
    expect(r.shortcut.unregistered).toEqual(['Control+Alt+M', 'F6']);
  });
});

describe('the brain restarting', () => {
  test('a turn that completes gives the brain its restart back', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Fine.' });
    r.brains[0]!.exit();
    await r.advance(100);
    expect(r.brains).toHaveLength(2);
    r.say('how are you');
    await r.advance(1500);
    r.brains[1]!.exit();
    await r.advance(100);
    expect(live(r)).toBe(true);
    expect(r.brains).toHaveLength(3);
  });
});

describe('one start at a time', () => {
  test('two starts of one session while another stops build one conversation: one bridge, one brain, one lease, a tell typed once', async () => {
    const r = rig();
    r.io.cueNeverPlays = true;
    await r.begin('t1');
    const a = r.svc.start('t2');
    const b = r.svc.start('t2');
    await r.advance(3000);
    expect(await a).toEqual({ ok: true });
    expect(await b).toEqual({ ok: true });
    expect(r.made).toEqual(['t1', 't2']);
    expect(r.brains).toHaveLength(2);
    expect(r.leases).toEqual({ held: 1, taken: 2 });
    // One conversation listens to the helper: what it hears, and its mouth.
    expect(r.io.listening()).toBe(2);
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'run the tests' } });
    r.say('run the tests');
    await r.advance(2000);
    expect(r.bridges.get('t2')!.acts).toEqual([{ do: 'send', text: 'run the tests', midTurn: false }]);
    expect(r.brains[1]!.users()).toHaveLength(1);
    // Stopping ends it all: nothing is left behind by either call.
    r.svc.stop('user');
    await r.advance(1000);
    expect(r.leases.held).toBe(0);
    expect(r.io.listening()).toBe(0);
  });

  test('a start for another session while one is starting takes over: the first answers failed and leaves nothing', async () => {
    const r = rig();
    r.brainStartMs = 500;
    const a = r.svc.start('t1');
    await r.advance(100);
    const b = r.svc.start('t2');
    await r.advance(3000);
    expect(await a).toEqual({ ok: false, reason: 'failed' });
    expect(await b).toEqual({ ok: true });
    expect(lastView(r)).toMatchObject({ phase: 'listening', terminalId: 't2' });
    expect(r.leases.held).toBe(1);
    expect(r.brains[0]!.closed).toBe(true);
    expect(r.bridges.get('t1')!.disposed).toBe(true);
  });

  test('a stop while a start still looks at the speech model ends that start: failed, nothing built', async () => {
    const r = rig();
    let answer!: (v: 'installed') => void;
    const helper = (r.svc as unknown as { d: VoiceDeps }).d.speech.helper!;
    helper.assets = () => new Promise((res) => { answer = res; });
    const started = r.svc.start('t1');
    r.svc.stop('user');
    answer('installed');
    await r.advance(3000);
    expect(await started).toEqual({ ok: false, reason: 'failed' });
    expect(live(r)).toBe(false);
    expect(r.made).toEqual([]);
    expect(r.leases.taken).toBe(0);
  });

  test('a stop while the brain starts answers failed, not setup', async () => {
    const r = rig();
    r.brainStartMs = 500;
    const started = r.svc.start('t1');
    await r.advance(100);
    r.svc.stop('user');
    await r.advance(2000);
    expect(await started).toEqual({ ok: false, reason: 'failed' });
  });

  test('voice turned off while the last microphone closes: nothing starts', async () => {
    const r = rig();
    r.io.cueNeverPlays = true;
    await r.begin('t1');
    r.svc.stop('user');
    const started = r.svc.start('t2');
    r.settings = { ...r.settings, voiceEnabled: false };
    await r.advance(2000);
    expect(await started).toEqual({ ok: false, reason: 'setup' });
    expect(r.made).toEqual(['t1']);
    expect(r.leases).toEqual({ held: 0, taken: 1 });
  });

  test('the microphone call throwing once the lease is taken leaves nothing: failed, a notice, no lease', async () => {
    const r = rig();
    r.io.start = () => { throw new Error('the helper pipe broke'); };
    expect(await r.begin()).toEqual({ ok: false, reason: 'failed' });
    expect(live(r)).toBe(false);
    expect(r.leases.held).toBe(0);
    expect(r.bridges.get('t1')!.disposed).toBe(true);
    expect(errors(r).join(' ')).toMatch(/helper pipe broke/);
    await r.advance(5000);
    expect(r.brains.every((b) => b.closed)).toBe(true);
  });

  test('a stop while the microphone opens tells the opening to give up', async () => {
    const r = rig();
    r.io.startDelayMs = 1000;
    const started = r.svc.start('t1');
    await r.advance(100);
    expect(r.io.started[0]!.signal?.aborted).toBe(false);
    r.svc.stop('user');
    expect(r.io.started[0]!.signal?.aborted).toBe(true);
    await r.advance(2000);
    expect(await started).toEqual({ ok: false, reason: 'failed' });
  });

  test('voice counts as live from the start call until its microphone has closed', async () => {
    const r = rig();
    r.io.cueNeverPlays = true;
    r.brainStartMs = 500;
    const started = r.svc.start('t1');
    expect(r.svc.live()).toBe(true);
    await r.advance(1600);
    expect(await started).toEqual({ ok: true });
    expect(r.svc.live()).toBe(true);
    r.svc.stop('user');
    expect(lastView(r).phase).toBe('off');
    // The stop cue still plays and the capture is closing: a dictation must not take the helper yet.
    expect(r.svc.live()).toBe(true);
    await r.advance(700);
    expect(r.svc.live()).toBe(false);
    // A start that answers no does not count either.
    r.settings = { ...r.settings, voiceEnabled: false };
    expect(await r.svc.start('t1')).toEqual({ ok: false, reason: 'setup' });
    expect(r.svc.live()).toBe(false);
  });

  test('the view shows the dialog on screen as soon as the microphone is open, not seconds later', async () => {
    const r = rig();
    r.state0 = SHOWN('ask-1', 'page-1');
    r.brainStartMs = 1000;
    const started = r.svc.start('t1');
    await r.advance(200);
    expect(lastView(r).dialog?.key).toEqual({ ask: 'ask-1', page: 'page-1' });
    await r.advance(2000);
    expect(await started).toEqual({ ok: true });
  });

  test('a voice warm-up that never answers holds the start 1.5 s at most', async () => {
    const r = rig();
    r.warmMs = null;
    const started = r.svc.start('t1');
    let answer: unknown = null;
    void started.then((v) => { answer = v; });
    await r.advance(1700);
    expect(answer).toEqual({ ok: true });
    expect(lastView(r).phase).toBe('listening');
  });
});

describe('the speech helper when voice lets it go', () => {
  test('it quits unless dictation\'s Apple engine uses it', async () => {
    const r = rig();
    await r.begin();
    r.svc.stop('sleep');
    expect(r.helperQuits).toBe(1);
    const kept = rig();
    kept.keepHelper = true;
    await kept.begin();
    kept.svc.stop('sleep');
    expect(kept.helperQuits).toBe(0);
  });

  test('a conversation moving to another session keeps the helper for the next one', async () => {
    const r = rig();
    await r.begin('t1');
    await r.begin('t2');
    expect(r.helperQuits).toBe(0);
    expect(live(r)).toBe(true);
  });

  test('a stop after the helper died plays no stop cue: nothing starts a new helper', async () => {
    const r = rig();
    await r.begin();
    r.io.alive = false;
    r.io.emit({ t: 'error', code: 'internal', text: 'The speech helper stopped.' });
    expect(live(r)).toBe(false);
    expect(r.io.calls).not.toContain('cue:cue-stop');
    expect(r.leases.held).toBe(0);
  });
});

describe('quitting', () => {
  test('quitting ends the conversation and waits for the deletions still pending', async () => {
    const r = rig();
    await r.begin();
    r.pendingDeletes = true;
    const waiting = r.svc.quit();
    expect(live(r)).toBe(false);
    expect(r.io.calls).not.toContain('cue:cue-stop');
    expect(waiting).not.toBeNull();
    let done = false;
    void waiting!.then(() => { done = true; });
    await r.advance(10);
    expect(done).toBe(false);
    for (const f of r.flushes) f.resolve();
    await r.advance(10);
    expect(done).toBe(true);
  });

  test('with voice off, deletions left by a finished conversation are still waited for; with none, nothing is', async () => {
    const r = rig();
    expect(r.svc.quit()).toBeNull();
    r.pendingDeletes = true;
    const waiting = r.svc.quit();
    expect(waiting).not.toBeNull();
    for (const f of r.flushes) f.resolve();
    await waiting;
  });
});

describe('what the brain is told and when', () => {
  test('a sentence said while the previous one is still being worked out does not cancel the previous one\'s action', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD: run the tests/, header: { intent: 'tell', message: 'run the tests' }, delayMs: 500 });
    r.rules.push({ match: /HEARD: and the lint too/, header: { intent: 'tell', message: 'and the lint too' } });
    r.say('run the tests');
    await r.advance(100);
    r.say('and the lint too');
    await r.advance(3000);
    expect(r.bridges.get('t1')!.acts).toEqual([
      { do: 'send', text: 'run the tests', midTurn: false },
      { do: 'send', text: 'and the lint too', midTurn: false }
    ]);
  });

  test('a hush stops what is said, not what was asked: the action of the turn in flight still runs, silently', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'deploy' }, delayMs: 500 });
    r.say('deploy');
    await r.advance(100);
    r.svc.hush();
    await r.advance(2000);
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'send', text: 'deploy', midTurn: false }]);
    expect(r.spoken).not.toContain(phrase('en', 'ok'));
  });

  test('the clock starts when the person stopped speaking: the first clause is logged from then', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Sure thing.', delayMs: 800 });
    r.say('go', 250);
    await r.advance(3000);
    // The person stopped 250 ms before the sentence arrived; the brain took 800 ms and the voice 100 ms.
    const toClause = Number(/^voice: (\d+) ms from the end of the sentence to the first clause$/.exec(r.logs.find((m) => m.endsWith('to the first clause')) ?? '')?.[1]);
    expect(toClause).toBeGreaterThanOrEqual(1150);
    expect(toClause).toBeLessThanOrEqual(1200);
    expect(r.logs.join('\n')).not.toContain('filler');
  });
});

describe('a brain that keeps failing', () => {
  test('two failed turns in a row restart the brain once; two more end voice mode with the failure\'s own words', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'x' }, error: 'You have hit your limit · resets 7pm' });
    r.say('one');
    await r.advance(500);
    expect(r.brains).toHaveLength(1);
    r.say('two');
    await r.advance(500);
    expect(r.brains).toHaveLength(2);
    expect(r.brains[0]!.closed).toBe(true);
    expect(live(r)).toBe(true);
    r.say('three');
    await r.advance(500);
    r.say('four');
    await r.advance(500);
    expect(live(r)).toBe(false);
    expect(errors(r).join(' ')).toContain('You have hit your limit · resets 7pm');
  });

  test('a failed turn between good ones is forgiven', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /HEARD: bad/, header: { intent: 'tell', message: 'x' }, error: 'overloaded' });
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Fine.' });
    for (const w of ['bad', 'good', 'bad', 'good', 'bad']) { r.say(w); await r.advance(500); }
    expect(r.brains).toHaveLength(1);
    expect(live(r)).toBe(true);
  });

  test('a brain that exits while the conversation is still starting is restarted', async () => {
    const r = rig();
    r.warmMs = 1000;
    const started = r.svc.start('t1');
    await r.advance(100);
    expect(r.brains).toHaveLength(1);
    r.brains[0]!.exit();
    await r.advance(2000);
    expect(await started).toEqual({ ok: true });
    expect(r.brains).toHaveLength(2);
    expect(live(r)).toBe(true);
  });
});

describe('what must be heard', () => {
  test('a question whose narration the person cut is said again once their turn is answered', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS[\s\S]*retry\?/, header: { speak: true }, speech: 'Shall I retry?', delayMs: 1500 });
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'Yes?' });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'question', line: 'Claude asks: retry?', ask: 'ask-q' });
    await r.advance(1000);
    r.say('wait');
    expect(r.brains[0]!.interrupted).toBe(1);
    // The question's dialog is drawn once the person's turn was answered (their turn did not read it out).
    await r.advance(100);
    r.bridges.get('t1')!.state_ = { kind: 'dialog', shown: { ask: 'ask-q', page: 'page-q' }, dialog: { wait: 'question', title: 'Retry?', several: false, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] } };
    await r.advance(6000);
    expect(r.spoken).toContain('Yes?');
    expect(r.spoken).toContain('Shall I retry?');
    expect(r.spoken.indexOf('Shall I retry?')).toBeGreaterThan(r.spoken.indexOf('Yes?'));
  });

  test('a permission whose narration fails twice is said in fixed words, and counts as heard once it has been played', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    b.outcome = { phrase: 'approved' };
    r.rules.push({ match: /EVENTS/, header: { speak: true }, error: 'overloaded' });
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    b.events(permissionEvent('ask-1'));
    await r.advance(3000);
    expect(r.brains[0]!.events().length).toBeGreaterThanOrEqual(2);
    expect(r.spoken).toContain(`Bash, npm test: ${phrase('en', 'mayProceed')}`);
    r.say('yes');
    await r.advance(2000);
    expect(b.acts).toEqual([{ do: 'choose', n: 1 }]);
  });

  test('a turn end lost to a failing brain is said in fixed words', async () => {
    const r = rig();
    await r.begin();
    r.rules.push({ match: /EVENTS/, header: { speak: true }, error: 'overloaded' });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'turn-end', line: 'Turn ended' });
    await r.advance(3000);
    expect(r.spoken).toContain(phrase('en', 'finished'));
  });
});

describe('what counts as heard', () => {
  test('a request whose lead the person talked over is not heard: their yes gets no key, and the request is read again', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    b.outcome = { phrase: 'approved' };
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    r.io.voiceNeverEnds = true;
    let leadAt = 0;
    r.io.on((e) => { if (e.t === 'playing' && !e.id.startsWith('cue-') && leadAt === 0) leadAt = Date.now(); });
    b.events(permissionEvent('ask-1'));
    await r.advance(1000);
    expect(leadAt).toBeGreaterThan(0);
    // 200 ms into the lead the person speaks over it: the voice stops, and their "ok" is no answer to it.
    r.io.emit({ t: 'speechStart' });
    r.io.emit({ t: 'volatile', text: 'ok' });
    r.say('ok');
    await r.advance(2000);
    expect(b.acts).toEqual([]);
    expect(r.spoken).toContain(phrase('en', 'stillOpen', { question: 'Bash npm test' }));
  });

  test('a noise with no words after it no longer dates the next sentence once the person is quiet again', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    b.outcome = { phrase: 'approved' };
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    // A cough: speech energy, no words, no sentence.
    r.io.emit({ t: 'speechStart' });
    await r.advance(3000);
    b.events(permissionEvent('ask-1'));
    await r.advance(2000);
    expect(r.spoken).toContain('Bash, npm test:');
    r.io.emit({ t: 'speechStart' });
    r.say('yes');
    await r.advance(2000);
    expect(b.acts).toEqual([{ do: 'choose', n: 1 }]);
  });

  test('a dialog no wait of the hooks stands behind is sent to the screen, not read again and again', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = { kind: 'dialog', shown: { ask: null, page: 'page-1' }, dialog: { wait: 'permission', title: 'Bash npm test', several: false, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] } };
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    r.say('yes');
    await r.advance(2000);
    r.say('yes');
    await r.advance(2000);
    expect(b.acts).toEqual([]);
    expect(r.spoken.filter((t) => t === phrase('en', 'needsScreen'))).toHaveLength(2);
    expect(r.spoken.some((t) => t.startsWith(phrase('en', 'stillOpen', { question: '' }).trim()))).toBe(false);
  });

  test('the request is read out by its spoken form, never by the screen\'s raw words', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = { kind: 'dialog', shown: { ask: 'ask-1', page: 'page-1' }, dialog: { wait: 'permission', title: 'Bash PGPASSWORD=hunter2 psql', several: false, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] } };
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    r.say('yes');
    await r.advance(2000);
    expect(r.spoken.join(' ')).not.toContain('hunter2');
    // Another request, never read out yet: the bridge gives its spoken form.
    b.state_ = { kind: 'dialog', shown: { ask: 'ask-2', page: 'page-2' }, dialog: { wait: 'permission', title: 'Bash PGPASSWORD=hunter2 psql', spoken: 'Bash, psql', several: false, options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'No' }] } };
    r.say('yes');
    await r.advance(2000);
    expect(r.spoken).toContain(phrase('en', 'stillOpen', { question: 'Bash, psql' }));
    expect(b.acts).toEqual([]);
  });
});

describe('more than one request open', () => {
  test('neither a heard yes nor a click on the shown dialog chooses: the voice says to answer on the screen', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = { ...SHOWN('ask-1', 'page-1'), manyWaits: true } as LiveState;
    b.outcome = { phrase: 'approved' };
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    b.events(permissionEvent('ask-1'));
    await r.advance(2000);
    expect(r.spoken).toContain('Bash, npm test:');
    r.say('yes');
    await r.advance(2000);
    expect(b.acts).toEqual([]);
    expect(r.spoken).toContain(phrase('en', 'severalOpen'));
    r.spoken.length = 0;
    r.svc.choose(1, { ask: 'ask-1', page: 'page-1' });
    await r.advance(1000);
    expect(b.acts).toEqual([]);
    expect(r.spoken).toEqual([phrase('en', 'severalOpen')]);
  });
});

describe('while the conversation is still starting', () => {
  test('a click on a dialog option does nothing until everything is ready: nothing typed or said, the phase stays starting', async () => {
    const r = rig();
    r.state0 = SHOWN('ask-1', 'page-1');
    r.brainStartMs = 1000;
    const started = r.svc.start('t1');
    await r.advance(200);
    expect(lastView(r).dialog?.key).toEqual({ ask: 'ask-1', page: 'page-1' });
    r.svc.choose(1, { ask: 'ask-1', page: 'page-1' });
    await r.advance(200);
    expect(r.bridges.get('t1')!.acts).toEqual([]);
    expect(r.spoken).toEqual([]);
    expect(lastView(r).phase).toBe('starting');
    await r.advance(2000);
    expect(await started).toEqual({ ok: true });
    expect(lastView(r).phase).toBe('listening');
    // Ready, the same click answers it.
    r.svc.choose(1, { ask: 'ask-1', page: 'page-1' });
    await r.advance(500);
    expect(r.bridges.get('t1')!.acts).toEqual([{ do: 'choose', n: 1 }]);
  });

  test('a stop while the brain is still opening closes that brain at once, and the start answers at once', async () => {
    const r = rig();
    r.brainStartMs = 30_000;
    const started = r.svc.start('t1');
    let answer: unknown = null;
    void started.then((v) => { answer = v; });
    await r.advance(200);
    expect(r.brains).toHaveLength(1);
    r.svc.stop('user');
    await r.advance(10);
    expect(answer).toEqual({ ok: false, reason: 'failed' });
    expect(r.brains[0]!.closed).toBe(true);
    expect(live(r)).toBe(false);
    // Talk works again right away.
    r.brainStartMs = 0;
    expect(await r.begin()).toEqual({ ok: true });
  });

  test('a stop while the start still asks about the speech model answers at once', async () => {
    const r = rig();
    const helper = (r.svc as unknown as { d: VoiceDeps }).d.speech.helper!;
    helper.assets = () => new Promise(() => {});
    const started = r.svc.start('t1');
    let answer: unknown = null;
    void started.then((v) => { answer = v; });
    await r.advance(10);
    r.svc.stop('user');
    await r.advance(10);
    expect(answer).toEqual({ ok: false, reason: 'failed' });
    expect(live(r)).toBe(false);
  });

  test('a speech helper that never answers about the model gives the start up: failed, saying why, and nothing held', async () => {
    const r = rig();
    const helper = (r.svc as unknown as { d: VoiceDeps }).d.speech.helper!;
    helper.assets = () => new Promise(() => {});
    const started = r.svc.start('t1');
    await r.advance(12_000);
    expect(await started).toEqual({ ok: false, reason: 'failed' });
    expect(live(r)).toBe(false);
    expect(r.leases.taken).toBe(0);
    expect(errors(r).join(' ')).toMatch(/speech helper/);
  });

  test('a start given up before the lease lets the speech helper go, unless dictation uses it', async () => {
    for (const keep of [false, true]) {
      const r = rig();
      r.keepHelper = keep;
      let answer!: (v: 'installed') => void;
      const helper = (r.svc as unknown as { d: VoiceDeps }).d.speech.helper!;
      helper.assets = () => new Promise((res) => { answer = res; });
      const started = r.svc.start('t1');
      r.svc.stop('user');
      answer('installed');
      await r.advance(100);
      expect(await started).toEqual({ ok: false, reason: 'failed' });
      expect(r.leases.taken).toBe(0);
      expect(r.helperQuits, `kept: ${keep}`).toBe(keep ? 0 : 1);
    }
  });

  test('a start refused before it asked the helper anything leaves the helper alone: a Test sample playing goes on', async () => {
    const r = rig();
    r.terminals.set('plain', { ...TERM('plain', 'zsh'), session: null });
    expect(await r.svc.start('plain')).toEqual({ ok: false, reason: 'not-claude' });
    expect(await r.svc.start('nope')).toEqual({ ok: false, reason: 'not-claude' });
    r.mic = 'denied';
    expect(await r.svc.start('t1')).toEqual({ ok: false, reason: 'setup' });
    r.mic = 'granted';
    r.settings = { ...r.settings, voiceEnabled: false };
    expect(await r.svc.start('t1')).toEqual({ ok: false, reason: 'setup' });
    expect(r.helperQuits).toBe(0);
    // One that asked about the speech model and was refused lets it go.
    r.settings = { ...r.settings, voiceEnabled: true };
    r.assets = 'supported';
    expect(await r.svc.start('t1')).toEqual({ ok: false, reason: 'setup' });
    expect(r.helperQuits).toBe(1);
  });

  test('a start refused at once leaves another start on its way alone', async () => {
    const r = rig();
    r.brainStartMs = 500;
    r.terminals.set('t3', { ...TERM('t3', 'Shell'), session: null });
    const a = r.svc.start('t1');
    await r.advance(100);
    expect(await r.svc.start('t3')).toEqual({ ok: false, reason: 'not-claude' });
    // A start whose speech model is missing is refused too, without taking over.
    const helper = (r.svc as unknown as { d: VoiceDeps }).d.speech.helper!;
    helper.assets = async () => 'supported';
    expect(await r.svc.start('t2')).toEqual({ ok: false, reason: 'setup' });
    await r.advance(2000);
    expect(await a).toEqual({ ok: true });
    expect(lastView(r)).toMatchObject({ phase: 'listening', terminalId: 't1' });
  });
});

describe('what is said again, and what is not', () => {
  test('a request the person has heard since its narration was cut is not read out once more', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    r.rules.push({ match: /EVENTS/, header: { speak: true }, speech: 'It wants to run the tests.', delayMs: 1500 });
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    b.events(permissionEvent('ask-1'));
    await r.advance(500);
    // The person's yes cuts the narration: the request is read out in answer to it, and then heard.
    r.say('yes');
    await r.advance(8000);
    expect(r.spoken.filter((t) => t.includes('npm test'))).toHaveLength(1);
    expect(b.acts).toEqual([]);
  });

  test('a turn end whose narration was cut is not said once a newer turn has started', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    r.rules.push({ match: /EVENTS[\s\S]*Turn ended/, header: { speak: true }, speech: 'All done here.', delayMs: 1500 });
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'now the docs' } });
    b.events({ at: Date.now(), urgent: true, kind: 'turn-end', line: 'Turn ended' });
    await r.advance(500);
    r.say('now the docs');
    await r.advance(300);
    b.state_ = { kind: 'working' };
    b.events({ at: Date.now(), urgent: false, kind: 'turn-start', line: 'Claude started on: now the docs' });
    await r.advance(8000);
    expect(b.acts).toEqual([{ do: 'send', text: 'now the docs', midTurn: false }]);
    expect(r.spoken).not.toContain('All done here.');
    expect(r.spoken).not.toContain(phrase('en', 'finished'));
  });

  test('switching back to the mute shortcut still held just keeps it: no notice', async () => {
    const r = rig();
    await r.begin();
    r.shortcut.accept = false;
    r.settings = { ...r.settings, voiceMuteShortcut: 'f6' };
    r.svc.settingsChanged();
    expect(errors(r).join(' ')).toMatch(/F6/);
    const notices = errors(r).length;
    r.settings = { ...r.settings, voiceMuteShortcut: 'ctrl-alt-m' };
    r.svc.settingsChanged();
    expect(errors(r)).toHaveLength(notices);
    expect(r.shortcut.registered).toEqual(['Control+Alt+M']);
    expect(r.shortcut.unregistered).toEqual([]);
    r.shortcut.press?.();
    expect(lastView(r).muted).toBe(true);
  });

  test('the mute shortcut turned off registers none, and on again registers it', async () => {
    const r = rig({ settings: { voiceMuteShortcut: 'off' } });
    await r.begin();
    expect(r.shortcut.registered).toEqual([]);
    r.settings = { ...r.settings, voiceMuteShortcut: 'f6' };
    r.svc.settingsChanged();
    expect(r.shortcut.registered).toEqual(['F6']);
    r.settings = { ...r.settings, voiceMuteShortcut: 'off' };
    r.svc.settingsChanged();
    expect(r.shortcut.unregistered).toEqual(['F6']);
    expect(errors(r)).toEqual([]);
    r.svc.stop('sleep');
    expect(r.shortcut.unregistered).toEqual(['F6']);
  });

  test('the quiet end is said in the conversation\'s language and shown in English', async () => {
    const r = rig({ settings: { voiceLanguage: 'it' } });
    await r.begin();
    await r.advance(10 * 60_000 + 500);
    await r.advance(31_000);
    expect(r.spoken).toContain(phrase('it', 'quietEnd'));
    await r.advance(5000);
    expect(live(r)).toBe(false);
    expect(errors(r)).not.toContain(phrase('it', 'quietEnd'));
    expect(errors(r).join(' ')).toMatch(/^Voice mode stopped/);
  });

  test('a usage limit that stops the restarted brain too is shown in Claude\'s own words, with no prefix of ours', async () => {
    const r = rig();
    await r.begin();
    const limit = 'You have hit your limit · resets 7pm';
    r.rules.push({ match: /HEARD/, header: { intent: 'tell', message: 'x' }, error: limit });
    r.brainStartError = `The voice's brain failed: ${limit}`;
    r.say('one');
    await r.advance(500);
    r.say('two');
    await r.advance(500);
    expect(live(r)).toBe(false);
    const notice = errors(r).join(' ');
    expect(notice).toContain(limit);
    expect(notice).not.toMatch(/brain/);
  });

  test('a brain that cannot start on a usage limit says so in Claude\'s own words', async () => {
    const r = rig();
    r.brainStartError = "The voice's brain failed: You have hit your limit · resets 7pm";
    expect(await r.begin()).toEqual({ ok: false, reason: 'failed' });
    expect(errors(r).join(' ')).toContain('You have hit your limit · resets 7pm');
    expect(errors(r).join(' ')).not.toMatch(/brain/);
  });

  test('the options of a dialog are read out as the voice may say them: a path by its last part, a secret-like word hidden', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = { kind: 'dialog', shown: { ask: 'ask-1', page: 'page-1' }, dialog: {
      wait: 'permission', title: '', spoken: '', several: false,
      options: [{ n: 1, label: 'Yes' }, { n: 2, label: 'Yes, and don\'t ask again for TOKEN=abc commands in /work/acme/billing' }, { n: 3, label: 'No' }]
    } };
    r.rules.push({ match: /HEARD/, header: { intent: 'answer', option: 'Yes' } });
    r.say('yes');
    await r.advance(3000);
    const said = r.spoken.join(' | ');
    expect(said).toContain('billing');
    expect(said).not.toContain('/work/acme');
    expect(said).not.toContain('abc');
  });
});

describe('what the view is told besides the words', () => {
  test('a microphone without echo cancellation is told in the view as information, not as an error notice', async () => {
    const r = rig();
    r.io.mic = { t: 'mic', device: 'USB Audio', rate: 48000, voiceProcessing: false };
    await r.begin();
    expect(errors(r)).toEqual([]);
    expect(lastView(r).halfDuplex).toBe(true);
    const plain = rig();
    await plain.begin();
    expect(lastView(plain).halfDuplex).toBeFalsy();
  });

  test('the fallback to the Mac\'s voice marks the caption, until the next sentence', async () => {
    const r = rig();
    await r.begin();
    r.ttsFail = new TtsFailure('network');
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'First thing.' });
    r.say('go');
    await r.advance(3000);
    expect(lastView(r).claude).toContain(phrase('en', 'voiceFallback'));
    expect(lastView(r).fellBack).toBe(true);
    r.say('and then');
    await r.advance(3000);
    expect(lastView(r).fellBack).toBeFalsy();
  });

  test('the caption is what is said now: a request read out once the one before was heard replaces it; a reply\'s clauses add up', async () => {
    const r = rig();
    await r.begin();
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    b.events(permissionEvent('ask-1'));
    await r.advance(1000);
    expect(lastView(r).claude).toBe('Bash, npm test:');
    // The request is answered on the computer and another takes its place: the caption reads the new one alone.
    b.state_ = SHOWN('ask-2', 'page-2', 'Bash npm run lint');
    b.events({ ...permissionEvent('ask-2'), lead: 'Bash, npm run lint:', line: 'Bash, npm run lint: Do you want to proceed?' });
    await r.advance(1000);
    expect(lastView(r).claude).toBe('Bash, npm run lint:');
    // A reply said clause by clause reads whole.
    b.state_ = { kind: 'idle', queued: false };
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: 'First part. Second part.' });
    r.say('tell me');
    await r.advance(3000);
    expect(lastView(r).claude).toBe('First part. Second part.');
    // The Mac's voice took over: its notice carries the link to the settings until the caption moves on to something new.
    r.ttsFail = new TtsFailure('network');
    r.say('and now');
    await r.advance(3000);
    expect(lastView(r).fellBack).toBe(true);
    b.state_ = SHOWN('ask-3', 'page-3', 'Bash npm run e2e');
    b.events({ ...permissionEvent('ask-3'), lead: 'Bash, npm run e2e:', line: 'Bash, npm run e2e: Do you want to proceed?' });
    await r.advance(1000);
    expect(lastView(r).claude).toBe('Bash, npm run e2e:');
    expect(lastView(r).fellBack).toBeFalsy();
  });
});

describe('the caption follows the voice', () => {
  const REPLY = 'First part. Second part. Third part.';
  /** The ids of the voice's clauses handed to the helper, in order, after the greeting. */
  const clauses = (r: Rig) => [...new Set(r.io.voicePlays().map((p) => p.id))].slice(1);

  test('the whole reply is in the caption at once, with the clause being said marked; once all is heard it reads whole', async () => {
    const r = rig();
    await r.begin();
    r.io.manualPlayback = true;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: REPLY });
    r.say('tell me');
    await r.advance(2000);
    expect(lastView(r).claude).toBe(REPLY);
    // Asked for, not playing yet: nothing of it has been said.
    expect(lastView(r).saying).toEqual({ from: 0, to: 0 });
    const ids = clauses(r);
    expect(ids).toHaveLength(3);
    r.io.emit({ t: 'playing', id: ids[0]! });
    expect(lastView(r).saying).toEqual({ from: 0, to: 'First part.'.length });
    r.io.emit({ t: 'played', id: ids[0]! });
    r.io.emit({ t: 'playing', id: ids[1]! });
    expect(lastView(r).saying).toEqual({ from: 'First part. '.length, to: 'First part. Second part.'.length });
    r.io.emit({ t: 'played', id: ids[1]! });
    r.io.emit({ t: 'playing', id: ids[2]! });
    expect(lastView(r).saying).toEqual({ from: 'First part. Second part. '.length, to: REPLY.length });
    r.io.emit({ t: 'played', id: ids[2]! });
    expect(lastView(r).claude).toBe(REPLY);
    expect(lastView(r).saying).toBeUndefined();
  });

  test('a stop keeps only what was heard: the clause it cut, not the ones after it', async () => {
    const r = rig();
    await r.begin();
    r.io.manualPlayback = true;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: REPLY });
    r.say('tell me');
    await r.advance(2000);
    const ids = clauses(r);
    r.io.emit({ t: 'playing', id: ids[0]! });
    r.io.emit({ t: 'played', id: ids[0]! });
    r.io.emit({ t: 'playing', id: ids[1]! });
    r.svc.hush();
    expect(lastView(r).claude).toBe('First part. Second part.');
    expect(lastView(r).saying).toBeUndefined();
  });

  test('a stop before any of it played leaves no caption', async () => {
    const r = rig();
    await r.begin();
    r.io.manualPlayback = true;
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: REPLY });
    r.say('tell me');
    await r.advance(2000);
    r.svc.hush();
    expect(lastView(r).claude).toBe('');
    expect(lastView(r).saying).toBeUndefined();
  });

  test('the Mac\'s voice taking over mid-reply: its notice reads whole, nothing in it marked, while the rest of the reply plays', async () => {
    const r = rig();
    await r.begin();
    r.ttsFail = new TtsFailure('network');
    r.rules.push({ match: /HEARD/, header: { intent: 'ask' }, speech: REPLY });
    r.say('tell me');
    await r.advance(3000);
    expect(lastView(r).claude).toContain(phrase('en', 'voiceFallback'));
    expect(r.io.says.length).toBeGreaterThan(1);
    const fallen = r.views.filter((v) => v.fellBack);
    expect(fallen.length).toBeGreaterThan(0);
    expect(fallen.map((v) => v.saying)).toEqual(fallen.map(() => undefined));
  });
});

/** A paired phone's ears and mouth: the fake's audio, and a channel the test can drop. */
class PhoneIO extends FakeIO {
  private lost = new Set<() => void>();
  /** As the phone's own: a start gives up once the conversation that asked for it ends. */
  override start(o: Parameters<FakeIO['start']>[0]): Promise<void> {
    const started = super.start(o);
    const signal = o.signal;
    if (!signal) return started;
    return Promise.race([started, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }))]);
  }
  onLost(l: () => void): () => void { this.lost.add(l); return () => { this.lost.delete(l); }; }
  lose(): void { this.alive = false; for (const l of [...this.lost]) l(); }
}
const phone = (key = 'k1', name = 'FR') => ({ io: new PhoneIO(), device: { key, name } });

describe('a phone as the ears and mouth', () => {
  test('a phone takes the voice: the phone hears and speaks, the Mac\'s microphone stays closed, the view names the phone', async () => {
    const r = rig();
    const p = phone();
    const started = r.svc.start('t1', { phone: p });
    await r.advance(1500);
    expect(await started).toEqual({ ok: true });
    expect(p.io.started[0]).toMatchObject({ locale: 'en-US', voiceProcessing: true });
    expect(p.io.calls).toContain('cue:cue-start');
    expect(r.io.calls).not.toContain('start');
    expect(r.leases.taken).toBe(0);
    expect(r.dictationCancels).toBe(0);
    expect(lastView(r)).toMatchObject({ phase: 'listening', terminalId: 't1', device: { name: 'FR' } });
    expect(r.svc.heldBy()).toBe('k1');
    r.rules.push({ header: { intent: 'ask' }, speech: 'Sure.' });
    const before = p.io.voicePlays().length;
    p.io.emit({ t: 'utterance', text: 'how is it going', speechEnd: 0, finalizeMs: 0 });
    await r.advance(1000);
    expect(r.brains[0]!.users().map((u) => u.text).join(' ')).toContain('how is it going');
    expect(lastView(r).claude).toBe('Sure.');
    expect(p.io.voicePlays().length).toBeGreaterThan(before);
    expect(r.io.voicePlays()).toEqual([]);
  });

  describe('the phone ending the voice itself', () => {
    test('nothing more goes to it, no stop cue, no stop: they would end what it starts next on the same channel', async () => {
      const r = rig();
      const p = phone();
      const first = r.svc.start('t1', { phone: p });
      await r.advance(1500);
      expect(await first).toEqual({ ok: true });
      const before = p.io.calls.length;
      r.svc.endedBy('k1');
      expect(r.svc.heldBy()).toBeNull();
      const again = r.svc.start('t1', { phone: p });
      await r.advance(1500);
      expect(await again).toEqual({ ok: true });
      const after = p.io.calls.slice(before);
      expect(after).not.toContain('stop');
      expect(after).not.toContain('cue:cue-stop');
      expect(after.filter((c) => c === 'start')).toHaveLength(1);
      expect(r.svc.heldBy()).toBe('k1');
    });

    test('its start on its way gives up, with nothing sent to it', async () => {
      const r = rig();
      const p = phone();
      const started = r.svc.start('t1', { phone: p });
      r.svc.endedBy('k1');
      expect(await started).toEqual({ ok: false, reason: 'failed' });
      await r.advance(1500);
      expect(p.io.calls).toEqual([]);
      expect(r.svc.heldBy()).toBeNull();
    });

    test('a Talk on another session with no stop first: the conversation it leaves sends it nothing more either', async () => {
      const r = rig();
      const p = phone();
      const first = r.svc.start('t1', { phone: p });
      await r.advance(1500);
      expect(await first).toEqual({ ok: true });
      const before = p.io.calls.length;
      const next = r.svc.start('t2', { phone: p });
      await r.advance(1500);
      expect(await next).toEqual({ ok: true });
      const after = p.io.calls.slice(before);
      expect(after).not.toContain('stop');
      expect(after).not.toContain('cue:cue-stop');
      expect(lastView(r)).toMatchObject({ phase: 'listening', terminalId: 't2' });
    });

    test('another phone\'s end leaves the voice where it is', async () => {
      const r = rig();
      const p = phone();
      const started = r.svc.start('t1', { phone: p });
      await r.advance(1500);
      expect(await started).toEqual({ ok: true });
      r.svc.endedBy('k2');
      await r.advance(1000);
      expect(r.svc.heldBy()).toBe('k1');
      expect(lastView(r).phase).toBe('listening');
    });

    test('another phone\'s end leaves a start on its way alone', async () => {
      const r = rig();
      const started = r.svc.start('t1', { phone: phone() });
      r.svc.endedBy('k2');
      await r.advance(1500);
      expect(await started).toEqual({ ok: true });
      expect(r.svc.heldBy()).toBe('k1');
    });
  });

  test('a phone gone before its start opens anything fails it at once, not after the wait for its microphone', async () => {
    const r = rig();
    const p = phone();
    p.io.alive = false;
    const started = r.svc.start('t1', { phone: p });
    await r.advance(200);
    expect(await started).toEqual({ ok: false, reason: 'failed' });
    expect(p.io.calls).not.toContain('start');
    expect(r.svc.heldBy()).toBeNull();
  });

  test('a phone\'s conversation leaves this Mac\'s microphone and speech helper free', async () => {
    const r = rig();
    await r.begin();
    expect(r.svc.live()).toBe(true);
    const quits = r.helperQuits;
    const started = r.svc.start('t1', { phone: phone() });
    await r.advance(1500);
    expect(await started).toEqual({ ok: true });
    // The Mac's conversation it replaced has closed its microphone: dictation may start, the helper may go.
    expect(r.svc.live()).toBe(false);
    expect(r.helperQuits).toBeGreaterThan(quits);
    // Nor while it closes, its stop cue playing on the phone.
    r.svc.stop('user');
    expect(r.svc.live()).toBe(false);
  });

  test('a conversation over lets go of the phone\'s channel: it hears nothing from it any more', async () => {
    const r = rig();
    const p = phone();
    const idle = p.io.listening();
    const started = r.svc.start('t1', { phone: p });
    await r.advance(1500);
    expect(await started).toEqual({ ok: true });
    r.svc.stop('user');
    await r.advance(1000);
    expect(p.io.listening()).toBe(idle);
  });

  test('a start from the phone needs voice turned on, not the Mac\'s microphone or speech model', async () => {
    const r = rig();
    r.mic = 'denied';
    r.assets = 'supported';
    const p = phone();
    const started = r.svc.start('t1', { phone: p });
    await r.advance(1500);
    expect(await started).toEqual({ ok: true });
    const off = rig({ settings: { voiceEnabled: false } });
    const refused = off.svc.start('t1', { phone: phone() });
    await off.advance(100);
    expect(await refused).toEqual({ ok: false, reason: 'setup' });
  });

  test('the last one to start takes the voice: the phone from the Mac, then the Mac back, each told where it went', async () => {
    const r = rig();
    await r.begin();
    const p = phone();
    const toPhone = r.svc.start('t1', { phone: p });
    await r.advance(1500);
    expect(await toPhone).toEqual({ ok: true });
    expect(r.io.calls).toContain('stop');
    expect(errors(r)).toContain('Voice moved to “FR”.');
    expect(lastView(r).device).toEqual({ name: 'FR' });
    const toMac = r.svc.start('t1');
    await r.advance(1500);
    expect(await toMac).toEqual({ ok: true });
    expect(p.io.calls).toContain('stop');
    expect(errors(r)).toContain('Voice moved to this Mac.');
    expect(lastView(r).device).toBeUndefined();
    expect(r.svc.heldBy()).toBeNull();
  });

  test('another phone takes it from the first', async () => {
    const r = rig();
    const a = phone('k1', 'FR');
    void r.svc.start('t1', { phone: a });
    await r.advance(1500);
    const b = phone('k2', 'iPad');
    void r.svc.start('t2', { phone: b });
    await r.advance(1500);
    expect(a.io.calls).toContain('stop');
    expect(errors(r)).toContain('Voice moved to “iPad”.');
    expect(r.svc.heldBy()).toBe('k2');
  });

  test('a phone that drops pauses the voice, and back within 30 s it goes on with the unmute cue and the same brain', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    p.io.lose();
    expect(lastView(r)).toMatchObject({ paused: true, device: { name: 'FR' }, terminalId: 't1' });
    expect(r.svc.heldBy()).toBe('k1');
    await r.advance(20_000);
    const back = phone();
    const resumed = r.svc.resume('t1', back);
    await r.advance(1500);
    expect(await resumed).toEqual({ ok: true });
    expect(back.io.calls).toContain('start');
    expect(back.io.calls).toContain('cue:cue-unmute');
    expect(back.io.calls).not.toContain('cue:cue-start');
    expect(r.brains).toHaveLength(1);
    expect(lastView(r).paused).toBeUndefined();
    expect(lastView(r).phase).toBe('listening');
    r.rules.push({ header: { intent: 'ask' }, speech: 'Here.' });
    back.io.emit({ t: 'utterance', text: 'are you there', speechEnd: 0, finalizeMs: 0 });
    await r.advance(1000);
    expect(lastView(r).claude).toBe('Here.');
    expect(back.io.voicePlays().length).toBeGreaterThan(0);
  });

  test('a muted voice comes back muted, without the cue', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    r.svc.mute(true);
    p.io.lose();
    const back = phone();
    void r.svc.resume('t1', back);
    await r.advance(1500);
    expect(back.io.calls).toContain('mute');
    expect(back.io.calls).not.toContain('cue:cue-unmute');
    expect(lastView(r).muted).toBe(true);
  });

  test('what the session reports while the phone is away is not spoken into the void, nor left speaking', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    p.io.lose();
    r.rules.push({ header: { speak: true }, speech: 'The tests passed.' });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'reply', line: 'Claude replied.' });
    await r.advance(3000);
    expect(lastView(r).phase).not.toBe('speaking');
    const back = phone();
    void r.svc.resume('t1', back);
    await r.advance(1500);
    expect(back.io.voicePlays()).toEqual([]);
    expect(lastView(r).phase).toBe('listening');
  });

  test('a reply on its way when the phone drops is not said, and the voice is free once the phone is back', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    r.rules.push({ match: /are you there/, header: { intent: 'ask' }, speech: 'Still here.', delayMs: 500 });
    p.io.emit({ t: 'utterance', text: 'are you there', speechEnd: 0, finalizeMs: 0 });
    await r.advance(100);
    p.io.lose();
    await r.advance(2000);
    expect(lastView(r).claude).not.toContain('Still here.');
    const back = phone();
    void r.svc.resume('t1', back);
    await r.advance(1500);
    expect(lastView(r).phase).toBe('listening');
    r.rules.unshift({ match: /how about now/, header: { intent: 'ask' }, speech: 'Now too.' });
    back.io.emit({ t: 'utterance', text: 'how about now', speechEnd: 0, finalizeMs: 0 });
    await r.advance(1000);
    expect(lastView(r).claude).toBe('Now too.');
    expect(back.io.voicePlays().length).toBeGreaterThan(0);
  });

  test('a click on the Mac while the phone is away answers the dialog, and its outcome isn\'t left playing to no one', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    const b = r.bridges.get('t1')!;
    b.state_ = SHOWN('ask-1', 'page-1');
    b.outcome = { phrase: 'approved' };
    b.events({ at: Date.now(), urgent: false, kind: 'reply', line: 'x' });
    await r.advance(100);
    p.io.lose();
    r.svc.choose(1, { ask: 'ask-1', page: 'page-1' });
    await r.advance(500);
    expect(b.acts).toEqual([{ do: 'choose', n: 1 }]);
    expect(lastView(r).phase).toBe('listening');
    const back = phone();
    void r.svc.resume('t1', back);
    await r.advance(1500);
    expect(lastView(r).phase).toBe('listening');
  });

  test('what the person must hear while the phone is away is said once it is back', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    p.io.lose();
    r.rules.push({ match: /Turn ended/, header: { speak: true }, speech: 'Claude is done.' });
    r.bridges.get('t1')!.events({ at: Date.now(), urgent: true, kind: 'turn-end', line: 'Turn ended' });
    await r.advance(3000);
    const back = phone();
    void r.svc.resume('t1', back);
    await r.advance(3000);
    expect(back.io.voicePlays().length).toBeGreaterThan(0);
    expect(r.views.some((v) => v.claude.includes('Claude is done.'))).toBe(true);
  });

  test('after 30 s without the phone the voice ends and says why', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    p.io.lose();
    await r.advance(30_000);
    expect(r.svc.live()).toBe(false);
    expect(errors(r)).toContain('Voice mode ended: lost the connection to “FR”.');
    expect(r.bridges.get('t1')!.disposed).toBe(true);
  });

  test('a resume takes back only its own paused voice: from another phone, or with none paused, it starts nothing', async () => {
    const r = rig();
    const p = phone('k1');
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    p.io.lose();
    const other = phone('k2', 'iPad');
    const took = r.svc.resume('t1', other);
    await r.advance(1500);
    expect(await took).toEqual({ ok: false, reason: 'gone' });
    expect(other.io.calls).toEqual([]);
    expect(r.brains).toHaveLength(1);
    expect(r.svc.heldBy()).toBe('k1');
    expect(lastView(r).paused).toBe(true);
    // The Mac took the voice while the phone was away: the phone coming back doesn't take it again.
    void r.svc.start('t1');
    await r.advance(1500);
    const late = phone('k1');
    expect(await r.svc.resume('t1', late)).toEqual({ ok: false, reason: 'gone' });
    expect(late.io.calls).toEqual([]);
    expect(r.svc.heldBy()).toBeNull();
    const fresh = rig();
    const q = phone();
    const plain = fresh.svc.resume('t1', q);
    await fresh.advance(1500);
    expect(await plain).toEqual({ ok: false, reason: 'gone' });
    expect(fresh.svc.live()).toBe(false);
  });

  test('the same phone starting again on a new channel goes on with the same conversation', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    // Its old channel has not been seen to end yet.
    const again = phone();
    const started = r.svc.start('t1', { phone: again });
    await r.advance(1500);
    expect(await started).toEqual({ ok: true });
    expect(p.io.calls).toContain('stop');
    expect(again.io.calls).toContain('start');
    expect(again.io.calls).not.toContain('cue:cue-start');
    expect(r.brains).toHaveLength(1);
    p.io.lose();
    expect(lastView(r).paused).toBeUndefined();
    expect(await r.svc.start('t1', { phone: again })).toEqual({ ok: true });
    expect(again.io.calls.filter((c) => c === 'start')).toHaveLength(1);
  });

  test('the phone\'s microphone failing ends the voice, naming the phone', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    p.io.emit({ t: 'error', code: 'mic-denied', text: 'denied' });
    await r.advance(1000);
    expect(r.svc.live()).toBe(false);
    expect(errors(r)).toContain('Voice mode stopped: Atelier can no longer use the microphone on “FR”.');
  });

  test('a phone lost while its microphone opens ends the start', async () => {
    const r = rig();
    const p = phone();
    p.io.startDelayMs = 5000;
    const started = r.svc.start('t1', { phone: p });
    await r.advance(500);
    p.io.lose();
    await r.advance(100);
    expect(await started).toEqual({ ok: false, reason: 'failed' });
    expect(r.svc.live()).toBe(false);
    expect(errors(r)).toContain('Voice mode could not start: lost the connection to “FR”.');
  });

  test('a stop while the phone is away ends the voice at once, with no cue on the lost phone', async () => {
    const r = rig();
    const p = phone();
    void r.svc.start('t1', { phone: p });
    await r.advance(1500);
    p.io.lose();
    r.svc.stop('user');
    expect(r.svc.live()).toBe(false);
    expect(p.io.calls).not.toContain('cue:cue-stop');
  });
});

describe('over the real helper and brain processes', () => {
  test.skipIf(win)('a spoken turn end to end: the sentence reaches the brain, the action runs and the outcome is played', async () => {
    vi.useRealTimers();
    const dir = mkdtempSync(join(tmpdir(), 'voice-svc-'));
    process.env.FAKE_SPEECH_LOG = join(dir, 'speech.log');
    process.env.FAKE_BRAIN_LOG = join(dir, 'brain.log');
    // The person speaks once voice mode is ready (what is said before is not taken up): the test adds the words to the
    // helper's feed after the start, however long the brain took to come up. Here it is slow, as on a busy machine.
    const feed = join(dir, 'feed.jsonl');
    process.env.FAKE_SPEECH_FEED = feed;
    process.env.FAKE_SPEECH_SCRIPT = JSON.stringify({ assets: { 'en-US': 'installed' } });
    process.env.FAKE_BRAIN_SCRIPT = JSON.stringify([{ match: 'nothing has happened yet', slowMs: 600, header: { speak: false } }, { match: 'HEARD', header: { intent: 'tell', message: 'run the tests' }, speech: 'I will run the tests.' }]);
    const helper = new SpeechHelper({ bin: FAKE_SPEECH, idleMs: () => null, log: () => {} });
    const io = helperVoiceIO(helper);
    const base = rig({ settings: { voiceProvider: 'system' } });
    const bridge = new FakeBridge();
    const views: VoiceView[] = [];
    const svc = new VoiceService({
      settings: () => base.settings,
      speech: { helper, io, supported: true, systemLocale: () => 'en-US' },
      micStatus: () => 'granted', claudeBin: () => FAKE_BRAIN, terminal: (id) => base.terminals.get(id), accountDir: () => undefined,
      bridge: () => bridge, outbox: { clear: () => {} },
      tts: { speak: () => (async function* () { /* system voice */ })(), voices: async () => [], warm: async () => {}, flushDeletes: async () => {}, hasPendingDeletes: () => false },
      key: { has: () => false, write: () => {}, remove: () => {} },
      shortcut: { register: () => true, unregister: () => {} }, cancelDictation: () => {}, reveal: () => {},
      onView: (v) => views.push(v), onLevel: () => {}, log: () => {}
    });
    try {
      expect(await svc.start('t1')).toEqual({ ok: true });
      const said = [{ t: 'speechStart' }, { t: 'volatile', text: 'run' }, { t: 'utterance', text: 'run the tests', speechEnd: 1, finalizeMs: 10 }];
      writeFileSync(feed, said.map((e) => `${JSON.stringify(e)}\n`).join(''));
      await vi.waitFor(() => expect(bridge.acts).toEqual([{ do: 'send', text: 'run the tests', midTurn: false }]), { timeout: 8000 });
      await vi.waitFor(() => expect(readFileSync(join(dir, 'speech.log'), 'utf8')).toContain('"t":"say"'), { timeout: 5000 });
      await vi.waitFor(() => expect(readFileSync(join(dir, 'speech.log'), 'utf8')).toContain('I will run the tests.'), { timeout: 5000 });
      expect(readFileSync(join(dir, 'brain.log'), 'utf8')).toContain('HEARD: run the tests');
      expect(helper.leased()).toBe(true);
    } finally {
      svc.stop('user');
      // The stop cue is heard first: the lease goes once it has played (at most 600 ms).
      await vi.waitFor(() => expect(helper.leased()).toBe(false), { timeout: 3000 });
      helper.quit();
      rmSync(dir, { recursive: true, force: true });
      for (const k of ['FAKE_SPEECH_LOG', 'FAKE_BRAIN_LOG', 'FAKE_SPEECH_SCRIPT', 'FAKE_SPEECH_FEED', 'FAKE_BRAIN_SCRIPT']) delete process.env[k];
    }
  }, 20000);
});
