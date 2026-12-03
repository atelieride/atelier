import type { LiveDictationEvent } from '@shared/dictation';
import type { SpeechErrorCode, SpeechEvent } from '@shared/speech/protocol';
import type { SpeechHelper } from '../speech/helper';

// Live dictation through the speech helper: one at a time, its words reported to whoever started it as they are heard
// (pending) and as they settle (firm). A start that is answered `{ ok: true }` ends with exactly one `ended`: after the
// helper's `stopped`, at once on a cancel, after an error, or when the helper doesn't answer in time. A start answered
// not-ready or busy never began, and sends nothing.

/** How long the helper has to answer each step: the language loaded, the microphone open, the last words settled. */
const ANSWER_MS = 10_000;

/** The microphone's level, 0..1, from the helper's dB: -60 dB and below is silence, -10 dB and above is full. */
export function levelOf(db: number): number {
  return Math.min(1, Math.max(0, (db + 60) / 50));
}

type Send = (e: LiveDictationEvent) => void;
export type LiveStart = { ok: true } | { ok: false; reason: 'busy' } | { ok: false; reason: 'not-ready'; code: SpeechErrorCode };
interface Session {
  send: Send;
  /** Until the language is loaded, nothing has been sent for this dictation and nothing the helper says is its own. */
  loading: boolean;
  stopping: boolean;
  off: () => void;
  limit: NodeJS.Timeout | null;
  answer: NodeJS.Timeout | null;
  /** Answers the start, once. */
  started: ((r: LiveStart) => void) | null;
}

export class LiveDictation {
  private session: Session | null = null;

  /** limitMs: the longest dictation, counted from the microphone opening; then it stops as a stop does. */
  constructor(private readonly helper: SpeechHelper, private readonly limitMs: number) {}

  active(): boolean { return this.session !== null; }

  /**
   * Loads the language, then sends the words and the start. The dictation exists from this call on: a stop or a cancel
   * while the language loads is kept. Busy while a dictation is running.
   */
  start(send: Send, locale: string, words: string[]): Promise<LiveStart> {
    if (this.session) return Promise.resolve({ ok: false, reason: 'busy' });
    const s: Session = { send, loading: true, stopping: false, off: () => {}, limit: null, answer: null, started: null };
    this.session = s;
    const answered = new Promise<LiveStart>((resolve) => { s.started = resolve; });
    this.awaitAnswer(s);
    // The helper answers in order: by its `ready`, all it still had to say about earlier commands has been said. A
    // model's install and a question about a model are answered on their own, and say nothing a dictation listens to.
    void this.helper.prepare(locale, []).then((r) => this.loaded(s, r, words));
    return answered;
  }

  /** Ends the dictation keeping its words: the rest arrives as firm, then `ended`. */
  stop(): void {
    const s = this.session;
    if (!s || s.stopping) return;
    s.stopping = true;
    if (s.limit) clearTimeout(s.limit);
    // While the language loads, the stop follows the start once it is sent.
    if (!s.loading) this.helper.send({ t: 'stop' });
    this.awaitAnswer(s);
  }

  /** Ends the dictation at once, dropping what isn't firm yet. Before the start was sent, it never is. */
  cancel(): void {
    const s = this.session;
    if (!s) return;
    if (!s.loading) this.helper.send({ t: 'cancel' });
    this.end(s, true);
  }

  private loaded(s: Session, r: 'ready' | SpeechErrorCode, words: string[]): void {
    if (this.session !== s) return;
    if (r !== 'ready') {
      // Never began: no `ended`, and the start says why.
      this.session = null;
      this.clearTimers(s);
      this.answerStart(s, r === 'busy' ? { ok: false, reason: 'busy' } : { ok: false, reason: 'not-ready', code: r });
      return;
    }
    s.loading = false;
    s.off = this.helper.on((e) => this.event(s, e));
    this.helper.send({ t: 'context', words });
    this.helper.send({ t: 'start', mode: 'dictation' });
    if (s.stopping) this.helper.send({ t: 'stop' });
    this.awaitAnswer(s);
    this.answerStart(s, { ok: true });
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
    this.clearTimers(s);
    s.send({ kind: 'ended', cancelled });
    this.answerStart(s, { ok: true });
  }

  private answerStart(s: Session, r: LiveStart): void {
    const started = s.started;
    s.started = null;
    started?.(r);
  }

  private clearTimers(s: Session): void {
    if (s.limit) clearTimeout(s.limit);
    if (s.answer) clearTimeout(s.answer);
    s.limit = null;
    s.answer = null;
  }
}
