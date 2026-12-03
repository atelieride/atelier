import type { AppleModelState, DictationStatus } from '@shared/dictation';
import type { Settings } from '@shared/settings';
import type { VoiceSetup, VoiceVoice } from '@shared/api';
import { voiceLang, voiceLocale, type VoiceLang } from '@shared/voice/languages';
import { phrase } from '@shared/voice/phrases';
import type { SpeechHelper } from '../speech/helper';
import type { VoiceIO } from './io';
import { TtsFailure, type ElevenLabs } from './tts-eleven';

// What voice mode needs before and around a conversation: the speech model, the ElevenLabs key and its voices, and the
// sample the settings play. None of it starts the helper while voice is off.

/** How long voice mode waits for the speech helper to say whether a language's model is installed. */
export const ASSETS_MS = 10_000;

/** `p`'s answer, or null if it takes longer than `ms`. */
export function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<null>((done) => { timer = setTimeout(() => done(null), ms); })]).finally(() => clearTimeout(timer));
}

/** What a read of the setup asks: `model: false` leaves the speech model out (`unknown`), and the helper with it. */
export interface StatusAsk { model?: boolean }

export interface SetupDeps {
  settings: () => Settings;
  speech: {
    helper: Pick<SpeechHelper, 'assets' | 'installAssets' | 'lease'> | null;
    io: VoiceIO | null;
    /** The system has the recognizer (macOS 26 and later). */
    supported: boolean;
    systemLocale: () => string;
  };
  micStatus: () => DictationStatus['mic'];
  tts: Pick<ElevenLabs, 'speak' | 'voices' | 'warm' | 'flushDeletes'>;
  /** The ElevenLabs key, in the system keychain. Its value never leaves main. */
  key: { has: () => boolean; write: (key: string) => void; remove: () => void };
}

export class VoiceSetupService {
  private rejected = false;
  private install: { locale: string; progress: number } | null = null;
  /** Each sample is a stream of its own: the helper plays a second one after the first, and neither ends the other. */
  private samples = 0;

  /** `busy` says a conversation is on: the sample is not played over it. */
  constructor(private readonly d: SetupDeps, private readonly busy: () => boolean) {}

  /** Whether ElevenLabs can speak now: it is the chosen voice, a key is saved and the service has not refused it. */
  elevenUsable(): boolean {
    return this.d.settings().voiceProvider === 'elevenlabs' && this.d.key.has() && !this.rejected;
  }

  /** The service refused the key: the Mac's voice speaks until a key is saved. */
  rejectKey(): void { this.rejected = true; }

  /**
   * The setup steps. The speech model's state is the helper's answer, waited for as long as a start waits: a helper
   * that doesn't answer by then fails the read (the settings offer Retry). Without the model, nothing is asked of the
   * helper, so what this Mac can do at all is known even while the helper hangs.
   */
  async status(o: StatusAsk = {}): Promise<VoiceSetup> {
    const s = this.d.settings();
    const { helper, io, supported } = this.d.speech;
    const locale = voiceLocale(voiceLang(s.voiceLanguage, this.d.speech.systemLocale()));
    const usable = supported && helper !== null && io !== null;
    let model: AppleModelState = usable ? 'unknown' : 'unsupported';
    let progress: number | undefined;
    if (usable && this.install?.locale === locale) { model = 'installing'; progress = this.install.progress; }
    // Nothing is asked of the helper (it would start) while voice is off.
    else if (usable && s.voiceEnabled && o.model !== false) {
      const a = await within(helper.assets(locale), ASSETS_MS);
      if (a === null) throw new Error('voice: the speech helper did not answer about the speech model');
      model = a === 'supported' ? 'missing' : a;
    }
    return {
      supported: usable, helper: helper !== null, mic: this.d.micStatus(), model, locale: usable ? locale : null,
      ...(progress !== undefined ? { progress } : {}), key: s.voiceEnabled && this.d.key.has(), keyRejected: this.rejected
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
    this.rejected = false;
    return true;
  }

  removeKey(): void {
    this.d.key.remove();
    this.rejected = false;
  }

  /**
   * The voices of the chosen provider: with This Mac, the system's own in the voice language (by name); with ElevenLabs,
   * the account's, or null when the key can't be used.
   */
  async voices(): Promise<VoiceVoice[] | null> {
    const s = this.d.settings();
    if (!s.voiceEnabled) return null;
    if (s.voiceProvider === 'system') return this.systemVoices(voiceLang(s.voiceLanguage, this.d.speech.systemLocale()));
    if (!this.d.key.has()) return null;
    try {
      return await this.d.tts.voices();
    } catch (e) {
      if (e instanceof TtsFailure && e.code === 'key-rejected') this.rejected = true;
      return null;
    }
  }

  private async systemVoices(lang: VoiceLang): Promise<VoiceVoice[] | null> {
    const io = this.d.speech.io;
    if (!io || !this.d.speech.supported) return null;
    const all = await io.voices().catch(() => []);
    return all.filter((v) => v.lang.toLowerCase().startsWith(lang)).map((v) => ({ id: v.id, name: v.name, langs: [lang] }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Speaks a sample with the chosen voice, outside a conversation. False when it couldn't. */
  async test(): Promise<boolean> {
    const s = this.d.settings();
    const io = this.d.speech.io;
    if (!io || !s.voiceEnabled || this.busy()) return false;
    const lang = voiceLang(s.voiceLanguage, this.d.speech.systemLocale());
    const text = phrase(lang, 'hello');
    const id = `voice-test-${++this.samples}`;
    if (!this.elevenUsable()) {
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
      if (e instanceof TtsFailure && e.code === 'key-rejected') this.rejected = true;
      return false;
    }
  }
}
