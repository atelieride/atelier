// The one door for what Atelier itself adds to a program's prompt: a file's mention, review comments, a task, lines of a
// log, dictated words, an answer Ask gave. Added as a paste where the cursor is, never sent: whoever wants it sent says so
// after (sendAdded). A session that shows its chat has it in the field there. Whether it can take it now is the caller's
// question.
import { pasteText } from '@shared/logline';
import { addToChat } from '../chat/mount';
import { reviewPaste } from '../comments';
import { chunk } from '../mention';
import { sendInput } from './drafts';
import { isBracketed } from './focus';
import { dictationPasteSequence, pasteSequence } from './paste';

/**
 * What the text is, which says how it goes in. `line`: one line, whatever breaks it has are dropped. `text`: several
 * lines, one paste. `review`: several lines for Claude's prompt only, one paste without its tabs and its last blanks.
 * `dictated`: words nobody has read yet, in pastes short enough for Claude Code to show them.
 */
export type Added = 'line' | 'text' | 'review' | 'dictated';

/** Each write stays under the terminal's input limit; the bytes arrive in order, so a paste in pieces is still one. */
const PIECE = 256 * 1024;

function pieces(text: string, as: Added, bracketed: boolean): string[] {
  switch (as) {
    case 'line': return [pasteText(text, bracketed)];
    case 'text': return pasteSequence(text, bracketed, PIECE);
    case 'review': return chunk(reviewPaste(text), PIECE);
    case 'dictated': return dictationPasteSequence(text, bracketed);
  }
}

/** Typed in its terminal, whatever is in front of it. `marked`: a paste is told from typing there. */
export function typeInTerminal(id: string, text: string, as: Added, marked = isBracketed(id)): void {
  for (const part of pieces(text, as, marked)) sendInput(id, part);
}

/** Whether it is in the field of the session's chat: else it was typed in its terminal. */
export function addToPrompt(id: string, text: string, as: Added): boolean {
  if (addToChat(id, text, as)) return true;
  typeInTerminal(id, text, as);
  return false;
}
