// A conversation as the chat shows it: Claude Code's transcript, read line by line into turns. A turn is a prompt and what
// Claude did with it, until the next one; a turn nobody typed is a command, a task that ended, a message of another
// session. Claude Code calls the format of its lines internal: whatever isn't recognised adds nothing. Pure: the caller
// reads the file, and says where in it each line begins.
//
// Lines are never walked by their parents, which a transcript may lack. A parent only tells a prompt that goes back to an
// earlier point (a rewind, a prompt taken back with Esc): the turns in between are out of the conversation (`left`).
import { withoutAgentMeta } from '../companion/chat';
import { contentText } from '../conversation/tools';
import { noticeFailed, readNotice, typedLine, type Notice } from '../conversation/typed';
import { pastedIn } from '../prompt-text';
import { countLeft, countResult, mayCount, noCounts, type Counts, type LeftTests } from '../recap/counts';
import { didOf, type Changed } from './did';
import { Tally } from './tally';
import type { Given } from './asks';
import { AGENT_ID, callRow, errorText, outputOf, REFUSED, ROW, testsOf, toolEnd, WHOLE, type Room } from './tool';
import type { Asked, ChatImage, ChatItem, ChatNote, ChatPatch, ChatPrompt, ChatTurn, Decision, RowStatus, Todo, ToolWhat, TurnEnd } from './types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const timeOf = (v: unknown): number | null => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
const since = (from: number | null, to: number | null) => (from === null || to === null ? null : Math.max(0, to - from));
const originOf = (o: Obj): Obj => (isObj(o.origin) ? o.origin : {});

/** What a command answered is kept whole for a few screens: it is all there is to it. */
const ANSWER = { lines: 200, chars: 32 * 1024 };
const PICTURE = /^image\/(?:png|jpeg|gif|webp)$/;

/**
 * What a turn read in parts answers. `id`: the turn's own, when its beginning was found. `taken`: when Claude took it up,
 * for a prompt typed while it worked. `last`: when something last happened before the lines to come.
 */
export interface PartOf { id?: string; prompt: ChatPrompt | null; at: number | null; taken?: number | null; last?: number | null }

interface Draft {
  turn: ChatTurn;
  /** Where each of its rows is, by id: a day's turn can hold thousands. */
  rows: Map<string, number>;
  /** Where its first line begins in the file. */
  pos: number;
  /** When Claude took it up, for a prompt typed while it worked: the time Claude Code gives at the end is not its own. */
  taken: number | null;
  /** When something last happened in it. */
  last: number | null;
  /** Tasks done before it: no part of its list. */
  done: Set<string> | null;
  /** What it changed: as its calls tell it, and as somebody saw it. */
  counts: Counts;
  seen: Map<string, Changed>;
  /** It was handed out already. */
  told: boolean;
}
/** A call without its result, or left in the background: then `task` is the id its notices name, `tests` those it left running. */
interface Call { draft: Draft; id: string; tool: string; input: Obj; from: number | null; task: string | null; tests: LeftTests | null }

/** Work of one of the turns that is written somewhere else than in the lines read: `read` is said once some of it was given to `tally`. */
export interface Elsewhere {
  /** In the transcript of this agent, from a moment on (null: all of it). null: in the lines before the first one read, up to it. */
  agent: string | null;
  from: number | null;
  tally: Tally;
  read(): void;
  /** Of the lines before: that was all. */
  end?(): void;
}

interface Task { text: string | null; status: Todo['status'] }
/** Something that happened to the list of tasks. */
type TaskOp = { draft: Draft; at: number | null } & ({ id: string; text?: string; status?: Todo['status'] | 'deleted' } | { all: [string, Task][] });

const statusOf = (v: unknown): Todo['status'] => (v === 'completed' || v === 'in_progress' ? v : 'pending');
const taskId = (v: unknown): string | null => { const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : ''; return /^[\w-]{1,32}$/.test(s) ? s : null; };

/** An answer as its labels: Claude Code joins the ones chosen with ", ", and a label may hold one; the rest are the person's words. */
function chosen(q: Asked, answer: string): string[] {
  if (!q.several) return [answer];
  const labels = q.options.map((o) => o.label).sort((a, b) => b.length - a.length);
  const out: string[] = [];
  for (let rest = answer; rest;) {
    const label = labels.find((l) => rest === l || rest.startsWith(`${l}, `));
    if (label === undefined) { out.push(rest); break; }
    out.push(label);
    rest = rest.slice(label.length + 2);
  }
  return out;
}

function answersOf(asked: Asked[], result: unknown, text: string): string[][] | null {
  const given = isObj(result) && isObj(result.answers) ? result.answers : Object.fromEntries([...text.matchAll(/"([^"]*)"="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const answers = asked.map((q) => { const a = given[q.question]; return typeof a === 'string' && a.trim() ? chosen(q, a) : list(a).filter((x): x is string => typeof x === 'string'); });
  return answers.some((a) => a.length > 0) ? answers : null;
}

/** Who decided on a call, from what Claude Code writes next to its result. `beside`: the text that came with it. */
function decisionOf(line: Obj, said: string, beside: string | null): Decision | null {
  const d = isObj(line.permissionDecision) ? line.permissionDecision : {};
  const [source, kind] = [str(d.source) ?? '', str(line.toolDenialKind)];
  if (d.decision === 'accept') {
    if (!source.startsWith('user')) return null;
    return { by: 'you', yes: d.grantScope === 'once' || d.grantScope === 'session' ? d.grantScope : 'always', words: beside };
  }
  const words = str(line.userFeedback) ?? refusedWith(said);
  if (source.startsWith('user') || words || line.toolDenialByPerson === true) return { by: 'you', yes: null, words };
  if (kind === 'automode-blocked') return { by: 'auto', yes: null, words: /Reason: ([^\n]+)/.exec(said)?.[1]?.trim() ?? firstOf(said) };
  if (source === 'hook') return { by: 'hook', yes: null, words: said.replace(/^[\w:.-]+ hook error: /, '').trim() || null };
  if (kind === 'permission-rule') return { by: 'rule', yes: null, words: firstOf(said) };
  return null;
}
/** The person's own words, where the call was refused with some: from here it goes the way of a hook's answer. */
const refusedWith = (said: string): string | null => (said.startsWith(REFUSED) ? str(said.slice(REFUSED.length)) : null);
const howOf = (n: Notice): 'going' | 'ok' | 'failed' | 'stopped' => {
  if (n.status === null) return 'going';
  if (n.status === 'killed' || n.status === 'stopped') return 'stopped';
  return (n.exit === null ? n.status === 'completed' : n.exit === 0) ? 'ok' : 'failed';
};
const firstOf = (s: string) => s.split('\n', 1)[0]!.trim() || null;

/** How a call that never came to its end is told apart from one that failed. */
function cutShort(line: Obj): 'stopped' | 'lost' | null {
  if (line.toolCallEnded === 'end_unknown') return 'lost';
  if (line.toolCallEnded === 'stopped_during_run' || line.toolDenialKind === 'interrupted') return 'stopped';
  if (isObj(line.toolUseResult) && line.toolUseResult.interrupted === true) return 'stopped';
  // Before Claude Code said which: Esc, or a No with nothing to add.
  return line.toolUseResult === 'User rejected tool use' && line.toolDenialBeforeRun !== true && !str(line.userFeedback) ? 'stopped' : null;
}

/** What stands in the first tag of a text that has an end, and what is said in the tag itself. */
function taggedIn(text: string): { about: string; its: string } | null {
  const ends = new Map<string, number>();
  for (const m of text.matchAll(/<([a-z][\w-]*)((?:\s[^<>]*)?)>\n?/g)) {
    const name = m[1]!, from = m.index + m[0].length, end = ends.get(name) ?? text.lastIndexOf(`</${name}>`);
    if (end >= from) return { about: m[2]!, its: text.slice(from, end) };
    ends.set(name, end);
  }
  return null;
}

export class ChatModel {
  private readonly drafts: Draft[] = [];
  private readonly changed = new Map<Draft, Set<string>>();
  private readonly calls = new Map<string, Call>();
  private readonly background = new Map<string, Call>();
  /** Every call read, results and all. */
  private readonly known = new Set<string>();
  /** When calls started, where Claude Code says it before the call itself. */
  private readonly started = new Map<string, number>();
  /** The call that started each background task, or woke it last, by the task's id; what agents are called, by theirs. */
  private readonly startedBy = new Map<string, string>();
  private readonly names = new Map<string, string>();
  /** Messages whose agent is known by its id alone. */
  private readonly unnamed = new Map<string, Draft>();
  /** What the turn going on when the lines begin answers. */
  private middle: PartOf | null = null;
  /** Where each line read begins, by its id, and the last one a prompt could go back before. */
  private readonly places = new Map<string, number>();
  private lastStart = -1;
  /** Where each row's lines begin: its call's, its result's. */
  private readonly made = new Map<string, number[]>();
  private backs: { at: number; parent: string | null }[] = [];
  private loose: { line: unknown; pos: number }[] = [];
  private elsewhere: Elsewhere[] = [];
  /** Of a first turn that began before the lines read: what it did there, once it is known; and until then what the lines read say of it. */
  private before: Tally | null = null;
  private ofBefore: unknown[] | null = null;
  private readonly ops: TaskOp[] = [];
  /** The lines before the ones read were looked at for them. */
  private recalled = false;
  /** The tasks of the list as of now, and the names of those being made (by their call). */
  private tasks = new Map<string, Task>();
  private readonly making = new Map<string, string>();
  /** The command whose answer comes next. */
  private asked: { draft: Draft; id: string } | null = null;
  /** The line being read. */
  private now: { line: Obj; id: string; pos: number; at: number | null; parent: string | null | undefined; linked: boolean } = { line: {}, id: '', pos: 0, at: null, parent: undefined, linked: false };

  private readonly room: Room;

  /** `whole`: rows with nothing cut, for a few lines at a time. `answers`: which answer calls had, where the lines don't tell; it may grow (`given`). */
  constructor(private readonly o: { root: string; home: string | null; whole?: boolean; answers?: ReadonlyMap<string, Given> }) { this.room = o.whole ? WHOLE : ROW; }

  /** Oldest first. The rows in them never change once handed out: a new one takes their place. */
  get turns(): readonly ChatTurn[] { return this.drafts.map((d) => d.turn); }

  /** Whether the last turn is over, or there is none. */
  get rests(): boolean { return this.drafts.at(-1)?.turn.end !== null; }

  /**
   * Whether the lines before the ones read have something to say of these (`recall`): what a list of tasks held already, the
   * name of a task known by its number alone or of an agent known by its id.
   */
  get nameless(): boolean { return this.unnamed.size > 0 || (this.ops.length > 0 && !this.recalled) || [...this.tasks.values()].some((t) => t.text === null); }

  /** Turns with a row added or changed since the last call, and those rows alone. */
  takeChanged(): ChatPatch[] {
    const out = this.drafts.flatMap((d) => {
      const ids = this.changed.get(d);
      if (!ids) return [];
      const { items, ...turn } = d.turn, begins = d.told ? {} : { begins: true as const };
      d.told = true;
      return [{ ...begins, turn, items: ids.size === 0 ? [] : items.filter((i) => ids.has(i.id)) }];
    });
    this.changed.clear();
    return out;
  }

  /**
   * Prompts whose parent isn't among the lines read, since the last call: the turns between the two are to `leave`.
   * null: the conversation starts anew with the prompt.
   */
  takeBacks(): { at: number; parent: string | null }[] { const out = this.backs; this.backs = []; return out; }

  /** Lines that end calls not among the lines read, since the last call: another page's to `settle`. */
  takeLoose(): { line: unknown; pos: number }[] { const out = this.loose; this.loose = []; return out; }

  /** Where else the turns' work is told, since the last call. */
  takeElsewhere(): Elsewhere[] {
    const first = this.drafts[0];
    if (this.middle && first?.turn.part === 'last' && !this.before) {
      const tally = this.before = new Tally(first.counts, (agent, from) => this.send(first, agent, from));
      this.elsewhere.push({
        agent: null, from: null, tally, read: () => this.weigh(first),
        end: () => { for (const line of this.ofBefore ?? []) tally.push(line); this.ofBefore = null; this.weigh(first); }
      });
    }
    const out = this.elsewhere;
    this.elsewhere = [];
    return out;
  }

  /** A file changed while a command of Claude's ran: of the turn at work then. false: none of these had begun. */
  changedBy(file: Changed): boolean {
    const d = this.drafts.findLast((x) => (x.taken ?? x.turn.at ?? Infinity) <= file.at);
    if (!d) return false;
    const was = d.seen.get(file.path);
    // A doubt takes nothing away from what is sure.
    if (!was || was.unsure || !file.unsure) d.seen.set(file.path, file);
    this.weigh(d);
    return true;
  }

  /** There is an answer of this call's now. */
  given(call: string): void {
    const d = this.drafts.findLast((x) => x.rows.has(call)), was = d && this.row(d, call);
    if (d && was && this.decided(was) !== was) this.set(d, was);
  }

  /** Where the lines a row was made of begin. */
  placesOf(id: string): readonly number[] { return this.made.get(id) ?? []; }

  /** Where the line with an id begins; null: it isn't among the ones read. */
  placeOf(uuid: string): number | null { return this.places.get(uuid) ?? null; }

  /** Which of the turns goes on at a place of the file. */
  turnAt(pos: number): number { return Math.max(0, this.drafts.findLastIndex((d) => d.pos <= pos)); }

  /** The lines to come begin in the middle of a turn: what it answers. */
  inside(of: PartOf): void { this.middle = of; this.ofBefore = []; }

  /** The last turn goes on after the lines read. When it began: a file changed since then is told where the turn ends. */
  goesOn(): number {
    const last = this.drafts.at(-1);
    if (!last) return Infinity;
    last.turn.end = null;
    last.turn.part = last.turn.part ? 'middle' : 'first';
    this.weigh(last);
    this.touch(last);
    return last.taken ?? last.turn.at ?? Infinity;
  }

  /** What comes after the lines read is another turn: the last one is over, if nothing said so. */
  over(): void {
    const last = this.drafts.at(-1);
    if (last && !last.turn.end) this.close(last, { how: 'done', at: last.last });
  }

  /** Nobody is at work on it since then: a turn with nothing after that, that nothing closed, was cut short with its session. */
  abandoned(since: number): void {
    const last = this.drafts.at(-1);
    if (last && !last.turn.end && (last.last ?? 0) <= since && (last.turn.prompt || last.turn.items.some((i) => i.k !== 'note'))) this.close(last, { how: 'lost', at: last.last });
  }

  /** The turns begun between two places of the file are out of the conversation: the person went back to the first one. */
  leave(after: number, before: number): void {
    for (const d of this.drafts) if (d.pos > after && d.pos < before && !d.turn.left) { d.turn.left = true; this.touch(d); }
  }

  /** `pos`: where the line begins in the file. */
  push(line: unknown, pos: number): void {
    if (!isObj(line) || line.isSidechain === true) return;
    const uuid = str(line.uuid);
    // Written twice, it says nothing new.
    if (uuid && this.places.has(uuid)) return;
    this.now = {
      line, id: uuid ?? `@${pos}`, pos, at: timeOf(line.timestamp), parent: line.parentUuid === null ? null : str(line.parentUuid) ?? undefined,
      // A command's own lines may sit off the branch the next prompt goes on from.
      linked: line.type === 'user' || line.type === 'attachment'
    };
    switch (line.type) {
      case 'assistant': this.assistant(line); break;
      case 'user': this.user(line); break;
      case 'system': this.system(line); break;
      case 'attachment': if (isObj(line.attachment)) this.attachment(line.attachment); break;
      case 'call-started': {
        // Once it may go: the time it waited for a yes is not its own.
        const id = str(line.toolUseId), call = this.calls.get(id ?? '');
        if (call) call.from = this.now.at ?? call.from; else if (id && this.now.at !== null) this.started.set(id, this.now.at);
        break;
      }
    }
    if (uuid) this.places.set(uuid, pos);
  }

  /** A line a later page couldn't place (its `takeLoose`): true when it ended a call of this one. Adds no row. */
  settle(line: unknown, pos: number): boolean {
    if (!isObj(line)) return false;
    this.now = { ...this.now, pos, at: timeOf(line.timestamp) };
    const content = isObj(line.message) ? line.message.content : isObj(line.attachment) ? line.attachment.prompt : null;
    const results = list(content).filter((c): c is Obj => isObj(c) && c.type === 'tool_result');
    if (results.length > 0) return results.map((c) => this.result(c, line)).some(Boolean) || this.stops(isObj(line.toolUseResult) ? line.toolUseResult : {});
    const t = typedLine(typeof content === 'string' ? content : contentText(content));
    return t.k === 'notice' && this.told(readNotice(t.raw));
  }

  /** The lines before the ones read, for the tasks of the list made there and the agents sent. */
  recall(lines: readonly unknown[]): void {
    const before = new ChatModel(this.o);
    lines.forEach((l, i) => before.push(l, i));
    this.recalled = true;
    this.tasks = before.tasks;
    for (const op of this.ops) op.draft.done = null;
    for (const op of this.ops) this.did(op);
    // Not there either: asked for once.
    for (const [id, t] of this.tasks) if (t.text === null) this.tasks.set(id, { ...t, text: `Task #${id}` });
    for (const [id, name] of before.names) if (!this.names.has(id)) this.names.set(id, name);
    for (const [id, d] of this.unnamed) {
      const row = this.row(d, id), name = row?.k === 'tool' && row.what.t === 'message' ? this.names.get(row.what.to) : undefined;
      if (name && row?.k === 'tool' && row.what.t === 'message') this.put(d, { ...row, what: { ...row.what, to: name } });
    }
    this.unnamed.clear();
  }

  // --- The turns ---------------------------------------------------------------------------------------------------

  private touch(d: Draft, id?: string): void {
    let ids = this.changed.get(d);
    if (!ids) this.changed.set(d, ids = new Set());
    if (id !== undefined) ids.add(id);
  }

  /** A turn begins with the line being read. */
  private begin(prompt: ChatPrompt | null, queued = false): Draft {
    const { id, at, pos, parent, linked } = this.now;
    const last = this.drafts.at(-1);
    // What was typed while Claude worked says when it was typed: Claude took it up after the last thing it did.
    const taken = queued ? Math.max(at ?? 0, last?.last ?? 0) || null : null;
    if (last && !last.turn.end) this.close(last, { how: queued ? 'next' : 'done', at: last.last });
    if (linked) {
      if (parent === null) { this.leave(-1, pos); this.backs.push({ at: pos, parent }); }
      else if (parent !== undefined) {
        const from = this.places.get(parent);
        if (from === undefined) this.backs.push({ at: pos, parent });
        else if (from < this.lastStart) this.leave(from, pos);
      }
      this.lastStart = pos;
    }
    const d: Draft = { turn: { id, at, prompt, items: [], end: null }, rows: new Map(), pos, taken, last: taken ?? at, done: null, counts: noCounts(), seen: new Map(), told: false };
    if (this.middle && !last) {
      d.turn = { ...d.turn, prompt: this.middle.prompt, at: this.middle.at, part: 'last', ...(this.middle.id === undefined ? {} : { of: this.middle.id }) };
      d.taken = this.middle.taken ?? null;
      d.last = this.middle.last ?? null;
    }
    this.drafts.push(d);
    this.asked = null;
    this.touch(d);
    return d;
  }

  /** The turn going on, or one of its own for what nobody typed. */
  private going(): Draft {
    const last = this.drafts.at(-1);
    return last && !last.turn.end ? last : this.begin(null);
  }

  /** The turn Claude works in: the last one, opened again when it was over. */
  private working(): Draft {
    const last = this.drafts.at(-1);
    if (!last) return this.begin(null);
    if (last.turn.end) { last.turn.end = null; this.weigh(last); this.touch(last); }
    return last;
  }

  /** `ms` left out: from when Claude took it up to `at`. */
  private close(d: Draft, o: { how: TurnEnd['how']; at: number | null; ms?: number | null }): void {
    const worked = d.turn.items.some((i) => i.k !== 'note');
    if (o.how !== 'next') {
      for (const [id, call] of this.calls) if (call.draft === d) { this.calls.delete(id); this.status(call, o.how === 'lost' ? 'lost' : 'stopped'); }
    }
    d.turn.end = { at: o.at, ms: !worked && (o.how === 'done' || o.how === 'next') ? null : o.ms !== undefined ? o.ms : since(d.taken ?? d.turn.at, o.at), how: o.how };
    this.weigh(d);
    this.touch(d);
  }

  /** What a turn came to, looked at again: said once it is over (a part of it never is, but for the last one). */
  private weigh(d: Draft): void {
    const did = d.turn.end && didOf(d.counts, d.seen, this.o.root);
    if (JSON.stringify(did ?? undefined) === JSON.stringify(d.turn.did)) return;
    if (did) d.turn.did = did; else delete d.turn.did;
    this.touch(d);
  }

  /** An agent works for a turn, from a moment on. `row`: of the call that sent it. */
  private send(d: Draft, agent: string, from: number | null, row?: string): void {
    const tally = new Tally(d.counts, (other, at) => this.send(d, other, at));
    /** What was put on its row from here: Claude Code's own word counts more. */
    let put: { steps: number | null; ms: number | null } = { steps: null, ms: null };
    this.elsewhere.push({
      agent, from, tally, read: () => {
        this.weigh(d);
        const was = row === undefined ? undefined : this.row(d, row);
        if (was?.k !== 'agent') return;
        const going = was.status === 'running';
        put = { steps: going || was.steps === put.steps ? tally.steps : was.steps, ms: going ? null : was.ms === put.ms ? since(tally.first, tally.last) : was.ms };
        if (put.steps !== was.steps || put.ms !== was.ms) this.set(d, { ...was, ...put });
      }
    });
  }

  /** A line about a call that isn't among the ones read. */
  private stray(line: unknown): void {
    this.loose.push({ line, pos: this.now.pos });
    if (this.ofBefore) this.ofBefore.push(line);
    else if (this.before) { this.before.push(line); this.weigh(this.drafts[0]!); }
  }

  /** A row added, or in the place of the one with its id. */
  private put(d: Draft, item: ChatItem): void {
    this.set(d, item);
    const from = this.made.get(item.id);
    if (from) from.push(this.now.pos); else this.made.set(item.id, [this.now.pos]);
  }
  private set(d: Draft, row: ChatItem): void {
    const item = this.decided(row), i = d.rows.get(item.id);
    if (i === undefined) d.rows.set(item.id, d.turn.items.push(item) - 1); else d.turn.items[i] = item;
    this.touch(d, item.id);
  }
  /** A row with what the person decided on its call, when only `answers` has it. A No is told once it came to nothing: it may have been too late. */
  private decided(i: ChatItem): ChatItem {
    if ((i.k !== 'tool' && i.k !== 'agent') || i.decision) return i;
    const a = this.o.answers?.get(i.id);
    if (a === 'once' || a === 'session' || a === 'always') return { ...i, decision: { by: 'you', yes: a, words: null } };
    return a === 'no' && (i.status === 'error' || i.status === 'stopped') ? { ...i, status: 'error', why: null, decision: { by: 'you', yes: null, words: null } } : i;
  }
  private row(d: Draft, id: string): ChatItem | undefined { const i = d.rows.get(id); return i === undefined ? undefined : d.turn.items[i]; }
  private status(call: Call, status: RowStatus): void {
    const row = this.row(call.draft, call.id);
    if (row && 'status' in row && row.status === 'running') this.put(call.draft, { ...row, status });
  }
  private note(d: Draft, note: ChatNote, id = this.now.id): void {
    this.put(d, { k: 'note', id, at: this.now.at, note });
    d.last = this.now.at ?? d.last;
  }

  // --- What Claude says and does -----------------------------------------------------------------------------------

  private assistant(line: Obj): void {
    const msg = isObj(line.message) ? line.message : null;
    if (!msg) return;
    const content = typeof msg.content === 'string' ? [{ type: 'text', text: msg.content }] : list(msg.content);
    const failed = line.isApiErrorMessage === true;
    if (msg.model === '<synthetic>' && !failed) {
      // Claude Code's own words, not Claude's. These close a turn the session ended in the middle of, once it is taken up again.
      const text = contentText(content).trim(), last = this.drafts.at(-1);
      if (text === 'No response requested.') { if (last && !last.turn.end) this.close(last, { how: 'lost', at: last.last }); }
      else if (text) this.note(this.going(), { t: 'info', text, warns: false });
      return;
    }
    const { at } = this.now;
    content.forEach((c, i) => {
      if (!isObj(c)) return;
      const id = i === 0 ? this.now.id : `${this.now.id}:${i}`;
      if (c.type === 'text') {
        const md = str(c.text);
        if (!md || md.trim() === '(no content)') return;
        const d = this.working();
        if (failed) {
          this.note(d, { t: 'error', text: md.trim(), why: whyFailed(line) }, id);
          this.close(d, { how: 'error', at });
        } else { this.put(d, { k: 'text', id, at, md }); d.last = at ?? d.last; }
      } else if (c.type === 'thinking' || c.type === 'redacted_thinking') {
        const d = this.working();
        this.put(d, { k: 'thinking', id, at, ms: num(line.thinkingDurationMs) ?? since(d.last, at), text: str(c.thinking) ?? '' });
        d.last = at ?? d.last;
      } else if (c.type === 'tool_use') {
        const d = this.working();
        this.call(d, str(c.id) ?? id, str(c.name) ?? 'Tool', isObj(c.input) ? c.input : {});
        d.last = at ?? d.last;
      }
    });
  }

  private call(d: Draft, id: string, tool: string, input: Obj): void {
    const { at } = this.now;
    this.calls.set(id, { draft: d, id, tool, input: mayCount(tool) ? input : {}, from: this.started.get(id) ?? at, task: null, tests: null });
    this.known.add(id);
    this.started.delete(id);
    switch (tool) {
      case 'ExitPlanMode': {
        const file = str(input.planFilePath);
        // Wherever its settings have Claude keep its plans.
        for (const i of d.turn.items) if (file && i.k === 'tool' && i.what.t === 'edit' && i.what.path === file && !i.what.plan) this.put(d, { ...i, what: { ...i.what, plan: true } });
        break;
      }
      case 'TodoWrite': {
        const items = list(input.todos).filter(isObj).flatMap((t): Todo[] => { const text = str(t.content); return text ? [{ text, status: statusOf(t.status) }] : []; });
        return this.put(d, { k: 'todos', id: `${d.turn.id}:todos`, at, items });
      }
      case 'TaskCreate': this.making.set(id, str(input.subject) ?? str(input.description) ?? ''); return;
      case 'TaskUpdate': {
        const task = taskId(input.taskId), text = str(input.subject);
        if (!task) return;
        const op: TaskOp = { draft: d, at, id: task, ...(text ? { text } : {}), ...(input.status === 'deleted' ? { status: 'deleted' as const } : str(input.status) ? { status: statusOf(input.status) } : {}) };
        this.ops.push(op);
        return this.did(op);
      }
    }
    const row = callRow({ tool, id, input, at }, this.room);
    if (!row) return;
    if (row.k === 'tool' && row.what.t === 'message') {
      const name = this.names.get(row.what.to);
      if (name) row.what.to = name; else if (AGENT_ID.test(row.what.to)) this.unnamed.set(id, d);
    }
    this.put(d, row);
  }

  /** The list of tasks after one more thing happened to it, as the turn it happened in has it. */
  private did(op: TaskOp): void {
    const done = op.draft.done ??= new Set([...this.tasks].filter(([, t]) => t.status === 'completed').map(([id]) => id));
    if ('all' in op) { for (const [id, t] of op.all) this.tasks.set(id, t); }
    else if (op.status === 'deleted') this.tasks.delete(op.id);
    else {
      const was = this.tasks.get(op.id);
      this.tasks.set(op.id, { text: op.text ?? was?.text ?? null, status: op.status ?? was?.status ?? 'pending' });
      // Taken up again.
      if (op.status !== 'completed') done.delete(op.id);
    }
    const id = `${op.draft.turn.id}:todos`, was = this.row(op.draft, id);
    if ('all' in op && !was) return;
    const items = [...this.tasks].filter(([k]) => !done.has(k)).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([k, t]): Todo => ({ text: t.text ?? `Task #${k}`, status: t.status }));
    this.put(op.draft, { k: 'todos', id, at: was?.at ?? op.at, items });
  }

  /** A call's result; false: the call isn't among the lines read. */
  private result(c: Obj, line: Obj, beside: string | null = null): boolean {
    const id = str(c.tool_use_id);
    const call = id ? this.calls.get(id) : undefined;
    if (!id || !call) return false;
    this.calls.delete(id);
    const { at } = this.now, d = call.draft, was = this.row(d, id);
    d.last = at ?? d.last;
    const failed = c.is_error === true, result = line.toolUseResult, r = isObj(result) ? result : {};
    const task = str(r.backgroundTaskId) ?? str(r.taskId) ?? str(r.agentId) ?? str(r.resumedAgentId);
    if (task) { this.startedBy.set(task, id); call.task = task; if (was?.k === 'agent') this.names.set(task, was.what); }
    if (!was) { if (!failed) this.listed(call, r, contentText(c.content)); return true; }
    const said = errorText(c.content), short = cutShort(line);
    call.tests = countResult(d.counts, { id, name: call.tool, input: call.input, at: call.from ?? at ?? 0 }, c, line, at ?? d.last ?? 0);
    call.input = {};
    // Its turn may be over: another prompt was taken up meanwhile.
    this.weigh(d);
    const [sent, again] = [str(r.agentId), str(r.resumedAgentId)];
    if (was.k === 'agent' && sent) this.send(d, sent, null, id); else if (again) this.send(d, again, call.from);
    const decision = short ? null : decisionOf(line, said, beside);
    const ms = since(call.from, at);
    switch (was.k) {
      case 'tool': {
        // Cut short, its result holds what Claude Code says of it to Claude; what it had printed is in the line, when it had.
        const { what, status, why } = toolEnd(was.what, { content: short ? '' : c.content, result, failed: failed && !short }, this.room);
        if (status === 'running') this.background.set(id, call);
        // Started on an earlier page.
        if (what.t === 'stop' && status === 'ok' && !this.stops(r)) this.stray(line);
        // Halfway, a command says neither how it went nor how its tests did.
        this.put(d, { ...was, what: short && what.t === 'run' ? { ...what, exit: null, tests: null } : what, status: short ?? status, why: short || decision?.yes === null ? null : why, decision, ms: status === 'running' ? null : ms });
        break;
      }
      case 'agent': {
        if (!failed && (r.isAsync === true || r.status === 'async_launched' || said.startsWith('Async agent launched'))) { this.background.set(id, call); this.put(d, { ...was, decision }); break; }
        const report = isObj(r.handbackReport) ? str(r.handbackReport.text) : null;
        this.put(d, {
          ...was, status: short ?? (failed ? 'error' : 'ok'), why: failed && !short && decision?.yes !== null ? firstOf(said) : null, decision,
          report: failed ? null : report ?? (withoutAgentMeta(contentText(c.content)).trim() || null), steps: num(r.totalToolUseCount), ms: num(r.totalDurationMs) ?? ms
        });
        break;
      }
      case 'question': {
        const notes = isObj(r.annotations) ? Object.values(r.annotations).flatMap((a) => (isObj(a) && str(a.notes) ? [str(a.notes)!] : [])).join('\n') : '';
        this.put(d, { ...was, status: short ?? (failed ? 'error' : 'ok'), answers: failed ? null : answersOf(was.questions, result, contentText(c.content)), words: str(line.userFeedback) ?? (notes || null) });
        break;
      }
      // It may have been changed before it was approved.
      case 'plan': this.put(d, { ...was, status: short ?? (failed ? 'error' : 'ok'), md: str(r.plan) ?? was.md, words: str(line.userFeedback) ?? refusedWith(said) ?? beside }); break;
    }
    return true;
  }

  /** Claude stopped a background task: no notice will say it is over. An agent may still say what it had come to. */
  private stops(r: Obj): boolean {
    const task = str(r.task_id) ?? str(r.shell_id);
    const stopped = [...this.background.values()].filter((c) => { const row = this.row(c.draft, c.id); return task !== null && c.task === task && row && 'status' in row && row.status === 'running'; });
    for (const c of stopped) this.status(c, 'stopped');
    return stopped.length > 0;
  }

  /** The result of a call on the list of tasks, which has no row of its own. */
  private listed(call: Call, r: Obj, said: string): void {
    const { draft, id, tool } = call, { at } = this.now;
    if (tool === 'TaskCreate') {
      const made = isObj(r.task) ? r.task : {}, text = this.making.get(id) || str(made.subject);
      const task = taskId(made.id) ?? taskId(/Task #([\w-]{1,32}) created/.exec(said)?.[1]);
      this.making.delete(id);
      if (!task) return;
      const op: TaskOp = { draft, at, id: task, status: 'pending', ...(text ? { text } : {}) };
      this.ops.push(op);
      this.did(op);
    } else if (tool === 'TaskList') {
      const all = list(r.tasks).filter(isObj).flatMap((t): [string, Task][] => { const k = taskId(t.id), text = str(t.subject); return k && text ? [[k, { text, status: statusOf(t.status) }]] : []; });
      if (all.length === 0) return;
      const op: TaskOp = { draft, at, all };
      this.ops.push(op);
      this.did(op);
    }
  }

  // --- What the person says, and what comes by itself --------------------------------------------------------------

  private user(line: Obj): void {
    const msg = isObj(line.message) ? line.message : null;
    if (!msg) return;
    const results = list(msg.content).filter((c): c is Obj => isObj(c) && c.type === 'tool_result');
    if (results.length > 0) {
      // Words given with a yes come next to the result of the call they let go.
      const beside = results.length === 1 ? typedLine(contentText(msg.content)) : null;
      if (results.map((c) => this.result(c, line, beside?.k === 'prompt' ? beside.text : null)).includes(false)) this.stray(line);
      return;
    }
    if (line.isCompactSummary === true) return;
    const text = typeof msg.content === 'string' ? msg.content : contentText(msg.content);
    if (this.message(line, text, false)) return;
    if (line.isMeta === true) {
      if (line.turnOrigin === 'scheduled' || str(line.scheduledTaskId)) this.note(this.begin(null), { t: 'scheduled', text: text.trim() });
      else this.shown(msg.content);
      return;
    }
    this.typed(text, this.pictures(msg.content, line.imagePasteIds), originOf(line).kind === 'human', false);
  }

  private attachment(a: Obj): void {
    const hook = str(a.hookName);
    if (hook) {
      const did = a.type === 'hook_blocking_error' ? 'refused' : a.type === 'hook_system_message' ? 'said' : a.type === 'hook_stopped_continuation' ? 'stopped' : a.type === 'hook_non_blocking_error' ? 'failed' : null;
      const text = str(isObj(a.blockingError) ? a.blockingError.blockingError : a.content) ?? str(a.message) ?? str(a.stderr)?.replace(/^Failed with non-blocking status code: /, '');
      if (did) this.note(this.going(), { t: 'hook', hook, did, text: text?.trim() ?? '', prompt: null });
      return;
    }
    // Typed while Claude worked, it is here when Claude takes it; so is a task's end, or what another session says.
    if (a.type !== 'queued_command') return;
    const text = typeof a.prompt === 'string' ? a.prompt : contentText(a.prompt), human = originOf(a).kind === 'human';
    if (this.message(a, text, true)) return;
    const t = typedLine(text, human);
    if (t.k === 'notice') { this.notice(t.raw, true); return; }
    if (a.isMeta !== true && (a.commandMode === undefined || a.commandMode === 'prompt')) this.typed(text, this.pictures(a.prompt, a.imagePasteIds), human, true);
  }

  /** A message somebody else sent: another session, an agent, a channel. */
  private message(o: Obj, text: string, queued: boolean): boolean {
    const origin = originOf(o), kind = str(origin.kind);
    if (kind === null || kind === 'human' || kind === 'task-notification') return false;
    const tag = taggedIn(text), said = str(origin.body) ?? str(tag?.its);
    if (!said) return false;
    const from = str(origin.name) ?? str(/\s(?:from-name|teammate_id|from|source)="([^"]*)"/.exec(tag?.about ?? '')?.[1]) ?? str(origin.server);
    this.note(queued ? this.going() : this.begin(null), { t: 'message', from: from?.split(':').at(-1) ?? null, text: said.trim() });
    return true;
  }

  /** What a command has to say to Claude, in a line of its own right behind the command's: the pictures that went with it are there. */
  private shown(content: unknown): void {
    const d = this.drafts.at(-1), prompt = d?.turn.prompt;
    if (!d || !prompt?.command || prompt.images.length > 0 || d.turn.items.length > 0 || d.turn.end) return;
    const { images } = this.pictures(content, null, prompt.text);
    if (images.length === 0) return;
    d.turn = { ...d.turn, prompt: { ...prompt, images } };
    this.touch(d);
  }

  /** `named`: the words that have their labels. */
  private pictures(content: unknown, pasted: unknown, named?: string): { images: ChatImage[]; text: string } {
    const text = contentText(content), labels = [...(named ?? text).matchAll(/\[Image #(\d+)\]/g)].map((m) => Number(m[1])), ids = list(pasted);
    let k = 0;
    const images = list(content).flatMap((c, i): ChatImage[] => {
      if (!isObj(c) || c.type !== 'image') return [];
      const n = num(ids[k]) ?? labels[k] ?? null, mime = isObj(c.source) && c.source.type === 'base64' ? str(c.source.media_type) : null;
      k++;
      return mime && PICTURE.test(mime) ? [{ id: `${this.now.id}:${i}`, mime, n }] : [];
    });
    return { images, text };
  }

  private typed(text: string, { images }: { images: ChatImage[] }, human: boolean, queued: boolean): void {
    const t = typedLine(text, human);
    switch (t.k) {
      case 'prompt': {
        const { text: whole, pasted } = pastedIn(t.told);
        this.begin({ text: whole, ...(pasted.length > 0 ? { pasted } : {}), command: null, images }, queued);
        return;
      }
      case 'command': if (t.local) this.command(t.name, t.args); else this.begin({ text: t.args ? `${t.name} ${t.args}` : t.name, command: { name: t.name, args: t.args }, images }, queued); return;
      case 'shell': this.ask({ t: 'shell', command: t.command, out: null }); return;
      case 'output': this.answered(t.text, t.failed); return;
      case 'notice': this.notice(t.raw, queued); return;
      case 'stop': { const last = this.drafts.at(-1); if (last) this.close(last, { how: 'stopped', at: this.now.at }); return; }
      case 'none': if (images.length > 0) this.begin({ text: '', command: null, images }, queued);
    }
  }

  private ask(note: ChatNote): void {
    const draft = this.going();
    this.note(draft, note);
    this.asked = { draft, id: this.now.id };
  }

  private command(name: string, args: string): void {
    if (name === '/clear') { this.note(this.going(), { t: 'clear' }); this.asked = null; return; }
    const d = this.drafts.at(-1), last = d?.turn.items.at(-1);
    // Written after the compaction it asked for, which says it all.
    if (name === '/compact' && d && last?.k === 'note' && last.note.t === 'compact' && !last.note.auto) {
      if (args) this.put(d, { ...last, note: { ...last.note, words: args } });
      this.asked = null;
      return;
    }
    this.ask({ t: 'command', name, args, out: null, failed: false });
  }

  private answered(text: string, failed: boolean): void {
    const room = this.o.whole ? WHOLE : ANSWER;
    const asked = this.asked;
    this.asked = null;
    if (!asked) return;
    const row = this.row(asked.draft, asked.id);
    if (row?.k !== 'note') return;
    if (row.note.t === 'command') this.put(asked.draft, { ...row, note: { ...row.note, out: outputOf(text, { keep: 'start', ...room }), failed } });
    else if (row.note.t === 'shell') this.put(asked.draft, { ...row, note: { ...row.note, out: outputOf(text, room) } });
  }

  /** A background task says something, most often how it ended. */
  private notice(raw: string, queued: boolean): void {
    const n = readNotice(raw), id = n.call ?? this.startedBy.get(n.task ?? '') ?? null;
    const agent = n.report !== null || /<summary>\s*Agent\b/.test(raw);
    if (agent && n.task && n.what) this.names.set(n.task, n.what);
    const told = this.told(n);
    if (!told && n.status !== null && (id === null || !this.known.has(id))) this.stray(this.now.line);
    // Of an agent sent before the lines read so far its report is told here, and stays once those are read as well: somebody may be reading it.
    this.note(queued ? this.going() : this.begin(null), { t: 'background', call: id, what: n.what, agent, how: howOf(n), exit: n.exit, text: n.event ?? (told ? null : n.report) });
  }

  /** What a notice says, on the row of the call it is about; false: there is none, or it was told already. */
  private told(n: Notice): boolean {
    const id = n.call ?? this.startedBy.get(n.task ?? ''), call = id === undefined ? undefined : this.background.get(id);
    if (!id || !call) return false;
    const was = this.row(call.draft, id), how = howOf(n), ms = n.ms ?? since(call.from, this.now.at);
    const status: RowStatus = how === 'going' ? 'running' : how === 'failed' ? 'error' : how;
    if (was?.k === 'agent') this.put(call.draft, { ...was, status, report: n.report ?? was.report, steps: n.steps ?? was.steps, ms: how === 'going' ? null : ms });
    else if (was?.k === 'tool' && how !== 'going') {
      const what: ToolWhat = was.what.t === 'run' ? { ...was.what, exit: n.exit, tests: testsOf(was.what.command, how === 'stopped' ? null : how === 'failed', '') } : was.what.t === 'message' ? { ...was.what, to: was.what.to === n.task && n.what ? n.what : was.what.to, report: n.report } : was.what;
      this.put(call.draft, { ...was, status, what, ms, why: n.exit ? `Exit code ${n.exit}` : null });
    }
    if (how !== 'going') {
      if (call.tests) { countLeft(call.draft.counts, call.tests, noticeFailed(n)); this.weigh(call.draft); }
      this.background.delete(id);
      // An agent written to while it waited for work of its own answers there, and is over here too.
      for (const [other, c] of this.background) if (c.task !== null && c.task === call.task) { this.background.delete(other); this.status(c, status); }
    }
    return true;
  }

  private system(line: Obj): void {
    const { at } = this.now, content = str(line.content);
    switch (line.subtype) {
      case 'turn_duration': {
        const last = this.drafts.at(-1);
        if (last && !last.turn.end) this.close(last, { how: 'done', at, ...(last.taken !== null || num(line.durationMs) === null ? {} : { ms: num(line.durationMs) }) });
        return;
      }
      case 'compact_boundary': {
        const m = isObj(line.compactMetadata) ? line.compactMetadata : {};
        this.note(this.going(), { t: 'compact', auto: m.trigger === 'auto', before: num(m.preTokens), after: num(m.postTokens), ms: num(m.durationMs), words: null });
        return;
      }
      case 'local_command': {
        const t = content ? typedLine(content) : null;
        if (t?.k === 'command' || t?.k === 'output') this.typed(content!, { images: [] }, false, false);
        return;
      }
      case 'informational': {
        if (!content) return;
        const blocked = /^(\w+) operation blocked by hook:\n([^]*?)(?:\n\nOriginal prompt: ([^]*))?$/.exec(content);
        this.note(this.going(), blocked ? { t: 'hook', hook: blocked[1]!, did: 'refused', text: blocked[2]!.trim(), prompt: str(blocked[3]) } : { t: 'info', text: content.trim(), warns: line.level === 'warning' || line.level === 'error' });
        return;
      }
      case 'away_summary': if (content) this.note(this.going(), { t: 'info', text: content.trim(), warns: false });
    }
  }
}

/** A prompt still at work, for a line to be tried after. */
const BEFORE = { type: 'user', message: { role: 'user', content: 'x' } };
/** The turn a line begins, even while Claude is at work; null: it begins none. `queued`: it was typed meanwhile. */
export function turnOf(line: unknown): PartOf & { queued: boolean } | null {
  if (!isObj(line) || (line.type !== 'user' && line.type !== 'attachment')) return null;
  const m = new ChatModel({ root: '', home: null });
  m.push(BEFORE, 0);
  m.push(line, 1);
  const turn = m.turns[1];
  return turn ? { id: turn.id, prompt: turn.prompt, at: turn.at, queued: line.type === 'attachment' } : null;
}
/** Whether a line begins a turn whatever comes before it: a conversation can be read in pieces from there. */
export const opensTurn = (line: unknown): boolean => isObj(line) && line.type === 'user' && turnOf(line) !== null;

function whyFailed(line: Obj): Extract<ChatNote, { t: 'error' }>['why'] {
  const [error, status] = [str(line.error) ?? '', num(line.apiErrorStatus)];
  if (error === 'rate_limit' || error === 'billing_error') return 'limit';
  if (error === 'authentication_failed' || error.startsWith('oauth') || status === 401) return 'signin';
  if (error === 'server_error' || error === 'overloaded' || (status !== null && status >= 500)) return 'busy';
  return 'other';
}

