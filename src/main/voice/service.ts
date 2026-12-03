import type { AppleModelState, DictationStatus } from '@shared/dictation';
import type { TerminalInfo } from '@shared/protocol';
import type { Settings } from '@shared/settings';
import type { SpeechEvent } from '@shared/speech/protocol';
import type { VoiceLevel, VoiceSetup, VoiceStartResult, VoiceView, VoiceVoice } from '@shared/api';
import { voiceBrainArgs } from '@shared/voice/args';
import { ClauseSplitter } from '@shared/voice/clauses';
import { VOICE_TERMS } from '@shared/voice/guard';
import { voiceLang, voiceLocale, type VoiceLang } from '@shared/voice/languages';
import { phrase, type PhraseKey } from '@shared/voice/phrases';
import { brainSystemPrompt, eventTurn, firstMessage, userTurn } from '@shared/voice/prompt';
import type { Header } from '@shared/voice/reply';
import { route, type Action, type LiveState } from '@shared/voice/route';
import { EventThrottle, stale } from '@shared/voice/throttle';
import { levelOf } from '../dictation/live';
import { vocabularyWords } from '../dictation/vocabulary';
import type { SpeechHelper } from '../speech/helper';
import { Brain } from './brain';
import type { BridgeEvent, SessionBridge } from './bridge';
import { cue, CUE_RATE, type CueKind } from './cues';
import type { VoiceIO } from './io';
import { Mouth, type MouthProvider } from './mouth';
import { TtsFailure, type ElevenLabs, type TtsError } from './tts-eleven';

// Voice mode: one conversation with one Claude session at a time, app-wide. It joins what the other voice modules do:
// the helper hears (`VoiceIO`), the brain (a warm `claude -p`) classifies what was said and voices what the session
// reports, the router turns an intent into actions from the session's real state, the bridge performs them through
// session control, and the mouth speaks. Atelier, never the brain, says what an action did: from the phrase tables.

export type VoiceBrain = Pick<Brain, 'start' | 'turn' | 'interruptEvent' | 'inputTokens' | 'close' | 'onExit'>;
export type VoiceBridge = Pick<SessionBridge, 'state' | 'chat' | 'onEvents' | 'act' | 'onEnded' | 'dispose'>;
export type VoiceStopReason = 'user' | 'closed' | 'sleep' | 'quit' | 'silence' | 'failed' | 'replaced';

export interface VoiceDeps {
  settings: () => Settings;
  speech: {
    helper: Pick<SpeechHelper, 'assets' | 'installAssets' | 'lease'> | null;
    io: VoiceIO | null;
    /** The system has the recognizer (macOS 26 and later). */
    supported: boolean;
    systemLocale: () => string;
  };
  micStatus: () => DictationStatus['mic'];
  claudeBin: () => string | null;
  terminal: (id: string) => TerminalInfo | undefined;
  /** The terminal's Claude account dir when it is a configured account other than the default. */
  accountDir: (project: string, terminalId: string) => string | undefined;
  branch?: (t: TerminalInfo) => string | null;
  bridge: (terminalId: string) => VoiceBridge;
  /** The prompts waiting to be typed into sessions: voice's are cleared when it stops. */
  outbox: { clear: (kind: 'voice') => void };
  tts: Pick<ElevenLabs, 'speak' | 'voices' | 'warm' | 'flushDeletes'>;
  /** The ElevenLabs key, in the system keychain. Its value never leaves main. */
  key: { has: () => boolean; write: (key: string) => void; remove: () => void };
  shortcut: { register: (accelerator: string, onPress: () => void) => boolean; unregister: (accelerator: string) => void };
  cancelDictation: () => void;
  /** Brings the session forward in its window. */
  reveal: (terminalId: string) => void;
  onView: (v: VoiceView) => void;
  onLevel: (l: VoiceLevel) => void;
  log: (m: string) => void;
  /** The brain's process; the default spawns the real one. */
  brain?: (o: ConstructorParameters<typeof Brain>[0]) => VoiceBrain;
  now?: () => number;
}

/** A routine event waits to be said while the person is speaking; this is what it keeps of its batch. */
interface Held { text: string; at: number; urgent: boolean; events: BridgeEvent[] }

interface Live {
  terminalId: string;
  title: string;
  project: string;
  lang: VoiceLang;
  io: VoiceIO;
  mouth: Mouth;
  bridge: VoiceBridge;
  brain: VoiceBrain;
  configDir: string | undefined;
  words: string[];
  throttle: EventThrottle;
  release: (() => void) | null;
  offs: (() => void)[];
  offBrain: (() => void) | null;
  spare: VoiceBrain | null;
  rotating: boolean;
  /** The brain being (re)started, awaited by the next turn. */
  brainReady: Promise<void>;
  restarts: number;
  brainError: string | null;
  stopping: boolean;
  muted: boolean;
  holding: boolean;
  /** Bumped when speech is cut (the person speaks, a hush): what a turn started before it says no more. */
  epoch: number;
  userTurns: number;
  eventInFlight: boolean;
  chain: Promise<void>;
  held: Held[];
  exchanges: { heard: string; said: string }[];
  recent: string[];
  speechStarted: boolean;
  shortcut: string | null;
  timers: Set<ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>;
  idle: ReturnType<typeof setTimeout> | null;
  stay: ReturnType<typeof setTimeout> | null;
  hearing: ReturnType<typeof setTimeout> | null;
  turnAt: number | null;
  levelAt: number;
  you: number;
  voice: number;
  stateTick: number;
}

const FILLER_MS = 300;
const IDLE_MS = 10 * 60_000;
const STAY_MS = 30_000;
const HEARING_MS = 6000;
const TICK_MS = 500;
const STATE_EVERY_TICKS = 4;
const ROTATE_TOKENS = 80_000;
const LEVEL_MS = 66;
const CLOSE_WAIT_MS = 4000;
const ALWAYS = new Set(['Claude', 'CLAUDE.md', 'Atelier']);

const SHORTCUTS: Record<Settings['voiceMuteShortcut'], string> = {
  'ctrl-alt-m': 'Control+Alt+M', 'ctrl-alt-shift-m': 'Control+Alt+Shift+M', f6: 'F6'
};

const OFF: VoiceView = { phase: 'off', terminalId: null, title: '', muted: false, state: 'idle', you: '', claude: '', dialog: null, error: null, firstRun: true };

/** The state in the words the brain reads. */
function describe(s: LiveState): string {
  switch (s.kind) {
    case 'working': return 'working';
    case 'idle': return s.queued ? 'idle (a message of yours is waiting to go)' : 'idle';
    case 'ended': return 'ended';
    case 'dialog': return `dialog: ${s.dialog.title} | options: ${s.dialog.options.map((o) => `${o.n}. ${o.label}`).join(', ')}`;
  }
}

/** Intents whose reply carries speech: the others are performed, and said by Atelier. */
const speaksIntent = (h: Header): boolean => 'intent' in h && (h.intent === 'ask' || h.intent === 'cancel' || h.intent === 'unclear');

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class VoiceService {
  private l: Live | null = null;
  private v: VoiceView = { ...OFF };
  private readonly now: () => number;
  private fellBack = false;
  private keyRejected = false;
  private install: { locale: string; progress: number } | null = null;

  constructor(private readonly d: VoiceDeps) {
    this.now = d.now ?? Date.now;
  }

  live(): boolean { return this.l !== null; }

  view(): VoiceView { return { ...this.v }; }

  // ---- setup ----

  async status(): Promise<VoiceSetup> {
    const s = this.d.settings();
    const { helper, io, supported } = this.d.speech;
    const locale = voiceLocale(voiceLang(s.voiceLanguage, this.d.speech.systemLocale()));
    const usable = supported && helper !== null && io !== null;
    let model: AppleModelState = usable ? 'unknown' : 'unsupported';
    let progress: number | undefined;
    if (usable && this.install?.locale === locale) { model = 'installing'; progress = this.install.progress; }
    // Nothing is asked of the helper (it would start) while voice is off.
    else if (usable && s.voiceEnabled) {
      const a = await helper.assets(locale);
      model = a === 'supported' ? 'missing' : a;
    }
    return {
      supported: usable, helper: helper !== null, mic: this.d.micStatus(), model, locale: usable ? locale : null,
      ...(progress !== undefined ? { progress } : {}), key: s.voiceEnabled && this.d.key.has(), keyRejected: this.keyRejected
    };
  }

  /** Installs the speech model of a language; resolves true once it is in. */
  async installModel(lang: VoiceLang): Promise<boolean> {
    const helper = this.d.speech.helper;
    const locale = voiceLocale(lang);
    if (!helper || !this.d.speech.supported || !this.d.settings().voiceEnabled || this.install) return false;
    this.install = { locale, progress: 0 };
    try {
      return await helper.installAssets(locale, (p) => { if (this.install) this.install.progress = p; });
    } finally {
      this.install = null;
    }
  }

  setKey(key: string): boolean {
    try { this.d.key.write(key); } catch { return false; }
    this.keyRejected = false;
    return true;
  }

  removeKey(): void {
    this.d.key.remove();
    this.keyRejected = false;
  }

  /** The account's voices, or null when the key can't be used. */
  async voices(): Promise<VoiceVoice[] | null> {
    if (!this.d.settings().voiceEnabled || !this.d.key.has()) return null;
    try {
      return await this.d.tts.voices();
    } catch (e) {
      if (e instanceof TtsFailure && e.code === 'key-rejected') this.keyRejected = true;
      return null;
    }
  }

  /** Speaks a sample with the chosen voice, outside a conversation. False when it couldn't. */
  async test(): Promise<boolean> {
    const s = this.d.settings();
    const io = this.d.speech.io;
    if (!io || !s.voiceEnabled || this.l) return false;
    const lang = voiceLang(s.voiceLanguage, this.d.speech.systemLocale());
    const text = phrase(lang, 'hello');
    const id = 'voice-test';
    if (s.voiceProvider === 'system' || !this.d.key.has()) {
      io.say(id, text, s.voiceSystemVoice || voiceLocale(lang));
      return true;
    }
    try {
      const parts: Uint8Array[] = [];
      for await (const c of this.d.tts.speak(text, { voice: s.voiceElevenVoice, model: s.voiceElevenModel, lang }, new AbortController().signal)) parts.push(c);
      const pcm = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) { pcm.set(p, at); at += p.length; }
      if (pcm.length === 0) return false;
      io.play(id, pcm.subarray(0, pcm.length - (pcm.length % 2)), 24000);
      io.playEnd(id);
      void this.d.tts.flushDeletes().catch(() => {});
      return true;
    } catch (e) {
      if (e instanceof TtsFailure && e.code === 'key-rejected') this.keyRejected = true;
      return false;
    }
  }

  // ---- a conversation ----

  async start(terminalId: string): Promise<VoiceStartResult> {
    const s = this.d.settings();
    const t = this.d.terminal(terminalId);
    if (!t || !t.session) return { ok: false, reason: 'not-claude' };
    const { helper, io } = this.d.speech;
    if (!this.d.speech.supported || !helper || !io) return { ok: false, reason: 'unsupported' };
    if (this.l?.terminalId === terminalId && !this.l.stopping) return { ok: true };
    const lang = voiceLang(s.voiceLanguage, this.d.speech.systemLocale());
    const locale = voiceLocale(lang);
    if (!s.voiceEnabled || this.d.micStatus() !== 'granted') return { ok: false, reason: 'setup' };
    if (s.voiceProvider === 'elevenlabs' && !this.d.key.has()) return { ok: false, reason: 'setup' };
    if ((await helper.assets(locale)) !== 'installed') return { ok: false, reason: 'setup' };
    // The settings may have changed while the model was looked at.
    if (!this.d.settings().voiceEnabled) return { ok: false, reason: 'setup' };

    if (this.l) {
      this.stop('replaced', `Voice mode moved from “${this.l.title}” to “${t.title}”.`);
    }
    this.d.cancelDictation();

    const release = helper.lease();
    const project = t.projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? '';
    const words = this.vocabulary(t, project);
    const l = {} as Live;
    const mouth = new Mouth({
      io, lang, log: this.d.log, now: this.now,
      provider: () => this.provider(),
      onFallback: (code) => this.fellBackTo(l, code)
    });
    Object.assign(l, {
      terminalId, title: t.title, project, lang, io, mouth, bridge: this.d.bridge(terminalId),
      configDir: this.d.accountDir(t.projectRoot, terminalId), words, throttle: new EventThrottle(s.voiceTalk),
      release, offs: [], offBrain: null, spare: null, rotating: false, brainReady: Promise.resolve(), restarts: 0, brainError: null,
      stopping: false, muted: s.voiceStartMuted, holding: false, epoch: 0, userTurns: 0, eventInFlight: false, chain: Promise.resolve(),
      held: [], exchanges: [], recent: [], speechStarted: false, shortcut: null, timers: new Set(), idle: null, stay: null,
      hearing: null, turnAt: null, levelAt: 0, you: 0, voice: 0, stateTick: 0
    } satisfies Omit<Live, 'brain'>);
    this.l = l;
    this.fellBack = false;
    this.v = { ...OFF, phase: 'starting', terminalId, title: t.title, muted: l.muted };
    this.emit();

    l.offs.push(io.on((e) => this.heard(l, e)));
    // The microphone opens while the brain starts and the voices warm up: the slowest of them sets the pace.
    const listening = io.start({ locale, voiceProcessing: true, words }).then(() => ({ ok: true as const }), (e: unknown) => ({ ok: false as const, error: message(e) }));
    const warming = Promise.all([mouth.warm(), this.warmTts()]).catch(() => undefined);
    let brain: VoiceBrain;
    try {
      brain = await this.startBrain(l, await this.openingMessage(l));
    } catch (e) {
      const mic = await listening;
      if (!l.stopping) this.stop('failed', `Voice mode could not start: ${l.brainError ?? message(e)}`);
      return mic.ok ? { ok: true } : { ok: false, reason: 'setup' };
    }
    l.brain = brain;
    const mic = await listening;
    await warming;
    if (l.stopping) return mic.ok ? { ok: true } : { ok: false, reason: 'setup' };
    if (!mic.ok) {
      this.stop('failed', `Voice mode could not open the microphone: ${mic.error}`);
      return { ok: false, reason: 'setup' };
    }
    this.watchBrain(l);
    if (l.muted) io.mute(true);
    if (s.voiceSounds) this.cue(l, 'start');
    this.registerShortcut(l);
    if (this.v.phase === 'starting') this.v.phase = 'listening';
    l.offs.push(l.bridge.onEvents((events) => this.events(l, events)));
    l.offs.push(l.bridge.onEnded(() => this.sessionEnded(l)));
    l.timers.add(setInterval(() => this.tick(l), TICK_MS));
    this.activity(l);
    this.emit();
    return { ok: true };
  }

  stop(why: VoiceStopReason, note?: string): void {
    const l = this.l;
    if (!l || l.stopping) return;
    l.stopping = true;
    this.l = null;
    for (const t of l.timers) { clearTimeout(t as ReturnType<typeof setTimeout>); clearInterval(t as ReturnType<typeof setInterval>); }
    l.timers.clear();
    for (const t of [l.idle, l.stay, l.hearing]) if (t) clearTimeout(t);
    for (const off of l.offs) off();
    l.offBrain?.();
    l.bridge.dispose();
    l.brain?.close();
    l.spare?.close();
    l.mouth.hush();
    l.mouth.dispose();
    if (l.shortcut) this.d.shortcut.unregister(l.shortcut);
    // Text already typed in the prompt stays; nothing more is entered.
    this.d.outbox.clear('voice');
    if (this.d.settings().voiceSounds && why !== 'sleep' && why !== 'quit') this.cue(l, 'stop');
    l.io.stop();
    l.release?.();
    l.release = null;
    void this.d.tts.flushDeletes().catch(() => {});
    const text = why === 'failed' || why === 'replaced' ? note ?? 'Voice mode stopped.' : null;
    this.v = { ...OFF, ...(text ? { error: text } : {}) };
    this.emit();
  }

  mute(muted: boolean): void {
    const l = this.l;
    if (!l || l.stopping || l.muted === muted) return;
    l.muted = muted;
    l.holding = false;
    l.io.mute(muted);
    if (this.d.settings().voiceSounds) this.cue(l, muted ? 'mute' : 'unmute');
    this.v.muted = muted;
    this.emit();
  }

  /** While muted, holding opens the microphone for as long as it is held. */
  hold(on: boolean): void {
    const l = this.l;
    if (!l || l.stopping || !l.muted || l.holding === on) return;
    l.holding = on;
    l.io.mute(!on);
  }

  /** A click on the open dialog's option: the same as saying it. */
  choose(n: number): void {
    const l = this.l;
    if (!l || l.stopping || !this.v.dialog?.options.some((o) => o.n === n)) return;
    this.activity(l);
    void this.perform(l, { do: 'choose', n }, l.epoch);
  }

  /** Stops what the voice is saying. */
  hush(): void {
    const l = this.l;
    if (!l || l.stopping) return;
    this.cut(l);
    this.settle(l);
  }

  /** Brings the session in front in its window (the footer pill's Show). */
  bringForward(): void {
    const l = this.l;
    if (l) this.d.reveal(l.terminalId);
  }

  // ---- what the helper hears ----

  private heard(l: Live, e: SpeechEvent): void {
    if (l.stopping) return;
    // Until everything is ready nothing the person says is taken up (the cue and the levels are not theirs).
    if (this.v.phase === 'starting' && e.t !== 'error' && e.t !== 'muted') return;
    switch (e.t) {
      case 'speechStart': l.speechStarted = true; break;
      case 'volatile': this.volatile(l, e.text); break;
      case 'utterance': this.utterance(l, e.text); break;
      case 'level': this.level(l, { you: levelOf(e.db) }); break;
      case 'playbackLevel': this.level(l, { voice: levelOf(e.db) }); break;
      case 'playing':
        if (l.turnAt !== null) { this.d.log(`voice: ${this.now() - l.turnAt} ms from the end of the sentence to the first audio`); l.turnAt = null; }
        break;
      case 'played': this.settle(l); break;
      case 'muted':
        if (e.by === 'system' && e.muted !== l.muted) {
          l.muted = e.muted;
          l.holding = false;
          this.v.muted = e.muted;
          this.emit();
        }
        break;
      case 'error':
        // A language's error answers a prepare or an install, not the microphone.
        if (e.locale !== undefined) break;
        if (e.code === 'mic-lost') this.stop('failed', 'Voice mode stopped: the microphone went away.');
        else if (e.code === 'mic-denied') this.stop('failed', 'Voice mode stopped: Atelier can no longer use the microphone.');
        else if (e.code === 'internal') this.stop('failed', 'Voice mode stopped: the speech helper stopped.');
        break;
      default: break;
    }
  }

  private level(l: Live, part: Partial<Pick<Live, 'you' | 'voice'>>): void {
    Object.assign(l, part);
    const at = this.now();
    if (at - l.levelAt < LEVEL_MS) return;
    l.levelAt = at;
    this.d.onLevel({ you: l.you, voice: l.voice });
  }

  /** Words in progress. While the voice speaks, words (not just a noise) from the person cut it. */
  private volatile(l: Live, text: string): void {
    if (!text.trim() || l.muted && !l.holding) return;
    if (l.speechStarted && l.mouth.speaking()) this.cut(l);
    this.v.you = text;
    this.v.phase = 'hearing';
    this.armHearing(l);
    this.activity(l);
    this.emit();
  }

  /** The person finished a sentence: it becomes a turn, and the voice stops for it. */
  private utterance(l: Live, raw: string): void {
    const text = raw.trim();
    l.speechStarted = false;
    if (l.hearing) { clearTimeout(l.hearing); l.hearing = null; }
    if (!text) { this.settle(l); return; }
    const t0 = this.now();
    l.turnAt = t0;
    this.activity(l);
    this.cut(l);
    const epoch = l.epoch;
    l.recent.push(text);
    if (l.recent.length > 6) l.recent.shift();
    this.v.you = text;
    this.v.claude = '';
    this.v.firstRun = false;
    this.v.phase = 'thinking';
    this.emit();
    // The filler covers a brain that is slower than the person's patience: nothing else waits on a timer of ours.
    const filler = setTimeout(() => {
      l.timers.delete(filler);
      if (l.stopping || epoch !== l.epoch) return;
      if (l.mouth.filler()) { this.v.phase = 'speaking'; this.emit(); }
    }, FILLER_MS);
    l.timers.add(filler);
    l.userTurns++;
    l.chain = l.chain.then(() => this.userTurn(l, text, t0, epoch)).catch((e) => this.d.log(`voice: a turn failed: ${message(e)}`)).finally(() => {
      l.userTurns--;
      if (!l.stopping) { this.flushHeld(l); this.settle(l); this.maybeRotate(l); }
    });
  }

  private armHearing(l: Live): void {
    if (l.hearing) clearTimeout(l.hearing);
    l.hearing = setTimeout(() => {
      l.hearing = null;
      if (l.stopping || this.v.phase !== 'hearing') return;
      // Words with no sentence after them: the person went quiet, and what was held can be said.
      l.speechStarted = false;
      this.v.phase = 'listening';
      this.settle(l);
      this.flushHeld(l);
    }, HEARING_MS);
  }

  /** The speech is cut: queued clauses go, requests in flight stop, a narration in flight is dropped. */
  private cut(l: Live): void {
    l.epoch++;
    l.mouth.hush();
    l.brain?.interruptEvent();
  }

  /** The phase once nothing is said any more: the turn in flight keeps its thinking, otherwise listening. */
  private settle(l: Live): void {
    if (l.stopping) return;
    if (this.v.phase === 'hearing' || this.v.phase === 'starting') return;
    const next = l.mouth.speaking() ? 'speaking' : l.userTurns > 0 ? 'thinking' : 'listening';
    if (next === this.v.phase) return;
    this.v.phase = next;
    this.emit();
  }

  // ---- a turn ----

  private async userTurn(l: Live, heard: string, t0: number, epoch: number): Promise<void> {
    await l.brainReady.catch(() => undefined);
    const before = await this.liveState(l);
    if (l.stopping || epoch !== l.epoch) return;
    const afterSays: string[] = [];
    const splitter = new ClauseSplitter();
    let streamed = 0;
    let acted: Promise<void> = Promise.resolve();
    let spoken = '';
    const say = (text: string) => { spoken = spoken ? `${spoken} ${text}` : text; this.say(l, text, epoch); };
    let res;
    try {
      res = await l.brain.turn('user', userTurn({ heard, state: describe(before), outcomes: [] }), {
        onHeader: (h) => {
          this.d.log(`voice: ${this.now() - t0} ms from the end of the sentence to the brain's header`);
          acted = this.act(l, h, heard, epoch, afterSays);
        },
        onSpeech: (delta) => {
          if (epoch !== l.epoch) return;
          streamed += delta.length;
          for (const c of splitter.push(delta)) say(c);
        }
      });
    } catch (e) {
      l.brainError = message(e);
      this.d.log(`voice: the brain failed a turn: ${message(e)}`);
      this.say(l, phrase(l.lang, 'brainFailed'), epoch);
      return;
    }
    await acted;
    if (speaksIntent(res.header) && epoch === l.epoch) {
      for (const c of [...splitter.push(res.speech.slice(streamed)), ...splitter.flush()]) say(c);
      if (res.header && 'intent' in res.header && res.header.intent === 'unclear' && !res.speech.trim()) say(phrase(l.lang, 'repeat'));
    }
    for (const t of afterSays) say(t);
    l.exchanges.push({ heard, said: spoken });
    if (l.exchanges.length > 3) l.exchanges.shift();
  }

  /** The header's meaning, routed from the session's state as it is now. */
  private async act(l: Live, h: Header, heard: string, epoch: number, afterSays: string[]): Promise<void> {
    if (!('intent' in h)) return;
    const state = await this.liveState(l);
    if (l.stopping || epoch !== l.epoch) return;
    for (const a of route(h, state, heard, l.lang, l.recent.slice(0, -1), l.words)) {
      if (l.stopping || epoch !== l.epoch) return;
      if (a.do === 'say') {
        const text = phrase(l.lang, a.phrase, a.args);
        if (a.after) afterSays.push(text); else this.say(l, text, epoch);
      } else {
        await this.perform(l, a, epoch);
      }
    }
  }

  /** Does an action; its outcome is said from the phrase table and told to the brain as an event. */
  private async perform(l: Live, a: Exclude<Action, { do: 'say' }>, epoch: number): Promise<void> {
    let r: { phrase: PhraseKey; args?: Record<string, string> };
    try { r = await l.bridge.act(a); } catch (e) { this.d.log(`voice: an action failed: ${message(e)}`); r = { phrase: 'repeat' }; }
    if (l.stopping) return;
    const text = phrase(l.lang, r.phrase, r.args);
    this.say(l, text, epoch);
    l.throttle.add([{ at: this.now(), urgent: true, kind: 'outcome', line: `The person's request was carried out: ${text}` }]);
  }

  private say(l: Live, text: string, epoch: number, o: { urgent?: boolean; at?: number } = {}): void {
    if (l.stopping || epoch !== l.epoch || !text.trim()) return;
    this.v.claude = this.v.claude ? `${this.v.claude} ${text}` : text;
    if (this.v.phase !== 'hearing') this.v.phase = 'speaking';
    l.mouth.speak(text, o);
    this.emit();
  }

  private async liveState(l: Live): Promise<LiveState> {
    try { return await l.bridge.state(); } catch { return { kind: 'idle', queued: false }; }
  }

  // ---- what the session does ----

  private events(l: Live, events: BridgeEvent[]): void {
    if (l.stopping) return;
    this.activity(l);
    for (const e of events) {
      // An outcome with its own phrase is said from the table, never in the event's words.
      if (e.phrase) this.narrate(l, { text: phrase(l.lang, e.phrase, e.phrase === 'mayHaveAnswered' ? { tool: l.lang === 'it' ? 'quella richiesta' : 'that request' } : {}), at: e.at, urgent: true, events: [e] });
    }
    l.throttle.add(events.filter((e) => !e.phrase));
    void this.refreshState(l);
  }

  /** Sends the batch to the brain as an event turn: it can only say something, never act. */
  private async eventTurn(l: Live, batch: BridgeEvent[]): Promise<void> {
    l.eventInFlight = true;
    const epoch = l.epoch;
    try {
      await l.brainReady.catch(() => undefined);
      const state = await this.liveState(l);
      if (l.stopping) return;
      const res = await l.brain.turn('event', eventTurn({ lines: batch.map((e) => e.line), state: describe(state) }), { onHeader: () => {}, onSpeech: () => {} });
      if (l.stopping) return;
      // A narration the person cut short is dropped, except what must be heard however late.
      if (epoch !== l.epoch && !batch.some((e) => e.kind === 'question' || e.kind === 'permission' || e.kind === 'turn-end')) return;
      const said = 'speak' in res.header && res.header.speak ? res.speech.trim() : '';
      const permission = batch.find((e) => e.kind === 'permission');
      let text = batch.every((e) => e.kind === 'outcome') ? '' : said;
      // A permission opens with the fixed lead built from the hook state, so what is approved names the real tool.
      if (permission) text = [permission.lead, said].filter(Boolean).join(' ');
      if (text) this.narrate(l, { text, at: Math.min(...batch.map((e) => e.at)), urgent: batch.some((e) => e.urgent), events: batch });
    } catch (e) {
      l.brainError = message(e);
      this.d.log(`voice: an event turn failed: ${message(e)}`);
    } finally {
      l.eventInFlight = false;
      this.maybeRotate(l);
    }
  }

  /** New narration waits while the person is speaking. */
  private narrate(l: Live, item: Held): void {
    if (this.v.phase === 'hearing') { l.held.push(item); return; }
    this.speakHeld(l, item);
  }

  private speakHeld(l: Live, item: Held): void {
    const now = this.now();
    if (item.events.every((e) => stale(e, now))) return;
    this.say(l, item.text, l.epoch, { urgent: item.urgent, at: item.at });
  }

  private flushHeld(l: Live): void {
    if (this.v.phase === 'hearing') return;
    for (const item of l.held.splice(0)) this.speakHeld(l, item);
  }

  // ---- upkeep ----

  private tick(l: Live): void {
    if (l.stopping) return;
    if (++l.stateTick % STATE_EVERY_TICKS === 0) void this.refreshState(l);
    this.flushHeld(l);
    if (l.userTurns === 0 && !l.eventInFlight) {
      const batch = l.throttle.take(this.now());
      if (batch) void this.eventTurn(l, batch as BridgeEvent[]);
    }
    this.takeOver(l);
  }

  /** What the session is doing, and the dialog to answer, for the view. */
  private async refreshState(l: Live): Promise<void> {
    const s = await this.liveState(l);
    if (l.stopping) return;
    const dialog = s.kind === 'dialog' ? s.dialog : null;
    if (s.kind === this.v.state && JSON.stringify(dialog) === JSON.stringify(this.v.dialog)) return;
    this.v.state = s.kind;
    this.v.dialog = dialog;
    this.emit();
  }

  /** Anything said or done restarts the quiet clock. */
  private activity(l: Live): void {
    if (l.idle) clearTimeout(l.idle);
    if (l.stay) { clearTimeout(l.stay); l.stay = null; }
    l.idle = setTimeout(() => {
      l.idle = null;
      if (l.stopping) return;
      this.say(l, phrase(l.lang, 'stayOn'), l.epoch, { urgent: true });
      l.stay = setTimeout(() => { l.stay = null; this.stop('silence'); }, STAY_MS);
    }, IDLE_MS);
  }

  /** The session's end: the voice says so, and voice mode ends once it has been heard. */
  private sessionEnded(l: Live): void {
    if (l.stopping) return;
    this.cut(l);
    this.say(l, phrase(l.lang, 'sessionClosed'), l.epoch, { urgent: true });
    let done = false;
    const finish = () => { if (done) return; done = true; off(); clearTimeout(cap); this.stop('closed'); };
    const off = l.io.on((e) => { if (e.t === 'played' && !l.mouth.speaking()) finish(); });
    l.offs.push(off);
    const cap = setTimeout(finish, CLOSE_WAIT_MS);
    l.timers.add(cap);
  }

  private cue(l: Live, kind: CueKind): void {
    const id = `cue-${kind}`;
    l.io.play(id, cue(kind), CUE_RATE);
    l.io.playEnd(id);
  }

  private registerShortcut(l: Live): void {
    const key = this.d.settings().voiceMuteShortcut;
    const accel = SHORTCUTS[key];
    let ok = false;
    try { ok = this.d.shortcut.register(accel, () => this.mute(!l.muted)); } catch { ok = false; }
    if (ok) { l.shortcut = accel; return; }
    this.v.error = `The mute shortcut (${accel}) could not be registered, probably because another app has it: pick another in Settings › Voice.`;
  }

  // ---- the voice ----

  private provider(): MouthProvider {
    const s = this.d.settings();
    if (s.voiceProvider === 'elevenlabs' && this.d.key.has()) return { kind: 'eleven', tts: this.d.tts, voice: s.voiceElevenVoice, model: s.voiceElevenModel };
    return { kind: 'system', voice: s.voiceSystemVoice };
  }

  private warmTts(): Promise<void> {
    const p = this.provider();
    return p.kind === 'eleven' ? this.d.tts.warm(p.voice) : Promise.resolve();
  }

  /** The service failed: the Mac's voice takes over for the rest of the conversation, and says so once. */
  private fellBackTo(l: Live, code: TtsError): void {
    if (code === 'key-rejected') this.keyRejected = true;
    if (this.fellBack || l.stopping) return;
    this.fellBack = true;
    l.mouth.speak(phrase(l.lang, 'voiceFallback'), { urgent: true });
    this.v.claude = phrase(l.lang, 'voiceFallback');
    this.emit();
  }

  // ---- the brain ----

  private newBrain(l: Live): VoiceBrain {
    const bin = this.d.claudeBin();
    if (!bin) throw new Error('Claude Code was not found');
    const s = this.d.settings();
    const args = voiceBrainArgs({ model: s.voiceBrain, system: brainSystemPrompt(l.lang, s.voiceTalk) });
    const o = { claudeBin: bin, args, ...(l.configDir ? { configDir: l.configDir } : {}), log: this.d.log };
    return this.d.brain ? this.d.brain(o) : new Brain(o);
  }

  private async startBrain(l: Live, first: string): Promise<VoiceBrain> {
    const b = this.newBrain(l);
    try {
      await b.start(first);
    } catch (e) {
      l.brainError = message(e);
      b.close();
      throw e;
    }
    return b;
  }

  private async openingMessage(l: Live, extra = ''): Promise<string> {
    const [chat, state] = await Promise.all([l.bridge.chat().catch(() => ''), this.liveState(l)]);
    return firstMessage({ lang: l.lang, talk: this.d.settings().voiceTalk, title: l.title, project: l.project, state: describe(state), chat: chat + extra });
  }

  /** The last exchanges, for a brain that starts in the middle of a conversation. */
  private recap(l: Live): string {
    if (l.exchanges.length === 0) return '';
    return `\n\nLAST EXCHANGES (said aloud just now):\n${l.exchanges.map((x) => `HEARD: ${x.heard}\nYOU SAID: ${x.said || '(nothing)'}`).join('\n')}`;
  }

  private watchBrain(l: Live): void {
    l.offBrain?.();
    const brain = l.brain;
    l.offBrain = brain.onExit(() => this.brainGone(l, brain));
  }

  /** The brain's process ended: one restart, then voice mode ends saying why. */
  private brainGone(l: Live, brain: VoiceBrain): void {
    if (l.stopping || brain !== l.brain) return;
    const why = l.brainError;
    if (++l.restarts > 1) { this.stop('failed', `Voice mode stopped: ${why ? why.replace(/^The voice's brain (stopped|failed): ?/, '') : 'Claude stopped answering'}.`); return; }
    this.d.log('voice: the brain exited; starting it again');
    l.offBrain = null;
    l.brainReady = (async () => {
      const first = await this.openingMessage(l, this.recap(l));
      const next = await this.startBrain(l, first);
      if (l.stopping) { next.close(); return; }
      l.brain = next;
      this.watchBrain(l);
    })().catch((e) => { this.d.log(`voice: the brain could not restart: ${message(e)}`); this.stop('failed', `Voice mode stopped: ${l.brainError ?? message(e)}.`); });
  }

  /** Past ~80 000 tokens a fresh brain starts in the background, to take over when nothing is in flight. */
  private maybeRotate(l: Live): void {
    if (l.stopping || l.rotating || l.spare || l.brain.inputTokens() <= ROTATE_TOKENS) return;
    l.rotating = true;
    void (async () => {
      const first = await this.openingMessage(l, this.recap(l));
      const next = await this.startBrain(l, first);
      if (l.stopping) { next.close(); return; }
      // A fresh brain that dies before it takes over is no longer a spare.
      next.onExit(() => { if (l.spare === next) l.spare = null; });
      l.spare = next;
      this.takeOver(l);
    })().catch((e) => { this.d.log(`voice: a fresh brain could not start: ${message(e)}`); }).finally(() => { l.rotating = false; });
  }

  private takeOver(l: Live): void {
    if (!l.spare || l.stopping || l.userTurns > 0 || l.eventInFlight || l.mouth.speaking()) return;
    const old = l.brain;
    l.offBrain?.();
    l.brain = l.spare;
    l.spare = null;
    this.watchBrain(l);
    old.close();
  }

  // ---- misc ----

  /** The words the recognizer should expect: the voice's own terms, then the session's project, branch and name. */
  private vocabulary(t: TerminalInfo, project: string): string[] {
    const own = vocabularyWords({ project, branch: this.d.branch?.(t) ?? null, sessions: [t.title], files: [], identifiers: [] });
    const terms = VOICE_TERMS.filter((w) => !ALWAYS.has(w) && !own.includes(w));
    return [...terms, ...own].slice(-100);
  }

  private emit(): void {
    const out = { ...this.v };
    // The notice is shown once: every later view starts clean.
    this.v.error = null;
    this.d.onView(out);
  }
}
