import {
  clearYes, closeEnough, dontAskAgain, messageFor, namesAutoMode, namesManual, namesNumber, negationCount, saysPhrase, withoutAutoMode,
  withoutDontAsk, withoutManual
} from './guard';
import { sayable } from './events';
import type { VoiceLang } from './languages';
import type { PhraseKey } from './phrases';

export type Intent =
  | { intent: 'tell'; message: string }
  | { intent: 'stop'; then?: string }
  | { intent: 'answer'; option: string; text?: string }
  | { intent: 'ask' }
  | { intent: 'cancel' }
  | { intent: 'unclear' };

export interface VoiceDialog {
  wait: 'permission' | 'plan' | 'question' | 'menu';
  /** What the dialog is about, as read from the screen: its header and each line of what it asks about. */
  title: string;
  /**
   * The request's own question ("Do you want to proceed?"), a line apart from the title: the view keeps it in sight
   * however long the title. Absent when the dialog asks none of that kind (a question's title is the question).
   */
  question?: string;
  /**
   * The request as the voice may read it out: a permission or a plan by the lead built from the hooks' wait (the tool
   * and its target), anything else by its title, through the lead's per-word rule (a word that may hold a secret as
   * "…"). Absent: the title goes through that rule when said.
   */
  spoken?: string;
  options: { n: number; label: string; field?: true }[];
  several: boolean;
}

/** Which dialog a view showed: the ask it belongs to and its page, to check a click still lands on the same one. */
export interface DialogKey { ask: string | null; page: string }

export type LiveState =
  | { kind: 'working' }
  | { kind: 'idle'; queued: boolean }
  /**
   * `manyWaits`: more than one agent may be waiting on the person (subagents at work), so the dialog drawn may not be
   * the request the hooks name: it is answered on the screen.
   */
  | { kind: 'dialog'; dialog: VoiceDialog; shown?: DialogKey; manyWaits?: true }
  | { kind: 'ended' };

export type Action =
  | { do: 'send'; text: string; midTurn: boolean }
  | { do: 'interrupt'; then?: string }
  | { do: 'drop-queued' }
  | { do: 'choose'; n: number; text?: string }
  | { do: 'say'; phrase: PhraseKey; args?: Record<string, string>; after?: true };

type Option = VoiceDialog['options'][number];

const say = (phrase: PhraseKey, args?: Record<string, string>, after?: true): Action => ({
  do: 'say', phrase, ...(args ? { args } : {}), ...(after ? { after } : {})
});

/** Lower-cased text with punctuation and spacing flattened, for comparing labels. */
function norm(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const YES_LABEL = /^(yes|sì|si)(\s|$)/;
const NO_LABEL = /^(no|deny|reject|cancel|nega|rifiuta|annulla)(\s|$)/;
const REMEMBER = /(don t ask again|ask again|non chiedere|non chiedermi)/;
const AUTO = /\bauto\b/;
const MANUAL = /\bmanual(ly)?\b/;
/** A plan approval's options that send Claude back to planning (with the person's words, when it takes them). */
const REPLAN = /\b(tell claude what to change|keep planning)\b/;
// An option that outlasts this one answer: a plain yes never picks it.
const PERSISTENT = /\b(always|sempre|session|sessione)\b/;

/** The one option the spoken label names: by digit, else an exact label, else a unique prefix. */
function match(options: Option[], spoken: string): Option | undefined {
  const s = norm(spoken);
  if (!s) return undefined;
  if (/^\d+$/.test(s)) return options.find((o) => String(o.n) === s);
  const exact = options.filter((o) => norm(o.label) === s);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;
  const prefix = options.filter((o) => norm(o.label).startsWith(s));
  return prefix.length === 1 ? prefix[0] : undefined;
}

/**
 * What choosing the option labelled `label` does, for the voice to say: 'approved' (a Yes, or on a permission or plan
 * any option but a No), 'declined' (a No), 'replan' (a plan sent back for changes), 'ok' (an answer to a question).
 */
export function choiceOutcome(wait: VoiceDialog['wait'], label: string): 'approved' | 'declined' | 'replan' | 'ok' {
  const l = norm(label);
  if (wait === 'plan' && REPLAN.test(l)) return 'replan';
  if (NO_LABEL.test(l)) return 'declined';
  if (wait === 'question') return YES_LABEL.test(l) ? 'approved' : 'ok';
  return 'approved';
}

/** Whether the heard words name option `o`: its label said (closely, or whole within them), or its number. */
function names(heard: string, o: Option, lang: VoiceLang, known: readonly string[]): boolean {
  return closeEnough(heard, o.label, known) || saysPhrase(heard, o.label) || namesNumber(heard, o.n, lang);
}

/** The dialog's words as the screen shows them: its title, then its question. */
export function dialogText(dialog: Pick<VoiceDialog, 'title' | 'question'>): string {
  return dialog.question === undefined ? dialog.title : `${dialog.title}\n${dialog.question}`;
}

/** What the voice reads out for the dialog's request: never the screen's words as they are. */
export function spokenRequest(dialog: VoiceDialog): string {
  return dialog.spoken ?? sayable(dialogText(dialog));
}

/**
 * The dialog's options as the voice reads them out: each label through the request's per-word rule (a path as its last
 * part, a word that may hold a secret as "…"), never the screen's words as they are.
 */
export function spokenOptions(dialog: VoiceDialog): string {
  return dialog.options.map((o) => sayable(o.label)).join(', ');
}

function whichOption(dialog: VoiceDialog): Action[] {
  return [say('whichOption', { options: spokenOptions(dialog) })];
}

function inDialog(intent: Intent, dialog: VoiceDialog, heard: string, lang: VoiceLang, recent: readonly string[], known: readonly string[]): Action[] {
  switch (intent.intent) {
    case 'tell':
      // Menus and multi-select lists are answered on the screen; so is a tell there.
      return dialog.wait === 'menu' ? [say('needsScreen')] : [say('answerFirst', { question: spokenRequest(dialog) })];
    case 'stop': {
      if (dialog.wait !== 'permission' && dialog.wait !== 'plan') return [say('needsScreen')];
      const no = dialog.options.find((o) => !o.field && norm(o.label) === 'no');
      return no ? [{ do: 'choose', n: no.n }] : [say('needsScreen')];
    }
    case 'answer':
      return answer(intent, dialog, heard, lang, recent, known);
    default:
      return [say('stillOpen', { question: spokenRequest(dialog) }, true)];
  }
}

function answer(intent: Extract<Intent, { intent: 'answer' }>, dialog: VoiceDialog, heard: string, lang: VoiceLang, recent: readonly string[], known: readonly string[]): Action[] {
  if (dialog.wait === 'menu' || dialog.several) return [say('needsScreen')];
  const picked = match(dialog.options, intent.option);
  if (!picked) return whichOption(dialog);
  const label = norm(picked.label);
  const choose = (o: Option): Action[] =>
    [{ do: 'choose', n: o.n, ...(o.field ? { text: messageFor(heard, intent.text, recent, known) } : {}) }];
  // On a permission or a plan every option but a No (or, on a plan, a request for changes) approves something; on a
  // question only a Yes does.
  const outcome = choiceOutcome(dialog.wait, picked.label);
  if (outcome === 'declined' || outcome === 'replan') return choose(picked);
  // Any other answer to a question goes on Claude's turn too: the words must name it (an option taking text carries
  // them), or be a clear yes to the brain's pick.
  if (outcome === 'ok') return picked.field || names(heard, picked, lang, known) || clearYes(heard, lang) ? choose(picked) : whichOption(dialog);

  const plain = dialog.options.find((o) => !o.field && (norm(o.label) === 'yes' || norm(o.label) === 'sì'));
  if (picked === plain) return clearYes(heard, lang) ? choose(picked) : whichOption(dialog);

  const remember = REMEMBER.test(label);
  const auto = AUTO.test(label);
  const manual = !auto && MANUAL.test(label);
  const persistent = !remember && PERSISTENT.test(label);
  // A label that does not start with Yes (Proceed, Allow once) has no qualifier to name: a clear yes is enough.
  if (!remember && !auto && !manual && !persistent && !YES_LABEL.test(label)) return clearYes(heard, lang) ? choose(picked) : whichOption(dialog);

  // A qualified yes needs its qualifier said, and no other; otherwise the plain Yes, if the person's yes is clear.
  const named = remember
    ? dontAskAgain(heard, lang) && clearYes(withoutDontAsk(heard, lang), lang)
    : persistent ? false
    : auto ? namesAutoMode(heard, lang) && !namesManual(heard, lang) && clearYes(withoutAutoMode(heard, lang), lang)
    : manual && namesManual(heard, lang) && !namesAutoMode(heard, lang) && clearYes(withoutManual(heard, lang), lang);
  if (named) return choose(picked);
  if (plain && clearYes(withoutDontAsk(heard, lang), lang)) return choose(plain);
  return whichOption(dialog);
}

/**
 * The follow-up of a stop: the brain's text only when it is a close copy of a tail of what was heard and carries the
 * same negations as everything heard; otherwise the whole heard text.
 */
function followUp(then: string | undefined, heard: string, known: readonly string[]): string | undefined {
  if (!then) return undefined;
  if (negationCount(then) !== negationCount(heard)) return heard;
  const tokens = heard.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    if (closeEnough(tokens.slice(i).join(' '), then, known)) return then;
  }
  return heard;
}

/** What to do for an intent in the session's live state. Returns actions only; nothing is sent from here. */
export function route(intent: Intent, state: LiveState, heard: string, lang: VoiceLang, recent: readonly string[] = [], known: readonly string[] = []): Action[] {
  if (state.kind === 'ended') return [say('sessionClosed')];
  if (state.kind === 'dialog') return inDialog(intent, state.dialog, heard, lang, recent, known);
  const working = state.kind === 'working';
  switch (intent.intent) {
    case 'tell':
      return [{ do: 'send', text: messageFor(heard, intent.message, recent, known), midTurn: working }];
    case 'answer':
      return [{ do: 'send', text: heard, midTurn: working }];
    case 'stop': {
      const then = followUp(intent.then, heard, known);
      if (working) return [then ? { do: 'interrupt', then } : { do: 'interrupt' }];
      // The drop says what came of it (dropped, nothing there, text left in the prompt): no phrase of its own here.
      if (state.queued) return then ? [{ do: 'drop-queued' }, { do: 'send', text: then, midTurn: false }] : [{ do: 'drop-queued' }];
      return [then ? { do: 'send', text: then, midTurn: false } : say('nothingToStop')];
    }
    default:
      return [];
  }
}
