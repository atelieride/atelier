import type { DictationStatus } from '@shared/dictation';
import type { TerminalInfo } from '@shared/protocol';
import type { Settings } from '@shared/settings';
import type { SpeechEvent } from '@shared/speech/protocol';
import type { VoiceLevel, VoiceSetup, VoiceStartResult, VoiceView, VoiceVoice } from '@shared/api';
import { ClauseSplitter } from '@shared/voice/clauses';
import { VOICE_TERMS } from '@shared/voice/guard';
import { onlyTheVoice, wordsOf } from '@shared/voice/echo';
import { voiceLang, voiceLocale, type VoiceLang } from '@shared/voice/languages';
import { phrase, type PhraseKey } from '@shared/voice/phrases';
import { eventTurn, userTurn } from '@shared/voice/prompt';
import type { Header } from '@shared/voice/reply';
import { route, spokenOptions, spokenRequest, type Action, type DialogKey, type LiveState } from '@shared/voice/route';
import { EventThrottle, MUST_HEAR, stale } from '@shared/voice/throttle';
import { levelOf } from '../dictation/live';
import { vocabularyWords } from '../dictation/vocabulary';
import type { SpeechHelper } from '../speech/helper';
import type { Brain } from './brain';
import { BrainKeeper, describe, ownWords, type VoiceBrain } from './brains';
import type { BridgeEvent, SessionBridge } from './bridge';
import { cue, CUE_RATE, type CueKind } from './cues';
import type { VoiceIO } from './io';
import { forTheEar, Mouth, type MouthProvider } from './mouth';
import { ASSETS_MS, VoiceSetupService, within, type StatusAsk } from './setup';
import { SwitchIO } from './switch-io';
import type { ElevenLabs, TtsError } from './tts-eleven';

// Voice mode: one conversation with one Claude session at a time, app-wide. It joins what the other voice modules do:
// the helper hears (`VoiceIO`), the brain (a warm `claude -p`) classifies what was said and voices what the session
// reports, the router turns an intent into actions from the session's real state, the bridge performs them through
// session control, and the mouth speaks. Atelier, never the brain, says what an action did: from the phrase tables.

export type { VoiceBrain };
export type VoiceBridge = Pick<SessionBridge, 'state' | 'chat' | 'onEvents' | 'act' | 'onEnded' | 'dispose'>;
export type VoiceStopReason = 'user' | 'closed' | 'sleep' | 'quit' | 'silence' | 'failed' | 'replaced' | 'lost';

/**
 * A paired phone's ears and mouth for a conversation: its channel's `VoiceIO`, which says once when the phone is gone,
 * and the phone (its static key, and the name it shows).
 */
export interface PhoneEars {
  io: VoiceIO & { onLost(listener: () => void): () => void };
  device: { key: string; name: string };
}

/** A resume finds the conversation it was for gone (ended, or taken by the Mac or another phone): it starts nothing. */
export type VoiceResumeResult = VoiceStartResult | { ok: false; reason: 'gone' };

export interface VoiceDeps {
  settings: () => Settings;
  speech: {
    helper: Pick<SpeechHelper, 'assets' | 'installAssets' | 'lease' | 'quitIfUnused'> | null;
    io: VoiceIO | null;
    /** The system has the recognizer (macOS 26 and later). */
    supported: boolean;
    systemLocale: () => string;
    /** Whether something else still uses the speech helper once voice lets it go (dictation with Apple's engine). */
    keepHelper?: () => boolean;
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
  tts: Pick<ElevenLabs, 'speak' | 'voices' | 'warm' | 'flushDeletes' | 'hasPendingDeletes'>;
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
  /** The phone that hears and speaks, null when it is this Mac. */
  device: { key: string; name: string } | null;
  /**
   * A phone's conversation: `io` swaps phones' channels under it (`relay`), `ear` is the channel it holds (null while the
   * phone is away) and `offEar` stops listening for that channel's loss.
   */
  relay: SwitchIO | null;
  ear: PhoneEars['io'] | null;
  offEar: (() => void) | null;
  /**
   * The phone is away (its channel dropped, or a new one is still opening its microphone): the voice is silent until it
   * listens again, and ends if that takes too long (`awayTimer`).
   */
  away: boolean;
  awayTimer: ReturnType<typeof setTimeout> | null;
  /** Bumped by each channel the conversation takes: a start on an older one no longer counts. */
  attach: number;
  /** Aborted when the channel being opened is left: its microphone gives up. */
  attaching: AbortController;
  mouth: Mouth;
  bridge: VoiceBridge;
  brains: BrainKeeper;
  /** The session's state as last read, and which dialog the view showed: a turn starts from these, never from a new read. */
  state: LiveState;
  shown: DialogKey | undefined;
  /** More than one agent may be waiting on the person, as last read: a click then chooses nothing. */
  many: boolean;
  /** When the person first heard each wait's request (all of it played), by the wait's key. */
  announced: Map<string, number>;
  /** When the sentence the person is saying began (their first sound or word since the last sentence), or null. */
  speechAt: number | null;
  fellBack: boolean;
  configDir: string | undefined;
  words: string[];
  throttle: EventThrottle;
  release: (() => void) | null;
  /** Aborted when the conversation ends: a microphone still opening gives up. */
  opening: AbortController;
  /** The microphone is open and everything is ready: the start cue played. */
  ready: boolean;
  offs: (() => void)[];
  stopping: boolean;
  muted: boolean;
  holding: boolean;
  /**
   * The unmute cue waits for the helper's answer to the unmute, which comes once the microphone gives sound: a headset
   * switching profile as it reopens loses what plays meanwhile. It plays on the answer to the last unmute sent (a
   * hold's opening counts too), so an earlier one's answer, released by the mute that followed, plays nothing.
   */
  unmuteCue: boolean;
  /** Unmutes sent to the helper and not answered yet. */
  unmutesAsked: number;
  /**
   * The microphone runs without its echo canceller (opened so, or a device that refuses it plugged in since): the helper
   * hears nothing while the voice plays (it would take the voice for the person), so the person interrupts it by a
   * click, a mute, the stem or a held Space instead of speaking.
   */
  halfDuplex: boolean;
  /** Bumped when speech is cut (the person speaks, a hush): what a turn started before it says no more. */
  epoch: number;
  userTurns: number;
  eventInFlight: boolean;
  chain: Promise<void>;
  held: Held[];
  /** What the person must hear and the brain did not get to say: said again at the next quiet moment. */
  again: BridgeEvent[];
  exchanges: { heard: string; said: string }[];
  recent: string[];
  /** The clauses the voice began to say lately, as it says them, with when: their echo is not the person. */
  said: { text: string; at: number }[];
  /** When the voice (or a cue) last stopped playing. */
  voiceEndAt: number;
  /**
   * When the sound of the sentence being heard began (its `speechStart`), or null: a sound that began while the voice
   * spoke, or as it stopped, can be its echo, however late the recognizer settles its words.
   */
  soundAt: number | null;
  /** The words in progress of the sentence being heard cut the voice. */
  cutVoice: boolean;
  speechStarted: boolean;
  shortcut: string | null;
  /** The accelerator the mute shortcut was last asked for (null: turned off; '' before the first time). */
  accel: string | null;
  /** When Claude last began a turn, as far as voice knows (a turn's start, or a message of the person's that went). */
  turnAt: number;
  timers: Set<ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>;
  idle: ReturnType<typeof setTimeout> | null;
  stay: ReturnType<typeof setTimeout> | null;
  hearing: ReturnType<typeof setTimeout> | null;
  /** A sound with no words yet: once it has been quiet a while, it no longer dates the person's sentence. */
  noise: ReturnType<typeof setTimeout> | null;
  /** When the person's last sentence ended, for the latency of the first clause said for it (and the epoch it is in). */
  clock: { t0: number; epoch: number } | null;
  levelAt: number;
  you: number;
  voice: number;
  stateTick: number;
}

const IDLE_MS = 10 * 60_000;
const STAY_MS = 30_000;
const HEARING_MS = 6000;
const TICK_MS = 500;
const STATE_EVERY_TICKS = 4;
const STOP_CUE_MS = 600;
const LEVEL_MS = 66;
const CLOSE_WAIT_MS = 4000;
/** How long a conversation waits for its phone to come back once the connection dropped. */
const AWAY_MS = 30_000;
/** How long a start waits for the voice's warm-up: it may arrive later. */
const WARM_MS = 1500;
/** A sound followed by no words for this long was a noise, not the start of a sentence. */
const NOISE_MS = 2000;
/**
 * Words heard this long after the voice stopped can still be its echo when their sound's start is unknown: the
 * recognizer gives them a moment late.
 */
const ECHO_TAIL_MS = 1000;
/** A sound that began this soon after the voice stopped can still be its echo (the events' own delays). */
const ECHO_ONSET_MS = 300;
/** How far back what the voice said is kept to tell its echo. */
const SAID_MS = 30_000;
/** Shown (in the app's language) when voice mode ends after the quiet question went unanswered. */
const QUIET_NOTICE = 'Voice mode stopped after ten quiet minutes.';
const ALWAYS = new Set(['Claude', 'CLAUDE.md', 'Atelier']);
/** The waits remembered as heard: requests come and go one at a time, so a few are plenty. */
const ANNOUNCED_MAX = 16;
/** The sessions greeted since Atelier started: plenty for a day's work, the oldest forgotten first. */
const GREETED_MAX = 256;

/** The global mute shortcut's accelerator; null when it is turned off. */
const SHORTCUTS: Record<Settings['voiceMuteShortcut'], string | null> = {
  'ctrl-alt-m': 'Control+Alt+M', 'ctrl-alt-shift-m': 'Control+Alt+Shift+M', f6: 'F6', off: null
};

const FAILED: VoiceStartResult = { ok: false, reason: 'failed' };

/** Outcomes that mean the person's request was done (a queued message will go); the others say why it was not. */
const DONE: ReadonlySet<PhraseKey> = new Set(['ok', 'queued', 'willGetToIt', 'stopping', 'stoppingTyped', 'approved', 'declined', 'replan', 'leftIt', 'stillTyped']);

const OFF: VoiceView = { phase: 'off', terminalId: null, title: '', muted: false, state: 'idle', you: '', claude: '', dialog: null, error: null, firstRun: true };

/** A clause said once the turn's own words are out, with the wait whose request it reads out. */
interface Said { text: string; about?: string }

/** Intents whose reply carries speech: the others are performed, and said by Atelier. */
const speaksIntent = (h: Header): boolean => 'intent' in h && (h.intent === 'ask' || h.intent === 'cancel' || h.intent === 'unclear');

/**
 * Whether the person asked something: the brain's cleaned message, or the words heard, end with a question mark. The
 * recognizer often hears a question without one; the brain puts it back.
 */
const asksSomething = (heard: string, message: string | undefined): boolean => /\?\s*$/.test(message ?? '') || /\?\s*$/.test(heard);

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * A start on its way. `cancel` makes it answer `failed` at once (a stop, or a newer start that really began); what it
 * already built is released at its next step.
 */
interface Pending {
  terminalId: string;
  /** The phone it is for (its key), null for this Mac. */
  device: string | null;
  seq: number; cancelled: boolean; done: Promise<VoiceStartResult>; cancel: () => void;
  /** It asked the speech helper about the model, which may have started it. */
  asked: boolean;
}


export class VoiceService {
  private l: Live | null = null;
  private v: VoiceView = { ...OFF };
  private readonly now: () => number;
  private readonly setup: VoiceSetupService;
  /** Settles once the last conversation's microphone is closed (a stop plays its cue to the end first). */
  private ending: Promise<void> = Promise.resolve();
  /** The starts on their way: a repeat call for one's session gets its answer. */
  private readonly starts = new Set<Pending>();
  private seq = 0;
  /** Bumped by every start that really begins and by a stop: a start that is no longer the latest gives up. */
  private gen = 0;
  /** Conversations on this Mac's microphone still closing it (the stop cue plays). */
  private closing = 0;
  /** The sessions voice mode has started on since Atelier started: only the first start on one greets the person. */
  private readonly greeted = new Set<string>();

  constructor(private readonly d: VoiceDeps) {
    this.now = d.now ?? Date.now;
    this.setup = new VoiceSetupService(d, () => this.l !== null);
  }

  /**
   * Voice holds this Mac's microphone and speech helper: from the start call until its microphone has closed. A
   * phone's conversation, which hears and speaks on the phone, holds neither.
   */
  live(): boolean { return this.l !== null && !this.l.device || [...this.starts].some((p) => p.device === null) || this.closing > 0; }

  view(): VoiceView { return { ...this.v }; }

  // ---- setup ----

  status(o?: StatusAsk): Promise<VoiceSetup> { return this.setup.status(o); }

  installModel(lang: VoiceLang): Promise<boolean> { return this.setup.installModel(lang); }

  setKey(key: string): boolean { return this.setup.setKey(key); }

  removeKey(): void { this.setup.removeKey(); }

  voices(): Promise<VoiceVoice[] | null> { return this.setup.voices(); }

  test(): Promise<boolean> { return this.setup.test(); }

  // ---- a conversation ----

  /**
   * Starts a conversation with the terminal's session. One start at a time: a repeat call for the session already
   * starting gets that start's answer. A start that really begins (past the checks that refuse it at once) makes the
   * earlier ones give up; a stop makes every one give up. One that gives up answers `failed` at once, and what it built
   * is released at its next step. A start that asked about the speech model (which may have started the speech helper)
   * and ends without a conversation lets the helper go; one refused before that leaves it alone, sample playing or not.
   */
  start(terminalId: string, o: { phone?: PhoneEars } = {}): Promise<VoiceStartResult> {
    const phone = o.phone ?? null;
    const device = phone?.device.key ?? null;
    // The phone holding this conversation, starting it again on a new channel (its old one not seen to end yet): it goes on.
    const l = this.l;
    if (phone && l && !l.stopping && l.ready && l.terminalId === terminalId && l.device?.key === device) return this.rejoin(l, phone);
    for (const p of this.starts) if (p.terminalId === terminalId && p.device === device) return p.done;
    let answer!: (r: VoiceStartResult) => void;
    const p: Pending = {
      terminalId, device, seq: ++this.seq, cancelled: false, asked: false, done: new Promise((res) => { answer = res; }),
      cancel: () => { p.cancelled = true; if (this.starts.delete(p)) answer(FAILED); }
    };
    this.starts.add(p);
    void this.begin(terminalId, p, phone).catch((e: unknown) => { this.d.log(`voice: it could not start: ${message(e)}`); return FAILED; }).then((r) => {
      if (this.starts.delete(p)) answer(r);
      if (!r.ok && p.asked) this.letHelperGo();
    });
    return p.done;
  }

  /**
   * A phone whose connection dropped comes back for its conversation: it goes on, with the same brain, on the phone's
   * new channel. One that finds nothing to take back (the conversation ended, or the Mac or another phone took it)
   * starts nothing: the voice is not taken from whoever has it now.
   */
  resume(terminalId: string, phone: PhoneEars): Promise<VoiceResumeResult> {
    const l = this.l;
    if (!l || l.stopping || !l.ready || l.terminalId !== terminalId || l.device?.key !== phone.device.key) return Promise.resolve({ ok: false, reason: 'gone' });
    return this.rejoin(l, phone);
  }

  /** The key of the phone that has the voice, or null when it is this Mac's (or off). */
  heldBy(): string | null {
    const l = this.l;
    return l && !l.stopping ? l.device?.key ?? null : null;
  }

  private async begin(terminalId: string, p: Pending, phone: PhoneEars | null): Promise<VoiceStartResult> {
    const s = this.d.settings();
    const t = this.d.terminal(terminalId);
    if (!t || !t.session) return { ok: false, reason: 'not-claude' };
    const { helper } = this.d.speech;
    // A phone hears and speaks for itself: this Mac's helper, microphone and speech model play no part.
    const ears: VoiceIO | null = phone ? new SwitchIO(phone.io) : this.d.speech.io;
    if (!this.d.speech.supported || !ears || !phone && !helper) return { ok: false, reason: 'unsupported' };
    if (this.l?.terminalId === terminalId && !this.l.stopping && this.l.device?.key === phone?.device.key) return { ok: true };
    const lang = voiceLang(s.voiceLanguage, this.d.speech.systemLocale());
    const locale = voiceLocale(lang);
    if (!s.voiceEnabled) return { ok: false, reason: 'setup' };
    if (!phone && helper) {
      if (this.d.micStatus() !== 'granted') return { ok: false, reason: 'setup' };
      p.asked = true;
      const assets = await within(helper.assets(locale), ASSETS_MS);
      if (p.cancelled) return FAILED;
      if (assets === null) {
        this.notice('Voice mode could not start: the speech helper did not answer. Try again in a moment.');
        return FAILED;
      }
      if (assets !== 'installed') return { ok: false, reason: 'setup' };
      // The settings may have changed while the model was looked at.
      if (!this.d.settings().voiceEnabled) return { ok: false, reason: 'setup' };
    }

    // It really begins: the starts called before it give up.
    const gen = ++this.gen;
    for (const o of [...this.starts]) if (o.seq < p.seq) o.cancel();

    if (this.l) {
      // The phone that held it starts another: its microphone and speaker are this start's to open.
      if (phone && this.l.device?.key === phone.device.key) this.dropEar(this.l);
      this.end(this.l, 'replaced', this.moved(this.l, t.title, phone));
    }
    if (!phone) this.d.cancelDictation();
    // The microphone of a conversation that just ended is closed before the next one opens its own.
    await this.ending;
    if (gen !== this.gen || p.cancelled) return FAILED;
    if (!this.d.settings().voiceEnabled) return { ok: false, reason: 'setup' };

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
        io: ears, lang, log: this.d.log, now: this.now,
        provider: () => this.provider(),
        onFallback: (code) => this.fellBackTo(l, code)
      });
    } catch (e) {
      bridge?.dispose();
      this.d.log(`voice: it could not be set up: ${message(e)}`);
      this.notice(`Voice mode could not start: ${message(e)}`);
      return FAILED;
    }
    const live = bridge;
    const release = phone || !helper ? null : helper.lease();
    Object.assign(l, {
      terminalId, title: t.title, project, lang, io: ears, mouth, bridge: live,
      device: phone ? { ...phone.device } : null, relay: phone ? ears as SwitchIO : null, ear: phone?.io ?? null, offEar: null,
      away: false, awayTimer: null, attach: 0, attaching: new AbortController(),
      brains: new BrainKeeper({ claudeBin: this.d.claudeBin, settings: this.d.settings, ...(this.d.brain ? { brain: this.d.brain } : {}), log: this.d.log }, {
        lang, configDir, title: t.title, project,
        state: () => this.liveState(l), chat: () => live.chat(), exchanges: () => l.exchanges,
        busy: () => l.userTurns > 0 || l.eventInFlight || l.mouth.speaking(),
        stopped: () => l.stopping,
        fail: (note) => this.end(l, 'failed', note)
      }),
      state: { kind: 'idle', queued: false }, shown: undefined, many: false, announced: new Map(), speechAt: null, fellBack: false,
      configDir, words, throttle: new EventThrottle(s.voiceTalk),
      release, opening: new AbortController(), ready: false, offs: [], stopping: false, muted: s.voiceStartMuted, holding: false, unmuteCue: false, unmutesAsked: 0, halfDuplex: false, epoch: 0,
      userTurns: 0, eventInFlight: false, chain: Promise.resolve(), held: [], again: [], exchanges: [], recent: [], said: [], voiceEndAt: -Infinity, soundAt: null, cutVoice: false, speechStarted: false,
      shortcut: null, accel: '', turnAt: 0, timers: new Set(), idle: null, stay: null, hearing: null, noise: null, clock: null, levelAt: 0, you: 0,
      voice: 0, stateTick: 0
    } satisfies Live);
    this.l = l;
    if (phone) {
      this.followEar(l, phone.io);
      // A channel that ended while the last conversation closed told its end before anyone listened.
      if (!phone.io.running()) { this.phoneLost(l); return FAILED; }
    }
    this.v = { ...OFF, phase: 'starting', terminalId, title: t.title, muted: l.muted, ...(phone ? { device: { name: phone.device.name } } : {}) };
    this.emit();
    // Whatever throws from here on ends the conversation with nothing left behind: no lease, no brain, no bridge.
    try {
      return await this.open(l, gen, locale);
    } catch (e) {
      this.d.log(`voice: it could not start: ${message(e)}`);
      if (!l.stopping) this.end(l, 'failed', `Voice mode could not start: ${message(e)}`);
      return FAILED;
    }
  }

  /** Opens the microphone while the brain starts and the voices warm up: the slowest of them sets the pace. */
  private async open(l: Live, gen: number, locale: string): Promise<VoiceStartResult> {
    const s = this.d.settings();
    // A start that is no longer the latest, or a conversation stopped meanwhile, ends here.
    const gone = (): boolean => {
      if (gen === this.gen && !l.stopping) return false;
      this.end(l, 'user');
      return true;
    };
    l.offs.push(l.io.on((e) => this.heard(l, e)));
    const mic = l.io.start({ locale, voiceProcessing: true, words: l.words, signal: l.opening.signal }).then(() => {
      if (l.stopping) return { ok: true as const };
      // Started muted, the microphone closes as soon as it opens; and the view shows the session (a dialog to answer)
      // from then, not once the brain is up.
      if (l.muted) l.io.mute(true);
      void this.refreshState(l);
      return { ok: true as const };
    }, (e: unknown) => ({ ok: false as const, error: message(e) }));
    // The voice's warm-up may arrive later: the start waits for it only so long.
    let cap: ReturnType<typeof setTimeout> | undefined;
    const warming = Promise.race([
      this.warmTts().then(() => undefined, () => undefined),
      new Promise<void>((done) => { cap = setTimeout(done, WARM_MS); })
    ]).finally(() => clearTimeout(cap));
    try {
      await l.brains.start();
    } catch (e) {
      if (!gone()) this.end(l, 'failed', `Voice mode could not start: ${ownWords(l.brains.error ?? message(e))}`);
      return FAILED;
    }
    const m = await mic;
    if (gone()) return FAILED;
    if (!m.ok) {
      this.end(l, 'failed', `Voice mode could not open the microphone: ${m.error}`);
      return FAILED;
    }
    await warming;
    if (gone()) return FAILED;
    l.ready = true;
    if (s.voiceSounds) this.cue(l, 'start');
    this.registerShortcut(l);
    // At the start: the view says how to interrupt the voice when it can't be talked over on this microphone.
    if (l.halfDuplex) this.tellHalfDuplex(l);
    if (this.v.phase === 'starting') this.v.phase = 'listening';
    l.offs.push(l.bridge.onEvents((events) => this.events(l, events)));
    l.offs.push(l.bridge.onEnded(() => this.sessionEnded(l)));
    l.timers.add(setInterval(() => this.tick(l), TICK_MS));
    this.activity(l);
    this.emit();
    this.greet(l);
    return { ok: true };
  }

  /**
   * The first start on a session asks the person what it can do for them, once the start cue played; a later start on
   * it says nothing, so they can speak at once. Nor is the person greeted while Claude works or a request waits: the
   * session has its own news to tell, and a greeting over it would be noise.
   */
  private greet(l: Live): void {
    if (this.greeted.has(l.terminalId)) return;
    this.greeted.add(l.terminalId);
    if (this.greeted.size > GREETED_MAX) this.greeted.delete(this.greeted.values().next().value!);
    const epoch = l.epoch;
    void this.liveState(l).then((s) => {
      if (l.stopping || epoch !== l.epoch || s.kind !== 'idle' || s.queued) return;
      if (l.userTurns > 0 || l.mouth.speaking() || this.v.phase !== 'listening') return;
      this.say(l, phrase(l.lang, 'greeting'), epoch, { aside: true });
    });
  }

  /**
   * What the views say when a start takes the voice from `l`: where it went when it changes hands (this Mac, a phone),
   * otherwise the session it moved to.
   */
  private moved(l: Live, title: string, phone: PhoneEars | null): string {
    if (phone && phone.device.key !== l.device?.key) return `Voice moved to “${phone.device.name}”.`;
    if (!phone && l.device) return 'Voice moved to this Mac.';
    return `Voice mode moved from “${l.title}” to “${title}”.`;
  }

  /**
   * The conversation lets go of its phone without a word to it: what it would send from now on (the stop cue, a stop)
   * would reach whatever the phone starts next on the same channel.
   */
  private dropEar(l: Live): void {
    l.offEar?.();
    l.offEar = null;
    l.ear = null;
    l.relay?.attach(null);
  }

  /** Listens for the end of the phone channel `io`, the one the conversation holds now. */
  private followEar(l: Live, io: PhoneEars['io']): void {
    l.offEar?.();
    l.ear = io;
    l.relay?.attach(io);
    l.offEar = io.onLost(() => { if (l.ear === io) this.phoneLost(l); });
  }

  /**
   * The phone's channel ended (or a reply it owed never ended): the voice pauses, silent, and waits for the phone to come
   * back on a new channel; it ends if it doesn't within `AWAY_MS`. Lost before the conversation was ready, the start ends.
   */
  private phoneLost(l: Live): void {
    if (l.stopping) return;
    const name = l.device?.name ?? '';
    if (!l.ready) { this.end(l, 'failed', `Voice mode could not start: lost the connection to “${name}”.`); return; }
    this.leaveEar(l);
    this.goAway(l);
  }

  /**
   * The conversation lets go of the phone channel it holds: what the voice was saying or about to say is dropped (what
   * the person must hear is said again once they are back), the words in progress too, and a hold is over.
   */
  private leaveEar(l: Live): void {
    const ear = l.ear;
    if (!ear) return;
    l.attaching.abort();
    l.attaching = new AbortController();
    l.offEar?.();
    l.offEar = null;
    l.ear = null;
    // The phone may still be there (a new channel came first): its microphone closes.
    if (ear.running()) ear.stop();
    l.relay?.attach(null);
    l.away = true;
    l.holding = false;
    l.unmuteCue = false;
    l.unmutesAsked = 0;
    this.cut(l);
    for (const h of l.held.splice(0)) this.lost(l, h.events, false);
    this.dropWords(l);
    this.v.paused = true;
    this.settle(l);
    this.emit();
  }

  /** Away: the conversation ends unless a channel listens again within `AWAY_MS`. */
  private goAway(l: Live): void {
    if (l.awayTimer || l.stopping) return;
    const name = l.device?.name ?? '';
    l.awayTimer = setTimeout(() => { l.awayTimer = null; this.end(l, 'lost', `Voice mode ended: lost the connection to “${name}”.`); }, AWAY_MS);
    l.timers.add(l.awayTimer);
  }

  /**
   * The phone holding the conversation brings a new channel: the conversation takes it, opens its microphone, and goes
   * on as it was (the same brain, muted or not) with the unmute cue. Nothing else is said. A channel that fails to open
   * leaves the voice away, waiting until its time is up.
   */
  private async rejoin(l: Live, phone: PhoneEars): Promise<VoiceStartResult> {
    if (l.ear === phone.io) return { ok: true };
    const seq = ++l.attach;
    this.leaveEar(l);
    this.followEar(l, phone.io);
    l.device = { ...phone.device };
    this.v.device = { name: phone.device.name };
    this.emit();
    const signal = AbortSignal.any([l.opening.signal, l.attaching.signal]);
    try {
      await l.io.start({ locale: voiceLocale(l.lang), voiceProcessing: true, words: l.words, signal });
    } catch (e) {
      if (l.stopping || seq !== l.attach) return FAILED;
      this.d.log(`voice: the phone's microphone did not open again: ${message(e)}`);
      this.leaveEar(l);
      this.goAway(l);
      return FAILED;
    }
    if (l.stopping || seq !== l.attach) return FAILED;
    l.away = false;
    if (l.awayTimer) { clearTimeout(l.awayTimer); l.timers.delete(l.awayTimer); l.awayTimer = null; }
    delete this.v.paused;
    if (l.muted) l.io.mute(true);
    else if (this.d.settings().voiceSounds) this.cue(l, 'unmute');
    this.settle(l);
    this.emit();
    return { ok: true };
  }

  /** Ends the conversation; a start on its way answers at once, and gives up at its next step. */
  stop(why: VoiceStopReason, note?: string): void {
    if (this.starts.size > 0) {
      this.gen++;
      for (const p of [...this.starts]) p.cancel();
    }
    if (this.l) this.end(this.l, why, note);
  }

  /**
   * The phone `device` ended the voice itself (its End, or a Talk on another session): its microphone and speaker are
   * closed already, so nothing more goes to it. Its start on its way gives up; another device's voice stays.
   */
  endedBy(device: string): void {
    for (const p of [...this.starts]) if (p.device === device) p.cancel();
    const l = this.l;
    if (!l || l.stopping || l.device?.key !== device) return;
    this.dropEar(l);
    this.end(l, 'user');
  }

  /** A notice shown once (a toast), with or without a conversation on. */
  private notice(text: string): void {
    this.v.error = text;
    this.emit();
  }

  /**
   * The app quits: the conversation ends at once, and the quit waits for the sentences still in ElevenLabs' history to
   * be deleted, a finished conversation's too; null when none is waiting.
   */
  quit(): Promise<void> | null {
    this.stop('quit');
    return this.d.tts.hasPendingDeletes() ? this.d.tts.flushDeletes() : null;
  }

  private end(l: Live, why: VoiceStopReason, note?: string): void {
    if (l.stopping) return;
    l.stopping = true;
    if (this.l === l) this.l = null;
    l.opening.abort();
    for (const t of l.timers) { clearTimeout(t as ReturnType<typeof setTimeout>); clearInterval(t as ReturnType<typeof setInterval>); }
    l.timers.clear();
    for (const t of [l.idle, l.stay, l.hearing, l.noise]) if (t) clearTimeout(t);
    for (const off of l.offs) off();
    l.offEar?.();
    l.attaching.abort();
    l.bridge.dispose();
    l.brains.close();
    l.mouth.hush();
    l.mouth.dispose();
    if (l.shortcut) this.d.shortcut.unregister(l.shortcut);
    // Text already typed in the prompt stays; what the voice still had waiting to be typed is dropped.
    this.d.outbox.clear('voice');
    // Only a conversation on this Mac's microphone holds it while it closes.
    const here = !l.device;
    if (here) this.closing++;
    let closed = false;
    const closeCapture = () => {
      if (closed) return;
      closed = true;
      l.io.stop();
      l.relay?.attach(null);
      l.release?.();
      l.release = null;
      if (here) this.closing--;
      this.letHelperGo();
    };
    // The stop cue is heard to its end before the microphone closes (a short cap keeps a stuck speaker from holding it).
    // None for a conversation that never got to listening, nor on a helper that is down: playing it would start one.
    if (this.d.settings().voiceSounds && why !== 'sleep' && why !== 'quit' && l.ready && l.io.running()) {
      this.cue(l, 'stop');
      this.ending = new Promise<void>((resolve) => {
        const finish = () => { off(); clearTimeout(cap); closeCapture(); resolve(); };
        const off = l.io.on((e) => { if (e.t === 'played' && e.id === 'cue-stop') finish(); });
        const cap = setTimeout(finish, STOP_CUE_MS);
      });
    } else {
      closeCapture();
      this.ending = Promise.resolve();
    }
    void this.d.tts.flushDeletes().catch(() => {});
    const text = why === 'failed' || why === 'replaced' || why === 'silence' || why === 'lost' ? note ?? 'Voice mode stopped.' : null;
    this.v = { ...OFF, ...(text ? { error: text } : {}) };
    this.emit();
  }

  /**
   * Voice let the speech helper go: it quits unless something still uses it (a start on its way, dictation with Apple's
   * engine, a lease or a request of its own).
   */
  private letHelperGo(): void {
    if (this.live() || this.d.speech.keepHelper?.()) return;
    this.d.speech.helper?.quitIfUnused();
  }

  /** Settings that matter while a conversation is on: how much it narrates and which key mutes it. */
  settingsChanged(): void {
    const l = this.l;
    if (!l || l.stopping) return;
    const s = this.d.settings();
    l.throttle.setTalk(s.voiceTalk);
    // Until it is ready, the shortcut waits: the start registers the one set by then.
    if (l.ready && SHORTCUTS[s.voiceMuteShortcut] !== l.accel) {
      this.registerShortcut(l);
      this.emit();
    }
  }

  /** A mute drops the words the person was in the middle of: only the release of hold-to-talk sends them. */
  mute(muted: boolean): void {
    const l = this.l;
    if (!l || l.stopping || l.muted === muted) return;
    this.interruptHalfDuplex(l);
    l.muted = muted;
    l.holding = false;
    l.io.mute(muted);
    if (!muted) l.unmutesAsked++;
    const sounds = this.d.settings().voiceSounds;
    l.unmuteCue = !muted && sounds;
    if (muted && sounds) this.cue(l, 'mute');
    this.v.muted = muted;
    if (muted) this.dropWords(l);
    this.emit();
  }

  /** While muted, holding opens the microphone for as long as it is held; the release ends and sends the sentence. */
  hold(on: boolean): void {
    const l = this.l;
    if (!l || l.stopping || !l.muted || l.holding === on) return;
    if (on) this.interruptHalfDuplex(l);
    l.holding = on;
    if (on) {
      l.unmutesAsked++;
      l.io.mute(false);
    } else l.io.mute(true, { send: true });
  }

  /**
   * On a microphone without echo cancellation the person can't be heard over the voice: a mute, the stem or a held Space
   * while it speaks is how they interrupt it.
   */
  private interruptHalfDuplex(l: Live): void {
    if (!l.halfDuplex || !l.mouth.speaking()) return;
    if (this.cut(l)) this.emit();
    this.settle(l);
  }

  /**
   * Whether the microphone's echo canceller runs, as the helper says when it opens the microphone and again when a new
   * engine brings it or loses it (a device plugged in or out). Without it the conversation goes on in half duplex.
   * Before the conversation is ready this only records it (its start tells it); after, the view follows at once.
   */
  private echoCanceller(l: Live, on: boolean): void {
    l.halfDuplex = !on;
    if (!l.ready) return;
    if (l.halfDuplex) this.tellHalfDuplex(l);
    else delete this.v.halfDuplex;
    this.emit();
  }

  /**
   * Half duplex: the view says how to interrupt the voice, as information beside the controls (not as an error), for
   * as long as it lasts. It is never said aloud: the conversation starts with the person, not with the microphone.
   */
  private tellHalfDuplex(_l: Live): void {
    this.v.halfDuplex = true;
  }

  /** The words the person was in the middle of are gone (a mute): their caption clears and they date no sentence. */
  private dropWords(l: Live): void {
    l.speechAt = null;
    l.speechStarted = false;
    l.soundAt = null;
    l.cutVoice = false;
    if (l.hearing) { clearTimeout(l.hearing); l.hearing = null; }
    this.quietNoise(l);
    if (this.v.phase !== 'hearing') return;
    this.v.you = '';
    this.v.phase = 'listening';
    this.settle(l);
  }

  /**
   * A click on the open dialog's option: the same as saying it, for the dialog the click was made on (`key`, as the
   * view showed it). A click that reached main after the view moved to another dialog types nothing.
   */
  choose(n: number, key: DialogKey): void {
    const l = this.l;
    // Nothing is answered until the conversation is ready (its brain up, the microphone open).
    if (!l || l.stopping || !l.ready || !this.v.dialog?.options.some((o) => o.n === n)) return;
    this.activity(l);
    if (!l.shown || l.shown.ask !== key.ask || l.shown.page !== key.page) { this.say(l, phrase(l.lang, 'needsScreen'), l.epoch); return; }
    // Another agent may be waiting too: the dialog drawn may not be the request the hooks name.
    if (l.many) { this.say(l, phrase(l.lang, 'severalOpen'), l.epoch); return; }
    void this.perform(l, { do: 'choose', n }, l.epoch, { shown: key });
  }

  /** Stops what the voice is saying. */
  hush(): void {
    const l = this.l;
    if (!l || l.stopping) return;
    if (this.cut(l)) this.emit();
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
    if (e.t === 'mic') { if (e.voiceProcessing !== undefined) this.echoCanceller(l, e.voiceProcessing); return; }
    // Until everything is ready nothing the person says is taken up (the cue and the levels are not theirs).
    if (this.v.phase === 'starting' && e.t !== 'error' && e.t !== 'muted') return;
    switch (e.t) {
      case 'speechStart':
        l.speechStarted = true;
        l.speechAt ??= this.now();
        l.soundAt = this.now();
        this.armNoise(l);
        break;
      case 'volatile': this.volatile(l, e.text); break;
      case 'utterance': this.utterance(l, e.text, e.finalizeMs); break;
      case 'level': this.level(l, { you: levelOf(e.db) }); break;
      case 'playbackLevel': this.level(l, { voice: levelOf(e.db) }); break;
      case 'played': l.voiceEndAt = this.now(); this.settle(l); break;
      case 'muted':
        if (e.by === 'app' && !e.muted) {
          l.unmutesAsked = Math.max(0, l.unmutesAsked - 1);
          if (l.unmutesAsked === 0 && l.unmuteCue) {
            l.unmuteCue = false;
            this.cue(l, 'unmute');
          }
        }
        // The system's own mute (an AirPods stem) is a mute like the app's: the helper already dropped the words.
        if (e.by === 'system' && e.muted !== l.muted) {
          this.interruptHalfDuplex(l);
          l.muted = e.muted;
          l.holding = false;
          this.v.muted = e.muted;
          if (e.muted) this.dropWords(l);
          this.emit();
        }
        break;
      case 'error':
        // A language's error answers a prepare or an install, not the microphone.
        if (e.locale !== undefined) break;
        // Lost before the conversation began: it never opened.
        if (e.code === 'mic-lost') this.end(l, 'failed', l.ready ? `Voice mode stopped: the microphone${this.on(l)} went away.` : `Voice mode could not open the microphone${this.on(l)}.`);
        else if (e.code === 'mic-denied') this.end(l, 'failed', `Voice mode stopped: Atelier can no longer use the microphone${this.on(l)}.`);
        else if (e.code === 'internal') this.end(l, 'failed', l.device ? `Voice mode stopped: speech stopped on “${l.device.name}”.` : 'Voice mode stopped: the speech helper stopped.');
        break;
      default: break;
    }
  }

  /** Where the microphone is, for a notice: nothing for this Mac's, the phone's name for a phone's. */
  private on(l: Live): string { return l.device ? ` on “${l.device.name}”` : ''; }

  private level(l: Live, part: Partial<Pick<Live, 'you' | 'voice'>>): void {
    Object.assign(l, part);
    const at = this.now();
    if (at - l.levelAt < LEVEL_MS) return;
    l.levelAt = at;
    this.d.onLevel({ you: l.you, voice: l.voice });
  }

  /** Words in progress. While the voice speaks, words (not just a noise) from the person cut it. */
  private volatile(l: Live, text: string): void {
    if (l.muted && !l.holding || !this.theirs(l, text, this.now(), true)) return;
    l.speechAt ??= this.now();
    this.quietNoise(l);
    if (l.speechStarted && l.mouth.speaking()) { this.cut(l); l.cutVoice = true; }
    this.v.you = text;
    this.v.phase = 'hearing';
    this.armHearing(l);
    this.activity(l);
    this.emit();
  }

  /**
   * The person finished a sentence: it becomes a turn, and the voice stops for it. The sentence ended when they stopped
   * speaking: the recognizer took `finalizeMs` to settle it after that, and the clock starts from then.
   */
  private utterance(l: Live, raw: string, finalizeMs = 0): void {
    const text = raw.trim();
    const t0 = this.now() - finalizeMs;
    // A request the person heard only after they began this sentence is not one this sentence answers.
    const began = l.speechAt ?? t0;
    l.speechAt = null;
    l.speechStarted = false;
    if (l.hearing) { clearTimeout(l.hearing); l.hearing = null; }
    this.quietNoise(l);
    const theirs = this.theirs(l, text, t0);
    // Heard over the voice: a stop in it was for the voice, which this sentence silenced.
    const overVoice = l.cutVoice || this.overTheVoice(l, t0);
    l.soundAt = null;
    l.cutVoice = false;
    if (!theirs) {
      // Words heard as the person's came to nothing (the voice's echo, punctuation): their caption goes, the voice
      // listens again, and what waited for the person's sentence is said.
      if (this.v.phase === 'hearing') { this.v.you = ''; this.v.phase = 'listening'; this.emit(); }
      this.settle(l);
      this.flushHeld(l);
      return;
    }
    this.activity(l);
    this.cut(l);
    const epoch = l.epoch;
    l.clock = { t0, epoch };
    l.recent.push(text);
    if (l.recent.length > 6) l.recent.shift();
    this.v.you = text;
    this.v.claude = '';
    delete this.v.saying;
    delete this.v.fellBack;
    this.v.firstRun = false;
    this.v.phase = 'thinking';
    this.emit();
    l.userTurns++;
    l.chain = l.chain.then(() => this.userTurn(l, text, t0, epoch, began, overVoice)).catch((e) => this.d.log(`voice: a turn failed: ${message(e)}`)).finally(() => {
      l.userTurns--;
      if (!l.stopping) { this.flushHeld(l); this.settle(l); l.brains.maybeRotate(); }
    });
  }

  /**
   * Whether what was heard, at `at`, can be the person's: words, not punctuation alone, and, heard over the voice, not
   * only words it said lately (its echo, which the recognizer gives as words). Over the voice, the last word of words in
   * progress (`inProgress`) does not count yet: the recognizer's guess at a word it still hears can be any word, and a
   * wrong guess at the echo would cut the voice. One word alone cuts it once its sentence ends.
   */
  private theirs(l: Live, text: string, at: number, inProgress = false): boolean {
    const words = wordsOf(text);
    if (words.length === 0) return false;
    if (!this.overTheVoice(l, at)) return true;
    const settled = inProgress ? words.slice(0, -1) : words;
    return settled.length > 0 && !onlyTheVoice(settled, l.said.map((s) => s.text));
  }

  /**
   * Whether what is heard at `at` can be the voice: it speaks, or the sound heard began before it stopped or just
   * after (when it began is unknown: words heard just after it stopped).
   */
  private overTheVoice(l: Live, at: number): boolean {
    if (l.mouth.speaking()) return true;
    return l.soundAt !== null ? l.soundAt - l.voiceEndAt <= ECHO_ONSET_MS : at - l.voiceEndAt <= ECHO_TAIL_MS;
  }

  /** A sound with no words after it (a cough, a door) dates no sentence once the person has been quiet a while. */
  private armNoise(l: Live): void {
    if (l.noise) clearTimeout(l.noise);
    l.noise = setTimeout(() => {
      l.noise = null;
      if (l.stopping || this.v.phase === 'hearing') return;
      l.speechAt = null;
      l.speechStarted = false;
    }, NOISE_MS);
  }

  /** Words came (or a sentence ended): the sound was speech, not a noise. */
  private quietNoise(l: Live): void {
    if (l.noise) { clearTimeout(l.noise); l.noise = null; }
  }

  private armHearing(l: Live): void {
    if (l.hearing) clearTimeout(l.hearing);
    l.hearing = setTimeout(() => {
      l.hearing = null;
      if (l.stopping || this.v.phase !== 'hearing') return;
      // Words with no sentence after them: the person went quiet, and what was held can be said.
      l.speechStarted = false;
      l.speechAt = null;
      l.cutVoice = false;
      this.v.phase = 'listening';
      this.settle(l);
      this.flushHeld(l);
    }, HEARING_MS);
  }

  /**
   * The speech is cut: queued clauses go, requests in flight stop, a narration in flight is dropped. True when the
   * caption lost what was not said (the caller shows it, unless it shows a new view anyway).
   */
  private cut(l: Live): boolean {
    l.epoch++;
    l.mouth.hush();
    const trimmed = this.keepHeard();
    l.brains.brain?.interruptEvent();
    return trimmed;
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

  private async userTurn(l: Live, heard: string, t0: number, epoch: number, began: number, overVoice: boolean): Promise<void> {
    await l.brains.ready.catch(() => undefined);
    // The state as the service last read it: a turn never waits on a new read of the screen.
    const before = l.state;
    // A turn whose speech was cut still runs: the person's next words stop the voice, never what they asked for (an
    // earlier turn's action has run before a later sentence is classified, so a stop only follows it).
    if (l.stopping) return;
    const afterSays: Said[] = [];
    const splitter = new ClauseSplitter();
    let streamed = 0;
    let acted: Promise<PhraseKey | null> = Promise.resolve(null);
    let tell = false;
    // A message that went with no line of the brain's is acknowledged from the phrase table: a question with "Let me
    // check", anything else with "Okay".
    let sentAck: PhraseKey = 'ok';
    let spoken = '';
    const say = (text: string, about?: string) => { spoken = spoken ? `${spoken} ${text}` : text; this.say(l, text, epoch, { about }); };
    let res;
    const brain = l.brains.brain;
    try {
      res = await brain.turn('user', userTurn({ heard, state: describe(before), outcomes: [] }), {
        onHeader: (h) => {
          this.d.log(`voice: ${this.now() - t0} ms from the end of the sentence to the brain's header`);
          tell = 'intent' in h && h.intent === 'tell';
          // A header that can't be read is the action's to report, below: the acknowledgement stays "Okay".
          try { if (tell) sentAck = asksSomething(heard, 'message' in h ? h.message : undefined) ? 'checking' : 'ok'; } catch { /* reported below */ }
          acted = this.act(l, h, heard, epoch, afterSays, before, began, overVoice).catch((e) => {
            this.d.log(`voice: acting on what was heard failed: ${message(e)}`);
            this.say(l, phrase(l.lang, 'didntGoThrough'), epoch);
            return null;
          });
        },
        onSpeech: (delta) => {
          // The line about a message waits for it to go: it says what is being done only once it is.
          if (epoch !== l.epoch || tell) return;
          streamed += delta.length;
          for (const c of splitter.push(delta)) say(c);
        }
      });
    } catch (e) {
      l.brains.turnFailed(brain, message(e));
      this.d.log(`voice: the brain failed a turn: ${message(e)}`);
      // A message that went before the brain failed is acknowledged from the phrase table: "try again" would have the
      // person send it twice.
      const sent = await acted;
      this.say(l, phrase(l.lang, sent === 'ok' ? sentAck : sent ?? 'brainFailed'), epoch);
      return;
    }
    const went = await acted;
    if ('intent' in res.header && res.header.intent === 'tell') {
      // The brain's line about a message is said once it went as the brain wrote it, or waits its turn (otherwise the
      // action said what came of it); with no line, the phrase table acknowledges it.
      if (went && epoch === l.epoch) {
        const line = [...splitter.push(res.speech.slice(streamed)), ...splitter.flush()];
        if (line.length === 0) this.d.log('voice: the brain\'s line was not said: it wrote none');
        for (const c of line.length > 0 ? line : [phrase(l.lang, went === 'ok' ? sentAck : went)]) say(c);
      }
    } else if (speaksIntent(res.header) && epoch === l.epoch) {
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
   * (`began`): otherwise the voice reads the open request out instead, and the next answer is to it. With more than one
   * agent that may be waiting, nothing is chosen. The actions run even when the speech was cut (`epoch`): only what is
   * said goes.
   */
  /**
   * Routes and performs what the brain's header says. Returns the outcome of a message that went as the brain wrote it
   * (`ok`) or waits its turn (`queued`, `willGetToIt`): the brain's line about it is said in place of that phrase. A stop
   * heard over the voice (`overVoice`) with nothing else to stop says nothing: the voice falling silent answered it.
   */
  private async act(l: Live, h: Header, heard: string, epoch: number, afterSays: Said[], before: LiveState, began: number, overVoice: boolean): Promise<PhraseKey | null> {
    if (!('intent' in h)) return null;
    const state = await this.liveState(l);
    if (l.stopping) return null;
    let went: PhraseKey | null = null;
    const open = state.kind === 'dialog' ? state.shown?.ask ?? undefined : undefined;
    const voiceStop = overVoice && h.intent === 'stop';
    for (const a of route(h, state, heard, l.lang, l.recent.slice(0, -1), l.words)) {
      if (l.stopping) return went;
      if (a.do === 'say') {
        if (voiceStop && a.phrase === 'nothingToStop') continue;
        const text = phrase(l.lang, a.phrase, a.args);
        // A phrase that reads out the open request tells the person of it.
        const about = a.phrase === 'answerFirst' || a.phrase === 'stillOpen' ? open : undefined;
        if (a.after) afterSays.push({ text, about }); else this.say(l, text, epoch, { about });
      } else if (a.do === 'choose') {
        if (state.kind === 'dialog' && state.manyWaits) { this.say(l, phrase(l.lang, 'severalOpen'), epoch); return went; }
        const key = this.heardDialog(l, before, state, began);
        if (!key) { this.sayRequest(l, state, epoch); return went; }
        await this.perform(l, a, epoch, { shown: key });
      } else {
        const question = asksSomething(heard, 'message' in h ? h.message : undefined);
        went = (await this.perform(l, a, epoch, { ownLine: this.ownLine(h, a), question, voiceStop })) ?? went;
      }
    }
    return went;
  }

  /** The key of the dialog on screen when it is the one the turn began from and its request was heard before `began`. */
  private heardDialog(l: Live, before: LiveState, now: LiveState, began: number): DialogKey | null {
    if (before.kind !== 'dialog' || now.kind !== 'dialog' || !before.shown || !now.shown) return null;
    const { ask, page } = now.shown;
    if (ask === null || before.shown.ask !== ask || before.shown.page !== page) return null;
    const heard = l.announced.get(ask);
    return heard !== undefined && heard < began ? now.shown : null;
  }

  /**
   * Reads out the open request in place of a choice the person couldn't have meant for it, in its spoken form (never the
   * screen's words as they are: they go to the text-to-speech service). A dialog no wait of the hooks stands behind
   * can't be answered from here: it is sent to the screen, not read out again and again.
   */
  private sayRequest(l: Live, state: LiveState, epoch: number): void {
    if (state.kind !== 'dialog') return;
    const { dialog, shown } = state;
    if (!shown?.ask) { this.say(l, phrase(l.lang, 'needsScreen'), epoch); return; }
    const question = spokenRequest(dialog);
    const text = question
      ? phrase(l.lang, 'stillOpen', { question })
      : phrase(l.lang, 'whichOption', { options: spokenOptions(dialog) });
    this.say(l, text, epoch, { about: shown.ask });
    l.throttle.add([{ at: this.now(), urgent: true, kind: 'outcome', line: `Nothing was chosen: the person was asked again, ${text}` }]);
  }

  /**
   * Whether the brain's line can be said for this action: a message that goes as the brain wrote it. One the guard sent
   * as heard is logged: the brain's line is about its own version.
   */
  private ownLine(h: Header, a: Exclude<Action, { do: 'say' }>): boolean {
    if (a.do !== 'send' || !('intent' in h) || h.intent !== 'tell') return false;
    if (a.text === h.message) return true;
    this.d.log('voice: the brain\'s line was not said: the words heard went to the chat, not its version');
    return false;
  }

  /**
   * Does an action; its outcome is said from the phrase table and told to the brain as an event. A message that went to
   * the chat as the brain wrote it (`ownLine`), or waits there for its turn, is not announced with a stock phrase: its
   * outcome is returned, and the brain's own line about it is said instead (the brain knew the session was working). A
   * stop the voice falling silent answered (`voiceStop`) finding nothing to stop says nothing.
   */
  private async perform(l: Live, a: Exclude<Action, { do: 'say' }>, epoch: number, o: { shown?: DialogKey; ownLine?: boolean; question?: boolean; voiceStop?: boolean } = {}): Promise<PhraseKey | null> {
    const { shown, ownLine = false, question = false, voiceStop = false } = o;
    let r: { phrase: PhraseKey; args?: Record<string, string>; about?: string };
    try { r = await l.bridge.act(a, shown); } catch (e) { this.d.log(`voice: an action failed: ${message(e)}`); r = { phrase: 'didntGoThrough' }; }
    if (l.stopping) return null;
    // A message of the person's that went (or waits its turn) starts Claude on something new.
    if (a.do === 'send' && DONE.has(r.phrase)) l.turnAt = Math.max(l.turnAt, this.now());
    const waits = r.phrase === 'queued' || r.phrase === 'willGetToIt';
    const went = ownLine && a.do === 'send' && (r.phrase === 'ok' || waits);
    const key = r.phrase === 'ok' && a.do === 'send' && question ? 'checking' : r.phrase;
    const text = !went ? phrase(l.lang, key, r.args) : waits ? 'their message waits in the chat until the work in progress is done' : 'their message went to the chat';
    if (!went && !(voiceStop && r.phrase === 'nothingToStop')) this.say(l, text, epoch, { about: r.about });
    const done = DONE.has(r.phrase) ? 'carried out' : 'not carried out';
    l.throttle.add([{ at: this.now(), urgent: true, kind: 'outcome', line: `The person's request was ${done}: ${text}` }]);
    return went ? r.phrase : null;
  }

  /**
   * Says a clause. One that reads out a wait's request (`about`) marks it heard once all of it has played: a clause the
   * person talks over, or one hushed, told them nothing. The first clause said for the person's sentence logs how long
   * it took, unless it is an aside (narration, a notice).
   *
   * The caption is what the voice is saying now: a clause said after a silence (nothing queued or playing, no answer to
   * the person on its way) starts it again, with the link a fallback's notice carried gone; one said while the voice
   * still talks, or as the rest of an answer, adds to it. Each clause is in the caption as soon as it is queued, and
   * `saying` marks it once its audio starts: the page shows the whole reply and where the voice is in it.
   */
  private say(l: Live, text: string, epoch: number, o: { urgent?: boolean; at?: number; about?: string; aside?: boolean } = {}): void {
    // Nothing is said while the phone is away: a word sent to no one would also count as heard.
    if (l.stopping || l.away || epoch !== l.epoch || !text.trim()) return;
    const fresh = !l.mouth.speaking() && l.userTurns === 0;
    if (fresh) delete this.v.fellBack;
    const clause = text.trim();
    const adds = !!this.v.claude && !fresh;
    const from = adds ? this.v.claude.length + 1 : 0;
    this.v.claude = adds ? `${this.v.claude} ${clause}` : clause;
    const to = this.v.claude.length;
    if (!this.v.fellBack) {
      // Nothing of the new clause has been said yet: until it plays, what was heard ends where it starts.
      const heard = !adds ? 0 : this.v.saying ? this.v.saying.to : from - 1;
      if (!this.v.saying || !adds) this.v.saying = { from: heard, to: heard };
    }
    if (this.v.phase !== 'hearing') this.v.phase = 'speaking';
    const about = o.about;
    const clock = !o.aside && l.clock?.epoch === epoch ? l.clock : null;
    if (clock) l.clock = null;
    // A clause's callbacks come only while its caption stands: a new caption starts once the voice is silent, and a cut
    // (or the Mac's voice taking over) drops the mark first.
    l.mouth.speak(clause, {
      urgent: o.urgent, at: o.at,
      onPlaying: () => {
        const at = this.now();
        l.said = [...l.said.filter((s) => at - s.at <= SAID_MS), { text: forTheEar(clause), at }];
        if (clock) this.d.log(`voice: ${this.now() - clock.t0} ms from the end of the sentence to the first clause`);
        if (!this.v.saying) return;
        this.v.saying = { from, to };
        this.emit();
      },
      onPlayed: () => {
        if (about) this.announce(l, about);
        // The last clause of the caption heard: it reads whole.
        if (!this.v.saying || to !== this.v.claude.length) return;
        delete this.v.saying;
        this.emit();
      }
    });
    this.emit();
  }

  /**
   * The voice was cut: the caption keeps what was heard, up to the end of the clause it was cut in. What it had still
   * to say was never said.
   */
  private keepHeard(): boolean {
    const s = this.v.saying;
    if (!s) return false;
    this.v.claude = this.v.claude.slice(0, s.to).trimEnd();
    delete this.v.saying;
    return true;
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
      if (e.kind === 'turn-start') l.turnAt = Math.max(l.turnAt, e.at);
      // An outcome with its own phrase is said from the table, never in the event's words.
      if (e.phrase) this.narrate(l, { text: phrase(l.lang, e.phrase), at: e.at, urgent: true, events: [e] });
    }
    l.throttle.add(events.filter((e) => !e.phrase));
    void this.refreshState(l);
  }

  /**
   * Sends the batch to the brain as an event turn: it can only say something, never act. `again`: what must be heard,
   * said once more after the brain lost it.
   */
  private async eventTurn(l: Live, batch: BridgeEvent[], again = false): Promise<void> {
    l.eventInFlight = true;
    const epoch = l.epoch;
    try {
      await l.brains.ready.catch(() => undefined);
      if (l.stopping) return;
      if (again) {
        batch = await this.stillOpen(l, batch);
        if (l.stopping || batch.length === 0) return;
      }
      const state = l.state;
      const brain = l.brains.brain;
      let res;
      try {
        res = await brain.turn('event', eventTurn({ lines: batch.map((e) => e.line), state: describe(state) }), { onHeader: () => {}, onSpeech: () => {} });
      } catch (e) {
        if (l.stopping) return;
        l.brains.turnFailed(brain, message(e));
        this.d.log(`voice: an event turn failed: ${message(e)}`);
        this.lost(l, batch, again);
        return;
      }
      if (l.stopping) return;
      l.brains.turnDone();
      // A narration the person cut short is dropped; what they must hear is said again once they are answered.
      if (epoch !== l.epoch) { this.lost(l, batch, again); return; }
      const said = 'speak' in res.header && res.header.speak ? res.speech.trim() : '';
      const permission = batch.find((e) => e.kind === 'permission');
      let text = batch.every((e) => e.kind === 'outcome') ? '' : said;
      // A permission opens with the fixed lead built from the hook state, so what is approved names the real tool.
      if (permission) text = [permission.lead, said].filter(Boolean).join(' ');
      const about = permission?.ask ?? batch.find((e) => e.kind === 'question')?.ask;
      if (text) this.narrate(l, { text, at: Math.min(...batch.map((e) => e.at)), urgent: batch.some((e) => e.urgent), events: batch, about });
    } finally {
      l.eventInFlight = false;
      l.brains.maybeRotate();
    }
  }

  /**
   * What the person must hear (a question, a permission, a turn's end, an error) that the brain did not get to say: it
   * goes to the brain again at the next quiet moment; lost again, it is said in fixed words.
   */
  private lost(l: Live, batch: BridgeEvent[], again: boolean): void {
    const must = batch.filter((e) => MUST_HEAR.has(e.kind));
    if (must.length === 0 || l.stopping) return;
    if (!again) { l.again.push(...must); return; }
    for (const e of must) {
      // A permission's fixed words open with its lead: hearing them is hearing the request.
      const about = e.kind === 'permission' ? e.ask : undefined;
      l.held.push({ text: this.fixedWords(l, e), at: e.at, urgent: true, events: [e], ...(about ? { about } : {}) });
    }
    this.flushHeld(l);
  }

  private fixedWords(l: Live, e: BridgeEvent): string {
    switch (e.kind) {
      case 'permission': return [e.lead, phrase(l.lang, 'mayProceed')].filter(Boolean).join(' ');
      case 'question': return phrase(l.lang, 'askingYou');
      case 'turn-end': return phrase(l.lang, 'finished');
      default: return phrase(l.lang, 'stoppedOnError');
    }
  }

  /**
   * What is still worth saying again: a request only while it is still the one open and the person has not heard it
   * since (read out in answer to them); a turn's end only while no newer turn has started.
   */
  private async stillOpen(l: Live, batch: BridgeEvent[]): Promise<BridgeEvent[]> {
    batch = batch.filter((e) => !(e.ask && l.announced.has(e.ask)) && !(e.kind === 'turn-end' && e.at <= l.turnAt));
    if (!batch.some((e) => e.ask)) return batch;
    const s = await this.liveState(l);
    const open = s.kind === 'dialog' ? s.shown?.ask ?? null : null;
    return batch.filter((e) => !e.ask || e.ask === open);
  }

  /** New narration waits while the person is speaking. */
  private narrate(l: Live, item: Held): void {
    // While the phone is away the brain still learns what happens; what the person must hear waits for them.
    if (l.away) { this.lost(l, item.events, false); return; }
    if (this.v.phase === 'hearing') { l.held.push(item); return; }
    this.speakHeld(l, item);
  }

  private speakHeld(l: Live, item: Held): void {
    const now = this.now();
    if (item.events.every((e) => stale(e, now))) return;
    this.say(l, item.text, l.epoch, { urgent: item.urgent, at: item.at, about: item.about, aside: true });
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
      // What must be heard and was lost goes first, once nothing else is said.
      if (l.again.length > 0 && !l.away && this.v.phase !== 'hearing' && !l.mouth.speaking()) void this.eventTurn(l, l.again.splice(0), true);
      else {
        const batch = l.throttle.take(this.now());
        if (batch) void this.eventTurn(l, batch as BridgeEvent[]);
      }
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
    l.many = s.kind === 'dialog' && s.manyWaits === true;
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
      this.say(l, phrase(l.lang, 'stayOn'), l.epoch, { urgent: true, aside: true });
      // No answer: voice mode ends, saying why, and the notice stays on screen.
      l.stay = setTimeout(() => { l.stay = null; this.sayThenEnd(l, phrase(l.lang, 'quietEnd'), 'silence', QUIET_NOTICE); }, STAY_MS);
    }, IDLE_MS);
  }

  /** The session's end: the voice says so, and voice mode ends once it has been heard. */
  private sessionEnded(l: Live): void {
    this.sayThenEnd(l, phrase(l.lang, 'sessionClosed'), 'closed');
  }

  /**
   * Says `text` (in the conversation's language), then ends voice mode once it has been heard (or a few seconds on, if
   * the speakers never say so), with `notice` shown: the app's own words, in its language.
   */
  private sayThenEnd(l: Live, text: string, why: VoiceStopReason, notice?: string): void {
    if (l.stopping) return;
    this.cut(l);
    this.say(l, text, l.epoch, { urgent: true, aside: true });
    let done = false;
    const finish = () => { if (done) return; done = true; off(); clearTimeout(cap); this.end(l, why, notice); };
    const off = l.io.on((e) => { if (e.t === 'played' && !l.mouth.speaking()) finish(); });
    l.offs.push(off);
    const cap = setTimeout(finish, CLOSE_WAIT_MS);
    l.timers.add(cap);
  }

  /** A cue plays at once on its own lane in the helper, over whatever the voice is saying. */
  private cue(l: Live, kind: CueKind): void {
    l.io.cue(`cue-${kind}`, cue(kind), CUE_RATE);
  }

  /**
   * Registers the mute shortcut the settings name. The new key is registered before the old one goes: one that can't be
   * had (another app holds it) leaves the old one working, and says so. The key already held is kept as it is (asking
   * for it again would fail on voice's own registration); turned off, none is held.
   */
  private registerShortcut(l: Live): void {
    const accel = SHORTCUTS[this.d.settings().voiceMuteShortcut];
    l.accel = accel;
    if (accel === l.shortcut) return;
    if (accel === null) {
      if (l.shortcut) this.d.shortcut.unregister(l.shortcut);
      l.shortcut = null;
      return;
    }
    let ok = false;
    try { ok = this.d.shortcut.register(accel, () => this.mute(!l.muted)); } catch { ok = false; }
    if (ok) {
      const old = l.shortcut;
      l.shortcut = accel;
      if (old && old !== accel) this.d.shortcut.unregister(old);
      return;
    }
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
    // Heard first: ahead of the rest of the reply, which the Mac's voice says next.
    l.mouth.speak(phrase(l.lang, 'voiceFallback'), { urgent: true, first: true });
    this.v.claude = phrase(l.lang, 'voiceFallback');
    // The caption links to Settings › Voice, where the key and the voice are. It reads whole: the rest of the reply the
    // Mac's voice says after it is not in it.
    this.v.fellBack = true;
    delete this.v.saying;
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
