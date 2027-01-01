// A message of the chat's and what Claude Code tells of it: the text it has it in line with, the turn it became, the row
// of a command. Pure.
import { isCalled } from '@shared/chat/commands';
import type { Written } from '@shared/chat/pending';
import { moved, type Span } from '@shared/chat/spans';
import { commandOf, foldsIn, sameText, sameWords } from '@shared/chat/text';
import type { ChatItem, ChatPrompt } from '@shared/chat/types';
import { toNative } from '@shared/paths';
import type { Outgoing } from './send';

export const outgoing = ({ images, ...m }: Written): Outgoing => ({ ...m, images: images.map((p) => toNative(p.path)) });

/** The command that a message asks for, by its own name: with words after it Claude Code knows a command by that alone. */
export function byName({ pasted, ...m }: Written, name: string): Written {
  const was = m.text.trimStart(), its = was.replace(/^\/[^\s/]*/, () => `/${name}`), text = its.trimEnd(), by = its.length - m.text.length;
  // Pasted with its name, it is with the new one.
  const begins = (from: number) => (from <= m.text.length - was.length ? -by : from);
  return { ...m, text, ...(pasted ? { pasted: moved(pasted.map(({ from, to }) => ({ from: begins(from), to })), by, text.length) } : {}) };
}

/** A message as Claude Code tells of it. `text`: null for a command, of which it only tells that it is there. `pasted`: what it has as a paste. */
export interface Told { text: string | null; pasted?: readonly Span[] }
export function asTold({ text, pasted = [], as, images }: Written): Told {
  if (as === 'command') return { text: null };
  const labels = images.map((_, i) => `[Image #${i + 1}] `).join(''), all = labels + text, folded = foldsIn(text, pasted);
  return { text: all, ...(folded.length > 0 ? { pasted: moved(folded, labels.length, all.length) } : {}) };
}

/** Without the numbers of its pictures, and the mark on a tag that Claude Code takes for one of its own. Pasted, a tab is blanks. */
const bare = (text: string): string => text.replace(/\[Image #\d+\] ?/g, '\ufffc').replace(/<\\(?=\/?pasted_content)/g, '<').replace(/\t/g, '    ').trim();
/** Whether it is what this tells of. Around what was pasted Claude Code tells breaks that may be its own. */
export function isTold(m: Written, text: string | null): boolean {
  const its = asTold(m).text;
  return its === null || text === null ? its === text : (m.pasted ? sameWords : sameText)(bare(its), bare(text));
}

/** Whether it asks for the command of this name. */
const asksFor = (m: Written, name: string): boolean => m.as === 'command' && isCalled(name, commandOf(m.text)?.name ?? '');
/** Whether Claude Code leaves with it: it writes nothing of that. */
export const isLeave = (m: Written): boolean => asksFor(m, 'exit');

/** Whether this prompt is the message. */
export function isPrompt(m: Written, p: Pick<ChatPrompt, 'text' | 'command'>): boolean {
  if (m.as === 'command') return p.command !== null && asksFor(m, p.command.name.slice(1));
  return m.as === 'words' && p.command === null && isTold(m, p.text);
}

/** Whether this row is what came of it: a command answered, or one for the shell. */
export function isAnswer(m: Written, i: ChatItem): boolean {
  if (i.k !== 'note') return false;
  const { note } = i;
  if (m.as === 'shell') return note.t === 'shell' && sameText(note.command, m.text);
  return note.t === 'command' ? asksFor(m, note.name.slice(1)) : (note.t === 'clear' || note.t === 'compact') && asksFor(m, note.t);
}
