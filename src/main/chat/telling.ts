// What a session's bridge says, put in the chat's own terms (src/shared/chat/live.ts): a call by the row the transcript will
// have for it, as far as what it was given has come; and the texts it is given, as they are written.
import type { BridgeBlock, FromBridge } from '@shared/chat/bridge';
import type { LiveEvent } from '@shared/chat/live';
import { AGENT_ID, callRow } from '@shared/chat/tool';
import type { ChatItem } from '@shared/chat/types';

/** What a letter after a backslash stands for; any other sign, for itself. */
const SIGNS: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };
/** Half of a sign: the other half comes behind it. */
const HALF = /[\ud800-\udbff]$/;

/** The fields of an object being written in JSON: each once it is whole, and one that is a text already while it is written. */
export class Fields {
  read: Record<string, unknown> = {};
  /** What the last piece held of its texts, field by field. Nothing if it was all of the object: that is whole. */
  texts: { field: string; s: string }[] = [];
  /** The field being written. */
  #field: string[] = [];
  /** How many objects and lists it is in: null once the object is over, or can't be read. */
  #depth: number | null = 0;
  #quoted = false;
  /** What there is so far of a sign that is written with a backslash, without that. */
  #escaped: string | null = null;
  /** The field whose value comes. */
  #name: string | null = null;
  /** A value that is a text is being written; `#half`: what of its last sign has come. */
  #inText = false;
  #half = '';

  /** One more piece of it. Whether that made a field whole. */
  push(s: string): boolean {
    const begins = this.#depth === 0;
    let from = 0, more = false, at = 0, text = this.#half;
    this.texts = [];
    this.#half = '';
    const told = () => { if (text) this.texts.push({ field: this.#name!, s: text }); text = ''; };
    const field = (to: number) => {
      const whole = this.#field.join('') + s.slice(from, to);
      this.#field = [];
      this.#name = null;
      from = to + 1;
      if (!whole.trim()) return;
      try { this.read = { ...this.read, ...(JSON.parse(`{${whole}}`) as object) }; more = true; } catch { this.#depth = null; }
    };
    for (let i = 0; i < s.length && this.#depth !== null; i++) {
      const c = s[i]!;
      if (this.#escaped !== null) {
        this.#escaped += c;
        const isNumber = this.#escaped.startsWith('u');
        if (isNumber && this.#escaped.length < 5) continue;
        if (this.#inText) text += isNumber ? String.fromCharCode(parseInt(this.#escaped.slice(1), 16)) : SIGNS[c] ?? c;
        this.#escaped = null;
        at = i + 1;
      } else if (this.#quoted) {
        if (c !== '\\' && c !== '"') continue;
        if (this.#inText) text += s.slice(at, i);
        if (c === '\\') { this.#escaped = ''; continue; }
        if (this.#inText) told();
        this.#quoted = this.#inText = false;
      } else if (this.#depth === 0) { if (c === '{') { this.#depth = 1; from = i + 1; } else if (c.trim()) this.#depth = null; }
      else if (c === '"') { this.#quoted = true; this.#inText = this.#depth === 1 && this.#name !== null; at = i + 1; }
      else if (c === ':' && this.#depth === 1) this.#name = nameIn(this.#field.join('') + s.slice(from, i));
      else if (c === '{' || c === '[') this.#depth++;
      else if (c === ',' && this.#depth === 1) field(i);
      else if (c === '}' || c === ']') { if (this.#depth === 1) { field(i); this.#depth = null; } else this.#depth--; }
    }
    if (this.#depth) this.#field.push(s.slice(from));
    if (begins && this.#depth === null) this.texts = [];
    if (this.#inText && this.#depth !== null) {
      if (this.#escaped === null) text += s.slice(at);
      this.#half = HALF.exec(text)?.[0] ?? '';
      text = text.slice(0, text.length - this.#half.length);
      told();
    }
    return more;
  }
}

function nameIn(s: string): string | null {
  try { const name: unknown = JSON.parse(s); return typeof name === 'string' ? name : null; } catch { return null; }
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
  /** The last turn heard of from its beginning. `said`: something of its answer stays. `joined`: another message went in on its way. */
  #turn: { id: string; line: string | null; said: boolean; stopped: boolean; joined: boolean } | null = null;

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
      case 'turn': {
        const on = this.#turn?.id === m.id ? this.#turn : null;
        this.#turn = on ? { ...on, line: m.line, joined: on.joined || (on.line !== null && on.line !== m.line) } : { id: m.id, line: m.line, said: false, stopped: false, joined: false };
        return [{ at, t: 'turn', id: m.id, line: m.line }];
      }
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
        const more = call.fields.push(m.s);
        return [...call.fields.texts.map(({ field, s }): LiveEvent => ({ at, t: 'part', i: m.i, field, s })), ...(more ? [this.#told(call, at)] : [])];
      }
      case 'row':
        if (this.#turn) this.#turn.said = true;
        return [{ at, t: 'row', n: m.n, i: m.i, id: m.id }];
      case 'done': return [{ at, t: 'done', id: m.id }];
      case 'retry': return [{ at, t: 'retry', n: m.n }];
      case 'end':
        if (this.#turn) this.#turn.stopped = m.how === 'aborted';
        // The transcript counts from the last message that went in.
        return [{ at, t: 'end', ...(m.how === 'answer' && this.#turn?.joined === false ? { ms: m.ms } : {}) }];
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
