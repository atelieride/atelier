/** The language the voice listens and speaks in. */
export type VoiceLang = 'it' | 'en';

/** The configured language; "system" follows the locale: Italian for `it…`, English otherwise. */
export function voiceLang(setting: 'system' | 'it' | 'en', systemLocale: string): VoiceLang {
  if (setting !== 'system') return setting;
  return /^it(?:[-_]|$)/i.test(systemLocale.trim()) ? 'it' : 'en';
}

/** The recognizer locale for a language. */
export function voiceLocale(lang: VoiceLang): 'it-IT' | 'en-US' {
  return lang === 'it' ? 'it-IT' : 'en-US';
}
