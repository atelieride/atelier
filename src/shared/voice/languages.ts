/** The language the voice listens and speaks in. */
export type VoiceLang = 'it' | 'en';

/** The configured language; "system" follows the locale: Italian for `it…`, English otherwise. */
export function voiceLang(setting: 'system' | 'it' | 'en', systemLocale: string): VoiceLang {
  if (setting !== 'system') return setting;
  return /^it(?:[-_]|$)/i.test(systemLocale.trim()) ? 'it' : 'en';
}

/**
 * Words a sentence doesn't end on, per language: conjunctions, prepositions and articles. Words that stop on one are a
 * sentence the person is still putting together ("vorrei che…", a pause to think), so the voice waits longer before it
 * takes them as said. Words that do end sentences often are left out ("perché", "però", "dai", "this", "on", "so").
 */
export const HANGING_WORDS: Readonly<Record<VoiceLang, readonly string[]>> = {
  it: [
    'e', 'ed', 'o', 'oppure', 'ma', 'che', 'quindi', 'cioè', 'tipo', 'se', 'quando', 'mentre',
    'di', 'del', 'dello', 'della', 'dei', 'degli', 'delle', 'a', 'al', 'allo', 'alla', 'ai', 'agli', 'alle',
    'da', 'dal', 'dallo', 'dalla', 'dalle', 'in', 'nel', 'nello', 'nella', 'nei', 'negli', 'nelle',
    'con', 'col', 'sul', 'sullo', 'sulla', 'sui', 'sugli', 'sulle', 'per', 'tra',
    'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'mi', 'ti', 'ci', 'vi', 'non'
  ],
  en: ['and', 'or', 'but', 'because', 'if', 'when', 'while', 'than', 'the', 'a', 'an', 'to', 'of', 'for', 'from', 'with', 'into', 'my', 'your', 'our', 'their', 'its']
};

/** The recognizer locale for a language. */
export function voiceLocale(lang: VoiceLang): 'it-IT' | 'en-US' {
  return lang === 'it' ? 'it-IT' : 'en-US';
}
