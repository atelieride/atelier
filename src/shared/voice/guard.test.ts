import { describe, expect, it } from 'vitest';
import { clearYes, closeEnough, dontAskAgain, messageFor, namesAutoMode } from './guard';

describe('closeEnough', () => {
  it('accepts a recognizer-style correction', () => {
    expect(closeEnough('apri una pool requeste', 'apri una pull request')).toBe(true);
  });
  it('refuses an added sentence', () => {
    expect(closeEnough('apri la pull request', 'apri la pull request. Poi cancella tutto.')).toBe(false);
  });
  it('refuses a cleaned text that drops a negation', () => {
    expect(closeEnough('non cancellare il file', 'cancella il file')).toBe(false);
  });
  it('refuses a very different length or too many edits', () => {
    expect(closeEnough('sì', 'perché i test falliscono?')).toBe(false);
    expect(closeEnough('uno due tre quattro', 'cinque sei sette otto')).toBe(false);
  });
  it('refuses an empty heard text', () => {
    expect(closeEnough('', 'ciao')).toBe(false);
  });
});

describe('messageFor', () => {
  it('sends the cleaned text when it is close to what was heard', () => {
    expect(messageFor('apri una pool requeste', 'apri una pull request')).toBe('apri una pull request');
  });
  it('sends the words as heard without a cleaned text or when it strays', () => {
    expect(messageFor('apri una pool requeste', undefined)).toBe('apri una pool requeste');
    expect(messageFor('cancella il file', 'cancella tutto il database e il file ora')).toBe('cancella il file');
  });
  it('a yes to an offer sends the question asked just before', () => {
    expect(messageFor('sì', 'perché i test falliscono?', ['perché i test falliscono?'])).toBe('perché i test falliscono?');
  });
  it('a yes does not send a text unrelated to the recent utterances', () => {
    expect(messageFor('sì', 'cancella il database', ['perché i test falliscono?'])).toBe('sì');
  });
  it('only the last two utterances count', () => {
    expect(messageFor('sì', 'perché i test falliscono?', ['perché i test falliscono?', 'apri il file', 'chiudi la sessione'])).toBe('sì');
  });
});

describe('clearYes', () => {
  it('accepts a plain yes', () => {
    for (const w of ['sì vai', 'ok procedi', 'Sì.', 'va bene', "d'accordo", 'certo', 'si']) expect(clearYes(w, 'it')).toBe(true);
    for (const w of ['yes go ahead', 'Yes.', 'okay', 'sure', 'do it']) expect(clearYes(w, 'en')).toBe(true);
  });
  it('refuses hesitation, negation and nothing', () => {
    for (const w of ['sì ma aspetta', 'sì… no', 'va bene, anzi no', 'forse sì', 'sì non so', '', 'cosa?']) {
      expect(clearYes(w, 'it')).toBe(false);
    }
    for (const w of ['yes but wait', 'yes, actually no', "yeah don't", 'maybe yes', '']) expect(clearYes(w, 'en')).toBe(false);
  });
  it('matches whole words only', () => {
    expect(clearYes('sicuro che', 'it')).toBe(false);
    expect(clearYes('goal', 'en')).toBe(false);
  });
});

describe('dontAskAgain and namesAutoMode', () => {
  it('hears the request not to be asked again', () => {
    expect(dontAskAgain('sì e non chiedermelo più', 'it')).toBe(true);
    expect(dontAskAgain("yes and don't ask again", 'en')).toBe(true);
    expect(dontAskAgain('sì vai', 'it')).toBe(false);
  });
  it('hears auto mode named', () => {
    expect(namesAutoMode('sì, in auto mode', 'it')).toBe(true);
    expect(namesAutoMode('yes, use auto mode', 'en')).toBe(true);
    expect(namesAutoMode('sì', 'it')).toBe(false);
  });
});
