// What Atelier itself writes into a session (a selection, review comments, a task, a line of a log, what was dictated, an
// answer of Ask's) while its chat is in front: it lands in the field there, where the person reads it and sends it.
import { stripAnsi } from '@shared/logline';
import type { Added } from '../terminal/add-to-prompt';
import { drafts, EMPTY, joined } from './draft';
import { fold } from './pastes';
import { sending } from './sending';

/** A field on screen. */
export interface Field {
  /** Where its caret is, as if it had been typed there. `apart`: as a word of its own. */
  insert(text: string, apart: boolean): void;
  send(): void;
}
const fields = new Map<string, Field>();

/** This is the field of that terminal's chat, until the answer is called. */
export function onScreen(id: string, field: Field): () => void {
  fields.set(id, field);
  return () => { if (fields.get(id) === field) fields.delete(id); };
}

/** Nothing but its text. */
export function clean(text: string, as: Added): string {
  const its = stripAnsi(text).replace(/\r\n?/g, '\n').replace(as === 'line' ? /[\x00-\x08\x0a-\x1f\x7f-\x9f]/g : /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  return as === 'review' ? its.trimEnd() : its;
}

/** As a word of its own, behind what ends with `last`. */
export const besides = (last: string | undefined, words: string): string => (last && /\S/.test(last) ? ` ${words}` : words);

/**
 * Puts it in the field, not sent. A long one stands there folded, as a paste of the person's does, and is one for Claude
 * too, unless they are the person's own words; one line stands apart from the words before it, but in a line for the
 * shell, where it may be a part of one.
 */
export function add(id: string, text: string, as: Added): void {
  const its = clean(text, as), was = drafts.get(id);
  const { put, pastes } = as === 'text' || as === 'review' ? fold(its, was.text, was.pastes, as === 'review') : { put: its, pastes: was.pastes };
  // Nobody meant it for the shell: with what is written for it, it is words for Claude to read.
  if (was.shell && as !== 'line') { drafts.set(id, joined(was, { ...EMPTY, text: put, pastes })); return; }
  drafts.set(id, { pastes });
  const field = fields.get(id), apart = as === 'line' && !was.shell;
  if (field) field.insert(put, apart); else drafts.set(id, { text: was.text + (apart ? besides(was.text.at(-1), put) : put) });
}

/** What is in the field is sent. */
export function send(id: string): void {
  const field = fields.get(id);
  if (field) field.send(); else void sending.send(id);
}
