// A message of the chat's, sent as a person would from the terminal: its text in Claude's box, read back, and one Enter.
// Anything else that Enter would send is stopped, and what isn't known to have gone in is never sent again by itself.
import type { FromBridge } from '@shared/chat/bridge';
import type { NotSent } from '@shared/chat/pending';
import type { Span } from '@shared/chat/spans';
import { commandOf, partsOf, prepared, type Parts, type SendAs } from '@shared/chat/text';
import { inBox, type Box, type There } from './box';
import { LOOK_MS, not, type Hand, type Held, type Not } from './hand';

/** `images`: files' paths. `pasted`: where in the text something was. */
export interface Outgoing { text: string; as: SendAs; images: readonly string[]; pasted?: readonly Span[] }

/** Why one didn't go in. 'working': what only goes in with Claude at rest. */
type Refused = Not<NotSent | 'working'>;
/** `stays`: Claude Code is on its way out, and nothing is put back in its box. */
type Went = { ok: true; waits: boolean; stays?: true };
/** `waits`: Claude works, and has it in line. `left`: what a person had in the terminal's box, when it couldn't be put back. */
export type Sent = ({ ok: true; waits: boolean } | Refused) & { left?: string };

/** How long Claude Code has to take an Enter; to say that what it took was stopped; to put a prompt it stopped back in the box. */
const TAKEN_MS = 2000, SURE_MS = 200, BACK_MS = 300;

export async function send(hand: Hand, id: string, m: Outgoing): Promise<Sent> {
  const text = prepared(m.text, m.as);
  if ((text === '' && m.images.length === 0) || (m.as === 'command' && !commandOf(text))) return not('changed');
  if (m.as === 'shell' && m.images.length > 0) return not('pictures');
  const went: Sent & { stays?: true } = await hand.with(id, (h) => inBox(h, (box) => into(h, box, m)), { patient: true }), { stays: _, ...sent } = went;
  return sent;
}

/**
 * A message in the box, and from there to Claude. What was pasted goes as a paste: Claude is told that it was. As words,
 * where Claude Code would make something else of it than is known.
 */
export async function into(h: Held, box: Box, m: Outgoing): Promise<Went | Refused> {
  const words: Parts = [{ text: prepared(m.text, m.as) }], parts = m.as === 'words' && m.pasted ? partsOf(m.text, m.pasted) : words;
  if (parts.length > 1) {
    const sent = await once(h, box, parts, m) ?? await h.hold();
    if (sent) return sent;
  }
  return await once(h, box, words, m) ?? not('changed');
}

const isWord = (m: FromBridge) => m.t === 'heard' || m.t === 'stray', isTaken = (m: FromBridge) => m.t === 'box' && m.by === 'clear';

/** Null: it didn't go in, for what Claude Code makes of something pasted. */
async function once(h: Held, box: Box, parts: Parts, m: Outgoing): Promise<Went | Refused | null> {
  const pasted = parts.length > 1, ear = h.listen();
  try {
    const put = await box.put(parts, m.as, m.images), cant = put.ok ? await expected(h, put, m, pasted) : put;
    if (put.ok && !cant) return await enter(h, box, put.text, m, pasted);
    // An Enter of somebody else's may have sent what was there so far.
    if (cant?.why === 'changed' && await ear.first(isTaken, SURE_MS)) return not('unsure');
    return cant?.why === 'changed' && !put.ok ? null : cant;
  } finally {
    ear.end();
  }
}

/** Null: Claude Code knows what the next thing to go in from its box has to be, and that is there. */
async function expected(h: Held, { text, whole, shows }: There & { shows: string }, m: Outgoing, pasted: boolean): Promise<Refused | null> {
  const command = m.as === 'command' ? commandOf(text)! : null;
  const ready = await h.ask({ t: 'expect', text: shows, ...(pasted ? { whole, pasted } : shows === text ? {} : { whole: text }), ...(command ? { as: 'command', ...command } : { as: m.as === 'shell' ? 'shell' : 'words' }) });
  return ready.ok ? null : not(ready.why === 'changed' ? 'changed' : h.because(ready));
}

/** One Enter on that, and what came of it. */
async function enter(h: Held, box: Box, text: string, m: Outgoing, pasted: boolean): Promise<Went | Refused | null> {
  const works = h.live().status !== 'idle', ear = h.listen(), words = m.as === 'words', leaves = m.as === 'command' && commandOf(text)?.name === 'exit';
  try {
    // In line it would only be found out when its turn comes, with nobody there to stop it.
    if (words && works && commandOf(text)) return not('working');
    const shut = box.type('\r');
    // Whoever types there too may send it with an Enter of their own.
    if (shut && shut !== 'changed') return not(shut);
    // One that ends Claude Code may take its bridge with it before that says anything.
    const isOver = () => leaves && h.live().bridge !== 'on', end = Date.now() + (shut ? SURE_MS : TAKEN_MS);
    let taken: FromBridge | null = null;
    while (!taken && !isOver() && Date.now() < end) taken = await ear.first((x) => isWord(x) || isTaken(x), leaves ? LOOK_MS : end - Date.now());
    if (isOver()) return { ok: true, waits: false, stays: true };
    if (!taken) return not(shut ?? (await box.holds() ? 'silent' : 'unsure'));
    // What goes in line behind Claude's work, a command for the shell, and one that ends Claude Code, are told by nothing more than that.
    const quiet = works || m.as === 'shell' || leaves, word = isWord(taken) ? taken : await ear.first(isWord, quiet ? SURE_MS : TAKEN_MS);
    if (word?.t === 'stray') {
      await ear.first((x) => x.t === 'box' && x.by === 'engine', BACK_MS);
      return words && commandOf(word.text) ? not('command') : pasted ? null : not('changed');
    }
    box.went();
    const went = { ok: true as const, waits: word?.t === 'heard' ? word.waits === true : works, ...(leaves ? { stays: true as const } : {}) };
    return word?.t === 'heard' || quiet ? went : not('unsure');
  } finally {
    ear.end();
  }
}
