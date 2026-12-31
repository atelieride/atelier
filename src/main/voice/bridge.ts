// What the voice uses to read a Claude session and act on it: its live state (hook state plus a read of the screen for
// dialogs), short events (the transcript's new entries, the hooks' changes, a permission request in words), and the
// actions the router chose, typed through session control so the voice and the paired phones never type together.
// The bridge decides nothing: it reads, executes an action, and answers with the phrase for its outcome.
import type { TerminalInfo } from '@shared/protocol';
import { renderChat, type ChatCursor } from '@shared/companion/chat';
import { effectiveState } from '@shared/background';
import { waitTarget } from '@shared/session-view';
import type { PhraseKey } from '@shared/voice/phrases';
import { entryEvents, permissionLine, requestLead, sayable, stateEvents, type VoiceEvent } from '@shared/voice/events';
import { choiceOutcome, dialogText, spokenOptions, type Action, type DialogKey, type LiveState, type VoiceDialog } from '@shared/voice/route';
import { readChat } from '../companion/digest';
import { askedOf, claudeWorking, promptState, QUESTION, reach, readDialog, type DialogKind, type ScreenDialog } from '../remote/dialog';
import type { ScreenView } from '../remote/prompt';
import { isPlanApproval, waitOf } from '../remote/rows';
import { goesOn } from '../session-control/answers';
import type { SessionControl } from '../session-control/control';
import { ANSWER_FIRST, NO_PROMPT, TYPED, type Refusal } from '../session-control/host';
import type { Said, Sender, Settled } from '../session-control/outbox';
import { enterBy, sessionOf } from '../session-control/outbox';
import { NOT_WORKING, typeChoice, typeStop, type TypingContext } from '../session-control/typing';

/** What the bridge needs of the terminals: the list, a screen read, and whether atelierd guards an Enter. */
export interface BridgeHub {
  allTerminals(): readonly TerminalInfo[];
  screenView(id: string): Promise<ScreenView>;
  canGuardSubmit(): boolean;
  /**
   * Called with every update of the terminals' list (the hooks' state of each session): the net sees a dialog that
   * comes and goes between two polls through it. Absent: the poll alone looks.
   */
  onUpdate?(cb: () => void): () => void;
}

/**
 * An event, with the phrase the voice says in its place when the line is its own wording (an outcome's), and, for a
 * permission request, the fixed lead (the tool and its target) the voice opens with, built from the hook state. A
 * permission or a question carries the wait it belongs to (`ask`): once said, the person has heard that request.
 */
export type BridgeEvent = VoiceEvent & { phrase?: PhraseKey; lead?: string; ask?: string };

export interface BridgeDeps {
  hub: BridgeHub;
  control: SessionControl;
  /** Where the terminal's session transcript is now, or null. */
  transcriptOf: (t: TerminalInfo) => string | null;
  projectRoot: string;
  now?: () => number;
  /** How often the terminals are looked at for changes (ms). */
  pollMs?: number;
  /** The longest a stop waits for Claude to be idle before its follow-up (ms). */
  stopMs?: number;
  /** How long the terminal or its session must be missing, without a break, before the session counts as ended (ms). */
  endMs?: number;
}

/** How an action went, as a phrase; `about` names the wait whose request the phrase reads out. */
export type ActResult = { phrase: PhraseKey; args?: Record<string, string>; about?: string };

/** What the chat the brain reads holds at most (characters, the newest). */
const CHAT_CHARS = 40_000;
/** After a guarded Enter, how long a dialog beginning and ending unanswered counts as one the Enter may have answered. */
const NET_MS = 2000;
/** How long a turn's end waits for the transcript to be read, so the reply that ended the turn is told first. */
const TURN_END_WAIT_MS = 1000;
/** A reply read this soon after its turn ended is the answer, late to the transcript: it is told at once. */
const LATE_REPLY_MS = 5000;
/**
 * How long a reply read while the hooks say Claude works waits for them to say the turn ended: the transcript may be
 * read before the Stop hook is seen, and the turn's last reply is the answer, told at once.
 */
const REPLY_HOLD_MS = 1000;
const TITLE_CHARS = 200;
const VOICE: Sender = { kind: 'voice' };

/** The urgent outcome of the second net. */
const mayHaveAnswered = (at: number): BridgeEvent =>
  ({ at, urgent: true, kind: 'outcome', line: 'A request may have been answered by the Enter just sent', phrase: 'mayHaveAnswered' });

/** The tool and the rest of the hooks' wait target ("Bash" and "npm test"), as a permission request names them. */
function waitTool(t: TerminalInfo): { tool: string; rest: string | null } | null {
  if (isPlanApproval(t.session)) return { tool: 'Plan approval', rest: null };
  const target = waitTarget(t.session?.activity);
  if (!target) return null;
  const i = target.indexOf(' ');
  return i < 0 ? { tool: target, rest: null } : { tool: target.slice(0, i), rest: target.slice(i + 1).trim() || null };
}

/** The lead of the request the hooks wait on, as a clause ("Bash, npm test"), or null when they name none. */
function leadOf(t: TerminalInfo): string | null {
  const w = waitTool(t);
  return w ? requestLead(w.tool, w.rest, t.cwd).replace(/:$/, '') : null;
}

/** A Claude Code tip ("Tip: auto mode handles these prompts for you — …"): a paragraph of its own. */
const TIP = /^Tip: /;

/**
 * The column where each kind of dialog starts its text, with as much left on the right: a permission's at the second
 * column, a plan's at the fourth (inside a box of its own), a menu's at the second. A question's rows are read as whole
 * lines already.
 */
const MARGIN: Record<Exclude<DialogKind, 'question'>, number> = { permission: 1, plan: 3, menu: 1 };

/** At most `n` UTF-16 units of `s`, never half a character: a cut through a surrogate pair leaves out its first half. */
function clip(s: string, n: number): string {
  const out = s.slice(0, n);
  return /[\uD800-\uDBFF]$/.test(out) ? out.slice(0, -1) : out;
}

/**
 * The dialog's own lines: its header and each line of what it asks about (`title`), and its question ("Do you want to
 * proceed?"), a line apart when there is one. Claude Code wraps a paragraph word by word at the dialog's `width`: a row
 * goes on the line above only when that row had no room for its first word. A row wider than that was not wrapped there
 * (the terminal wrapped it, or the screen was not drawn again since a resize) and is whole already: with a width of 0,
 * every row is. With `headed`, the first row is the request's header, an element of its own: it ends its line however
 * long the row below (a path, a URL). A question or a tip always starts a line, and a row starting with a capital
 * doesn't read on from a tip: a tip that fills its row would otherwise take the request's first line for its own.
 */
function titleLines(rows: readonly string[], width: number, headed: boolean): { title: string; question?: string } {
  const lines: string[] = [];
  let prev: { reach: number; tip: boolean } | null = null;
  let header = headed;
  for (const raw of rows) {
    const row = raw.replace(/\s+/g, ' ').trim();
    if (!row) continue;
    const first = reach(row.split(' ')[0]);
    const readsOn: boolean = prev !== null && prev.reach <= width && prev.reach + 1 + first > width
      && !QUESTION.test(row) && !TIP.test(row) && !(prev.tip && /^\p{Lu}/u.test(row));
    if (readsOn) lines[lines.length - 1] += ` ${row}`;
    else lines.push(row);
    prev = header ? null : { reach: reach(raw.trim()), tip: readsOn ? prev!.tip : TIP.test(row) };
    header = false;
  }
  // The question, with what follows it, kept apart: the view shows it whatever the length of the lines above.
  let ask = lines.length - 1;
  while (ask > 0 && !QUESTION.test(lines[ask]!)) ask--;
  if (ask < 1) return { title: clip(lines.join('\n'), TITLE_CHARS) };
  return { title: clip(lines.slice(0, ask).join('\n'), TITLE_CHARS), question: clip(lines.slice(ask).join('\n'), TITLE_CHARS) };
}

/** The dialog as the router sees it: what it asks (the rows that say what it is about, as lines) and its options. */
function voiceDialog(d: ScreenDialog, cols: number): VoiceDialog {
  // A subject that starts with its question (no dashed rule above it: the question alone) has no header row: the
  // question reads on across its rows.
  const subject = d.subject.length > 0;
  const headed = subject && !QUESTION.test(d.subject[0]!);
  const { title, question } = titleLines(subject ? d.subject : d.rows, d.kind === 'question' ? 0 : cols - 2 * MARGIN[d.kind], headed);
  return {
    wait: d.kind, title, ...(question !== undefined ? { question } : {}), several: d.several,
    options: d.options.map((o) => ({ n: o.n, label: o.label, ...(o.field ? { field: true as const } : {}) }))
  };
}

export class SessionBridge {
  private readonly c: SessionControl;
  private readonly now: () => number;
  private readonly pollMs: number;
  private readonly stopMs: number;
  private readonly endMs: number;
  private missingSince: number | null = null;
  private offUpdates: (() => void) | null = null;
  private disposed = false;
  private readonly eventCbs = new Set<(events: BridgeEvent[]) => void>();
  private readonly endedCbs = new Set<() => void>();
  private ended = false;
  private poll: ReturnType<typeof setInterval> | null = null;
  private readonly sleepers = new Set<{ timer: ReturnType<typeof setTimeout>; done: () => void }>();
  /** The hook state and wait as of the last look: what a change is told against. */
  private prev: TerminalInfo['session'];
  private ask: string | null;
  /** The transcript's last seq narrated (null before the first read: what was there is not narrated), and its key. */
  private seen: number | null = null;
  private key: string | null = null;
  private reading: Promise<void> = Promise.resolve();
  /** When the last turn ended, while no new one has started. */
  private endedAt: number | null = null;
  /** Transcript events held behind a reply read mid-turn, and the hold's generation (a new one cancels the old timer). */
  private held: BridgeEvent[] = [];
  private holdGen = 0;
  /** While a turn's end waits for the transcript: the hooks' events seen after it wait behind it. */
  private outbox: Promise<void> | null = null;
  private unsubBook: (() => void) | null = null;
  /** The second net: until when it watches (0: off), the wait it saw begin, and the last one it told of. */
  private netUntil = 0;
  private netSeen: string | null = null;
  private netTold: string | null = null;
  private chatFile: string | null = null;
  private chatCursor: ChatCursor | null = null;
  private readonly offSettled: () => void;

  constructor(private readonly d: BridgeDeps, private readonly id: string) {
    this.c = d.control;
    this.now = d.now ?? Date.now;
    this.pollMs = d.pollMs ?? 200;
    this.stopMs = d.stopMs ?? 5000;
    this.endMs = d.endMs ?? 1000;
    const t = this.terminal();
    this.prev = t?.session ?? null;
    this.ask = t ? this.c.asks.keyOf(t) : null;
    // The baseline: what the transcript holds now is history, not news.
    this.reading = this.readEntries();
    this.offSettled = this.c.onSettled((sender, id, outcome) => { if (sender.kind === 'voice' && id === this.id) this.settled(outcome); });
  }

  private terminal(): TerminalInfo | undefined {
    return this.d.hub.allTerminals().find((t) => t.id === this.id);
  }

  /** The session's live state: the hooks, and a fresh read of the screen for a dialog. */
  async state(): Promise<LiveState> {
    if (this.disposed) return { kind: 'ended' };
    const before = this.terminal();
    if (!before?.session) return { kind: 'ended' };
    const view = await this.d.hub.screenView(this.id);
    // The session as it is now, with the screen just read.
    const t = this.terminal();
    if (this.disposed || !t?.session) return { kind: 'ended' };
    const dialog = readDialog(view, waitOf(t.session));
    if (dialog) {
      const d = voiceDialog(dialog, view.cols);
      // What the voice may read out: a permission by the lead from the hooks, the screen's own words only through its
      // per-word rule (they go to the text-to-speech service), a question's without the head drawn over it.
      const said = d.wait === 'question' ? voiceDialog({ ...dialog, rows: [...askedOf(dialog.rows)] }, view.cols) : d;
      const spoken = (d.wait === 'permission' || d.wait === 'plan' ? leadOf(t) : null) ?? sayable(dialogText(said), t.cwd);
      const shown = { ask: this.c.asks.keyOf(t), page: dialog.page };
      return { kind: 'dialog', dialog: { ...d, spoken }, shown, ...((await this.manyWaits(t)) ? { manyWaits: true as const } : {}) };
    }
    // A request of ours approved: Claude runs the tool under it (no hook comes until it has), and with the voice's
    // message typed the screen hides its "esc to interrupt".
    if (effectiveState(t) === 'running' || enterBy(this.c.host, t) === 'guarded' || claudeWorking(view)) return { kind: 'working' };
    return { kind: 'idle', queued: this.c.outbox.waiting(this.id) > 0 };
  }

  /** The conversation as the brain reads it: its newest 40 000 characters. */
  async chat(): Promise<string> {
    const t = this.terminal();
    const file = t ? this.d.transcriptOf(t) : null;
    if (!file) return '';
    if (file !== this.chatFile) { this.chatFile = file; this.chatCursor = null; }
    try {
      this.chatCursor = await readChat(file, this.chatCursor, this.d.projectRoot);
    } catch {
      this.chatCursor = null;
      return '';
    }
    const text = renderChat(this.chatCursor.entries);
    return text.length > CHAT_CHARS ? text.slice(-CHAT_CHARS) : text;
  }

  /** Calls `cb` with the short events of the session: new transcript entries, hook changes, requests. */
  onEvents(cb: (events: BridgeEvent[]) => void): () => void {
    if (this.disposed) return () => {};
    this.eventCbs.add(cb);
    this.watch();
    return () => { this.eventCbs.delete(cb); this.watch(); };
  }

  /** Calls `cb` once when the session ends: its Claude gone, or its terminal. */
  onEnded(cb: () => void): () => void {
    if (this.disposed) return () => {};
    this.endedCbs.add(cb);
    this.watch();
    return () => { this.endedCbs.delete(cb); this.watch(); };
  }

  dispose(): void {
    this.disposed = true;
    this.offSettled();
    this.eventCbs.clear();
    this.endedCbs.clear();
    this.netUntil = 0;
    this.watch();
    for (const s of [...this.sleepers]) { clearTimeout(s.timer); this.sleepers.delete(s); s.done(); }
  }

  /** Does the action; the phrase is what the voice says about how it went. */
  async act(a: Exclude<Action, { do: 'say' }>, shown?: DialogKey): Promise<ActResult> {
    if (this.disposed) return { phrase: 'sessionClosed' };
    switch (a.do) {
      case 'send': return this.send(a.text, a.midTurn);
      case 'interrupt': return this.interrupt(a.then);
      case 'drop-queued': return this.dropQueued();
      case 'choose': return this.choose(a.n, a.text, shown);
    }
  }

  // ---- actions ----

  private async send(text: string, midTurn: boolean): Promise<ActResult> {
    const said: Said = await this.c.outbox.say(VOICE, this.id, text, [], { midTurn });
    if (said === 'sent') {
      // An Enter given while Claude worked may land in a dialog drawn meanwhile: watch for one answered unseen.
      if (midTurn && this.d.hub.canGuardSubmit()) this.arm();
      return { phrase: 'ok' };
    }
    if (said === 'queued') return { phrase: this.d.hub.canGuardSubmit() ? 'queued' : 'willGetToIt' };
    return await this.refused(said);
  }

  private async interrupt(then: string | undefined): Promise<ActResult> {
    // The voice's own message typed in the prompt, waiting for its Enter, doesn't stand in the way of Esc.
    const typed = this.c.outbox.typed(this.id);
    const r = await this.c.typing(
      this.id, 'a voice interrupt',
      (type) => typeStop(this.context(), this.id, type, { typed }),
      () => ({ code: 'failed', message: 'The interrupt didn\'t go through.' })
    );
    let stopped = true;
    if (r) {
      if (r !== NOT_WORKING) return await this.refused(r);
      stopped = false;
    }
    if (!then && !stopped) return { phrase: 'nothingToStop' };
    // Esc keeps text typed in the prompt: the voice's own message, waiting or typed, is replaced by the follow-up (or
    // forgotten), never left for an Enter. Text it couldn't clear stays in the prompt, unsent: the voice says so (a
    // follow-up then meets that text and is refused with its own words).
    this.c.outbox.drop(VOICE, this.id);
    const kept = this.c.outbox.typed(this.id) && !(await this.c.outbox.discardTyped(this.id));
    if (!then) return { phrase: kept ? 'stoppingTyped' : 'stopping' };
    if (stopped) await this.untilIdle();
    const said = await this.c.outbox.say(VOICE, this.id, then, [], { midTurn: false });
    if (said !== 'sent' && said !== 'queued') return await this.refused(said);
    // Nothing was working: the follow-up simply went.
    return { phrase: stopped ? 'stopping' : 'ok' };
  }

  private async dropQueued(): Promise<ActResult> {
    const typed = this.c.outbox.typed(this.id);
    const dropped = this.c.outbox.drop(VOICE, this.id);
    // A typed message goes no more either way; its text may stay in the prompt (edited, or behind a dialog).
    if (typed && !(await this.c.outbox.discardTyped(this.id))) return { phrase: 'stillTyped' };
    return { phrase: dropped || typed ? 'leftIt' : 'nothingQueued' };
  }

  private async choose(n: number, text: string | undefined, shown: DialogKey | undefined): Promise<ActResult> {
    const t = sessionOf(this.c.host, this.id);
    if ('code' in t) return await this.refused(t);
    const view = await this.d.hub.screenView(this.id);
    const now = sessionOf(this.c.host, this.id);
    if ('code' in now) return await this.refused(now);
    const dialog = readDialog(view, waitOf(now.session));
    if (!dialog) return { phrase: 'repeat' };
    // A choice answers the dialog it was made for (the one the view showed, or the one the person heard): with none
    // named, or another one on screen now, it is left for the person.
    if (!shown || shown.ask !== this.c.asks.keyOf(now) || shown.page !== dialog.page) return { phrase: 'needsScreen' };
    // The hooks name one request; with another agent that may be waiting, the dialog drawn may be its.
    if (await this.manyWaits(now)) return { phrase: 'severalOpen' };
    // Menus and checkbox lists are answered on the screen.
    if (dialog.kind === 'menu' || dialog.several) return { phrase: 'needsScreen' };
    const option = dialog.options.find((o) => o.n === n);
    if (!option) return { phrase: 'whichOption', args: { options: spokenOptions(voiceDialog(dialog, view.cols)) } };
    const ask = this.c.asks.keyOf(now);
    if (ask === null) return { phrase: 'needsScreen' };
    const r = await this.c.answering(this.id, { ask, page: dialog.page }, (type) =>
      typeChoice(this.context(), this.id, { n, label: option.label, ...(text !== undefined ? { text } : {}) }, ask, dialog.page, type),
      { goesOn: goesOn(option.label, text), by: 'voice' });
    if (r) return await this.refused(r);
    // A question's options are answers, not a yes or a no: only a Yes means "approved" there; any other pick is simply
    // done (saying "declined" for a colour chosen would be wrong). A plan sent back for changes approved nothing.
    return { phrase: choiceOutcome(dialog.kind, option.label) };
  }

  /**
   * The phrase for a refusal: text in the prompt, or no prompt on screen, by their own words (saying it again would
   * meet the same refusal); a key that may have gone, or one that couldn't, sends the person to the screen; another
   * typing or answer on its way asks again.
   */
  private async refused(r: Refusal): Promise<ActResult> {
    if (r.code === 'not-found') return { phrase: 'sessionClosed' };
    if (r.message === TYPED.message) return { phrase: 'promptHasText' };
    if (r.message === NO_PROMPT.message) return { phrase: 'noPrompt' };
    if (r.code === 'failed' || r.code === 'invalid') return { phrase: 'didntGoThrough' };
    if (r.message !== ANSWER_FIRST.message) return { phrase: 'repeat' };
    const { question, about } = await this.question();
    // No clause to read out: the screen is the way to see what Claude asks.
    if (!question) return { phrase: 'needsScreen' };
    return { phrase: 'answerFirst', args: { question }, ...(about ? { about } : {}) };
  }

  /**
   * What Claude asks now, as the voice may read it out: the dialog's request, else the lead of what the hooks name; with
   * the wait it belongs to.
   */
  private async question(): Promise<{ question: string; about: string | null }> {
    try {
      const state = await this.state();
      if (state.kind === 'dialog' && state.dialog.spoken) return { question: state.dialog.spoken, about: state.shown?.ask ?? null };
    } catch { /* the hooks may still say */ }
    const t = this.terminal();
    return { question: (t && leadOf(t)) ?? '', about: t ? this.c.asks.keyOf(t) : null };
  }

  /**
   * Whether more than one agent may be waiting on the person: the hooks show one request (the latest permission first),
   * and the dialog drawn may be another agent's. With no subagent only the main agent asks; with one, the main agent asks
   * nothing while it waits on that subagent's result (its call still running in the transcript); with more, any may.
   */
  private async manyWaits(t: TerminalInfo): Promise<boolean> {
    const agents = t.session?.subagents ?? 0;
    if (agents === 0) return false;
    if (agents > 1) return true;
    try {
      const running = (await this.c.book.read(t)).running;
      return !(running.length > 0 && running.every((r) => r.k === 'agent'));
    } catch { return true; }
  }

  /** Keys are typed on the terminal's own screen reads, through the hub's. */
  private context(): TypingContext {
    const terms = this.c.terms;
    return {
      host: this.c.host, timing: this.c.timing, alive: () => !this.disposed,
      terms: {
        screenView: (id) => this.d.hub.screenView(id),
        answerKey: (id, key) => terms.answerKey(id, key),
        lastWindowInput: (id) => terms.lastWindowInput(id),
        ...(terms.canGuardSubmit ? { canGuardSubmit: () => terms.canGuardSubmit!() } : {}),
        ...(terms.guardedSubmit ? { guardedSubmit: (id, seq) => terms.guardedSubmit!(id, seq) } : {})
      }
    };
  }

  /** Waits (at most stopMs) for the screen to show Claude's prompt again after an interrupt. */
  private async untilIdle(): Promise<void> {
    const until = Date.now() + this.stopMs;
    while (!this.disposed && Date.now() < until) {
      try {
        const view = await this.d.hub.screenView(this.id);
        if (!readDialog(view, null) && promptState(view) !== 'none' && !claudeWorking(view)) return;
      } catch { return; }
      await this.sleep(this.pollMs);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((done) => {
      const entry = { timer: setTimeout(() => { this.sleepers.delete(entry); done(); }, ms), done };
      this.sleepers.add(entry);
    });
  }

  // ---- watching ----

  private wanted(): boolean {
    return !this.disposed && (this.eventCbs.size > 0 || this.endedCbs.size > 0 || this.netUntil > 0);
  }

  /** Starts or stops what looks at the terminals and the transcript, by whether anyone listens. */
  private watch(): void {
    // The hub's updates are the main look; the poll is a fallback (and the only look without `onUpdate`).
    if (this.wanted() && !this.poll) this.poll = setInterval(() => { this.look(); }, this.pollMs);
    if (!this.wanted() && this.poll) { clearInterval(this.poll); this.poll = null; }
    if (this.wanted() && !this.offUpdates && this.d.hub.onUpdate) this.offUpdates = this.d.hub.onUpdate(() => { this.look(); });
    if (!this.wanted() && this.offUpdates) { this.offUpdates(); this.offUpdates = null; }
    if (!this.disposed && this.eventCbs.size > 0 && !this.unsubBook) {
      const t = this.terminal();
      if (t) this.unsubBook = this.c.book.subscribe(t, () => { this.reading = this.reading.catch(() => undefined).then(() => this.readEntries()); });
    }
    if ((this.disposed || this.eventCbs.size === 0) && this.unsubBook) { this.unsubBook(); this.unsubBook = null; }
  }

  private emit(events: BridgeEvent[]): void {
    if (events.length === 0 || this.disposed) return;
    for (const cb of [...this.eventCbs]) cb(events);
  }

  /**
   * The voice's message that waited typed in the prompt ended: its guarded Enter, given later, arms the second net as
   * one given at once does; an edit on the computer, or a session gone or changed, kept it out, and the voice says so.
   * One the voice itself stopped ends quietly (the stop said what came of it).
   */
  private settled(outcome: Settled): void {
    if (this.disposed) return;
    const at = this.now();
    if (outcome === 'sent-guarded') this.arm();
    if (outcome === 'sent' || outcome === 'sent-guarded') {
      this.emit([{ at, urgent: false, kind: 'outcome', line: 'The message the person said earlier went to Claude' }]);
    } else if (outcome === 'dropped-edited') {
      this.emit([{ at, urgent: true, kind: 'outcome', line: 'The message typed in the prompt was changed on the computer: it was not sent', phrase: 'droppedEdited' }]);
    } else if (outcome === 'dropped-stale') {
      this.emit([{ at, urgent: true, kind: 'outcome', line: 'The message typed in the prompt did not go: the session is gone or another one', phrase: 'notSent' }]);
    }
  }

  /** A guarded Enter was given: for NET_MS, a dialog that begins and ends with no answer of ours is told. */
  private arm(): void {
    this.netUntil = this.now() + NET_MS;
    this.netSeen = null;
    this.watch();
  }

  /**
   * One look at the session's hook state, for every update the hub delivers and every poll: no await before the state
   * is read and the net has seen it, so updates arriving a few milliseconds apart each count.
   *
   * What it cannot see: atelierd sends its terminal list at most every 100 ms (a trailing timer), so a dialog that
   * begins and ends within one send reaches the app as no change at all. The net covers what the app can see; the
   * Enter itself is safe either way, because atelierd refuses a guarded Enter while a tool call or dialog may be in
   * flight (the `waitSeq` it counts on every hook that can draw one).
   */
  private look(): void {
    if (this.disposed) return;
    const t = this.terminal();
    const at = this.now();
    if (!t?.session) {
      this.missingSince ??= at;
      if (at - this.missingSince >= this.endMs) this.end();
      return;
    }
    this.missingSince = null;
    const events: BridgeEvent[] = stateEvents(this.prev ? { ...this.prev } : null, t.session, at);
    this.prev = t.session;
    const ask = this.c.asks.keyOf(t);
    let request: 'permission' | 'plan' | null = null;
    if (ask !== this.ask) {
      this.ask = ask;
      const wait = waitOf(t.session);
      if (ask !== null && (wait === 'permission' || wait === 'plan')) request = wait;
    }
    this.net(t, ask, events, at);
    for (const e of events) {
      if (e.kind === 'turn-start') this.endedAt = null;
      if (e.kind === 'turn-end') this.endedAt = at;
    }
    // A turn's end is told after the transcript is read: the hooks may be seen before the reply that ended the turn, and
    // the voice tells the answer with the end, not some seconds later as routine news. What the hooks say after the end
    // (the next turn's start) waits behind it.
    const end = events.findIndex((e) => e.kind === 'turn-end');
    if (end < 0) {
      this.forward(events);
    } else {
      this.forward(events.slice(0, end));
      this.reading = this.reading.catch(() => undefined).then(() => this.readEntries(true));
      this.forward(events.slice(end), Promise.race([this.reading.catch(() => undefined), this.sleep(TURN_END_WAIT_MS)]));
    }
    if (request && ask !== null) {
      void this.permission(t, request, ask, at).then((e) => this.emit([e]), () => { /* no line this time */ });
    }
  }

  private end(): void {
    if (this.ended) return;
    this.ended = true;
    const cbs = [...this.endedCbs];
    this.endedCbs.clear();
    this.watch();
    for (const cb of cbs) cb();
  }

  /**
   * The second net: a request that begins within NET_MS of a guarded Enter, answered by none of ours, and then ends
   * within that time, or (a permission or a plan) shows no dialog on the screen while the hooks still wait on it: after
   * a Yes no hook comes until the tool has run, so an Enter that landed in the dialog leaves the hooks waiting with
   * nothing drawn. Told once per request.
   */
  private net(t: TerminalInfo, ask: string | null, events: BridgeEvent[], at: number): void {
    if (this.netUntil === 0) return;
    if (at > this.netUntil) { this.netUntil = 0; this.netSeen = null; this.watch(); return; }
    if (this.netSeen === null) {
      // A request one of ours answered may still be listed (its tool runs under it): it is not one the Enter could answer.
      if (ask === null || this.c.answers.isAnswered(this.id, ask)) return;
      this.netSeen = ask;
      const wait = waitOf(t.session);
      if (wait === 'permission' || wait === 'plan') void this.undrawn(ask);
      return;
    }
    if (ask === this.netSeen) return;
    const seen = this.netSeen;
    this.netUntil = 0;
    this.netSeen = null;
    this.watch();
    if (!this.c.answers.isAnswered(this.id, seen) && this.netTold !== seen) { this.netTold = seen; events.push(mayHaveAnswered(at)); }
  }

  /**
   * Reads the screen `keyMs` after request `ask` began, and again once more if no dialog shows: with the hooks still
   * waiting on it, unanswered by us, and no dialog drawn on either read, the Enter just given may have answered it.
   * Claude Code draws the dialog right after the hook returns, so one drawn late doesn't pass for answered.
   */
  private async undrawn(ask: string): Promise<void> {
    const still = (): TerminalInfo | null => {
      const t = this.terminal();
      return !this.disposed && t?.session && this.c.asks.keyOf(t) === ask && !this.c.answers.isAnswered(this.id, ask) ? t : null;
    };
    for (let i = 0; i < 2; i++) {
      await this.sleep(this.c.timing.keyMs);
      if (!still()) return;
      let view: ScreenView;
      try { view = await this.d.hub.screenView(this.id); } catch { return; }
      const t = still();
      if (!t || readDialog(view, waitOf(t.session))) return;
    }
    if (this.netTold === ask) return;
    this.netTold = ask;
    this.emit([mayHaveAnswered(this.now())]);
  }

  /** A permission request in words: the tool and target, the running tool's own input, the dialog's text. */
  private async permission(t: TerminalInfo, wait: 'permission' | 'plan', ask: string, at: number): Promise<BridgeEvent> {
    const w = waitTool(t);
    const tool = w?.tool ?? 'Permission';
    const rest = w?.rest ?? null;
    let screen: string[] = [];
    try { screen = readDialog(await this.d.hub.screenView(this.id), wait)?.rows ?? []; } catch { /* the line goes without the screen */ }
    let input: string | null = null;
    try { input = (await this.c.book.read(t)).running.find((r) => r.tool === tool)?.command ?? null; } catch { /* no transcript */ }
    const lead = requestLead(tool, rest, t.cwd);
    const line = `${lead} ${permissionLine({ tool: '', target: null, input, screen })}`.trim();
    return { at, urgent: true, kind: 'permission', line, lead, ask };
  }

  /** Emits the hooks' events now, or once `gate` and every turn's end waiting before them have gone. */
  private forward(events: BridgeEvent[], gate?: Promise<void>): void {
    if (!gate && !this.outbox) { this.emit(events); return; }
    const next = (this.outbox ?? Promise.resolve()).then(() => gate).then(() => { this.emit(events); });
    this.outbox = next;
    void next.finally(() => { if (this.outbox === next) this.outbox = null; });
  }

  /** The events held behind a reply read mid-turn, taken out of the hold. */
  private takeHeld(): BridgeEvent[] {
    const out = this.held;
    this.held = [];
    this.holdGen++;
    return out;
  }

  /**
   * Reads the transcript and narrates the entries that changed since the last read. `ending`: the read a turn's end
   * waits for, whose replies (and those held mid-turn) are the answer.
   */
  private async readEntries(ending = false): Promise<void> {
    const t = this.terminal();
    if (this.disposed || !t) return;
    let snap;
    try { snap = await this.c.book.read(t); } catch { return; }
    if (this.disposed) return;
    const first = this.seen === null || snap.key !== this.key;
    const since = this.seen ?? 0;
    this.seen = snap.seq;
    this.key = snap.key;
    // A first read, or another conversation: what is there is history, not news.
    if (first) return;
    const fresh = snap.entries.filter((e) => snap.versionOf(e.n) > since);
    // An open question is the wait the hooks hold now (the entry reaches the transcript as the question is drawn), when
    // that wait is a question: another agent's permission shows above it, and hearing the question is not hearing that.
    const now = this.terminal();
    const ask = now && waitOf(now.session) === 'question' ? this.c.asks.keyOf(now) : null;
    const events = entryEvents(fresh, { cwd: t.cwd, now: this.now() }).map((e) => (e.kind === 'question' && ask ? { ...e, ask } : e));
    // A reply read with its turn's end, or soon after it (late to the transcript), is the answer: told at once.
    const late = this.endedAt !== null && this.now() - this.endedAt < LATE_REPLY_MS;
    if (ending || late) {
      this.emit([...this.takeHeld(), ...events].map((e) => (e.kind === 'reply' ? { ...e, urgent: true } : e)));
      return;
    }
    // A reply mid-turn may be the turn's last, its end not seen yet: it waits a moment for it, and what is read after it
    // waits behind it. With no end in that time it is routine news.
    if (this.held.length === 0 && !events.some((e) => e.kind === 'reply')) { this.emit(events); return; }
    this.held.push(...events);
    if (!events.some((e) => e.kind === 'reply')) return;
    const gen = ++this.holdGen;
    void this.sleep(REPLY_HOLD_MS).then(() => { if (gen === this.holdGen) this.emit(this.takeHeld()); });
  }
}
