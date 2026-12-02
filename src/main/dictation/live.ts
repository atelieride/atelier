import type { LiveDictationEvent } from '@shared/dictation';
import type { SpeechEvent } from '@shared/speech/protocol';
import type { SpeechHelper } from '../speech/helper';

// Live dictation through the speech helper: one at a time, its words reported to whoever started it as they are heard
// (pending) and as they settle (firm). Every dictation ends with exactly one `ended`: after the helper's `stopped`, at
// once on a cancel, after an error, or when the helper doesn't answer in time.

/** How long the helper has to answer a start (its microphone open) or a stop (the last words settled). */
const ANSWER_MS = 10_000;

/** The microphone's level, 0..1, from the helper's dB: -60 dB and below is silence, -10 dB and above is full. */
export function levelOf(db: number): number {
  return Math.min(1, Math.max(0, (db + 60) / 50));
}

type Send = (e: LiveDictationEvent) => void;
interface Session {
  send: Send;
  off: () => void;
  stopping: boolean;
  limit: NodeJS.Timeout | null;
  answer: NodeJS.Timeout | null;
}

export class LiveDictation {
  private session: Session | null = null;

  /** limitMs: the longest dictation, counted from the microphone opening; then it stops as a stop does. */
  constructor(private readonly helper: SpeechHelper, private readonly limitMs: number) {}

  active(): boolean { return this.session !== null; }

  /** Sends the words, then the start. Busy while a dictation, or any capture of the helper, is running. */
  async start(send: Send, words: string[]): Promise<{ ok: true } | { ok: false; reason: 'busy' }> {
    if (this.session || this.helper.capturing()) return { ok: false, reason: 'busy' };
    const s: Session = { send, off: () => {}, stopping: false, limit: null, answer: null };
    this.session = s;
    s.off = this.helper.on((e) => this.event(s, e));
    this.helper.send({ t: 'context', words });
    this.helper.send({ t: 'start', mode: 'dictation' });
    this.awaitAnswer(s);
    return { ok: true };
  }

  /** Ends the dictation keeping its words: the rest arrives as firm, then `ended`. */
  stop(): void {
    const s = this.session;
    if (!s || s.stopping) return;
    s.stopping = true;
    if (s.limit) clearTimeout(s.limit);
    this.helper.send({ t: 'stop' });
    this.awaitAnswer(s);
  }

  /** Ends the dictation at once, dropping what isn't firm yet. */
  cancel(): void {
    const s = this.session;
    if (!s) return;
    this.helper.send({ t: 'cancel' });
    this.end(s, true);
  }

  private event(s: Session, e: SpeechEvent): void {
    if (this.session !== s) return;
    switch (e.t) {
      case 'listening':
        if (!s.stopping) {
          if (s.answer) clearTimeout(s.answer);
          s.answer = null;
          s.limit = setTimeout(() => this.stop(), this.limitMs);
        }
        break;
      case 'level': s.send({ kind: 'level', level: levelOf(e.db) }); break;
      case 'volatile': s.send({ kind: 'pending', text: e.text }); break;
      case 'final': s.send({ kind: 'firm', text: e.text }); break;
      case 'stopped': this.end(s, e.cancelled); break;
      case 'error':
        // An error naming a language answers a prepare or an install, not this capture.
        if (e.locale !== undefined) break;
        s.send({ kind: 'error', code: e.code });
        // Busy: the start was refused and the capture running is not this one. Anything else: a start the helper may
        // still have queued must not open the microphone for nobody.
        if (e.code !== 'busy') this.helper.send({ t: 'cancel' });
        this.end(s, false);
        break;
      default: break;
    }
  }

  /** The helper must answer within ANSWER_MS; one that doesn't is stuck or gone, and is replaced at the next command. */
  private awaitAnswer(s: Session): void {
    if (s.answer) clearTimeout(s.answer);
    s.answer = setTimeout(() => {
      if (this.session !== s) return;
      s.send({ kind: 'error', code: 'internal' });
      this.end(s, false);
      this.helper.quit();
    }, ANSWER_MS);
  }

  private end(s: Session, cancelled: boolean): void {
    if (this.session !== s) return;
    this.session = null;
    s.off();
    if (s.limit) clearTimeout(s.limit);
    if (s.answer) clearTimeout(s.answer);
    s.send({ kind: 'ended', cancelled });
  }
}
