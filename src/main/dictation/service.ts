import { join } from 'node:path';
import {
  appleLocaleCandidates, cleanTranscript, MAX_SECONDS, pickDictationEngine, speechText,
  type AppleModelState, type DictationEngineKind, type DictationStatus, type LiveDictationEvent
} from '@shared/dictation';
import type { Settings } from '@shared/settings';
import type { SpeechErrorCode } from '@shared/speech/protocol';
import { testMs } from '../dev-env';
import type { SpeechHelper } from '../speech/helper';
import { WhisperEngine, type EngineState } from './engine';
import { LiveDictation } from './live';
import { ModelStore, type ModelSpec } from './model';
import { polish, type Runner } from './polish';
import { buildVocabulary, vocabularyWords } from './vocabulary';

// Dictation in the main process: state of the four steps (microphone, model, engine, polish), model download and
// transcription. No exceptions toward the renderer: every problem becomes a warning, and the spoken text is never lost.
// Two engines: whisper transcribes a recording once it ends; Apple's recognizer, through the speech helper, gives the
// words live while they are spoken (no polish there: the words are already in the prompt).

export interface DictationContext { sessions: string[]; branch: string | null; files: string[]; identifiers: string[] }
export interface DictationResult { text: string; polished: boolean; warning?: 'no-speech' | 'not-polished' | 'engine-error' }
export type LiveStartResult = { ok: true } | { ok: false; reason: 'not-ready' | 'busy' | 'voice' };

/** How long an idle engine stays loaded, whisper's and the speech helper's alike (null: for good). */
export function keepLoadedMs(s: Settings): number | null {
  return s.dictationKeepLoaded === 'always' ? null : 10 * 60_000;
}

/** What Atelier knows of Apple's speech model for the language in use (an install in progress is kept apart). */
interface AppleModel { locale: string | null; model: Exclude<AppleModelState, 'installing'> }

export interface ServiceDeps {
  home: string;
  settings: () => Settings;
  /** atelier-whisper (or the fake engine in tests); null if missing from the app. */
  binPath: string | null;
  modelSpec?: ModelSpec;
  micStatus: () => DictationStatus['mic'];
  askMic: () => Promise<boolean>;
  claudeBin: () => string | null;
  polishRun?: Runner;
  onStatus: (s: DictationStatus) => void;
  /**
   * Apple's recognizer: the speech helper (null if missing from the app), whether this Mac's system has the recognizer,
   * and the system's language (the first candidate of Automatic).
   */
  speech: { helper: SpeechHelper | null; supported: boolean; systemLocale: () => string };
  /** Voice mode is live: it owns the microphone and the speech helper, so no dictation starts. */
  voiceLive?: () => boolean;
}

export class DictationService {
  private readonly model: ModelStore;
  private engine: WhisperEngine | null = null;
  private engineState: EngineState = 'off';
  private engineError: string | undefined;
  private downloading: { received: number; total: number; abort: AbortController; verifying: boolean } | null = null;
  private downloadError: string | undefined;
  private apple: AppleModel = { locale: null, model: 'unknown' };
  private appleInstall: { locale: string; progress: number } | null = null;
  /** Why the last install failed, for the language it was for (shown while that language is still missing). */
  private appleInstallError: { locale: string; text: string } | null = null;
  /** Counts looks at Apple's models: one still running when a newer one starts leaves the state to the newer. */
  private appleLooks = 0;
  /** Languages macOS lists as installed that the recognizer refused to load: offered for install until one succeeds. */
  private readonly refused = new Set<string>();
  private autoInstallTried = false;
  private readonly live: LiveDictation | null;

  constructor(private readonly d: ServiceDeps) {
    this.model = new ModelStore({ dir: join(d.home, 'models'), spec: d.modelSpec });
    this.live = d.speech.helper ? new LiveDictation(d.speech.helper, testMs('ATELIER_TEST_DICTATION_LIMIT_MS') ?? MAX_SECONDS * 1000) : null;
  }

  status(): DictationStatus {
    const state = this.downloading ? (this.downloading.verifying ? 'verifying' : 'downloading') : this.model.state();
    const model: DictationStatus['model'] = { state };
    if (this.downloading) { model.received = this.downloading.received; model.total = this.downloading.total; }
    if (this.downloadError && !this.downloading) model.error = this.downloadError;
    const s: DictationStatus = { mic: this.d.micStatus(), model, engine: this.engineState, polish: this.d.claudeBin() ? 'available' : 'unavailable', engineKind: this.engineKind(), apple: this.appleStatus() };
    if (this.engineError && this.engineState === 'error') s.engineError = this.engineError;
    return s;
  }

  private installErrorFor(locale: string): boolean { return this.appleInstallError?.locale === locale; }

  private appleAvailable(): boolean { return this.d.speech.supported && this.d.speech.helper !== null; }

  private appleStatus(): DictationStatus['apple'] {
    const available = this.appleAvailable();
    if (this.appleInstall) return { available, locale: this.appleInstall.locale, model: 'installing', progress: this.appleInstall.progress };
    const failed = this.appleInstallError;
    const error = failed && failed.locale === this.apple.locale && this.apple.model === 'missing' ? { error: failed.text } : {};
    return { available, ...this.apple, ...error };
  }

  /** The engine a dictation uses now (whisper while Apple's model installs, under Automatic). */
  private engineKind(): DictationEngineKind {
    return pickDictationEngine(this.d.settings().dictationEngine, {
      appleAvailable: this.appleAvailable(), appleInstalled: this.apple.model === 'installed', whisperReady: this.model.state() === 'ready'
    });
  }

  private emit(): void { this.d.onStatus(this.status()); }

  async requestMic(): Promise<boolean> {
    const ok = await this.d.askMic();
    this.emit();
    return ok;
  }

  async download(): Promise<void> {
    if (this.downloading) return;
    this.downloadError = undefined;
    const abort = new AbortController();
    this.downloading = { received: 0, total: this.model.size, abort, verifying: false };
    this.emit();
    let last = 0;
    try {
      const r = await this.model.download((received, total) => {
        if (!this.downloading) return;
        this.downloading.received = received;
        this.downloading.total = total;
        if (received === total) this.downloading.verifying = true;
        // At most one update per ~1%: no flood of events.
        if (received - last > total / 100 || received === total) { last = received; this.emit(); }
      }, abort.signal);
      if (r === 'corrupted') this.downloadError = 'The downloaded model did not match its checksum. Try again.';
    } catch (err) {
      this.downloadError = `Download failed: ${(err as Error).message}`;
    } finally {
      this.downloading = null;
      this.emit();
    }
    this.warmIfReady();
  }

  cancelDownload(): void { this.downloading?.abort.abort(); }

  removeModel(): void {
    this.stopEngine();
    this.model.remove();
    this.emit();
  }

  restartEngine(): void {
    this.stopEngine();
    this.warmIfReady();
  }

  /**
   * With dictation on and everything ready, the engine loads right away: the first key press doesn't wait. Apple's
   * models are looked at first, unless whisper is chosen; the look then loads the engine it settles on.
   */
  warmIfReady(): void { this.wake(true); }

  /**
   * Settings changed: dictation off = engines stopped; different keep-loaded time = new engine; a different engine
   * choice, language or dictation switched on = a new look at Apple's models.
   */
  settingsChanged(prev: Settings | null): void {
    const s = this.d.settings();
    if (prev && prev.dictationKeepLoaded !== s.dictationKeepLoaded) this.stopEngine();
    this.wake(!prev || prev.dictationEngine !== s.dictationEngine || prev.dictationLanguage !== s.dictationLanguage || prev.dictationEnabled !== s.dictationEnabled);
    this.emit();
  }

  /**
   * Installs Apple's model for the language in use: macOS downloads it (or finds it already there) and reserves it for
   * Atelier, with its progress in the status; then the models are looked at again.
   */
  async installAppleModel(): Promise<void> {
    const helper = this.d.speech.helper;
    const locale = this.apple.locale;
    if (!helper || !this.appleAvailable() || !locale || this.appleInstall) return;
    this.appleInstall = { locale, progress: 0 };
    this.appleInstallError = null;
    this.emit();
    const ok = await helper.installAssets(locale, (p) => {
      if (!this.appleInstall) return;
      this.appleInstall.progress = p;
      this.emit();
    }, (text) => { this.appleInstallError = { locale, text }; });
    this.appleInstall = null;
    if (!ok && !this.installErrorFor(locale)) this.appleInstallError = { locale, text: '' };
    if (ok) this.refused.delete(locale);
    // Dictation turned off meanwhile: the helper left, and a look would start it again.
    if (!this.d.settings().dictationEnabled) { this.emit(); return; }
    await this.lookAtApple();
  }

  /**
   * Starts a live dictation with Apple's recognizer: its words go to `send` as they are heard. Answered `{ ok: true }`,
   * it ends with exactly one `ended` (possibly before this answer: a cancel while the language loads, or a language that
   * failed to load for no reason of Settings, which ends with an error first). Not ready
   * (dictation off, no microphone, no installed model or no helper, whisper in use, or a language the recognizer won't
   * load), busy (a dictation is already live, in this window or another) and voice (voice mode is live) never began: no `ended`. The language is
   * loaded first, as the helper may have quit while idle and lost it.
   */
  async liveStart(o: { send: (e: LiveDictationEvent) => void; context: DictationContext; project: string | null }): Promise<LiveStartResult> {
    const locale = this.apple.locale;
    if (this.d.voiceLive?.()) return { ok: false, reason: 'voice' };
    if (!this.live || !locale || !this.liveReady()) return { ok: false, reason: 'not-ready' };
    const r = await this.live.start(o.send, locale, vocabularyWords({ project: o.project, ...o.context }));
    if (r.ok || r.reason === 'busy') return r;
    // The language load failed by itself (the helper died, say): it began and ended with an error, like any capture
    // that fails; nothing is missing in Settings.
    if (r.code === 'internal') {
      o.send({ kind: 'error', code: 'internal' });
      o.send({ kind: 'ended', cancelled: false });
      return { ok: true };
    }
    this.prepared(locale, r.code);
    return { ok: false, reason: 'not-ready' };
  }

  /** Whether dictation uses the speech helper: on, with Apple's engine. Voice mode, letting the helper go, keeps it then. */
  wantsHelper(): boolean {
    return this.d.settings().dictationEnabled && this.engineKind() === 'apple';
  }

  private liveReady(): boolean {
    return this.d.settings().dictationEnabled && this.d.micStatus() === 'granted' && this.engineKind() === 'apple' && this.apple.model === 'installed';
  }

  /** Ends the live dictation keeping its words: the rest arrives, then `ended`. */
  liveStop(): void { this.live?.stop(); }

  /** Ends the live dictation at once; what isn't firm yet is dropped. */
  liveCancel(): void { this.live?.cancel(); }

  /** configDir: the focused session's Claude account dir (a configured one only; absent: the default account). */
  async transcribe(pcm: Int16Array, raw: boolean, ctx: DictationContext, project: string | null = null, configDir?: string): Promise<DictationResult> {
    const s = this.d.settings();
    const vocabulary = buildVocabulary({ project, ...ctx });
    let text: string;
    try {
      const lang = s.dictationLanguage === 'auto' ? '' : s.dictationLanguage;
      const t = await this.ensureEngine().transcribe(pcm, lang, vocabulary);
      // Only the spoken segments: a silent window in a long dictation doesn't erase the rest.
      text = cleanTranscript(speechText(t.segments), 0);
    } catch {
      return { text: '', polished: false, warning: 'engine-error' };
    }
    if (!text) return { text: '', polished: false, warning: 'no-speech' };
    const claude = this.d.claudeBin();
    if (raw || !s.dictationPolish || !claude) return { text, polished: false };
    const p = await polish(text, vocabulary, { claudeBin: claude, run: this.d.polishRun, ...(configDir ? { configDir } : {}) });
    return p.polished ? { text: p.text, polished: true } : { text, polished: false, warning: 'not-polished' };
  }

  dispose(): void {
    this.cancelDownload();
    this.stopEngine();
    this.live?.cancel();
  }

  private wake(look: boolean): void {
    const s = this.d.settings();
    if (!s.dictationEnabled) {
      this.stopEngine();
      this.live?.cancel();
      this.d.speech.helper?.quit();
      return;
    }
    if (look && this.appleAvailable() && s.dictationEngine !== 'whisper') void this.lookAtApple();
    else this.warm();
  }

  /** Loads the engine a dictation would use: Apple's language in the speech helper, or whisper's model. */
  private warm(): void {
    if (!this.d.settings().dictationEnabled) return;
    if (this.engineKind() === 'apple') {
      // Whisper is not the engine now: it doesn't stay loaded, whatever the keep-loaded setting.
      if (this.engine) { this.stopEngine(); this.emit(); }
      const helper = this.d.speech.helper;
      const locale = this.apple.model === 'installed' ? this.apple.locale : null;
      // Voice mode holds the helper with its own language loaded: loading this one would unload it.
      if (helper && locale && !this.live?.active() && !helper.leased()) void helper.prepare(locale, []).then((r) => this.prepared(locale, r));
      return;
    }
    if (this.model.state() !== 'ready' || !this.d.binPath) return;
    void this.ensureEngine().warm().catch(() => { /* the state already reports the error */ });
  }

  /**
   * A language's load refused for a missing model, though macOS lists it as installed: the model is there but not
   * reserved for Atelier, and only Apple's install reserves it. Offered as missing until an install succeeds.
   */
  private prepared(locale: string, r: 'ready' | SpeechErrorCode): void {
    if (r !== 'assets-missing' || this.apple.locale !== locale || this.apple.model !== 'installed') return;
    this.refused.add(locale);
    this.apple = { locale, model: 'missing' };
    this.emit();
    this.autoInstall();
  }

  /**
   * Asks the helper about each candidate language, best first: the first one installed is used, else the first one
   * supported is offered for install. Then the engine it settles on is loaded.
   */
  private async lookAtApple(): Promise<void> {
    const helper = this.d.speech.helper;
    if (!helper) return;
    const look = ++this.appleLooks;
    let found: AppleModel = { locale: null, model: 'unsupported' };
    for (const locale of appleLocaleCandidates(this.d.settings().dictationLanguage, this.d.speech.systemLocale())) {
      const state = await helper.assets(locale);
      if (look !== this.appleLooks) return;
      if (state === 'installed' && !this.refused.has(locale)) { found = { locale, model: 'installed' }; break; }
      if (state !== 'unsupported' && found.locale === null) found = { locale, model: 'missing' };
    }
    this.apple = found;
    this.emit();
    this.autoInstall();
    this.warm();
  }

  /**
   * Automatic, with whisper ready and Apple's model missing: Apple's model is installed in the background, once per
   * run, and dictation moves to Apple once it is in. Whisper dictates meanwhile.
   */
  private autoInstall(): void {
    const s = this.d.settings();
    if (this.autoInstallTried || !s.dictationEnabled || s.dictationEngine !== 'auto' || !this.appleAvailable()) return;
    if (this.apple.model !== 'missing' || this.model.state() !== 'ready') return;
    this.autoInstallTried = true;
    void this.installAppleModel();
  }

  private ensureEngine(): WhisperEngine {
    if (this.engine) return this.engine;
    if (!this.d.binPath) throw new Error('atelier-whisper missing');
    const idleMs = keepLoadedMs(this.d.settings());
    this.engine = new WhisperEngine({
      bin: this.d.binPath, model: this.model.path(), idleMs,
      onState: (st, error) => { this.engineState = st; this.engineError = error; if (st === 'off') this.engine = null; this.emit(); }
    });
    return this.engine;
  }

  private stopEngine(): void {
    const e = this.engine;
    this.engine = null;
    e?.stop();
    this.engineState = 'off';
  }
}
