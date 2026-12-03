import type { SpeechEvent } from '../../shared/speech/protocol';
import { FILLERS } from '../../shared/voice/phrases';
import { voiceLocale, type VoiceLang } from '../../shared/voice/languages';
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
/** A request whose audio stops coming for this long has failed. */
const STALL_MS = 10000;

// Fillers by `lang|voice`, as raw PCM: in memory only, for the life of the app.
const fillerCache = new Map<string, Uint8Array[]>();
const warming = new Map<string, Promise<void>>();

interface Clause { text: string; onPlaying?: () => void; onPlayed?: () => void; filler?: true }
interface Item extends Clause { urgent: boolean; at: number }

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
  private current: AbortController | null = null;
  private fellBack = false;
  private fillerAt = 0;
  private ids = 0;
  // Ids handed to the helper whose `played` has not come yet, with the clause they carry (a filler is marked). A clause's
  // `onPlaying` runs once, when the helper starts playing its audio, and is dropped then; its `onPlayed` once all of it
  // has been heard. A hush forgets them first: the `played` the helper sends for a clause it cut finds nothing.
  private readonly open = new Map<string, Clause>();
  private readonly off: () => void;
  /** The clause being asked for and played now (its request included). */
  private running: Promise<void> | null = null;
  /**
   * Clauses hushed while their request was still open: one hushed before its headers came stays open until they do (they
   * carry the history id it is deleted by), and still counts against the service's limit on requests at once.
   */
  private readonly closing = new Set<Promise<void>>();

  constructor(private readonly o: {
    io: VoiceIO;
    provider: () => MouthProvider;
    lang: VoiceLang;
    onFallback: (code: TtsError) => void;
    log: (m: string) => void;
    now?: () => number;
    stallMs?: number;
  }) {
    this.now = o.now ?? Date.now;
    this.off = o.io.on((e: SpeechEvent) => {
      if (e.t === 'played') {
        const c = this.open.get(e.id);
        this.open.delete(e.id);
        c?.onPlayed?.();
      }
      if (e.t === 'playing') {
        const c = this.open.get(e.id);
        const run = c?.onPlaying;
        if (c && run) { c.onPlaying = undefined; run(); }
      }
    });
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
        // A filler's request stalls like a sentence's: past the same limit it is aborted and the warm-up gives up.
        const ac = new AbortController();
        made.push(concat(await this.collect(this.guarded(p.tts.speak(text, { voice: p.voice, model: p.model, lang: this.o.lang }, ac.signal), ac))));
      }
      fillerCache.set(key, made);
    })().catch((e) => { this.o.log(`filler warm-up failed: ${e instanceof TtsFailure ? e.code : 'error'}`); })
      .finally(() => { warming.delete(key); });
    warming.set(key, job);
    return job;
  }

  /**
   * Queues a clause; `onPlaying` runs when its audio starts coming out of the speakers, `onPlayed` once it has all been
   * heard; neither for a clause hushed first. `first` puts it ahead of every clause still waiting (a notice about the
   * voice itself).
   */
  speak(text: string, o: { urgent?: boolean; at?: number; first?: boolean; onPlaying?: () => void; onPlayed?: () => void } = {}): void {
    const t = text.trim();
    if (!t) return;
    const item: Item = { text: t, urgent: o.urgent === true, at: o.at ?? this.now(), onPlaying: o.onPlaying, onPlayed: o.onPlayed };
    if (o.first) this.queue.unshift(item); else this.queue.push(item);
    void this.pump();
  }

  /**
   * Plays one filler when nothing is playing; false when something is, or none is ready. `onPlaying` runs when its audio
   * starts.
   */
  filler(o: { onPlaying?: () => void } = {}): boolean {
    if (this.speaking()) return false;
    const p = this.o.provider();
    const id = this.nextId();
    const texts = FILLERS[this.o.lang];
    const pick = this.fillerAt++ % texts.length;
    if (p.kind === 'system' || this.fellBack) {
      this.sayWithSystem(id, { text: texts[pick]!, onPlaying: o.onPlaying, filler: true }, p.voice, p.kind);
      return true;
    }
    const pcm = fillerCache.get(`${this.o.lang}|${p.voice}`)?.[pick];
    if (!pcm || pcm.length === 0) return false;
    this.open.set(id, { text: texts[pick]!, onPlaying: o.onPlaying, filler: true });
    this.o.io.play(id, pcm, RATE);
    this.o.io.playEnd(id);
    return true;
  }

  /** Silences the speakers at once, abandons the request in flight and drops what was queued. */
  hush(): void {
    this.generation++;
    this.current?.abort();
    this.current = null;
    const cut = this.running;
    if (cut) {
      this.closing.add(cut);
      void cut.finally(() => { this.closing.delete(cut); });
      this.running = null;
    }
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

  private sayWithSystem(id: string, clause: Clause, voice: string, kind: MouthProvider['kind']): void {
    this.open.set(id, { ...clause });
    // The configured system voice when there is one; otherwise the session's language, so the text is read in it. After
    // a fallback the configured voice names an ElevenLabs voice, which the system doesn't know.
    this.o.io.say(id, clause.text, kind === 'system' && voice ? voice : voiceLocale(this.o.lang));
  }

  /** The audio stream with a limit on the silence between chunks; the request is aborted when it stalls. */
  private async *guarded(stream: AsyncIterable<Uint8Array>, ac: AbortController): AsyncGenerator<Uint8Array> {
    const it = stream[Symbol.asyncIterator]();
    const limit = this.o.stallMs ?? STALL_MS;
    try {
      for (;;) {
        let timer: NodeJS.Timeout | undefined;
        const stalled = new Promise<never>((_, reject) => { timer = setTimeout(() => { ac.abort(); reject(new TtsFailure('network')); }, limit); });
        let r: IteratorResult<Uint8Array>;
        try { r = await Promise.race([it.next(), stalled]); } finally { clearTimeout(timer); }
        if (r.done) return;
        yield r.value;
      }
    } finally {
      void Promise.resolve(it.return?.()).catch(() => {});
    }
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
      const run = this.say(item, gen);
      this.running = run;
      await run;
      if (this.running === run) this.running = null;
    }
    if (gen === this.generation) this.pumping = false;
  }

  /** `retried`: the clause's second request, after a rate limit our own hushed requests may have caused. */
  private async say(item: Item, gen: number, retried = false): Promise<void> {
    const ac = new AbortController();
    this.current = ac;
    const p = this.o.provider();
    const id = this.nextId();
    if (p.kind === 'system' || this.fellBack) { this.sayWithSystem(id, item, p.voice, p.kind); return; }
    const crowded = this.closing.size > 0;
    let sent = false;
    let carry: Uint8Array | null = null;
    try {
      for await (const chunk of this.guarded(p.tts.speak(item.text, { voice: p.voice, model: p.model, lang: this.o.lang }, ac.signal), ac)) {
        if (gen !== this.generation) return;
        // A network read may end in the middle of a sample: the odd byte goes with the next chunk.
        let bytes = chunk;
        if (carry) { bytes = concat([carry, chunk]); carry = null; }
        if (bytes.length % 2 === 1) { carry = bytes.subarray(bytes.length - 1); bytes = bytes.subarray(0, bytes.length - 1); }
        if (bytes.length === 0) continue;
        if (!sent) { this.open.set(id, { text: item.text, onPlaying: item.onPlaying, onPlayed: item.onPlayed }); sent = true; }
        this.o.io.play(id, bytes, RATE);
      }
      if (gen !== this.generation) return;
      if (sent) this.o.io.playEnd(id);
    } catch (e) {
      if (gen !== this.generation) return;
      const code: TtsError = e instanceof TtsFailure ? e.code : 'network';
      // The service takes only a few requests at once, and one hushed while it waited for its headers still counts: a
      // rate limit with such a request open is likely our own doing, not the account's. Once those requests have closed
      // (their wait for headers is bounded) the clause is asked for once more, before the Mac's voice takes over.
      if (code === 'rate-limited' && !retried && !sent && (crowded || this.closing.size > 0)) {
        this.o.log('text to speech rate-limited while a cut request was still open: asked again once it closed');
        await Promise.all([...this.closing]);
        if (gen !== this.generation) return;
        return this.say(item, gen, true);
      }
      this.fellBack = true;
      this.o.log(`text to speech failed (${code}): the system voice takes over`);
      // Nothing is heard half: what plays is cut, then every clause not fully played, the failed one included, goes back
      // to the head of the queue in its order, for the system voice. The fallback's own notice, told now, goes ahead of
      // them all.
      const again = [...this.open.values()].filter((c) => !c.filler);
      if (!this.open.has(id)) again.push(item);
      this.open.clear();
      this.o.io.stopPlayback();
      this.queue.unshift(...again.map((c) => ({ text: c.text, onPlaying: c.onPlaying, onPlayed: c.onPlayed, urgent: true, at: this.now() })));
      this.o.onFallback(code);
    }
  }
}
