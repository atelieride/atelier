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
  it('has the words for an action that did not go through and for a request an Enter may have answered', () => {
    expect(phrase('en', 'didntGoThrough')).toMatch(/look at the screen/);
    expect(phrase('it', 'didntGoThrough')).toMatch(/schermo/);
    expect(phrase('it', 'mayHaveAnswered')).toBe('Attenzione: potrebbe aver risposto a una richiesta di permesso.');
    expect(phrase('en', 'mayHaveAnswered')).toBe('Careful: that may have answered a permission request.');
  });
  it('speaks as Claude, in first person: never "Claude is…", "Claude will…"', () => {
    expect(phrase('it', 'willGetToIt')).toBe('Ci arrivo appena finisco questo.');
    expect(phrase('en', 'willGetToIt')).toBe('I’ll get to it as soon as I’ve finished this.');
    expect(phrase('it', 'queued')).toBe('Ci arrivo dopo questo.');
    expect(phrase('en', 'queued')).toBe('I’ll get to it after this.');
    expect(phrase('en', 'answerFirst', { question: 'Run npm test?' })).toBe('First, answer me: Run npm test?');
    expect(phrase('it', 'stillOpen', { question: 'Bash, npm test:' })).toBe('Aspetto ancora una risposta: Bash, npm test:');
    for (const lang of ['it', 'en'] as const) {
      for (const k of Object.keys(PHRASES[lang]) as PhraseKey[]) expect(PHRASES[lang][k]).not.toMatch(/\bClaude (is|will|ci|aspetta|potrebbe|may)\b/);
    }
  });
  it('says what a stop did with the voice\'s own message: dropped, nothing there, or still typed in the prompt', () => {
    expect(phrase('it', 'leftIt')).toBe('Ho tolto il messaggio in coda.');
    expect(phrase('en', 'leftIt')).toBe('I dropped the queued message.');
    expect(phrase('en', 'nothingQueued')).toBe('There’s no queued message.');
    expect(phrase('it', 'nothingQueued')).toBe('Non c’è nessun messaggio in coda.');
    expect(phrase('en', 'stillTyped')).toMatch(/still in the prompt/);
    expect(phrase('en', 'stoppingTyped')).toMatch(/^Stopping\..*still in the prompt/);
    expect(phrase('it', 'stoppingTyped')).toMatch(/^Mi fermo\..*prompt/);
  });
  it('a plan sent back for changes is not "approved"', () => {
    expect(phrase('it', 'replan')).toBe('Ok, rivedo il piano.');
    expect(phrase('en', 'replan')).toBe('Okay, I’ll rework the plan.');
  });
  it('has its own words for a prompt that holds text or isn\'t on screen', () => {
    expect(phrase('en', 'promptHasText')).toMatch(/text in the prompt/);
    expect(phrase('it', 'promptHasText')).toMatch(/testo nel prompt/);
    expect(phrase('en', 'noPrompt')).toMatch(/prompt/);
    expect(phrase('it', 'noPrompt')).toMatch(/prompt/);
  });
  it('says no token-like run from its arguments (they come from the screen)', () => {
    const said = phrase('en', 'answerFirst', { question: 'Bash, curl -H "Authorization: Bearer ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8":' });
    expect(said).not.toContain('ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8');
    expect(said).toContain('curl -H');
  });
  it('keeps a brace that comes from the arguments', () => {
    expect(phrase('en', 'stillOpen', { question: 'Use {x}?' })).toBe('I’m still waiting for an answer: Use {x}?');
  });
  it('asks, rather than states, whether to stay on after a quiet while; and says why it ends when nobody answers', () => {
    expect(phrase('it', 'stayOn')).toBe('Ci sei ancora? Dimmi qualcosa per restare in ascolto.');
    expect(phrase('en', 'stayOn')).toBe('Still there? Say something to keep voice on.');
    expect(phrase('it', 'quietEnd')).toBe('Modalità voce chiusa dopo un po’ di silenzio.');
    expect(phrase('en', 'quietEnd')).toBe('Voice mode stopped after a quiet while.');
  });
  it('has fixed words for what must be heard when the brain can\'t say it', () => {
    expect(phrase('it', 'mayProceed')).toBe('Posso procedere?');
    expect(phrase('en', 'mayProceed')).toBe('Shall I go ahead?');
    expect(phrase('it', 'askingYou')).toBe('Ho una domanda per te: guarda lo schermo.');
    expect(phrase('en', 'askingYou')).toBe('I have a question for you: look at the screen.');
    expect(phrase('it', 'finished')).toBe('Ho finito.');
    expect(phrase('en', 'finished')).toBe('I’m done.');
    expect(phrase('it', 'stoppedOnError')).toBe('Mi sono fermato per un errore: guarda lo schermo.');
    expect(phrase('en', 'stoppedOnError')).toBe('I stopped on an error: look at the screen.');
  });
  it('says when more than one agent may be asking and the screen must answer', () => {
    expect(phrase('it', 'severalOpen')).toBe('Ho più agenti al lavoro: questa rispondila sullo schermo.');
    expect(phrase('en', 'severalOpen')).toBe('I have more than one agent at work: answer this one on the screen.');
  });
  it('leads a permission with the tool and its target', () => {
    expect(permissionLead('acme_admin', 'add_credits')).toBe('acme_admin, add_credits:');
    expect(permissionLead('Bash', 'npm test')).toBe('Bash, npm test:');
    expect(permissionLead('Bash', null)).toBe('Bash:');
  });
});
