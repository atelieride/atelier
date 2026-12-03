import type { SpeechEvent } from '../../shared/speech/protocol';
import { FILLERS } from '../../shared/voice/phrases';
import type { VoiceLang } from '../../shared/voice/languages';
import type { VoiceIO } from './io';
import { TtsFailure, type ElevenLabs, type TtsError } from './tts-eleven';

// The voice's mouth: spoken clauses in order, one text-to-speech request per clause, the next requested as soon as the
// previous one's audio has arrived (the helper plays them back to back, so the request goes out while it plays), short
// cached fillers for the wait, and the Mac's own voice when the service fails.

export type MouthProvider =
  | { kind: 'eleven'; tts: Pick<ElevenLabs, 'speak'>; voice: string; model: 'eleven_flash_v2_5' | 'eleven_v4' }
  | { kind: 'system'; voice: string };

const RATE = 24000;
/** A routine sentence still waiting this long after it was said is no longer worth saying. */
const STALE_MS = 20000;

// Fillers by `lang|voice`, as raw PCM: in memory only, for the life of the app.
const fillerCache = new Map<string, Uint8Array[]>();
const warming = new Map<string, Promise<void>>();

interface Item { text: string; urgent: boolean; at: number }

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export class Mouth {
  private readonly now: () => number;
  private queue: Item[] = [];
  private pumping = false;
  private generation = 0;
  private abort = new AbortController();
  private fellBack = false;
  private fillerAt = 0;
  private ids = 0;
  // Ids handed to the helper whose `played` has not come yet.
  private readonly open = new Set<string>();
  private readonly off: () => void;

  constructor(private readonly o: {
    io: VoiceIO;
    provider: () => MouthProvider;
    lang: VoiceLang;
    onFallback: (code: TtsError) => void;
    log: (m: string) => void;
    now?: () => number;
  }) {
    this.now = o.now ?? Date.now;
    this.off = o.io.on((e: SpeechEvent) => { if (e.t === 'played') this.open.delete(e.id); });
  }

  /** Generates the fillers for the language and voice, once per app run. A failure leaves them to the next call. */
  warm(): Promise<void> {
    const p = this.o.provider();
    if (p.kind !== 'eleven' || this.fellBack) return Promise.resolve();
    const key = `${this.o.lang}|${p.voice}`;
    if (fillerCache.has(key)) return Promise.resolve();
    const running = warming.get(key);
    if (running) return running;
    const job = (async () => {
      const made: Uint8Array[] = [];
      for (const text of FILLERS[this.o.lang]) {
        made.push(concat(await this.collect(p.tts.speak(text, { voice: p.voice, model: p.model, lang: this.o.lang }, new AbortController().signal))));
      }
      fillerCache.set(key, made);
    })().catch((e) => { this.o.log(`filler warm-up failed: ${e instanceof TtsFailure ? e.code : 'error'}`); })
      .finally(() => { warming.delete(key); });
    warming.set(key, job);
    return job;
  }

  speak(text: string, o: { urgent?: boolean; at?: number } = {}): void {
    const t = text.trim();
    if (!t) return;
    this.queue.push({ text: t, urgent: o.urgent === true, at: o.at ?? this.now() });
    void this.pump();
  }

  /** Plays one filler when nothing is playing; false when something is, or none is ready. */
  filler(): boolean {
    if (this.speaking()) return false;
    const p = this.o.provider();
    const id = this.nextId();
    const texts = FILLERS[this.o.lang];
    const pick = this.fillerAt++ % texts.length;
    if (p.kind === 'system' || this.fellBack) {
      this.sayWithSystem(id, texts[pick]!, p.voice, p.kind);
      return true;
    }
    const pcm = fillerCache.get(`${this.o.lang}|${p.voice}`)?.[pick];
    if (!pcm || pcm.length === 0) return false;
    this.open.add(id);
    this.o.io.play(id, pcm, RATE);
    this.o.io.playEnd(id);
    return true;
  }

  /** Silences the speakers at once, abandons the request in flight and drops what was queued. */
  hush(): void {
    this.generation++;
    this.abort.abort();
    this.abort = new AbortController();
    this.queue = [];
    this.pumping = false;
    this.open.clear();
    this.o.io.stopPlayback();
  }

  speaking(): boolean {
    return this.pumping || this.queue.length > 0 || this.open.size > 0;
  }

  /** Stops listening to the helper. */
  dispose(): void { this.off(); }

  private nextId(): string { return `mouth-${++this.ids}`; }

  private sayWithSystem(id: string, text: string, voice: string, kind: MouthProvider['kind']): void {
    this.open.add(id);
    // After a fallback the configured voice names an ElevenLabs voice, which the system doesn't know: its default speaks.
    this.o.io.say(id, text, kind === 'system' ? voice : '');
  }

  private async collect(stream: AsyncIterable<Uint8Array>): Promise<Uint8Array[]> {
    const out: Uint8Array[] = [];
    for await (const c of stream) out.push(c);
    return out;
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    const gen = this.generation;
    while (gen === this.generation && this.queue.length > 0) {
      const item = this.queue.shift()!;
      if (!item.urgent && this.now() - item.at > STALE_MS) { this.o.log('dropped a sentence that waited too long'); continue; }
      await this.say(item, gen, this.abort.signal);
    }
    if (gen === this.generation) this.pumping = false;
  }

  private async say(item: Item, gen: number, signal: AbortSignal): Promise<void> {
    const p = this.o.provider();
    const id = this.nextId();
    if (p.kind === 'system' || this.fellBack) { this.sayWithSystem(id, item.text, p.voice, p.kind); return; }
    let sent = false;
    let carry: Uint8Array | null = null;
    try {
      for await (const chunk of p.tts.speak(item.text, { voice: p.voice, model: p.model, lang: this.o.lang }, signal)) {
        if (gen !== this.generation) return;
        // A network read may end in the middle of a sample: the odd byte goes with the next chunk.
        let bytes = chunk;
        if (carry) { bytes = concat([carry, chunk]); carry = null; }
        if (bytes.length % 2 === 1) { carry = bytes.subarray(bytes.length - 1); bytes = bytes.subarray(0, bytes.length - 1); }
        if (bytes.length === 0) continue;
        if (!sent) { this.open.add(id); sent = true; }
        this.o.io.play(id, bytes, RATE);
      }
      if (gen !== this.generation) return;
      if (sent) this.o.io.playEnd(id);
    } catch (e) {
      if (gen !== this.generation) return;
      const code: TtsError = e instanceof TtsFailure ? e.code : 'network';
      if (sent) this.o.io.playEnd(id);
      this.fellBack = true;
      this.o.log(`text to speech failed (${code}): the system voice takes over`);
      this.o.onFallback(code);
      // The clause that failed is said again, whole, by the system voice.
      this.sayWithSystem(this.nextId(), item.text, p.voice, 'eleven');
    }
  }
}
