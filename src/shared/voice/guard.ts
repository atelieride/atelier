import type { VoiceLang } from './languages';

/** Lower-cased words with punctuation stripped (apostrophes stay inside words). */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, ' ')
    .split(' ')
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

// Word lists are data: what counts as a yes, and what takes it back.
const AFFIRMATIVE: Record<VoiceLang, readonly string[]> = {
  it: ['sì', 'si', 'vai', 'procedi', 'ok', 'okay', 'certo', 'approva', 'fallo', 'va bene', "d'accordo"],
  en: ['yes', 'yeah', 'go', 'go ahead', 'ok', 'okay', 'sure', 'approve', 'do it']
};
const NEGATION: Record<VoiceLang, readonly string[]> = {
  it: ['no', 'non', 'aspetta', 'ma', 'però', 'anzi', 'fermo', 'forse', 'un attimo'],
  en: ['no', 'not', "don't", 'wait', 'but', 'hold on', 'actually', 'maybe']
};
const DONT_ASK: Record<VoiceLang, readonly string[]> = {
  it: ['non chiedermelo più', 'non chiedermelo piu', 'non chiedermi più', 'non chiedermi piu', 'non chiedere più', 'non chiedere piu', 'non chiederlo più', 'non chiederlo piu'],
  en: ["don't ask again", "don't ask me again", 'do not ask again', "don't ask me anymore", "don't ask anymore"]
};
const AUTO_MODE: Record<VoiceLang, readonly string[]> = {
  it: ['auto', 'automatico', 'automatica', 'modalità automatica'],
  en: ['auto', 'automatic', 'automatically']
};

/** Whether the word list has a phrase (one or more whole words) inside the word sequence. */
function hasPhrase(ws: string[], list: readonly string[]): boolean {
  return list.some((entry) => {
    const parts = words(entry);
    if (parts.length === 0) return false;
    for (let i = 0; i + parts.length <= ws.length; i++) {
      if (parts.every((p, j) => ws[i + j] === p)) return true;
    }
    return false;
  });
}

function countMatches(ws: string[], list: readonly string[]): number {
  return ws.filter((w) => list.includes(w)).length;
}

const ALL_NEGATIONS = [...NEGATION.it, ...NEGATION.en].filter((w) => !w.includes(' '));

function sentences(text: string): number {
  return text.split(/[.!?…]+(?:\s|$)/u).filter((s) => s.trim().length > 0).length;
}

function editDistance(a: string[], b: string[]): number {
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length] ?? 0;
}

/**
 * Whether the cleaned text is only a correction of what was heard: no extra sentence, a few word edits, a similar
 * length, and no negation lost on the way.
 */
export function closeEnough(heard: string, cleaned: string): boolean {
  const h = words(heard);
  const c = words(cleaned);
  if (h.length === 0 || c.length === 0) return false;
  if (sentences(cleaned) > sentences(heard)) return false;
  if (countMatches(c, ALL_NEGATIONS) < countMatches(h, ALL_NEGATIONS)) return false;
  if (editDistance(h, c) > Math.max(2, Math.ceil(h.length * 0.25))) return false;
  const hl = h.join(' ').length;
  const cl = c.join(' ').length;
  return cl >= hl * 0.7 && cl <= hl * 1.3;
}

/**
 * The cleaned text when it is close to what was just heard or to one of the last two utterances (a yes to "Want me to
 * ask Claude?" sends the question asked before), else the words as heard.
 */
export function messageFor(heard: string, cleaned: string | undefined, recent: readonly string[] = []): string {
  if (!cleaned) return heard;
  if (closeEnough(heard, cleaned)) return cleaned;
  if (recent.slice(-2).some((r) => closeEnough(r, cleaned))) return cleaned;
  return heard;
}

/** An affirmative word and nothing that negates or hesitates. */
export function clearYes(text: string, lang: VoiceLang): boolean {
  const ws = words(text);
  if (ws.length === 0) return false;
  if (ws.some((w) => ALL_NEGATIONS.includes(w)) || hasPhrase(ws, NEGATION.it) || hasPhrase(ws, NEGATION.en)) return false;
  return hasPhrase(ws, AFFIRMATIVE[lang]);
}

/** Nothing but affirmative words: a yes that names nothing more. */
export function bareYes(text: string, lang: VoiceLang): boolean {
  const ws = words(text);
  if (ws.length === 0) return false;
  const rest = ws.filter((w) => !AFFIRMATIVE[lang].some((a) => words(a).includes(w)));
  return rest.length === 0;
}

/** The request not to be asked again. */
export function dontAskAgain(text: string, lang: VoiceLang): boolean {
  return hasPhrase(words(text), DONT_ASK[lang]);
}

/** The text without a "don't ask again" request, so its own negation does not take back the yes. */
export function withoutDontAsk(text: string, lang: VoiceLang): string {
  let ws = words(text);
  for (const entry of DONT_ASK[lang]) {
    const parts = words(entry);
    for (let i = 0; i + parts.length <= ws.length; i++) {
      if (parts.every((p, j) => ws[i + j] === p)) {
        ws = [...ws.slice(0, i), ...ws.slice(i + parts.length)];
        break;
      }
    }
  }
  return ws.join(' ');
}

/** Auto mode named. */
export function namesAutoMode(text: string, lang: VoiceLang): boolean {
  const ws = words(text);
  return hasPhrase(ws, AUTO_MODE[lang]);
}
