// Choosing the ElevenLabs voice: the account's list, the voice language's own voices first, and the default the picker
// falls back to when the saved voice isn't in the account.
import type { VoiceVoice } from '@shared/api';
import { DEFAULT_SETTINGS } from '@shared/settings';

const speaks = (v: VoiceVoice, lang: 'it' | 'en') => v.langs.some((l) => l.toLowerCase().startsWith(lang));
const byName = (a: VoiceVoice, b: VoiceVoice) => a.name.localeCompare(b.name);

/** The voices that speak the language, and the others, each by name. */
export function groupVoices(list: readonly VoiceVoice[], lang: 'it' | 'en'): { mine: VoiceVoice[]; others: VoiceVoice[] } {
  return { mine: list.filter((v) => speaks(v, lang)).sort(byName), others: list.filter((v) => !speaks(v, lang)).sort(byName) };
}

/**
 * The voice to use: the saved one when the account has it; else the default voice, Rossana, when it does (by her id, or
 * by her name: a library voice copied into an account gets an id of its own); else the first voice for the language;
 * else the first. Null for an empty list.
 */
export function pickVoice(list: readonly VoiceVoice[], lang: 'it' | 'en', saved: string): string | null {
  if (list.some((v) => v.id === saved)) return saved;
  const rossana = list.find((v) => v.id === DEFAULT_SETTINGS.voiceElevenVoice) ?? list.find((v) => /rossana/i.test(v.name));
  return (rossana ?? groupVoices(list, lang).mine[0] ?? list[0])?.id ?? null;
}
