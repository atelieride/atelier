// Claude's work read only for what it came to: the transcript of an agent, or the lines of a turn that are on another page
// of the conversation. It makes no rows: the files, the tests and the agents sent go to the turn they are of. Pure.
import { contentText } from '../conversation/tools';
import { noticeFailed, readNotice } from '../conversation/typed';
import { countLeft, countResult, mayCount, type CountedCall, type Counts, type LeftTests } from '../recap/counts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

const SENDS = new Set(['Agent', 'Task', 'SendMessage']);

export class Tally {
  /** The calls made, and when the first and the last line were written. */
  steps = 0;
  first: number | null = null;
  last: number | null = null;
  private readonly calls = new Map<string, CountedCall>();
  /** By the call that left them, and by the task it became. */
  private readonly left = new Map<string, LeftTests>();

  /** `sent`: an agent sent from here, or written to again (`from`: when). */
  constructor(private readonly to: Counts, private readonly sent: (agent: string, from: number | null) => void) {}

  /** Whether the result of a call may add something: the others need no reading. */
  waitsFor(call: string): boolean { return this.calls.has(call); }

  /** The next line, in the order they are written. */
  push(line: unknown): void {
    if (!isObj(line)) return;
    const at = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
    if (Number.isFinite(at)) { this.first ??= at; this.last = at; }
    const content = isObj(line.message) ? line.message.content : isObj(line.attachment) ? line.attachment.prompt : null;
    for (const c of Array.isArray(content) ? content.filter(isObj) : []) { if (c.type === 'tool_use') this.call(c); else if (c.type === 'tool_result') this.result(c, line); }
    if (line.type !== 'assistant' && this.left.size > 0) this.notice(contentText(content));
  }

  private call(c: Obj): void {
    this.steps++;
    const [id, name] = [str(c.id), str(c.name) ?? ''];
    if (id && (mayCount(name) || SENDS.has(name))) this.calls.set(id, { id, name, input: isObj(c.input) ? c.input : {}, at: this.last ?? 0 });
  }

  private result(c: Obj, line: Obj): void {
    const id = str(c.tool_use_id) ?? '', call = this.calls.get(id);
    if (!call) return;
    this.calls.delete(id);
    const r = isObj(line.toolUseResult) ? line.toolUseResult : {};
    if (SENDS.has(call.name)) {
      const [agent, again] = [str(r.agentId), str(r.resumedAgentId)];
      if (call.name !== 'SendMessage' && agent) this.sent(agent, null); else if (again) this.sent(again, call.at);
      return;
    }
    const left = countResult(this.to, call, c, line, this.last ?? call.at);
    if (left) for (const of of [id, str(r.backgroundTaskId)]) if (of) this.left.set(of, left);
  }

  /** Tests it left in the background are over: an agent is told with a few words of Claude Code's before the notice. */
  private notice(text: string): void {
    const from = text.indexOf('<task-notification>');
    if (from < 0) return;
    const n = readNotice(text.slice(from)), left = this.left.get(n.call ?? n.task ?? '');
    if (left) countLeft(this.to, left, noticeFailed(n));
  }
}
