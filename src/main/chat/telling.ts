// What a session's bridge says, put in the chat's own terms (src/shared/chat/live.ts): a call by the row the transcript will
// have for it, as far as what it was given has come.
import type { BridgeBlock, FromBridge } from '@shared/chat/bridge';
import type { LiveEvent } from '@shared/chat/live';
import { AGENT_ID, callRow } from '@shared/chat/tool';
import type { ChatItem } from '@shared/chat/types';

/** The fields of an object being written in JSON, each once it is whole. */
export class Fields {
  read: Record<string, unknown> = {};
  /** The field being written. */
  #field: string[] = [];
  /** How many objects and lists it is in: null once the object is over, or can't be read. */
  #depth: number | null = 0;
  #quoted = false;
  #escaped = false;

  /** One more piece of it. Whether that made a field whole. */
  push(s: string): boolean {
    let from = 0, more = false;
    const field = (to: number) => {
      const text = this.#field.join('') + s.slice(from, to);
      this.#field = [];
      from = to + 1;
      if (!text.trim()) return;
      try { this.read = { ...this.read, ...(JSON.parse(`{${text}}`) as object) }; more = true; } catch { this.#depth = null; }
    };
    for (let i = 0; i < s.length && this.#depth !== null; i++) {
      const c = s[i];
      if (this.#escaped) this.#escaped = false;
      else if (this.#quoted) { if (c === '\\') this.#escaped = true; else if (c === '"') this.#quoted = false; }
      else if (this.#depth === 0) { if (c === '{') { this.#depth = 1; from = i + 1; } else if (c!.trim()) this.#depth = null; }
      else if (c === '"') this.#quoted = true;
      else if (c === '{' || c === '[') this.#depth++;
      else if (c === ',' && this.#depth === 1) field(i);
      else if (c === '}' || c === ']') { if (this.#depth === 1) { field(i); this.#depth = null; } else this.#depth--; }
    }
    if (this.#depth) this.#field.push(s.slice(from));
    return more;
  }
}

interface Call { i: number; id: string; tool: string; fields: Fields; at: number }

/** Its row as it will be; null while there is none to show, and when it has none of its own. */
function rowOf({ id, tool, fields, at }: Call): ChatItem | null {
  let input = fields.read;
  // Half a change would look like lines taken out.
  if ('old_string' in input && !('new_string' in input)) { const { old_string: _, ...rest } = input; input = rest; }
  const row = callRow({ tool, id, input, at });
  if (row?.k === 'plan') return row.md.trim() ? row : null;
  if (row?.k !== 'tool') return row;
  // Questions are a row once they are there. An agent goes by a number here: the transcript's row says who it is.
  if (tool === 'AskUserQuestion' || (row.what.t === 'message' && (!row.what.to || AGENT_ID.test(row.what.to)))) return null;
  return row;
}

/** One session's. */
export class Telling {
  /** The calls of the answer being written. */
  #calls = new Map<number, Call>();
  /** The last turn heard of from its beginning. `said`: something of its answer stays. */
  #turn: { id: string; line: string | null; said: boolean; stopped: boolean } | null = null;

  push(m: FromBridge, at: number): LiveEvent[] {
    switch (m.t) {
      case 'hello': return [];
      case 'now': {
        this.#calls.clear();
        this.#turn = null;
        return [
          { at, t: 'now', status: m.status, waiting: m.for ?? null, mode: m.mode ?? null },
          ...(m.turn ? [{ at, t: 'turn' as const, id: m.turn.id, line: m.turn.line }] : []),
          ...(m.step ? [{ at, t: 'step' as const, n: m.step.n }, ...m.step.blocks.flatMap((b) => this.#again(b, m.step!.n, at))] : []),
          ...(m.retry === undefined ? [] : [{ at, t: 'retry' as const, n: m.retry }])
        ];
      }
      case 'state': return [{ at, t: 'state', status: m.status, waiting: m.for ?? null }];
      case 'mode': return [{ at, t: 'mode', mode: m.mode }];
      case 'turn':
        this.#turn = this.#turn?.id === m.id ? { ...this.#turn, line: m.line } : { id: m.id, line: m.line, said: false, stopped: false };
        return [{ at, t: 'turn', id: m.id, line: m.line }];
      case 'step': this.#calls.clear(); return [{ at, t: 'step', n: m.n }];
      case 'block': {
        if (m.kind !== 'tool') return [{ at, t: 'block', i: m.i, kind: m.kind }];
        const call: Call = { i: m.i, id: m.id ?? '', tool: m.tool ?? '', fields: new Fields(), at };
        this.#calls.set(m.i, call);
        return [this.#told(call, at)];
      }
      case 'text': {
        const call = this.#calls.get(m.i);
        if (!call) return [{ at, t: 'text', i: m.i, s: m.s }];
        return call.fields.push(m.s) ? [this.#told(call, at)] : [];
      }
      case 'row':
        if (this.#turn) this.#turn.said = true;
        return [{ at, t: 'row', n: m.n, i: m.i, id: m.id }];
      case 'done': return [{ at, t: 'done', id: m.id }];
      case 'retry': return [{ at, t: 'retry', n: m.n }];
      case 'end':
        if (this.#turn) this.#turn.stopped = m.how === 'aborted';
        return [{ at, t: 'end' }];
      case 'box': {
        const { line = null, said, stopped } = this.#turn ?? {};
        if (m.by !== 'engine' || line === null || said || !stopped) return [];
        this.#turn = null;
        return [{ at, t: 'undone', line }];
      }
      // Between Atelier and its bridge: nothing of the conversation's.
      case 'did': case 'heard': case 'stray': return [];
    }
  }

  #told(call: Call, at: number): LiveEvent { return { at, t: 'call', i: call.i, id: call.id, tool: call.tool, item: rowOf(call) }; }

  /** A block told once more, as far as it had come. */
  #again(b: BridgeBlock, n: number, at: number): LiveEvent[] {
    const { i, kind, tool, id, s, row, done } = b;
    return [...this.push({ t: 'block', i, kind, ...(kind === 'tool' ? { tool, id } : {}) }, at), ...(s ? this.push({ t: 'text', i, s }, at) : []), ...(row === undefined ? [] : this.push({ t: 'row', n, i, id: row }, at)), ...(done && id !== undefined ? this.push({ t: 'done', id }, at) : [])];
  }
}
