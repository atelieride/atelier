import type { DictationStatus } from '@shared/dictation';
import type { TerminalInfo } from '@shared/protocol';
import type { Settings } from '@shared/settings';
import type { SpeechEvent } from '@shared/speech/protocol';
import type { VoiceLevel, VoiceSetup, VoiceStartResult, VoiceView, VoiceVoice } from '@shared/api';
import { ClauseSplitter } from '@shared/voice/clauses';
import { VOICE_TERMS } from '@shared/voice/guard';
import { voiceLang, voiceLocale, type VoiceLang } from '@shared/voice/languages';
import { phrase, type PhraseKey } from '@shared/voice/phrases';
import { eventTurn, userTurn } from '@shared/voice/prompt';
import type { Header } from '@shared/voice/reply';
import { route, type Action, type DialogKey, type LiveState } from '@shared/voice/route';
import { EventThrottle, stale } from '@shared/voice/throttle';
import { levelOf } from '../dictation/live';
import { vocabularyWords } from '../dictation/vocabulary';
import type { SpeechHelper } from '../speech/helper';
import type { Brain } from './brain';
import { BrainKeeper, describe, type VoiceBrain } from './brains';
import type { BridgeEvent, SessionBridge } from './bridge';
import { cue, CUE_RATE, type CueKind } from './cues';
import type { VoiceIO } from './io';
import { Mouth, type MouthProvider } from './mouth';
import { VoiceSetupService } from './setup';
import type { ElevenLabs, TtsError } from './tts-eleven';

// Voice mode: one conversation with one Claude session at a time, app-wide. It joins what the other voice modules do:
// the helper hears (`VoiceIO`), the brain (a warm `claude -p`) classifies what was said and voices what the session
// reports, the router turns an intent into actions from the session's real state, the bridge performs them through
// session control, and the mouth speaks. Atelier, never the brain, says what an action did: from the phrase tables.

export type { VoiceBrain };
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

/**
 * A routine event waits to be said while the person is speaking; this is what it keeps of its batch, and the wait
 * whose request it reads out (`about`).
 */
interface Held { text: string; at: number; urgent: boolean; events: BridgeEvent[]; about?: string }

interface Live {
  terminalId: string;
  title: string;
  project: string;
  lang: VoiceLang;
  io: VoiceIO;
  mouth: Mouth;
  bridge: VoiceBridge;
  brains: BrainKeeper;
  /** The session's state as last read, and which dialog the view showed: a turn starts from these, never from a new read. */
  state: LiveState;
  shown: DialogKey | undefined;
  /** When the person first heard each wait's request (its audio started), by the wait's key. */
  announced: Map<string, number>;
  /** When the sentence the person is saying began (their first sound or word since the last sentence), or null. */
  speechAt: number | null;
  fellBack: boolean;
  configDir: string | undefined;
  words: string[];
  throttle: EventThrottle;
  release: (() => void) | null;
  offs: (() => void)[];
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
  /** The accelerator the mute shortcut was last registered (or tried) as. */
  accel: string;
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
const STOP_CUE_MS = 600;
const LEVEL_MS = 66;
const CLOSE_WAIT_MS = 4000;
const ALWAYS = new Set(['Claude', 'CLAUDE.md', 'Atelier']);
/** The waits remembered as heard: requests come and go one at a time, so a few are plenty. */
const ANNOUNCED_MAX = 16;

const SHORTCUTS: Record<Settings['voiceMuteShortcut'], string> = {
  'ctrl-alt-m': 'Control+Alt+M', 'ctrl-alt-shift-m': 'Control+Alt+Shift+M', f6: 'F6'
};

const OFF: VoiceView = { phase: 'off', terminalId: null, title: '', muted: false, state: 'idle', you: '', claude: '', dialog: null, error: null, firstRun: true };

/** A clause said once the turn's own words are out, with the wait whose request it reads out. */
interface Said { text: string; about?: string }

/** Intents whose reply carries speech: the others are performed, and said by Atelier. */
const speaksIntent = (h: Header): boolean => 'intent' in h && (h.intent === 'ask' || h.intent === 'cancel' || h.intent === 'unclear');

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class VoiceService {
  private l: Live | null = null;
  private v: VoiceView = { ...OFF };
  private readonly now: () => number;
  private readonly setup: VoiceSetupService;
  /** Settles once the last conversation's microphone is closed (a stop plays its cue to the end first). */
  private ending: Promise<void> = Promise.resolve();

  constructor(private readonly d: VoiceDeps) {
    this.now = d.now ?? Date.now;
    this.setup = new VoiceSetupService(d, () => this.l !== null);
  }

  live(): boolean { return this.l !== null; }

  view(): VoiceView { return { ...this.v }; }

  // ---- setup ----

  status(): Promise<VoiceSetup> { return this.setup.status(); }

  installModel(lang: VoiceLang): Promise<boolean> { return this.setup.installModel(lang); }

  setKey(key: string): boolean { return this.setup.setKey(key); }

  removeKey(): void { this.setup.removeKey(); }

  voices(): Promise<VoiceVoice[] | null> { return this.setup.voices(); }

  test(): Promise<boolean> { return this.setup.test(); }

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
    if ((await helper.assets(locale)) !== 'installed') return { ok: false, reason: 'setup' };
    // The settings may have changed while the model was looked at.
    if (!this.d.settings().voiceEnabled) return { ok: false, reason: 'setup' };

    if (this.l) {
      this.stop('replaced', `Voice mode moved from “${this.l.title}” to “${t.title}”.`);
    }
    this.d.cancelDictation();
    // The microphone of a conversation that just ended is closed before the next one opens its own.
    await this.ending;

    // Everything that can throw is built before the helper is leased: a failure here has nothing to give back but the bridge.
    let bridge: VoiceBridge | undefined;
    const l = {} as Live;
    let mouth: Mouth;
    let project: string;
    let words: string[];
    let configDir: string | undefined;
    try {
      project = t.projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? '';
      words = this.vocabulary(t, project);
      bridge = this.d.bridge(terminalId);
      configDir = this.d.accountDir(t.projectRoot, terminalId);
      mouth = new Mouth({
        io, lang, log: this.d.log, now: this.now,
        provider: () => this.provider(),
        onFallback: (code) => this.fellBackTo(l, code)
      });
    } catch (e) {
      bridge?.dispose();
      this.d.log(`voice: it could not be set up: ${message(e)}`);
      this.v = { ...OFF, error: `Voice mode could not start: ${message(e)}` };
      this.emit();
      return { ok: false, reason: 'failed' };
    }
    const live = bridge;
    const release = helper.lease();
    Object.assign(l, {
      terminalId, title: t.title, project, lang, io, mouth, bridge: live,
      brains: new BrainKeeper({ claudeBin: this.d.claudeBin, settings: this.d.settings, ...(this.d.brain ? { brain: this.d.brain } : {}), log: this.d.log }, {
        lang, configDir, title: t.title, project,
        state: () => this.liveState(l), chat: () => live.chat(), exchanges: () => l.exchanges,
        busy: () => l.userTurns > 0 || l.eventInFlight || l.mouth.speaking(),
        stopped: () => l.stopping,
        fail: (note) => this.stop('failed', note)
      }),
      state: { kind: 'idle', queued: false }, shown: undefined, announced: new Map(), speechAt: null, fellBack: false,
      configDir, words, throttle: new EventThrottle(s.voiceTalk),
      release, offs: [], stopping: false, muted: s.voiceStartMuted, holding: false, epoch: 0, userTurns: 0, eventInFlight: false, chain: Promise.resolve(),
      held: [], exchanges: [], recent: [], speechStarted: false, shortcut: null, accel: '', timers: new Set(), idle: null, stay: null,
      hearing: null, turnAt: null, levelAt: 0, you: 0, voice: 0, stateTick: 0
    } satisfies Live);
    this.l = l;
    this.v = { ...OFF, phase: 'starting', terminalId, title: t.title, muted: l.muted };
    this.emit();

    l.offs.push(io.on((e) => this.heard(l, e)));
    // The microphone opens while the brain starts and the voices warm up: the slowest of them sets the pace.
    const listening = io.start({ locale, voiceProcessing: true, words }).then(() => ({ ok: true as const }), (e: unknown) => ({ ok: false as const, error: message(e) }));
    const warming = Promise.all([mouth.warm(), this.warmTts()]).catch(() => undefined);
    try {
      await l.brains.start();
    } catch (e) {
      await listening;
      if (!l.stopping) this.stop('failed', `Voice mode could not start: ${l.brains.error ?? message(e)}`);
      return { ok: false, reason: 'failed' };
    }
    const mic = await listening;
    await warming;
    if (l.stopping) return mic.ok ? { ok: true } : { ok: false, reason: 'setup' };
    if (!mic.ok) {
      this.stop('failed', `Voice mode could not open the microphone: ${mic.error}`);
      return { ok: false, reason: 'setup' };
    }
    l.brains.watch();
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
    l.bridge.dispose();
    l.brains.close();
    l.mouth.hush();
    l.mouth.dispose();
    if (l.shortcut) this.d.shortcut.unregister(l.shortcut);
    // Text already typed in the prompt stays; nothing more is entered.
    this.d.outbox.clear('voice');
    const closeCapture = () => { l.io.stop(); l.release?.(); l.release = null; };
    if (this.d.settings().voiceSounds && why !== 'sleep' && why !== 'quit') {
      // The stop cue is heard to its end before the microphone closes (a short cap keeps a stuck speaker from holding it).
      this.cue(l, 'stop');
      this.ending = new Promise<void>((resolve) => {
        let done = false;
        const end = () => { if (done) return; done = true; off(); clearTimeout(cap); closeCapture(); resolve(); };
        const off = l.io.on((e) => { if (e.t === 'played' && e.id === 'cue-stop') end(); });
        const cap = setTimeout(end, STOP_CUE_MS);
      });
    } else {
      closeCapture();
      this.ending = Promise.resolve();
    }
    void this.d.tts.flushDeletes().catch(() => {});
    const text = why === 'failed' || why === 'replaced' ? note ?? 'Voice mode stopped.' : null;
    this.v = { ...OFF, ...(text ? { error: text } : {}) };
    this.emit();
  }

  /** Settings that matter while a conversation is on: how much it narrates and which key mutes it. */
  settingsChanged(): void {
    const l = this.l;
    if (!l || l.stopping) return;
    const s = this.d.settings();
    l.throttle.setTalk(s.voiceTalk);
    if (SHORTCUTS[s.voiceMuteShortcut] !== l.accel) {
      if (l.shortcut) { this.d.shortcut.unregister(l.shortcut); l.shortcut = null; }
      this.registerShortcut(l);
      this.emit();
    }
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

  /**
   * A click on the open dialog's option: the same as saying it, for the dialog the click was made on (`key`, as the
   * view showed it). A click that reached main after the view moved to another dialog types nothing.
   */
  choose(n: number, key: DialogKey): void {
    const l = this.l;
    if (!l || l.stopping || !this.v.dialog?.options.some((o) => o.n === n)) return;
    this.activity(l);
    if (!l.shown || l.shown.ask !== key.ask || l.shown.page !== key.page) { this.say(l, phrase(l.lang, 'needsScreen'), l.epoch); return; }
    void this.perform(l, { do: 'choose', n }, l.epoch, key);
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
      case 'speechStart': l.speechStarted = true; l.speechAt ??= this.now(); break;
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
    l.speechAt ??= this.now();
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
    const t0 = this.now();
    // A request the person heard only after they began this sentence is not one this sentence answers.
    const began = l.speechAt ?? t0;
    l.speechAt = null;
    l.speechStarted = false;
    if (l.hearing) { clearTimeout(l.hearing); l.hearing = null; }
    if (!text) { this.settle(l); return; }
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
    l.chain = l.chain.then(() => this.userTurn(l, text, t0, epoch, began)).catch((e) => this.d.log(`voice: a turn failed: ${message(e)}`)).finally(() => {
      l.userTurns--;
      if (!l.stopping) { this.flushHeld(l); this.settle(l); l.brains.maybeRotate(); }
    });
  }

  private armHearing(l: Live): void {
    if (l.hearing) clearTimeout(l.hearing);
    l.hearing = setTimeout(() => {
      l.hearing = null;
      if (l.stopping || this.v.phase !== 'hearing') return;
      // Words with no sentence after them: the person went quiet, and what was held can be said.
      l.speechStarted = false;
      l.speechAt = null;
      this.v.phase = 'listening';
      this.settle(l);
      this.flushHeld(l);
    }, HEARING_MS);
  }

  /** The speech is cut: queued clauses go, requests in flight stop, a narration in flight is dropped. */
  private cut(l: Live): void {
    l.epoch++;
    l.mouth.hush();
    l.brains.brain?.interruptEvent();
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

  private async userTurn(l: Live, heard: string, t0: number, epoch: number, began: number): Promise<void> {
    await l.brains.ready.catch(() => undefined);
    // The state as the service last read it: a turn never waits on a new read of the screen.
    const before = l.state;
    if (l.stopping || epoch !== l.epoch) return;
    const afterSays: Said[] = [];
    const splitter = new ClauseSplitter();
    let streamed = 0;
    let acted: Promise<void> = Promise.resolve();
    let spoken = '';
    const say = (text: string, about?: string) => { spoken = spoken ? `${spoken} ${text}` : text; this.say(l, text, epoch, { about }); };
    let res;
    try {
      res = await l.brains.brain.turn('user', userTurn({ heard, state: describe(before), outcomes: [] }), {
        onHeader: (h) => {
          this.d.log(`voice: ${this.now() - t0} ms from the end of the sentence to the brain's header`);
          acted = this.act(l, h, heard, epoch, afterSays, before, began).catch((e) => {
            this.d.log(`voice: acting on what was heard failed: ${message(e)}`);
            this.say(l, phrase(l.lang, 'didntGoThrough'), epoch);
          });
        },
        onSpeech: (delta) => {
          if (epoch !== l.epoch) return;
          streamed += delta.length;
          for (const c of splitter.push(delta)) say(c);
        }
      });
    } catch (e) {
      l.brains.error = message(e);
      this.d.log(`voice: the brain failed a turn: ${message(e)}`);
      this.say(l, phrase(l.lang, 'brainFailed'), epoch);
      return;
    }
    await acted;
    if (speaksIntent(res.header) && epoch === l.epoch) {
      for (const c of [...splitter.push(res.speech.slice(streamed)), ...splitter.flush()]) say(c);
      if (res.header && 'intent' in res.header && res.header.intent === 'unclear' && !res.speech.trim()) say(phrase(l.lang, 'repeat'));
    }
    for (const t of afterSays) say(t.text, t.about);
    l.exchanges.push({ heard, said: spoken });
    if (l.exchanges.length > 3) l.exchanges.shift();
    l.brains.turnDone();
  }

  /**
   * The header's meaning, routed from the session's state as it is now. A choice answers only the dialog the brain was
   * given (`before`), still the one on screen, whose request the person had heard before they began speaking
   * (`began`): otherwise the voice reads the open request out instead, and the next answer is to it.
   */
  private async act(l: Live, h: Header, heard: string, epoch: number, afterSays: Said[], before: LiveState, began: number): Promise<void> {
    if (!('intent' in h)) return;
    const state = await this.liveState(l);
    if (l.stopping || epoch !== l.epoch) return;
    const open = state.kind === 'dialog' ? state.shown?.ask ?? undefined : undefined;
    for (const a of route(h, state, heard, l.lang, l.recent.slice(0, -1), l.words)) {
      if (l.stopping || epoch !== l.epoch) return;
      if (a.do === 'say') {
        const text = phrase(l.lang, a.phrase, a.args);
        // A phrase that reads out the open request tells the person of it.
        const about = a.phrase === 'answerFirst' || a.phrase === 'stillOpen' ? open : undefined;
        if (a.after) afterSays.push({ text, about }); else this.say(l, text, epoch, { about });
      } else if (a.do === 'choose') {
        const key = this.heardDialog(l, before, state, began);
        if (!key) { this.sayRequest(l, state, epoch); return; }
        await this.perform(l, a, epoch, key);
      } else {
        await this.perform(l, a, epoch);
      }
    }
  }

  /** The key of the dialog on screen when it is the one the turn began from and its request was heard before `began`. */
  private heardDialog(l: Live, before: LiveState, now: LiveState, began: number): DialogKey | null {
    if (before.kind !== 'dialog' || now.kind !== 'dialog' || !before.shown || !now.shown) return null;
    const { ask, page } = now.shown;
    if (ask === null || before.shown.ask !== ask || before.shown.page !== page) return null;
    const heard = l.announced.get(ask);
    return heard !== undefined && heard < began ? now.shown : null;
  }

  /** Reads out the open request in place of a choice the person couldn't have meant for it. */
  private sayRequest(l: Live, state: LiveState, epoch: number): void {
    if (state.kind !== 'dialog') return;
    const { dialog, shown } = state;
    const text = dialog.title
      ? phrase(l.lang, 'stillOpen', { question: dialog.title })
      : phrase(l.lang, 'whichOption', { options: dialog.options.map((o) => o.label).join(', ') });
    this.say(l, text, epoch, { about: shown?.ask ?? undefined });
    l.throttle.add([{ at: this.now(), urgent: true, kind: 'outcome', line: `Nothing was chosen: the person was asked again, ${text}` }]);
  }

  /** Does an action; its outcome is said from the phrase table and told to the brain as an event. */
  private async perform(l: Live, a: Exclude<Action, { do: 'say' }>, epoch: number, shown?: DialogKey): Promise<void> {
    let r: { phrase: PhraseKey; args?: Record<string, string>; about?: string };
    try { r = await l.bridge.act(a, shown); } catch (e) { this.d.log(`voice: an action failed: ${message(e)}`); r = { phrase: 'didntGoThrough' }; }
    if (l.stopping) return;
    const text = phrase(l.lang, r.phrase, r.args);
    this.say(l, text, epoch, { about: r.about });
    l.throttle.add([{ at: this.now(), urgent: true, kind: 'outcome', line: `The person's request was carried out: ${text}` }]);
  }

  /** Says a clause; one that reads out a wait's request (`about`) marks it heard once its audio starts. */
  private say(l: Live, text: string, epoch: number, o: { urgent?: boolean; at?: number; about?: string } = {}): void {
    if (l.stopping || epoch !== l.epoch || !text.trim()) return;
    this.v.claude = this.v.claude ? `${this.v.claude} ${text}` : text;
    if (this.v.phase !== 'hearing') this.v.phase = 'speaking';
    const about = o.about;
    l.mouth.speak(text, {
      urgent: o.urgent, at: o.at,
      ...(about ? { onPlaying: () => { this.announce(l, about); } } : {})
    });
    this.emit();
  }

  private announce(l: Live, ask: string): void {
    if (l.announced.has(ask)) return;
    l.announced.set(ask, this.now());
    if (l.announced.size > ANNOUNCED_MAX) l.announced.delete(l.announced.keys().next().value!);
  }

  private async liveState(l: Live): Promise<LiveState> {
    try {
      const s = await l.bridge.state();
      l.state = s;
      return s;
    } catch { return { kind: 'idle', queued: false }; }
  }

  // ---- what the session does ----

  private events(l: Live, events: BridgeEvent[]): void {
    if (l.stopping) return;
    this.activity(l);
    for (const e of events) {
      // An outcome with its own phrase is said from the table, never in the event's words.
      if (e.phrase) this.narrate(l, { text: phrase(l.lang, e.phrase), at: e.at, urgent: true, events: [e] });
    }
    l.throttle.add(events.filter((e) => !e.phrase));
    void this.refreshState(l);
  }

  /** Sends the batch to the brain as an event turn: it can only say something, never act. */
  private async eventTurn(l: Live, batch: BridgeEvent[]): Promise<void> {
    l.eventInFlight = true;
    const epoch = l.epoch;
    try {
      await l.brains.ready.catch(() => undefined);
      const state = l.state;
      if (l.stopping) return;
      const res = await l.brains.brain.turn('event', eventTurn({ lines: batch.map((e) => e.line), state: describe(state) }), { onHeader: () => {}, onSpeech: () => {} });
      if (l.stopping) return;
      l.brains.turnDone();
      // A narration the person cut short is dropped, except what must be heard however late.
      if (epoch !== l.epoch && !batch.some((e) => e.kind === 'question' || e.kind === 'permission' || e.kind === 'turn-end')) return;
      const said = 'speak' in res.header && res.header.speak ? res.speech.trim() : '';
      const permission = batch.find((e) => e.kind === 'permission');
      let text = batch.every((e) => e.kind === 'outcome') ? '' : said;
      // A permission opens with the fixed lead built from the hook state, so what is approved names the real tool.
      if (permission) text = [permission.lead, said].filter(Boolean).join(' ');
      const about = permission?.ask ?? batch.find((e) => e.kind === 'question')?.ask;
      if (text) this.narrate(l, { text, at: Math.min(...batch.map((e) => e.at)), urgent: batch.some((e) => e.urgent), events: batch, about });
    } catch (e) {
      l.brains.error = message(e);
      this.d.log(`voice: an event turn failed: ${message(e)}`);
    } finally {
      l.eventInFlight = false;
      l.brains.maybeRotate();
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
    this.say(l, item.text, l.epoch, { urgent: item.urgent, at: item.at, about: item.about });
  }

  /** Held narration is said once the person has stopped and their turn is answered: nothing in flight, the voice idle. */
  private flushHeld(l: Live): void {
    if (this.v.phase === 'hearing' || l.userTurns > 0 || l.mouth.speaking()) return;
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
    l.brains.takeOver();
  }

  /** What the session is doing, and the dialog to answer, for the view. */
  private async refreshState(l: Live): Promise<void> {
    const s = await this.liveState(l);
    if (l.stopping) return;
    // The view's dialog carries its key: a click names the dialog it was made on.
    const dialog = s.kind === 'dialog' ? { ...s.dialog, key: s.shown ?? { ask: null, page: '' } } : null;
    l.shown = s.kind === 'dialog' ? s.shown : undefined;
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
    l.accel = accel;
    let ok = false;
    try { ok = this.d.shortcut.register(accel, () => this.mute(!l.muted)); } catch { ok = false; }
    if (ok) { l.shortcut = accel; return; }
    this.v.error = `The mute shortcut (${accel}) could not be registered, probably because another app has it: pick another in Settings › Voice.`;
  }

  // ---- the voice ----

  private provider(): MouthProvider {
    const s = this.d.settings();
    if (this.setup.elevenUsable()) return { kind: 'eleven', tts: this.d.tts, voice: s.voiceElevenVoice, model: s.voiceElevenModel };
    return { kind: 'system', voice: s.voiceSystemVoice };
  }

  private warmTts(): Promise<void> {
    const p = this.provider();
    return p.kind === 'eleven' ? this.d.tts.warm(p.voice) : Promise.resolve();
  }

  /** The service failed: the Mac's voice takes over for the rest of the conversation, and says so once. */
  private fellBackTo(l: Live, code: TtsError): void {
    if (code === 'key-rejected') this.setup.rejectKey();
    if (l.fellBack || l.stopping) return;
    l.fellBack = true;
    l.mouth.speak(phrase(l.lang, 'voiceFallback'), { urgent: true });
    this.v.claude = phrase(l.lang, 'voiceFallback');
    this.emit();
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
