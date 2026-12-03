import type { VoiceLang } from './languages';

export type PhraseKey =
  | 'ok' | 'queued' | 'willGetToIt' | 'stopping' | 'approved' | 'declined' | 'nothingToStop' | 'leftIt'
  | 'answerFirst' | 'stillOpen' | 'whichOption' | 'needsScreen' | 'repeat' | 'sessionClosed' | 'mayHaveAnswered'
  | 'droppedEdited' | 'stayOn' | 'voiceFallback' | 'brainFailed' | 'hello' | 'didntGoThrough' | 'thatRequest';

/** What the voice says about an action's outcome, per language. Placeholders: {question} {options} {tool}. */
export const PHRASES: Record<VoiceLang, Record<PhraseKey, string>> = {
  it: {
    ok: 'Ok.',
    queued: 'In coda: parte appena Claude ha finito.',
    willGetToIt: 'Claude ci arriva appena può.',
    stopping: 'Mi fermo.',
    approved: 'Fatto, approvato.',
    declined: 'Rifiutato.',
    nothingToStop: 'Non c’è niente da fermare.',
    leftIt: 'Ho lasciato stare il messaggio in coda.',
    answerFirst: 'Prima rispondi a Claude: {question}',
    stillOpen: 'Claude aspetta ancora una risposta: {question}',
    whichOption: 'Quale opzione? {options}',
    needsScreen: 'Questa scegliela sullo schermo.',
    repeat: 'Puoi ripetere?',
    sessionClosed: 'Questa sessione è chiusa.',
    mayHaveAnswered: 'Claude potrebbe aver già risposto a {tool}.',
    droppedEdited: 'Il testo è cambiato prima dell’invio: non l’ho mandato.',
    stayOn: 'Resto su questa sessione.',
    voiceFallback: 'La voce non risponde: uso quella del Mac.',
    brainFailed: 'Non riesco a ragionarci adesso, riprova.',
    hello: 'Sono qui.',
    didntGoThrough: 'Non è andata a buon fine: guarda lo schermo.',
    thatRequest: 'quella richiesta'
  },
  en: {
    ok: 'Okay.',
    queued: 'Queued: it goes as soon as Claude is done.',
    willGetToIt: 'Claude will get to it as soon as it can.',
    stopping: 'Stopping.',
    approved: 'Done, approved.',
    declined: 'Declined.',
    nothingToStop: 'There is nothing to stop.',
    leftIt: 'I left the queued message alone.',
    answerFirst: 'Answer Claude first: {question}',
    stillOpen: 'Claude is still waiting for an answer: {question}',
    whichOption: 'Which option? {options}',
    needsScreen: 'That one needs the screen.',
    repeat: 'Could you say that again?',
    sessionClosed: 'That session is closed.',
    mayHaveAnswered: 'Claude may have already answered {tool}.',
    droppedEdited: 'The text changed before it was sent: I did not send it.',
    stayOn: 'Staying on this session.',
    voiceFallback: 'The voice is not answering: using the Mac’s.',
    brainFailed: 'I cannot think it through right now, try again.',
    hello: 'I am here.',
    didntGoThrough: 'That did not go through: look at the screen.',
    thatRequest: 'that request'
  }
};

/** Short sounds spoken while the answer is still being prepared. */
export const FILLERS: Record<VoiceLang, readonly string[]> = {
  it: ['Ok.', 'Vediamo…', 'Allora…'],
  en: ['Okay.', 'Let me see…', 'So…']
};

/** A phrase with its placeholders filled; one without a value is left empty. */
export function phrase(lang: VoiceLang, key: PhraseKey, args: Record<string, string> = {}): string {
  return PHRASES[lang][key].replace(/\{(\w+)\}/g, (_m, name: string) => args[name] ?? '').replace(/\s+/g, ' ').trim();
}

/** How a permission request opens when read aloud: the tool and what it acts on. */
export function permissionLead(tool: string, target: string | null): string {
  return target ? `${tool}, ${target}:` : `${tool}:`;
}
