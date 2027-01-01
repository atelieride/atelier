import { dictationReady, type LiveDictationEvent } from '@shared/dictation';
import { useApp } from '../store';
import { sendFromChat } from '../chat/mount';
import { chatFront } from '../chat/slice';
import { addToPrompt } from '../terminal/add-to-prompt';
import { t } from '../i18n/en';
import { onKey, matchesShortcut, type KeyEventKind, type KeyState } from './keys';
import { Recorder } from './recorder';
import { trimSilence } from './audio';
import { dictationTarget } from './target';
import { startSound, stopSound } from './sounds';
import { sendInput } from '../terminal/drafts';
import { isImeComposing } from '@shared/keys';
import { firmPiece, pendingTail } from './live';

// Dictation orchestration in the renderer: shortcut (hold/tap/Esc), microphone, transcription in main, text into the
// Claude session prompt. The microphone level does not go through React (the pill reads it every frame).
// Two engines: whisper records here and transcribes once the recording ends; Apple's recognizer listens in main (live
// dictation) and its words go into the prompt as they firm up.

let state: KeyState = 'idle';
let downAt = 0;
let raw = false;
let recorder: Recorder | null = null;
let lastPcm: Int16Array | null = null;
let lastClaudeId: string | null = null;
let currentLevel = 0;
let closeTimer: ReturnType<typeof setTimeout> | null = null;
// Esc during transcription: the result arriving later belongs to an old generation and is discarded.
let generation = 0;

/** Where words went: the session's terminal, the field of its chat, or those of an answer being written there, which the person gives. */
type Went = 'terminal' | 'chat' | 'answer';

/** A live dictation of this window, from its start until its `ended` (or an Esc). */
interface LiveRun {
  gen: number;
  /** Where the words go, fixed at the start: switching session, pane or window never moves them. Null: the clipboard. */
  target: string | null;
  /** The terminal selected at the start: at the end the target comes to the front only if the person stayed there. */
  selected: string | null;
  /** What went into the target's prompt (with no target: what the clipboard gets at the end). */
  text: string;
  /** Where it is; in more than one place, when the keyboard or the person went elsewhere meanwhile. */
  went: Set<Went>;
  /** Main's events are this run's: not yet while an earlier run's cancel is unanswered (its `ended` may still come). */
  heard: boolean;
  /** Its start was answered and the pill shows it listening. */
  listening: boolean;
  stopping: boolean;
  failed: boolean;
}
let live: LiveRun | null = null;
/** The run's target still exists (its terminal may have closed since the start). */
const targetOpen = (run: LiveRun) => !!run.target && st().terminals.some((x) => x.id === run.target);
/** Cancels sent to main and not answered yet: each answer comes after the last event of the dictation it ended. */
let cancelling = 0;

export const micLevel = () => currentLevel;

const st = () => useApp.getState();
const show = (phase: 'idle' | 'preparing' | 'listening' | 'transcribing' | 'inserted' | 'error', extra: { message?: string; canRetry?: boolean; live?: boolean } = {}) => {
  if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
  st().setDictation({ phase, startedAt: phase === 'listening' ? Date.now() : st().dictation.startedAt, ...extra });
};
const closeSoon = (ms: number) => { closeTimer = setTimeout(() => { closeTimer = null; show('idle'); }, ms); };

/** Last selected Claude session (the text goes there if a plain terminal is selected now). */
export function noteSelection(id: string | null): void {
  const term = st().terminals.find((x) => x.id === id);
  if (term?.session) lastClaudeId = term.id;
}

/** The session the dictated text would go to right now. */
export function currentDictationTarget(): string | null {
  const s = st();
  // A chat in front has a field, also where its session is over: it goes on with what is written there.
  return chatFront(s, s.selectedId) ? s.selectedId : dictationTarget(s.terminals, s.selectedId, lastClaudeId);
}

/**
 * The session the words go to (the pill sits over its pane in the split view): a live dictation's own, fixed when it
 * started; otherwise where they would go right now.
 */
export function dictatingTo(): string | null {
  return live ? live.target : currentDictationTarget();
}

function context() {
  const s = st();
  return {
    sessions: s.terminals.filter((x) => x.session).map((x) => x.title).slice(0, 50),
    branch: s.repos[0]?.detached ? null : s.repos[0]?.branch ?? null,
    files: [...new Set([...s.openFiles.map((f) => f.rel), ...s.recentFiles.map((f) => f.rel)])].slice(0, 100),
    identifiers: [] as string[]
  };
}

async function begin(): Promise<boolean> {
  const s = st();
  if (!s.dictationStatus || !dictationReady(s.dictationStatus)) {
    // Something is missing (microphone, model…): open Settings at the missing step instead of showing an error.
    s.setSettingsOpen('dictation');
    return false;
  }
  if (s.dictationStatus.engineKind === 'apple') return beginLive();
  const r = new Recorder();
  recorder = r;
  try {
    await r.start((l) => { currentLevel = l; }, () => dispatch({ type: 'limit', at: Date.now() }));
  } catch (err) {
    if (recorder === r) recorder = null;
    // Stopped or cancelled while the microphone was opening: no error, the Recorder already closed everything.
    if ((err as Error).message !== 'cancelled') show('error', { message: t.dictationNoMic });
    return false;
  }
  // Meanwhile it was stopped (release, Esc, window lost focus): no "Listening".
  if (recorder !== r) return false;
  if (s.settings.dictationSounds) startSound();
  show('listening');
  return true;
}

async function finish(): Promise<void> {
  if (live) { finishLive(live); return; }
  const r = recorder;
  recorder = null;
  currentLevel = 0;
  if (!r) { state = 'idle'; return; }
  if (st().settings.dictationSounds) stopSound();
  show('transcribing');
  const g = generation;
  const { pcm, speech } = trimSilence(await r.stop());
  if (g !== generation) return;
  if (!speech) { state = 'idle'; show('error', { message: t.dictationNoSpeech }); closeSoon(1400); return; }
  lastPcm = pcm;
  await send(pcm);
}

async function send(pcm: Int16Array): Promise<void> {
  show('transcribing');
  const g = generation;
  // The session the text will go to: its Claude account polishes it.
  const res = await window.atelier.dictation.transcribe(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), raw, context(), currentDictationTarget() ?? undefined);
  if (g !== generation) return;
  state = 'idle';
  if (res.warning === 'engine-error') { show('error', { message: t.dictationFailed, canRetry: true }); return; }
  if (res.warning === 'no-speech' || !res.text) { show('error', { message: t.dictationNoSpeech }); closeSoon(1400); return; }
  lastPcm = null;
  insert(res.text);
  if (res.warning === 'not-polished') st().showToast(t.dictationNotPolished, undefined, 'info');
  show('inserted');
  closeSoon(700);
}

function insert(text: string): void {
  const s = st();
  const id = currentDictationTarget();
  if (!id) {
    void window.atelier.clipboard.write(text);
    s.showToast(t.dictationNoSession);
    return;
  }
  const went = put(id, text);
  if (s.settings.dictationAutoSend) enter(id, went);
  if (s.selectedId !== id) s.select(id);
}

/** What was said goes where the person is writing in that session. */
function put(id: string, text: string): Went {
  const at = document.activeElement, answers = !!at?.closest('.chat-reply') && at.closest<HTMLElement>('[data-chat]')?.dataset['chat'] === id;
  return !addToPrompt(id, text, 'dictated') ? 'terminal' : answers ? 'answer' : 'chat';
}

/** Auto-send, where the words went. */
function enter(id: string, went: Went): void {
  if (went === 'terminal') sendInput(id, '\r'); else if (went === 'chat') sendFromChat(id);
}

// ---- Live dictation (Apple's recognizer) ----
// Main listens and reports the words as they are heard (pending) and as they settle (firm). Firm words go into the
// target's prompt at once, as short bracketed pastes where the cursor is (in the field of its chat, when that is in
// front); nothing is ever erased or moved there, and the only other key ever typed is auto-send's Enter, once, at the
// end. No polish: the words are already in.

/**
 * Starts a live dictation for the session the words would go to now. Answered `{ ok: true }`, main ends it with exactly
 * one `ended`, which may come before this answer (a stop or an Esc while the language loads): that `ended` settles it.
 */
async function beginLive(): Promise<boolean> {
  const s = st();
  const target = currentDictationTarget();
  const run: LiveRun = { gen: generation, target, selected: s.selectedId, text: '', went: new Set(), heard: cancelling === 0, listening: false, stopping: false, failed: false };
  live = run;
  // The language may take seconds to load: the pill says so, or a second tap would read as a stop with nothing said.
  show('preparing', { live: true });
  let r: { ok: true } | { ok: false; reason: 'not-ready' | 'busy' | 'voice' };
  try {
    r = await window.atelier.dictation.liveStart(context(), target ?? undefined);
  } catch {
    if (live === run) {
      live = null;
      if (state === 'busy') state = 'idle';
      show('error', { message: t.dictationFailed });
    }
    return false;
  }
  // Already ended or cancelled: nothing more to start.
  if (live !== run) return r.ok;
  if (!r.ok) {
    live = null;
    // Stopped while the language loaded, then refused: no end will come.
    if (state === 'busy') state = 'idle';
    show('idle');
    if (r.reason === 'busy') st().showToast(t.dictationBusy);
    else if (r.reason === 'voice') st().showToast(t.dictationVoiceLive);
    // Something is missing (microphone, Apple's model…): Settings at the missing step.
    else st().setSettingsOpen('dictation');
    return false;
  }
  // Released while the language loaded: the stop is already on its way.
  if (run.stopping) return true;
  if (st().settings.dictationSounds) startSound();
  run.listening = true;
  show('listening', { live: true });
  return true;
}

/** Release, tap, Enter, the pill's Stop: the last words settle and go in, then `ended`. */
function finishLive(run: LiveRun): void {
  run.stopping = true;
  currentLevel = 0;
  if (run.listening && st().settings.dictationSounds) stopSound();
  show('transcribing');
  void window.atelier.dictation.liveStop();
}

/** Esc: main drops what isn't firm yet; what already went in stays, and anything still reported is ignored. */
function dropLive(): void {
  live = null;
  generation++;
  currentLevel = 0;
  cancelling++;
  void window.atelier.dictation.liveCancel().catch(() => {}).finally(() => {
    cancelling--;
    if (cancelling === 0 && live) live.heard = true;
  });
}

function liveErrorMessage(code: Extract<LiveDictationEvent, { kind: 'error' }>['code']): string {
  if (code === 'mic-lost') return t.dictationMicLost;
  if (code === 'mic-denied') return t.dictationNoMic;
  return t.dictationFailed;
}

/** This window's live dictation events (App subscribes to them). */
export function onLiveDictation(e: LiveDictationEvent): void {
  const run = live;
  if (!run || run.gen !== generation || !run.heard) return;
  const s = st();
  switch (e.kind) {
    case 'level':
      currentLevel = e.level;
      break;
    case 'pending':
      if (s.dictation.phase === 'listening') s.setDictation({ ...s.dictation, pending: pendingTail(e.text) });
      break;
    case 'firm': {
      const piece = firmPiece(run.text, e.text);
      if (!piece) break;
      run.text += piece;
      if (run.target && targetOpen(run)) run.went.add(put(run.target, piece));
      // The phrase stays in the pill until the next one's words replace it, so the label doesn't flash back in between.
      if (s.dictation.phase === 'listening') s.setDictation({ ...s.dictation, pending: pendingTail(piece) });
      break;
    }
    case 'error':
      // No audio is kept: nothing to try again. Its `ended` follows.
      run.failed = true;
      currentLevel = 0;
      show('error', { message: liveErrorMessage(e.code) });
      break;
    case 'ended':
      endLive(run, e.cancelled);
      break;
  }
}

function endLive(run: LiveRun, cancelled: boolean): void {
  live = null;
  state = 'idle';
  currentLevel = 0;
  const s = st();
  // Ended by main (the length limit, an error): the microphone closed without a stop from here.
  if (run.listening && !run.stopping && !cancelled && s.settings.dictationSounds) stopSound();
  // A target that closed meanwhile is no target: the words are not lost, and nothing more is typed anywhere.
  const target = targetOpen(run) ? run.target : null;
  if (!target && run.text) {
    void window.atelier.clipboard.write(run.text);
    s.showToast(t.dictationNoSession);
  }
  // The error stays on the pill, and an unfinished prompt is never sent.
  if (run.failed) return;
  if (cancelled) { show('idle'); return; }
  if (!run.text) { show('error', { message: t.dictationNoSpeech }); closeSoon(1400); return; }
  if (target) {
    // Part of the words in one place, part in another: neither is what was said.
    const [went, ...more] = run.went;
    if (s.settings.dictationAutoSend && went && more.length === 0) enter(target, went);
    if (s.selectedId === run.selected && s.selectedId !== target) s.select(target);
  }
  show('inserted');
  closeSoon(700);
}

function dispatch(ev: KeyEventKind): void {
  const r = onKey(state, ev);
  state = r.state;
  if (r.action === 'start') {
    // If it did not start and nobody already stopped it, go back to idle (not during a transcription in progress).
    void begin().then((ok) => { if (!ok && (state === 'holding' || state === 'handsfree')) state = 'idle'; });
  } else if (r.action === 'stop') {
    void finish();
  } else if (r.action === 'cancel') {
    if (live) dropLive();
    recorder?.cancel();
    recorder = null;
    currentLevel = 0;
    show('idle');
  }
}

/** Microphone button and the pill's "Stop": same as a tap of the shortcut. */
export function toggleDictation(): void {
  if (state === 'busy') return;
  raw = false;
  dispatch({ type: 'click', at: Date.now() });
}

export function cancelDictation(): void { dispatch({ type: 'escape', at: Date.now() }); }

/** "Try again": the same audio, still in memory. */
export function retryDictation(): void {
  if (!lastPcm || state !== 'idle') return;
  state = 'busy';
  void send(lastPcm);
}

export function closeDictation(): void { lastPcm = null; show('idle'); }

/** Window listeners, in capture phase (before the terminal and the editor). Returns the function that removes them. */
export function installDictationKeys(): () => void {
  const isKey = (e: KeyboardEvent) => matchesShortcut(e, st().settings.dictationShortcut);
  const onDown = (e: KeyboardEvent) => {
    if (!st().settings.dictationEnabled) return;
    // Enter and Esc of an IME composition are the input method's (a candidate picked, the composition dropped).
    if (e.key === 'Escape' && !isImeComposing(e) && (state === 'holding' || state === 'handsfree')) {
      e.preventDefault(); e.stopPropagation();
      dispatch({ type: 'escape', at: Date.now() });
      return;
    }
    // Enter while listening: stop and transcribe instead of reaching Claude as the send-message Enter.
    if (e.key === 'Enter' && !isImeComposing(e) && !e.metaKey && !e.ctrlKey && !e.altKey && (state === 'holding' || state === 'handsfree')) {
      e.preventDefault(); e.stopPropagation();
      dispatch({ type: 'enter', at: Date.now() });
      return;
    }
    // Esc while transcribing (a live dictation's last words settling): cancel (the result will be discarded) and do not
    // forward it to the terminal or Claude.
    if (e.key === 'Escape' && !isImeComposing(e) && state === 'busy' && st().dictation.phase === 'transcribing') {
      e.preventDefault(); e.stopPropagation();
      if (live) dropLive();
      else generation++;
      state = 'idle';
      lastPcm = null;
      show('idle');
      return;
    }
    if (!isKey(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.repeat) return;
    if (state === 'idle') raw = e.shiftKey;
    downAt = Date.now();
    dispatch({ type: 'down', at: downAt });
  };
  const onUp = (e: KeyboardEvent) => {
    if (!st().settings.dictationEnabled || state !== 'holding') return;
    const code = st().settings.dictationShortcut === 'f5' ? 'F5' : 'Space';
    if (e.code !== code) return;
    e.preventDefault(); e.stopPropagation();
    dispatch({ type: 'up', at: Date.now(), downAt });
  };
  const onBlur = () => dispatch({ type: 'blur', at: Date.now() });
  window.addEventListener('keydown', onDown, true);
  window.addEventListener('keyup', onUp, true);
  window.addEventListener('blur', onBlur);
  return () => {
    window.removeEventListener('keydown', onDown, true);
    window.removeEventListener('keyup', onUp, true);
    window.removeEventListener('blur', onBlur);
  };
}
