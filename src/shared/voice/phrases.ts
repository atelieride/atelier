import { redactSecrets } from '../session';
import type { VoiceLang } from './languages';

export type PhraseKey =
  | 'ok' | 'queued' | 'willGetToIt' | 'stopping' | 'stoppingTyped' | 'approved' | 'declined' | 'nothingToStop'
  | 'leftIt' | 'nothingQueued' | 'stillTyped' | 'answerFirst' | 'stillOpen' | 'whichOption' | 'needsScreen' | 'repeat'
  | 'promptHasText' | 'noPrompt' | 'sessionClosed' | 'mayHaveAnswered' | 'droppedEdited' | 'stayOn' | 'quietEnd'
  | 'voiceFallback' | 'brainFailed' | 'hello' | 'didntGoThrough' | 'notSent' | 'replan' | 'mayProceed' | 'askingYou'
  | 'finished' | 'stoppedOnError' | 'severalOpen' | 'halfDuplex';

/**
 * What the voice says about an action's outcome, per language: as Claude, in first person. Placeholders: {question}
 * {options}.
 */
export const PHRASES: Record<VoiceLang, Record<PhraseKey, string>> = {
  it: {
    ok: 'Ok.',
    queued: 'Ci arrivo dopo questo.',
    willGetToIt: 'Ci arrivo appena finisco questo.',
    stopping: 'Mi fermo.',
    stoppingTyped: 'Mi fermo. Il tuo messaggio è rimasto nel prompt: non lo invio.',
    approved: 'Fatto, approvato.',
    declined: 'Rifiutato.',
    replan: 'Ok, rivedo il piano.',
    nothingToStop: 'Non c’è niente da fermare.',
    leftIt: 'Ho tolto il messaggio in coda.',
    nothingQueued: 'Non c’è nessun messaggio in coda.',
    stillTyped: 'Non lo invio, ma il testo è rimasto nel prompt.',
    answerFirst: 'Prima rispondimi: {question}',
    stillOpen: 'Aspetto ancora una risposta: {question}',
    whichOption: 'Quale opzione? {options}',
    needsScreen: 'Questa scegliela sullo schermo.',
    repeat: 'Puoi ripetere?',
    promptHasText: 'C’è del testo nel prompt: finiscilo o cancellalo sullo schermo.',
    noPrompt: 'Non vedo il prompt: guarda lo schermo.',
    sessionClosed: 'Questa sessione è chiusa.',
    mayHaveAnswered: 'Attenzione: potrebbe aver risposto a una richiesta di permesso.',
    droppedEdited: 'Il testo è cambiato prima dell’invio: non l’ho mandato.',
    stayOn: 'Ci sei ancora? Dimmi qualcosa per restare in ascolto.',
    quietEnd: 'Modalità voce chiusa dopo un po’ di silenzio.',
    voiceFallback: 'La voce non risponde: uso quella del Mac.',
    brainFailed: 'Non riesco a ragionarci adesso, riprova.',
    hello: 'Sono qui.',
    didntGoThrough: 'Non è andata a buon fine: guarda lo schermo.',
    notSent: 'Il tuo messaggio non è partito: guarda lo schermo.',
    mayProceed: 'Posso procedere?',
    askingYou: 'Ho una domanda per te: guarda lo schermo.',
    finished: 'Ho finito.',
    stoppedOnError: 'Mi sono fermato per un errore: guarda lo schermo.',
    severalOpen: 'Ho più agenti al lavoro: questa rispondila sullo schermo.',
    halfDuplex: 'Questo microfono non cancella l’eco: mentre parlo non ti sento. Per interrompermi, toccami o premi M.'
  },
  en: {
    ok: 'Okay.',
    queued: 'I’ll get to it after this.',
    willGetToIt: 'I’ll get to it as soon as I’ve finished this.',
    stopping: 'Stopping.',
    stoppingTyped: 'Stopping. Your message is still in the prompt: I won’t send it.',
    approved: 'Done, approved.',
    declined: 'Declined.',
    replan: 'Okay, I’ll rework the plan.',
    nothingToStop: 'There is nothing to stop.',
    leftIt: 'I dropped the queued message.',
    nothingQueued: 'There’s no queued message.',
    stillTyped: 'I won’t send it, but the text is still in the prompt.',
    answerFirst: 'First, answer me: {question}',
    stillOpen: 'I’m still waiting for an answer: {question}',
    whichOption: 'Which option? {options}',
    needsScreen: 'That one needs the screen.',
    repeat: 'Could you say that again?',
    promptHasText: 'There’s text in the prompt: finish it or clear it on the screen.',
    noPrompt: 'I can’t see the prompt: look at the screen.',
    sessionClosed: 'That session is closed.',
    mayHaveAnswered: 'Careful: that may have answered a permission request.',
    droppedEdited: 'The text changed before it was sent: I did not send it.',
    stayOn: 'Still there? Say something to keep voice on.',
    quietEnd: 'Voice mode stopped after a quiet while.',
    voiceFallback: 'The voice is not answering: using the Mac’s.',
    brainFailed: 'I cannot think it through right now, try again.',
    hello: 'I am here.',
    didntGoThrough: 'That did not go through: look at the screen.',
    notSent: 'Your message didn’t go: look at the screen.',
    mayProceed: 'Shall I go ahead?',
    askingYou: 'I have a question for you: look at the screen.',
    finished: 'I’m done.',
    stoppedOnError: 'I stopped on an error: look at the screen.',
    severalOpen: 'I have more than one agent at work: answer this one on the screen.',
    halfDuplex: 'This microphone can’t cancel echo, so I can’t hear you while I speak. To interrupt me, click me or press M.'
  }
};

/** Short sounds spoken while the answer is still being prepared. */
export const FILLERS: Record<VoiceLang, readonly string[]> = {
  it: ['Ok.', 'Vediamo…', 'Allora…'],
  en: ['Okay.', 'Let me see…', 'So…']
};

/**
 * A phrase with its placeholders filled; one without a value is left empty. The values come from the screen (a
 * dialog's question, its options): token-like runs in them are said as "…".
 */
export function phrase(lang: VoiceLang, key: PhraseKey, args: Record<string, string> = {}): string {
  return PHRASES[lang][key].replace(/\{(\w+)\}/g, (_m, name: string) => redactSecrets(args[name] ?? '')).replace(/\s+/g, ' ').trim();
}

/** How a permission request opens when read aloud: the tool and what it acts on. */
export function permissionLead(tool: string, target: string | null): string {
  return target ? `${tool}, ${target}:` : `${tool}:`;
}
