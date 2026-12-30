// A message of the chat's and what Claude Code tells of it: the text it has it in line with, the turn it became, the row
// of a command. Pure.
import { namesOf } from '@shared/chat/commands';
import type { Written } from '@shared/chat/pending';
import { commandOf, sameText } from '@shared/chat/text';
import type { ChatItem, ChatPrompt } from '@shared/chat/types';
import { toNative } from '@shared/paths';
import type { Outgoing } from './send';

export function outgoing({ text, as, images }: Written): Outgoing {
  const command = as === 'command' ? commandOf(text) : null;
  return { text, as, images: images.map((p) => toNative(p.path)), ...(command ? { names: namesOf(command.name) } : {}) };
}

/** As Claude Code tells of it; null: of a command it only tells that it is there. */
export const asTold = ({ text, as, images }: Written): string | null => (as === 'command' ? null : images.map((_, i) => `[Image #${i + 1}] `).join('') + text);

/** Without the numbers of its pictures, and the mark on a tag that Claude Code takes for one of its own. */
const bare = (text: string): string => text.replace(/\[Image #\d+\] ?/g, '\ufffc').replace(/<\\(?=\/?pasted_content)/g, '<').trim();
export const isSame = (a: string, b: string): boolean => sameText(bare(a), bare(b));

/** All that a command may go by, as rows and prompts name it. */
const names = (m: Written): string[] => (m.as === 'command' ? namesOf(commandOf(m.text)?.name ?? '').map((n) => `/${n}`) : []);

/** Whether this prompt is the message. */
export function isPrompt(m: Written, p: Pick<ChatPrompt, 'text' | 'command'>): boolean {
  if (m.as === 'command') return p.command !== null && names(m).includes(p.command.name);
  return m.as === 'words' && p.command === null && isSame(p.text, asTold(m)!);
}

/** Whether this row is what came of it: a command answered, or one for the shell. */
export function isAnswer(m: Written, i: ChatItem): boolean {
  if (i.k !== 'note') return false;
  const { note } = i;
  if (m.as === 'shell') return note.t === 'shell' && sameText(note.command, m.text);
  return note.t === 'command' ? names(m).includes(note.name) : (note.t === 'clear' || note.t === 'compact') && names(m).includes(`/${note.t}`);
}
