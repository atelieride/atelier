// What a long conversation holds before its last page, looked through once for whoever wants a turn far from the end: where
// each one begins, what it says of its prompt, and what later turns say of it. Without what Claude did in them, which is
// nearly all of a file: a hundred megabytes in less than a tenth of a second.
import type { FileHandle } from 'node:fs/promises';
import { markedOf, type Marked } from '@shared/chat/marks';
import { ChatModel } from '@shared/chat/model';
import { idsIn, isWork, kindOf, linesOn, parsed, type Line } from './lines';

export interface Contents {
  /** The turns, in their order, each with where it begins. `alone`: nothing came of its prompt. */
  turns: { id: string; pos: number; alone?: true }[];
  /** What was begun between two places of the file is out of the conversation: the person went back to before it. */
  out: { after: number; before: number }[];
  /** Lines that end what was begun long before them. */
  ends: { value: unknown; pos: number }[];
  /** When each agent was written to again. */
  again: { agent: string; at: number }[];
  /** What each turn says of its prompt, in the same order; not what it changed. */
  marks: (Marked | null)[];
}

/** Of what Claude does, the calls that are about something begun before: a task it stops, an agent it writes to. */
const ABOUT_BEFORE = /"name":"(?:TaskStop|KillShell|KillBash|SendMessage)"/;
/** Where in a line the name of its call is, or the one it is the result of. */
const HEAD = 1000;
/** Claude Code speaks in Claude's place when something went wrong, and when a turn was never answered: that ends the turn. */
const ITSELF = /"model":"<synthetic>"/;
/** A prompt goes on from one of the last few lines before it, unless the person went back. */
const FEW = 64;

/** A line of Claude's with words in place of what it calls: nobody is to wait for an end of that. */
function spoken(value: unknown): unknown {
  const line = value as { message?: { content?: unknown } }, { content } = line.message ?? {};
  return !Array.isArray(content) ? line : { ...line, message: { ...line.message, content: content.map((c: { type?: unknown } | null) => (c?.type === 'tool_use' ? { type: 'text', text: 'x' } : c)) } };
}

/** `placesOf`: where the lines with some ids begin, each before a place of its own. */
export async function contentsOf(fh: FileHandle, end: number, o: { root: string; home: string | null; chunk: number; placesOf(ids: ReadonlyMap<string, number>): Promise<Map<string, number>> }): Promise<Contents> {
  // What it did is read apart: the turns' own don't know of it, so that every end is one of something they lack.
  const model = new ChatModel(o), calls = new ChatModel(o), waits = new Set<string>(), last: (Line & { ids?: string[] })[] = [];
  /** The prompts that go on from a line further back, or from one that isn't there. */
  const far = new Map<string, number>();
  /** Where Claude did or said something. */
  const work: number[] = [];
  for await (const { lines } of linesOn(fh, 0, end, o.chunk)) {
    for (const line of lines) {
      const { pos, bytes } = line;
      last.push(line);
      if (last.length > FEW) last.shift();
      const head = bytes.toString('latin1', 0, HEAD), of = /"tool_use_id":"([\w-]+)"/.exec(head)?.[1], call = ABOUT_BEFORE.test(head) ? /"id":"(toolu_[\w-]+)"/.exec(head)?.[1] : undefined;
      if (call !== undefined) waits.add(call);
      if (of === undefined ? call !== undefined : waits.delete(of)) calls.push(parsed(bytes), pos);
      const itself = ITSELF.test(head), does = !itself && isWork(bytes), value = does && !model.rests ? undefined : parsed(bytes), says = kindOf(value) === 'assistant';
      // Some lines have their kind far into them: only once they are read is it known that they are Claude's.
      if (does || (says && !itself)) {
        work.push(pos);
        // Said after an end it takes a turn up again. What a call gave does nothing of the kind.
        if (says) model.push(spoken(value), pos);
        continue;
      }
      model.push(value, pos);
      for (const { at, parent } of model.takeBacks()) {
        if (parent === null) continue;
        const after = last.findLast((l) => (l.ids ??= idsIn(l.bytes)).includes(parent))?.pos;
        if (after === undefined) far.set(parent, at); else model.leave(after, at);
      }
    }
  }
  if (far.size > 0) for (const [id, pos] of await o.placesOf(far)) model.leave(pos, far.get(id)!);
  const turns: Contents['turns'] = model.turns.map((t) => ({ id: t.id, pos: model.placeOf(t.id) ?? Number(t.id.slice(1)) }));
  const out: Contents['out'] = [], marks = model.turns.map(markedOf);
  let at = 0;
  for (const [i, t] of model.turns.entries()) {
    const is = turns[i]!, mark = marks[i], was = out.at(-1), after = is.pos - 1, before = turns[i + 1]?.pos ?? end;
    while (work[at]! < is.pos) at++;
    if ((work[at] ?? end) < before) { if (mark) mark.failed ??= false; } else if (t.items.length === 0) is.alone = true;
    if (!t.left) continue;
    if (was?.before === is.pos) was.before = before; else out.push({ after, before });
  }
  return {
    turns, out, marks,
    ends: [...model.takeLoose(), ...calls.takeLoose()].map(({ line, pos }) => ({ value: line, pos })),
    again: calls.takeElsewhere().flatMap(({ agent, from }) => (agent !== null && from !== null ? [{ agent, at: from }] : []))
  };
}
