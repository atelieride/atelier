// A message of the chat's, sent as a person would from the terminal: its text in Claude's box, read back, and one Enter.
// Anything else that Enter would send is stopped, and what isn't known to have gone in is never sent again by itself.
import type { FromBridge } from '@shared/chat/bridge';
import { commandOf, prepared, type SendAs } from '@shared/chat/text';
import { inBox, type Box } from './box';
import { not, type Hand, type Held, type Not, type Shut } from './hand';

/** `names`: all that a command may be called. `images`: files' paths. */
export interface Outgoing { text: string; as: SendAs; names?: readonly string[]; images: readonly string[] }

/**
 * 'draft': something is in the box that couldn't be put back there. 'changed': the box didn't hold what was written.
 * 'command': words that Claude Code takes for a command of its own. 'image': a picture wasn't taken. 'unsure': the Enter
 * went, and Claude Code didn't say what came of it.
 */
export type NotSent = Shut | 'busy' | 'draft' | 'changed' | 'command' | 'image' | 'unsure';
/** `waits`: Claude works, and has it in line. `left`: what a person had in the terminal's box, when it couldn't be put back. */
export type Sent = ({ ok: true; waits: boolean } | Not<NotSent>) & { left?: string };

/** How long Claude Code has to take an Enter; to say that what it took was stopped; to put a prompt it stopped back in the box. */
const TAKEN_MS = 2000, SURE_MS = 200, BACK_MS = 300;

export async function send(hand: Hand, id: string, m: Outgoing): Promise<Sent> {
  const text = prepared(m.text, m.as);
  if ((text === '' && m.images.length === 0) || (m.as === 'command' && !commandOf(text))) return not('changed');
  return hand.with(id, (h) => inBox(h, (box) => into(h, box, m)));
}

/** A message in the box, and from there to Claude. */
export async function into(h: Held, box: Box, m: Outgoing): Promise<{ ok: true; waits: boolean } | Not<NotSent>> {
  const put = await box.put(prepared(m.text, m.as), m.as, m.images);
  return put.ok ? enter(h, box, put, m) : put;
}

const isWord = (m: FromBridge) => m.t === 'heard' || m.t === 'stray';

/** One Enter, on what the box says it holds, and what came of it. */
async function enter(h: Held, box: Box, { text, shows }: { text: string; shows: string }, m: Outgoing): Promise<{ ok: true; waits: boolean } | Not<NotSent>> {
  const command = m.as === 'command' ? commandOf(text)! : null;
  const ready = await h.ask({ t: 'expect', text: shows, ...(shows === text ? {} : { whole: text }), ...(command ? { as: 'command', names: [...m.names ?? [command.name]], args: command.args } : { as: m.as === 'shell' ? 'shell' : 'words' }) });
  if (!ready.ok) return not(ready.why === 'changed' ? 'changed' : h.because(ready));
  const works = h.live().status !== 'idle', ear = h.listen(), words = m.as === 'words';
  try {
    // In line it would only be found out when its turn comes, with nobody there to stop it.
    if (words && works && commandOf(text)) return not('command');
    const shut = h.type('\r');
    if (shut) return not(shut);
    const taken = await ear.first((x) => isWord(x) || (x.t === 'box' && x.by === 'clear'), TAKEN_MS);
    if (!taken) return not(await box.holds() ? 'silent' : 'unsure');
    // What goes in line behind Claude's work, and a command for the shell, are told by nothing more than that.
    const quiet = works || m.as === 'shell', word = isWord(taken) ? taken : await ear.first(isWord, quiet ? SURE_MS : TAKEN_MS);
    if (word?.t === 'stray') {
      await ear.first((x) => x.t === 'box' && x.by === 'engine', BACK_MS);
      return not(words && commandOf(word.text) ? 'command' : 'changed');
    }
    box.went();
    if (word?.t === 'heard') return { ok: true, waits: word.waits === true };
    return quiet ? { ok: true, waits: works } : not('unsure');
  } finally {
    ear.end();
  }
}
