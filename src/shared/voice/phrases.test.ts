import { describe, expect, it } from 'vitest';
import { FILLERS, PHRASES, phrase, permissionLead, type PhraseKey } from './phrases';

describe('voice phrases', () => {
  it('every language has every phrase and a filler list', () => {
    const keys = Object.keys(PHRASES.en) as PhraseKey[];
    expect(keys.length).toBeGreaterThan(15);
    for (const lang of ['it', 'en'] as const) {
      expect(Object.keys(PHRASES[lang]).sort()).toEqual([...keys].sort());
      for (const k of keys) expect(PHRASES[lang][k].trim().length).toBeGreaterThan(0);
      expect(FILLERS[lang].length).toBeGreaterThan(0);
    }
    expect(FILLERS.it).toEqual(['Ok.', 'Vediamo…', 'Allora…']);
    expect(FILLERS.en).toEqual(['Okay.', 'Let me see…', 'So…']);
  });
  it('fills placeholders and leaves no brace behind', () => {
    expect(phrase('en', 'stillOpen', { question: 'Run npm test?' })).toContain('Run npm test?');
    expect(phrase('it', 'whichOption', { options: 'Sì, No' })).toContain('Sì, No');
    for (const lang of ['it', 'en'] as const) {
      for (const k of Object.keys(PHRASES[lang]) as PhraseKey[]) {
        expect(phrase(lang, k, { question: 'q', options: 'o', tool: 't' })).not.toMatch(/[{}]/);
        expect(phrase(lang, k)).not.toMatch(/[{}]/);
      }
    }
  });
  it('has the words for an action that did not go through and for a request not named', () => {
    expect(phrase('en', 'didntGoThrough')).toMatch(/look at the screen/);
    expect(phrase('it', 'didntGoThrough')).toMatch(/schermo/);
    expect(phrase('it', 'mayHaveAnswered', { tool: phrase('it', 'thatRequest') })).toBe('Claude potrebbe aver già risposto a quella richiesta.');
    expect(phrase('en', 'mayHaveAnswered', { tool: phrase('en', 'thatRequest') })).toBe('Claude may have already answered that request.');
  });
  it('keeps a brace that comes from the arguments', () => {
    expect(phrase('en', 'stillOpen', { question: 'Use {x}?' })).toBe('Claude is still waiting for an answer: Use {x}?');
  });
  it('leads a permission with the tool and its target', () => {
    expect(permissionLead('acme_admin', 'add_credits')).toBe('acme_admin, add_credits:');
    expect(permissionLead('Bash', 'npm test')).toBe('Bash, npm test:');
    expect(permissionLead('Bash', null)).toBe('Bash:');
  });
});
