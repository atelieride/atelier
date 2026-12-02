import { describe, expect, it } from 'vitest';
import { voiceLang, voiceLocale } from './languages';

describe('voice languages', () => {
  it('follows the system locale when set to system', () => {
    expect(voiceLang('system', 'it-IT')).toBe('it');
    expect(voiceLang('system', 'it')).toBe('it');
    expect(voiceLang('system', 'en-GB')).toBe('en');
    expect(voiceLang('system', 'fr-FR')).toBe('en');
    expect(voiceLang('system', '')).toBe('en');
  });
  it('an explicit setting wins over the system locale', () => {
    expect(voiceLang('it', 'en-US')).toBe('it');
    expect(voiceLang('en', 'it-IT')).toBe('en');
  });
  it('maps a language to its recognizer locale', () => {
    expect(voiceLocale('it')).toBe('it-IT');
    expect(voiceLocale('en')).toBe('en-US');
  });
});
