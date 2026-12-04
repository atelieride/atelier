import { describe, expect, it } from 'vitest';
import { VOICE_TERMS, clearYes, closeEnough, dontAskAgain, messageFor, namesAutoMode } from './guard';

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
  it('lets a spoken lead-in go: a sentence starting "E", "Quindi", "Ok", "And", "So" says the same without it', () => {
    expect(closeEnough('E abbiamo delle sessioni di cloud aperte che stanno lavorando qualcosa.',
      'Abbiamo delle sessioni di Claude aperte che stanno lavorando a qualcosa?', VOICE_TERMS)).toBe(true);
    expect(closeEnough('quindi i test sono passati', 'I test sono passati?')).toBe(true);
    expect(closeEnough('ok lancia i test', 'Lancia i test.')).toBe(true);
    expect(closeEnough('and is the build green on main', 'Is the build green on main?')).toBe(true);
    expect(closeEnough('so what changed in the last commit', 'What changed in the last commit?')).toBe(true);
  });
  it('keeps a connective inside the sentence: there it joins two requests', () => {
    expect(closeEnough('fai il commit e il push', 'Fai il commit il push.')).toBe(false);
    expect(closeEnough('run the tests and the lint', 'Run the tests the lint.')).toBe(false);
  });
  it('keeps a leading "ma" or "but": they count as negations', () => {
    expect(closeEnough('ma i test sono passati', 'I test sono passati?')).toBe(false);
    expect(closeEnough('but did the tests pass', 'Did the tests pass?')).toBe(false);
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

describe('clearYes refuses a retraction, a hedge or a question', () => {
  it('refuses a yes followed by a stop or a cancel', () => {
    for (const w of ['ok stop', 'sì fermati', 'sì ferma', 'sì basta', 'sì annulla', 'sì mai', 'sì senza', 'sì, solo il primo']) {
      expect(clearYes(w, 'it'), w).toBe(false);
    }
    for (const w of ['yes cancel that', 'yes dont', 'yes doesnt', 'yes cant', 'yes wont', 'yes never', 'yes without', 'yes only the first']) {
      expect(clearYes(w, 'en'), w).toBe(false);
    }
  });
  it('refuses a hedged yes', () => {
    for (const w of ['sì credo', 'sì penso', 'sì magari']) expect(clearYes(w, 'it'), w).toBe(false);
    for (const w of ['yes I guess', 'yes I think', 'yes perhaps', 'yes probably']) expect(clearYes(w, 'en'), w).toBe(false);
  });
  it('refuses a question', () => {
    expect(clearYes('is it ok?', 'en')).toBe(false);
    expect(clearYes('are you sure', 'en')).toBe(false);
    expect(clearYes('ok?', 'en')).toBe(false);
    expect(clearYes('va bene?', 'it')).toBe(false);
    expect(clearYes('sei sicuro', 'it')).toBe(false);
  });
  it('still accepts the plain yeses', () => {
    for (const w of ['sì sì', 'sì vai', 'ok procedi']) expect(clearYes(w, 'it'), w).toBe(true);
    for (const w of ['yes go ahead', 'do it']) expect(clearYes(w, 'en'), w).toBe(true);
  });
  it('refuses a retraction after the yes', () => {
    expect(clearYes('sì, no aspetta', 'it')).toBe(false);
    expect(clearYes('sì no', 'it')).toBe(false);
  });
});

describe('closeEnough keeps the meaning', () => {
  it('refuses a changed number or identifier', () => {
    expect(closeEnough('apri la tab 3', 'apri la tab 5')).toBe(false);
    expect(closeEnough('apri il file route.ts', 'apri il file router.ts')).toBe(false);
    expect(closeEnough('apri la tab 3', 'apri la tab 3')).toBe(true);
  });
  it('refuses an added negation', () => {
    expect(closeEnough('cancella il file', 'non cancella il file')).toBe(false);
  });
  it('refuses a lost can\'t, never or senza', () => {
    expect(closeEnough("i can't open it", 'i open it')).toBe(false);
    expect(closeEnough('mai cancellare il file', 'cancellare il file')).toBe(false);
    expect(closeEnough('fallo senza test', 'fallo test')).toBe(false);
  });
});

describe('closeEnough refuses words of its own', () => {
  it('refuses a swapped content word', () => {
    expect(closeEnough('aggiungi il file', 'rimuovi il file')).toBe(false);
    expect(closeEnough('open the file', 'delete the file')).toBe(false);
  });
  it('still accepts spelling fixes and dropped fillers', () => {
    expect(closeEnough('apri una pool requeste', 'apri una pull request')).toBe(true);
    expect(closeEnough('ehm apri il file', 'apri il file')).toBe(true);
    expect(closeEnough('uh open the file', 'open the file')).toBe(true);
  });
});

describe('messageFor and recent utterances', () => {
  it('only a bare yes resolves to an earlier utterance', () => {
    expect(messageFor('cancella tutto', 'perché i test falliscono?', ['perché i test falliscono?'])).toBe('cancella tutto');
    expect(messageFor('cancella tutto', 'cancella il database', ['cancella il database'])).toBe('cancella tutto');
    expect(messageFor('ehm sì', 'perché i test falliscono?', ['perché i test falliscono?'])).toBe('perché i test falliscono?');
  });
});

describe('clearYes is an allowlist', () => {
  it('refuses a yes followed by anything outside the yes words', () => {
    for (const w of ['yes, however', 'yes though', 'yes unless', 'ok, nope', 'yes nah', 'ok is that fine', 'sì, apri la pull request']) {
      expect(clearYes(w, w.startsWith('sì') ? 'it' : 'en'), w).toBe(false);
    }
  });
  it('accepts yes words, go-ahead words and fillers only', () => {
    for (const w of ['sì vai', 'ok procedi', 'sì sì', 'sì, procedi pure', 'va bene', "d'accordo", 'sì, grazie', 'sì, non chiedermelo più']) {
      expect(clearYes(w, 'it'), w).toBe(true);
    }
    for (const w of ['yes go ahead', 'yes please', 'yes, proceed', 'yeah allow it']) expect(clearYes(w, 'en'), w).toBe(true);
  });
});

describe('closeEnough is structural', () => {
  it('refuses a swapped short content word', () => {
    const pairs: [string, string][] = [
      ['push the branch', 'pull the branch'], ['send the file', 'read the file'], ['turn it on', 'turn it off'],
      ['run the tests', 'rm the tests'], ['make the file', 'take the file'], ['save the file', 'move the file']
    ];
    for (const [h, c] of pairs) expect(closeEnough(h, c), `${h} -> ${c}`).toBe(false);
  });
  it('accepts a respelling toward a known term or by a single edit of a long word', () => {
    expect(closeEnough('apri una pool requeste', 'apri una pull request')).toBe(true);
    expect(closeEnough('sistemma i test', 'sistema i test')).toBe(true);
    expect(VOICE_TERMS).toContain('pull request');
  });
  it('accepts a respelling toward a name the session knows', () => {
    expect(closeEnough('apri il file roter.ts', 'apri il file router.ts')).toBe(false);
    expect(closeEnough('apri il file roter.ts', 'apri il file router.ts', ['router.ts'])).toBe(true);
  });
  it('accepts added function words and dropped words', () => {
    expect(closeEnough('apri il file router', 'apri il file di router')).toBe(true);
    expect(closeEnough('ehm apri il file', 'apri il file')).toBe(true);
  });
});

describe('closeEnough drops only fillers, function words and repeats', () => {
  it('refuses to drop a qualifier', () => {
    const pairs: [string, string][] = [
      ['delete the branch unless merged', 'delete the branch merged'],
      ['delete everything except the tests folder', 'delete everything the tests folder'],
      ['skip the tests and deploy', 'the tests and deploy'],
      ['apri il file prima di cancellare', 'apri il file cancellare'],
      ['delete the old branch instead', 'delete the old branch']
    ];
    for (const [h, c] of pairs) expect(closeEnough(h, c), `${h} -> ${c}`).toBe(false);
  });
  it('accepts dropping a filler or a repeated word', () => {
    expect(closeEnough('ehm apri il file', 'apri il file')).toBe(true);
    expect(closeEnough('um open the file', 'open the file')).toBe(true);
    expect(closeEnough('apri il il file', 'apri il file')).toBe(true);
    expect(closeEnough('open the the file', 'open the file')).toBe(true);
  });
});

describe('closeEnough keeps connectives and direction words', () => {
  it('refuses to drop or swap them', () => {
    const pairs: [string, string][] = [
      ['delete the branch or the tag', 'delete the branch and the tag'],
      ['cancella il file o la cartella', 'cancella il file la cartella'],
      ['turn on the lights', 'turn the lights'],
      ['delete files like this one', 'delete files this one'],
      ['run the tests as well', 'run the tests as']
    ];
    for (const [h, c] of pairs) expect(closeEnough(h, c), `${h} -> ${c}`).toBe(false);
  });
  it('still drops articles, fillers and repeats', () => {
    expect(closeEnough('apri tipo il file', 'apri il file')).toBe(true);
    expect(closeEnough('ehm apri il file', 'apri il file')).toBe(true);
    expect(closeEnough('apri il il file', 'apri il file')).toBe(true);
    expect(closeEnough('open the file router', 'open file router')).toBe(true);
  });
});
