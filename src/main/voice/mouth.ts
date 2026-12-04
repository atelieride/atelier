import type { Settings } from '../../shared/settings';
import type { SpeechEvent } from '../../shared/speech/protocol';
import { voiceLocale, type VoiceLang } from '../../shared/voice/languages';
import type { VoiceIO } from './io';
import { TtsFailure, type ElevenLabs, type TtsError } from './tts-eleven';

// The voice's mouth: spoken clauses in order, one text-to-speech request per clause, the next requested as soon as the
// previous one's audio has arrived (the helper plays them back to back, so the request goes out while it plays), and
// the Mac's own voice when the service fails. It says only what it is given: nothing of its own while the person waits.

export type MouthProvider =
  | { kind: 'eleven'; tts: Pick<ElevenLabs, 'speak'>; voice: string; model: Settings['voiceElevenModel'] }
  | { kind: 'system'; voice: string };

const RATE = 24000;
/** A routine sentence still waiting this long after it was said is no longer worth saying. */
const STALE_MS = 20000;
/** A request whose audio stops coming for this long has failed. */
const STALL_MS = 10000;
/** A sentence that comes within this long of the last one's end is heard as its continuation. */
const RUN_GAP_MS = 1000;

interface Clause { text: string; onPlaying?: () => void; onPlayed?: () => void }

/**
 * A clause as the voice says it: a name written with underscores (`add_extra_credits`, a tool's or a setting's) is said
 * as its words, not "add underscore extra underscore credits".
 */
export function forTheEar(text: string): string {
  return text.replace(/(?<=[\p{L}\p{N}])_+(?=[\p{L}\p{N}])/gu, ' ');
}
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
  private ids = 0;
  // Ids handed to the helper whose `played` has not come yet, with the clause they carry. A clause's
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
  /** The last clause asked for, and when it finished playing (null while it plays). */
  private last: { id: string; text: string; heardAt: number | null } | null = null;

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
        if (this.last?.id === e.id) this.last.heardAt = this.now();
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

  /**
   * Queues a clause; `onPlaying` runs when its audio starts coming out of the speakers, `onPlayed` once it has all been
   * heard; neither for a clause hushed first. `first` puts it ahead of every clause still waiting (a notice about the
   * voice itself).
   */
  speak(text: string, o: { urgent?: boolean; at?: number; first?: boolean; onPlaying?: () => void; onPlayed?: () => void } = {}): void {
    const t = forTheEar(text.trim());
    if (!t) return;
    const item: Item = { text: t, urgent: o.urgent === true, at: o.at ?? this.now(), onPlaying: o.onPlaying, onPlayed: o.onPlayed };
    if (o.first) this.queue.unshift(item); else this.queue.push(item);
    // After the current task: the clauses of a reply queued together are all known when the first is asked for.
    queueMicrotask(() => { void this.pump(); });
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
    this.last = null;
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

  /**
   * `retried`: the clause's second request, after a rate limit our own hushed requests may have caused; it carries the
   * context the first one had.
   */
  private async say(item: Item, gen: number, retried?: { previous?: string; next?: string }): Promise<void> {
    const ac = new AbortController();
    this.current = ac;
    const p = this.o.provider();
    const id = this.nextId();
    if (p.kind === 'system' || this.fellBack) { this.sayWithSystem(id, item, p.voice, p.kind); return; }
    const crowded = this.closing.size > 0;
    let sent = false;
    let carry: Uint8Array | null = null;
    // The sentence still being heard, or heard a moment ago, comes before this one; the one already waiting comes after.
    const before = this.last;
    const previous = retried ? retried.previous : before && (before.heardAt === null ? this.open.has(before.id) : this.now() - before.heardAt < RUN_GAP_MS) ? before.text : undefined;
    const next = retried ? retried.next : this.queue[0]?.text;
    this.last = { id, text: item.text, heardAt: null };
    try {
      for await (const chunk of this.guarded(p.tts.speak(item.text, { voice: p.voice, model: p.model, lang: this.o.lang, previous, next }, ac.signal), ac)) {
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
        return this.say(item, gen, { previous, next });
      }
      this.fellBack = true;
      this.o.log(`text to speech failed (${code}): the system voice takes over`);
      // Nothing is heard half: what plays is cut, then every clause not fully played, the failed one included, goes back
      // to the head of the queue in its order, for the system voice. The fallback's own notice, told now, goes ahead of
      // them all.
      const again = [...this.open.values()];
      if (!this.open.has(id)) again.push(item);
      this.open.clear();
      this.o.io.stopPlayback();
      this.queue.unshift(...again.map((c) => ({ text: c.text, onPlaying: c.onPlaying, onPlayed: c.onPlayed, urgent: true, at: this.now() })));
      this.o.onFallback(code);
    }
  }
}
