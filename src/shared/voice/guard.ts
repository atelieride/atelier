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
  it: [
    'no', 'non', 'aspetta', 'ma', 'però', 'anzi', 'fermo', 'forse', 'un attimo', 'stop', 'ferma', 'fermati', 'basta',
    'annulla', 'mai', 'senza', 'credo', 'penso', 'magari', 'solo'
  ],
  en: [
    'no', 'not', "don't", 'dont', 'wait', 'but', 'hold on', 'actually', 'maybe', 'stop', 'cancel', 'never', 'without',
    "doesn't", 'doesnt', "can't", 'cant', "won't", 'wont', 'guess', 'think', 'perhaps', 'probably', 'only'
  ]
};
/** Words that go with a yes without changing it: go-ahead words and fillers. */
const GO_AHEAD: Record<VoiceLang, readonly string[]> = {
  it: ['vai', 'procedi', 'pure', 'continua', 'avanti', 'fallo', 'fai pure', 'approva', 'consenti', 'conferma'],
  en: ['go', 'ahead', 'on', 'proceed', 'continue', 'do it', 'approve', 'allow', 'confirm']
};
const YES_FILLERS = ['ehm', 'mmm', 'uhm', 'grazie', 'thanks', 'please', 'perfetto', 'ok', 'okay', 'bene', 'e', 'and'];
/** Words that command a stop; they do not count as a negation of what follows. */
const STOP_WORDS = ['stop', 'ferma', 'fermati', 'fermo', 'basta'];
/** The only words a cleaned text may add: short articles, prepositions and conjunctions. */
const FUNCTION_WORDS: Record<VoiceLang, readonly string[]> = {
  it: ['il', 'lo', 'la', 'le', 'un', 'uno', 'una', 'di', 'del', 'dei', 'che', 'per', 'con', 'su', 'da', 'in', 'tra', 'fra', 'e', 'o', 'a', 'i', 'al', 'ai'],
  en: ['the', 'a', 'an', 'of', 'and', 'or', 'to', 'for', 'in', 'on', 'at', 'by', 'my', 'it']
};
/** Articles and "of" forms: the only function words a cleaned text may drop (connectives and directions carry meaning). */
const DROPPABLE_ARTICLES = ['il', 'lo', 'la', 'le', 'un', 'uno', 'una', 'di', 'del', 'della', 'dei', 'delle', 'i', 'the', 'a', 'an', 'of'];
/** Hesitations and fillers a cleaned text may drop. */
const DROPPABLE_FILLERS: Record<VoiceLang, readonly string[]> = {
  it: ['ehm', 'uhm', 'mmm', 'cioè', 'tipo', 'allora', 'dunque', 'ecco', 'praticamente', 'insomma'],
  en: ['um', 'uh', 'uhm', 'er', 'basically', 'actually']
};
/**
 * Words a spoken sentence may open with that tie it to what came before ("E abbiamo…", "And is…"): the request reads
 * the same without them, so a cleaned text may drop one as the sentence's first word. Inside the sentence a connective
 * joins two requests and stays; "ma" and "but" count as negations and always stay.
 */
const LEAD_INS: Record<VoiceLang, readonly string[]> = {
  it: ['e', 'ed', 'quindi', 'ok', 'okay', 'senti'],
  en: ['and', 'so', 'ok', 'okay']
};
/** Terms the voice hears often and a spoken correction may respell toward. */
export const VOICE_TERMS: readonly string[] = [
  'Claude', 'CLAUDE.md', 'Atelier', 'pull request', 'commit', 'branch', 'merge', 'push', 'pull', 'rebase', 'test', 'tests',
  'build', 'deploy', 'diff', 'issue', 'PR'
];
const DONT_ASK: Record<VoiceLang, readonly string[]> = {
  it: ['non chiedermelo più', 'non chiedermelo piu', 'non chiedermi più', 'non chiedermi piu', 'non chiedere più', 'non chiedere piu', 'non chiederlo più', 'non chiederlo piu'],
  en: ["don't ask again", "don't ask me again", 'do not ask again', "don't ask me anymore", "don't ask anymore"]
};
const AUTO_MODE: Record<VoiceLang, readonly string[]> = {
  it: ['auto', 'automatico', 'automatica', 'modalità automatica'],
  en: ['auto', 'automatic', 'automatically']
};
/** Approving each edit oneself, as the plan approval's "manually approve edits" asks. */
const MANUAL: Record<VoiceLang, readonly string[]> = {
  it: ['manualmente', 'manuale', 'a mano', 'approvo io', 'le approvo io', 'li approvo io', 'le approvo una a una', 'decido io'],
  en: ['manually', 'manual', 'myself', "i'll approve", 'i will approve', 'by hand', 'one by one']
};
/** Words that go with naming the manual way without changing the yes: "them", "the edits". */
const MANUAL_EXTRA = ['le', 'li', 'io', 'modifiche', 'them', 'the', 'edits', 'each', 'one', 'approve', 'approvo'];
/** An option said by its number: the digit, the number word, the ordinal (1–9). */
const NUMBERS: Record<VoiceLang, readonly (readonly string[])[]> = {
  it: [
    ['uno', 'una', 'primo', 'prima'], ['due', 'secondo', 'seconda'], ['tre', 'terzo', 'terza'], ['quattro', 'quarto', 'quarta'],
    ['cinque', 'quinto', 'quinta'], ['sei', 'sesto', 'sesta'], ['sette', 'settimo', 'settima'], ['otto', 'ottavo', 'ottava'],
    ['nove', 'nono', 'nona']
  ],
  en: [
    ['one', 'first'], ['two', 'second'], ['three', 'third'], ['four', 'fourth'], ['five', 'fifth'], ['six', 'sixth'],
    ['seven', 'seventh'], ['eight', 'eighth'], ['nine', 'ninth']
  ]
};

/** The words as written, trimmed of punctuation at their ends, with their case. */
function rawTokens(text: string): string[] {
  return text
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter(Boolean);
}

/** Tokens a spoken correction must keep as they are: numbers, file names, identifiers. */
function exactTokens(text: string): string[] {
  return rawTokens(text).filter((t) => /\d|[._/\\-]|[a-z][A-Z]/.test(t)).sort();
}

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

function fold(word: string): string {
  return word.normalize('NFD').replace(/\p{M}/gu, '');
}

const FOLDED_NEGATIONS = ALL_NEGATIONS.map(fold);

/** How many negation words the text carries; command words of a stop do not count. */
export function negationCount(text: string): number {
  return words(text).filter((w) => ALL_NEGATIONS.includes(w) && !STOP_WORDS.includes(w)).length;
}

/**
 * Whether the cleaned words can be aligned to the heard words with few edits, each one allowed: dropping a heard
 * filler, function word or repeated word, adding a short function word, or respelling a word (toward a known term, or by one edit of a long word).
 */
function alignable(h: string[], c: string[], known: Set<string>, functionWords: Set<string>): boolean {
  const droppable = new Set([...DROPPABLE_ARTICLES, ...[...DROPPABLE_FILLERS.it, ...DROPPABLE_FILLERS.en].map(fold)]);
  const leadIns = new Set([...LEAD_INS.it, ...LEAD_INS.en].map(fold));
  const limit = Math.max(2, Math.ceil(h.length * 0.25));
  const INF = Number.POSITIVE_INFINITY;
  const replaceable = (hw: string, cw: string): boolean => {
    if (/\d/.test(hw) || /\d/.test(cw) || FOLDED_NEGATIONS.includes(hw) || FOLDED_NEGATIONS.includes(cw)) return false;
    const d = editDistance([...hw], [...cw]);
    if (known.has(cw) && !known.has(hw) && d <= Math.max(2, Math.floor(cw.length / 3))) return true;
    return d === 1 && hw.length >= 6 && cw.length >= 6;
  };
  const dp: number[][] = Array.from({ length: h.length + 1 }, () => new Array<number>(c.length + 1).fill(INF));
  dp[0]![0] = 0;
  for (let i = 0; i <= h.length; i++) {
    for (let j = 0; j <= c.length; j++) {
      const here = dp[i]![j]!;
      if (here === INF) continue;
      const hw = h[i];
      const cw = c[j];
      const relax = (ni: number, nj: number, cost: number): void => {
        if (here + cost < dp[ni]![nj]!) dp[ni]![nj] = here + cost;
      };
      if (hw !== undefined && cw !== undefined && hw === cw) relax(i + 1, j + 1, 0);
      if (hw !== undefined && (droppable.has(hw) || (i > 0 && h[i - 1] === hw) || (i === 0 && leadIns.has(hw)))) relax(i + 1, j, 1);
      if (cw !== undefined && functionWords.has(cw)) relax(i, j + 1, 1);
      if (hw !== undefined && cw !== undefined && hw !== cw && replaceable(hw, cw)) relax(i + 1, j + 1, 1);
    }
  }
  return dp[h.length]![c.length]! <= limit;
}

/**
 * Whether the cleaned text is only a correction of what was heard: no extra sentence, no negation lost or added,
 * numbers and identifiers kept (or respelt toward a name in `known`), a similar length, and every other change a word
 * dropped (only a filler, function word or repeat), a short function word added, or a respelling toward a known term or by one edit of a long word.
 */
export function closeEnough(heard: string, cleaned: string, known: readonly string[] = []): boolean {
  const h = words(heard).map(fold);
  const c = words(cleaned).map(fold);
  if (h.length === 0 || c.length === 0) return false;
  if (sentences(cleaned) > sentences(heard)) return false;
  if (countMatches(c, FOLDED_NEGATIONS) !== countMatches(h, FOLDED_NEGATIONS)) return false;

  const knownTokens = known.flatMap((k) => rawTokens(k)).map((t) => fold(t.toLowerCase()));
  const heardExact = exactTokens(heard);
  const unmatchedCleaned: string[] = [];
  for (const t of exactTokens(cleaned)) {
    const at = heardExact.indexOf(t);
    if (at >= 0) heardExact.splice(at, 1);
    else unmatchedCleaned.push(t);
  }
  if (unmatchedCleaned.length !== heardExact.length) return false;
  for (const t of unmatchedCleaned) {
    const at = heardExact.findIndex((x) => editDistance([...x.toLowerCase()], [...t.toLowerCase()]) <= Math.max(2, Math.floor(t.length / 3)));
    if (at < 0 || !knownTokens.includes(fold(t.toLowerCase()))) return false;
    heardExact.splice(at, 1);
  }

  const knownWords = new Set([...VOICE_TERMS, ...known].flatMap((k) => words(k)).map(fold));
  const functionWords = new Set([...FUNCTION_WORDS.it, ...FUNCTION_WORDS.en].map(fold));
  if (!alignable(h, c, knownWords, functionWords)) return false;
  const hl = h.join(' ').length;
  const cl = c.join(' ').length;
  return cl >= hl * 0.7 && cl <= hl * 1.3;
}

/**
 * The cleaned text when it is close to what was just heard or to one of the last two utterances (a yes to "Want me to
 * ask Claude?" sends the question asked before), else the words as heard.
 */
export function messageFor(heard: string, cleaned: string | undefined, recent: readonly string[] = [], known: readonly string[] = []): string {
  if (!cleaned) return heard;
  if (closeEnough(heard, cleaned, known)) return cleaned;
  // Only a bare yes ("Want me to ask Claude?" → "yes") stands for an earlier utterance.
  if (!bareYes(heard, 'it') && !bareYes(heard, 'en')) return heard;
  if (recent.slice(-2).some((r) => closeEnough(r, cleaned, known))) return cleaned;
  return heard;
}

/** Whether every word is a yes word, a go-ahead word or a filler. */
function onlyYesWords(ws: string[], lang: VoiceLang): boolean {
  const allowed = new Set([...AFFIRMATIVE[lang], ...GO_AHEAD[lang]].flatMap((e) => words(e)).concat(YES_FILLERS));
  return ws.length > 0 && ws.every((w) => allowed.has(w));
}

/** A yes: an affirmative word, with nothing but go-ahead words and fillers around it, and no negation or question. */
export function clearYes(text: string, lang: VoiceLang): boolean {
  if (text.trimEnd().endsWith('?')) return false;
  const ws = words(withoutDontAsk(text, lang));
  if (ws.some((w) => ALL_NEGATIONS.includes(w)) || hasPhrase(ws, NEGATION.it) || hasPhrase(ws, NEGATION.en)) return false;
  return onlyYesWords(ws, lang) && hasPhrase(ws, AFFIRMATIVE[lang]);
}

/** Nothing but yes words, go-ahead words and fillers: a yes that names nothing more. */
export function bareYes(text: string, lang: VoiceLang): boolean {
  return onlyYesWords(words(text), lang);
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

/** Approving the edits oneself named ("manually", "le approvo io"). */
export function namesManual(text: string, lang: VoiceLang): boolean {
  return hasPhrase(words(text), MANUAL[lang]);
}

/** The text without the words that name the manual way, so they do not count against the yes around them. */
export function withoutManual(text: string, lang: VoiceLang): string {
  const drop = new Set([...MANUAL[lang].flatMap((w) => words(w)), ...MANUAL_EXTRA]);
  return words(text).filter((w) => !drop.has(w)).join(' ');
}

/** Words that go with an option's number: "la seconda", "option two", "the second one". */
const NUMBER_EXTRA = ['la', 'il', 'l', 'lo', 'quella', 'opzione', 'numero', 'the', 'that', 'option', 'number', 'one'];

/**
 * Option `n` said by its number (its digit, number word or ordinal) and nothing else but yes words and fillers: a
 * number inside a sentence ("in two minutes") names no option.
 */
export function namesNumber(text: string, n: number, lang: VoiceLang): boolean {
  const own = [String(n), ...(NUMBERS[lang][n - 1] ?? [])];
  const ws = words(text);
  const allowed = new Set([...own, ...NUMBER_EXTRA, ...AFFIRMATIVE[lang].flatMap((e) => words(e)), ...YES_FILLERS]);
  return ws.some((w) => own.includes(w)) && ws.every((w) => allowed.has(w));
}

/** Whether the words carry `phrase` whole, word by word, and take nothing back. */
export function saysPhrase(text: string, phrase: string): boolean {
  return negationCount(text) === 0 && hasPhrase(words(text), [phrase]);
}

/** The text without the words that name auto mode, so they do not count against the yes around them. */
export function withoutAutoMode(text: string, lang: VoiceLang): string {
  const drop = new Set([...AUTO_MODE[lang].flatMap((w) => words(w)), 'mode', 'modalità', 'in', 'use', 'usa', 'con']);
  return words(text).filter((w) => !drop.has(w)).join(' ');
}
