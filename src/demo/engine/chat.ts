// The sessions' chats in the demo: each follows what its scripted terminal plays (the log engine/claude.ts keeps) and tells
// it as main does, a conversation and then what changes in it; and what the visitor answers, writes and stops there is
// typed in that terminal, so the two are always one session. What it says comes compiled (compile/chat.ts). Loaded with
// the first chat that opens, with the conversations: none of it is in the demo's first paint.
import type { ChatApi } from '@shared/api';
import { DECIDE, type Answer, type AnsweredIn, type Ask } from '@shared/chat/asks';
import type { Command } from '@shared/chat/commands';
import { LEAST_MS } from '@shared/chat/doing';
import { NOT_LIVE, reduceLive, type LiveEvent } from '@shared/chat/live';
import { markedOf, marksOf } from '@shared/chat/marks';
import { applied } from '@shared/chat/patch';
import { moved, type Span } from '@shared/chat/spans';
import type { Pending, Written } from '@shared/chat/pending';
import type { ChatEvent, ChatItem, ChatNote, ChatPatch, ChatTurn, ChatView, Decision } from '@shared/chat/types';
import type { DemoContext } from '../bridge/context';
import { notInDemo } from '../bridge/not-in-demo';
import { CHUNK, FRAME_MS, LINE_MS, fill, type Vars } from './beats';
import type { BeatStep } from './beats-types';
import type { ChatCue, ChatWorld } from './chat-types';
import type { Told } from './claude';
import { visibleLength } from './claude-screen';
import type { Cancel } from './clock';
import { rebase } from './time';

/** What the chats do in the terminals. */
export interface ChatTerminals {
  input(id: string, data: string): void;
  /** What is in Claude's prompt; null: an answer is being typed there. */
  typed(id: string): string | null;
}
export type ChatPlayer = Omit<ChatApi, 'offered'>;
/** What `on.chat` is given, without what every event has. */
type News<E = ChatEvent> = E extends { e: 'view' } ? never : E extends unknown ? Omit<E, 'terminalId' | 'key' | 'seq'> : never;
type LiveNews<E = LiveEvent> = E extends unknown ? Omit<E, 'at'> : never;

const ESC = '\u001b', CLEAR_LINE = '\u0015';
const bare = (text: string) => text.replaceAll(ESC, '');
const pasted = (text: string) => `${ESC}[200~${bare(text)}${ESC}[201~`;
/** What waited goes in this long after Claude is done: the end of the turn is seen first. */
const GO_MS = 400;
/** How often a session that is starting is looked at. */
const WAKE_MS = 200;
/** The name a scripted session's own conversation goes by; the visitor's prompts are numbered. */
const SCRIPTED = 's';

/** The commands the field offers: of these only /clear does anything here, and its terminal says so of the others. */
const COMMANDS: readonly Command[] = [
  ['clear', 'Start fresh in this session'], ['compact', 'Free up context, keep a summary'], ['context', 'See what fills the context'],
  ['init', 'Write a CLAUDE.md for this project'], ['model', 'Change the model for this session'], ['usage', 'See how much of the plan’s limits is used'], ['mcp', 'Manage MCP servers']
].map(([name, about]) => ({ name: name!, about: about!, ...(name === 'init' ? {} : { alone: true as const }) }));

const filled = <T>(v: T, vars: Vars): T => {
  if (typeof v === 'string') return fill(v, vars) as T;
  if (Array.isArray(v)) return v.map((x) => filled(x, vars)) as T;
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, filled(x, vars)])) as T : v;
};

/** What the terminal prints of a step, line by line (engine/beats.ts `say`). */
const linesOf = (step: BeatStep | undefined, vars: Vars): number[] => (step?.k === 'say' ? step.lines.map((l) => visibleLength(fill(l, vars))).filter((n) => n > 0) : []);
const lineMs = (n: number): number => (Math.ceil(n / CHUNK) - 1) * FRAME_MS + LINE_MS;
/** How much of those lines is there `ms` after the first began: 1 for all of it. */
const printed = (lines: readonly number[], ms: number): number => {
  let at = 0, there = 0;
  for (const n of lines) {
    if (ms >= at) there += Math.min(n, CHUNK * (1 + Math.floor((ms - at) / FRAME_MS)));
    at += lineMs(n);
  }
  return there / lines.reduce((all, n) => all + n, 0);
};

class Room {
  private key: string;
  private seq = 0;
  /** A window shows it: what happens is told. */
  open = false;
  turns: ChatTurn[];
  private live = reduceLive(NOT_LIVE, { at: 0, t: 'now', status: 'idle', waiting: null, mode: null });
  asks: Ask[] = [];
  pending: Pending[] = [];
  /** Where each request that is gone was answered. */
  readonly over = new Map<number, AnsweredIn>();
  /** The answer on its way to the terminal. */
  mine: Answer | null = null;
  /** Esc on its way there is to send what waits. */
  sends = false;
  /** What the visitor said to a call, by its id: the script knows nothing of it. */
  private readonly given = new Map<string, Decision | string[][]>();
  /** The beat that plays: its cues and steps, and the words for its blanks. */
  private cues: Record<number, ChatCue[]> = {};
  private steps: readonly BeatStep[] = [];
  private vars: Vars = { play: SCRIPTED };
  private plays = 0;
  /** When the last turn began, on the demo's clock. */
  private since = 0;
  /** Where something was pasted: in the message that goes in, and in the one that plays. */
  private typing: Span[] = [];
  private spans: Span[] = [];
  /** Claude's answers so far, as its bridge counts them; and the requests. */
  private n = 0;
  /** What Claude is writing. */
  private text: { n: number; id: string; md: string; to: number; patches: ChatPatch[]; lines: number[]; since: number; timer: Cancel | null } | null = null;
  private goes: Cancel | null = null;

  constructor(private readonly id: string, private readonly ctx: DemoContext, private readonly talk: ChatWorld, private readonly terminals: ChatTerminals, private readonly number: () => number) {
    this.key = `demo-${number()}`;
    this.turns = filled(rebase(talk.sessions[id] ?? [], ctx.world.t0 - talk.t0), this.vars);
    const last = this.turns.at(-1), doing = last?.items.at(-1);
    if (last && !last.end) {
      const at = last.at ?? 0;
      this.since = at - ctx.world.t0;
      // With agents at work behind it Claude itself is done, until they report.
      this.hear([{ t: 'state', status: 'busy', waiting: null }, ...(last.items.some((i) => i.k === 'agent' && i.status === 'running') ? [] : [this.turnOf(last.id)])], at);
      if (doing && 'status' in doing && doing.status === 'running') this.calls(doing, 'tool' in doing ? doing.tool : '', doing.id, doing.at ?? at);
    }
    (ctx.state.told.get(id) ?? []).forEach((t, i, all) => this.told(t, all[i + 1]?.ran ?? ctx.clock.ran));
  }

  view(): ChatView {
    return { key: this.key, seq: this.seq, turns: this.turns, older: false, live: this.live, pending: this.pending, asks: this.asks };
  }
  is(key: string): boolean { return key === this.key; }
  get status() { return this.live.status; }

  dispose(): void {
    this.open = false;
    this.text?.timer?.();
    this.goes?.();
  }

  private tell(e: News): void {
    if (!this.open) return;
    this.ctx.events.emit('chat', { ...e, terminalId: this.id, key: this.key, seq: ++this.seq } as ChatEvent);
  }
  private hear(news: LiveNews[], at = this.ctx.now()): void {
    const events = news.map((e) => ({ ...e, at }) as LiveEvent);
    this.live = events.reduce(reduceLive, this.live);
    this.tell({ e: 'live', events });
  }
  private grown(patches: ChatPatch[]): void {
    this.turns = applied(this.turns, patches);
    if (patches.length > 0) this.tell({ e: 'grown', patches });
  }
  private waits(pending: Pending[]): void {
    if (pending.length === this.pending.length && pending.every((p, i) => p.key === this.pending[i]!.key && p.is === this.pending[i]!.is)) return;
    this.pending = pending;
    this.tell({ e: 'pending', pending });
  }

  /** Something happened in the session. `until`: when the next thing did, or now, for a chat that opens after it. */
  told(e: Told, until = e.ran): void {
    this.flush(e.t === 'stop' ? e.ran : undefined);
    switch (e.t) {
      case 'run': {
        if (e.choice !== undefined) this.answered(e.choice);
        const prompt = e.prompt ? { play: `p${++this.plays}`, prompt: e.vars.prompt! } : this.vars;
        this.vars = { ...e.vars, ...prompt };
        if (e.prompt) this.spans = this.typing;
        this.cues = this.talk.beats[e.beat]?.[e.segment] ?? {};
        this.steps = this.ctx.world.beats.beats[e.beat]?.segments[e.segment] ?? [];
        break;
      }
      case 'step': for (const c of this.cues[e.i] ?? []) this.cue(filled(c, this.vars), this.steps[e.i], e, until - e.ran); break;
      case 'stop': this.stopped(e); break;
      case 'clear':
        this.key = `demo-${this.number()}`;
        this.turns = [];
        this.live = reduceLive(NOT_LIVE, { at: e.at, t: 'now', status: 'idle', waiting: null, mode: null });
        if (this.open) this.ctx.events.emit('chat', { terminalId: this.id, e: 'view', view: { ...this.view(), seq: ++this.seq } });
        break;
      case 'command': this.command(e.text, e.at); break;
    }
    this.line();
  }

  private turnOf(line: string): LiveNews { return { t: 'turn', id: this.vars.play!, line }; }

  private cue(c: ChatCue, step: BeatStep | undefined, { at, ran }: Told, late: number): void {
    const patches = c.patches.map((p) => this.patched(p, at, ran)), begun = patches.find((p) => p.begins);
    if (begun) this.hear([this.turnOf(begun.turn.id), { t: 'state', status: 'busy', waiting: null }], at);
    else if ((c.says || c.calls) && !this.live.turn) this.hear([this.turnOf(this.turns.at(-1)!.id)], at);
    if (c.says) { this.writes(c.says, patches, linesOf(step, this.vars), at, ran, late); return; }
    if (c.calls) this.calls({ ...c.calls.item, at }, c.calls.tool, c.calls.line, at);
    if (c.done) {
      const said = this.given.get(c.done), refused = said && !Array.isArray(said) && said.yes === null;
      // A step is told for a while after it ended: one that was refused never ran.
      this.hear([{ t: 'done', id: c.done }], refused ? at - LEAST_MS : at);
    }
    this.grown(patches);
    if (c.asks) {
      this.asks = [{ ...c.asks, n: this.number(), at, who: null, by: 'line' }];
      this.tell({ e: 'asks', asks: this.asks });
      this.hear([{ t: 'state', status: 'waiting', waiting: 'permission prompt' }], at);
    }
    if (c.over) this.hear([{ t: 'end', ms: patches.at(-1)?.turn.end?.ms ?? 0 }, { t: 'state', status: 'idle', waiting: null }], at);
  }

  private calls(item: ChatItem, tool: string, line: string, at: number): void {
    const n = ++this.n;
    this.hear([{ t: 'step', n }, { t: 'call', i: 0, id: item.id, tool, item }, { t: 'row', n, i: 0, id: line }], at);
  }

  /** On the visitor's clock, and with what they said. */
  private patched({ begins, turn, items }: ChatPatch, at: number, ran: number): ChatPatch {
    const was = this.turns.findLast((t) => t.id === turn.id);
    if (begins) this.since = ran;
    return {
      ...(begins ? { begins } : {}),
      turn: {
        ...turn, at: was ? was.at : at, end: turn.end && { ...turn.end, at, ms: ran - this.since },
        prompt: turn.prompt && this.spans.length > 0 ? { ...turn.prompt, pasted: this.spans } : turn.prompt
      },
      items: items.map((i) => {
        const given = this.given.get(i.id), now = { ...i, at: was?.items.find((x) => x.id === i.id)?.at ?? at };
        if (!given) return now;
        if (Array.isArray(given)) return now.k === 'question' && now.answers ? { ...now, answers: given } : now;
        return 'decision' in now && now.status !== 'running' ? { ...now, decision: given } : now;
      })
    };
  }

  /** Words come as fast as the terminal prints them, and are in the conversation once they are all there. */
  private writes({ id, md }: NonNullable<ChatCue['says']>, patches: ChatPatch[], lines: number[], at: number, since: number, late: number): void {
    const n = ++this.n, ms = lines.reduce((all, l) => all + lineMs(l), 0), size = Math.max(1, Math.ceil((md.length * FRAME_MS) / Math.max(FRAME_MS, ms)));
    this.hear([{ t: 'step', n }, { t: 'block', i: 0, kind: 'text' }], at);
    const text = this.text = { n, id, md, to: 0, patches, lines, since, timer: null as Cancel | null };
    const more = (to: number) => {
      this.piece(Math.min(md.length, to));
      text.timer = this.ctx.clock.after(FRAME_MS, () => { if (text.to < md.length) more(text.to + size); else this.flush(); });
    };
    // A chat that opens meanwhile has what the terminal has.
    more(size * (1 + Math.floor(late / FRAME_MS)));
  }
  private piece(to: number): void {
    const s = this.text!.md.slice(this.text!.to, to);
    this.text!.to = to;
    if (s) this.hear([{ t: 'text', i: 0, s }]);
  }
  /** What was being written is a row: all of it, or as far as the terminal had come when it was `cut`. */
  private flush(cut?: number): void {
    const { text } = this;
    if (!text) return;
    text.timer?.();
    this.piece(cut === undefined ? text.md.length : Math.max(text.to, Math.round(text.md.length * printed(text.lines, cut - text.since))));
    this.text = null;
    if (text.to === 0) return;
    this.hear([{ t: 'row', n: text.n, i: 0, id: text.id }]);
    this.grown(text.patches.map((p) => ({ ...p, items: p.items.map((i) => (i.k === 'text' && i.id === text.id ? { ...i, md: text.md.slice(0, text.to) } : i)) })));
  }

  /** The menu has its answer, from here or from the terminal. `choice`: -1 for none of its options. */
  private answered(choice: number): void {
    const [ask] = this.asks, { mine } = this, call = this.turns.at(-1)?.items.findLast((i) => 'status' in i && i.status === 'running');
    if (!ask) return;
    if (call && ask.k === 'permission') {
      const offer = ask.offers[choice - 1], yes = choice === 0 ? 'once' : !offer ? null : offer.kept === null ? 'session' : 'always';
      this.given.set(call.id, { by: 'you', yes, words: mine?.a === 'no' && mine.words.trim() ? mine.words.trim() : null });
    } else if (call && ask.k === 'question' && mine?.a === 'decide') this.given.set(call.id, ask.questions.map(() => [DECIDE]));
    const from = mine ? 'chat' : 'terminal';
    this.mine = null;
    this.over.set(ask.n, from);
    this.asks = [];
    this.tell({ e: 'asks', asks: [], was: { n: ask.n, in: from } });
    this.hear([{ t: 'state', status: 'busy', waiting: null }]);
  }

  /** Esc in the terminal: what was under way is stopped, and what waits is the visitor's. */
  private stopped({ at, ran }: Told): void {
    const last = this.turns.at(-1);
    if (last && !last.end) {
      const { items, ...turn } = last, cut = items.flatMap((i) => ('status' in i && i.status === 'running' ? [{ ...i, status: 'stopped' as const }] : []));
      this.grown([{ turn: { ...turn, end: { at, ms: ran - this.since, how: 'stopped' } }, items: cut }]);
    }
    this.hear([{ t: 'end' }, { t: 'state', status: 'idle', waiting: null }], at);
    if (!this.sends) this.waits(this.pending.map((p) => ({ ...p, is: 'stopped' })));
  }

  /** One of Claude Code's own, or of the shell's: a line says where it runs. */
  private command(text: string, at: number): void {
    const [, name = text, args = ''] = /^(\S+)\s*([\s\S]*)$/.exec(text) ?? [], out = { text: `${text.startsWith('!') ? 'This' : name} runs in Claude Code on your Mac`, lines: 1, cut: false };
    const note: ChatNote = text.startsWith('!') ? { t: 'shell', command: text.slice(1).trim(), out } : { t: 'command', name, args, out, failed: false }, id = `c${this.number()}`;
    this.grown([{ begins: true, turn: { id, at, prompt: null, end: { at, ms: null, how: 'done' } }, items: [{ k: 'note', id: `${id}-0`, at, note }] }]);
  }

  /** What a message waits for now; null: it can go in. */
  get blocked(): 'waking' | 'answer' | 'working' | null {
    if (!this.ctx.state.terminals.find((t) => t.id === this.id)?.session) return 'waking';
    return this.asks.length > 0 ? 'answer' : this.live.status !== 'idle' ? 'working' : null;
  }

  /** What is in line: each says what it waits for, and once it is nothing the first goes in. */
  line(): void {
    const { blocked } = this;
    this.waits(this.pending.map((p) => (p.is === 'stopped' ? p : { ...p, is: blocked ?? 'going' })));
    this.goes?.();
    this.goes = null;
    const next = this.pending.find((p) => p.is !== 'stopped');
    if (!next || (blocked && blocked !== 'waking')) return;
    this.goes = this.ctx.clock.after(blocked ? WAKE_MS : GO_MS, () => {
      this.goes = null;
      if (!this.blocked) { this.waits(this.pending.filter((p) => p !== next)); this.type({ ...next, text: next.text ?? '' }); }
      this.line();
    });
  }
  take(key: string): void {
    this.waits(this.pending.filter((p) => p.key !== key));
    this.line();
  }
  /** What a Stop left for the visitor is in line again. */
  again(key?: string): void {
    this.waits(this.pending.map((p) => (key === undefined || p.key === key ? { ...p, is: 'working' } : p)));
    this.line();
  }
  queue({ text, pasted: spans, as, images }: Written): Pending['is'] {
    const is = this.blocked ?? 'working';
    this.waits([...this.pending, { key: `m${this.number()}`, text, ...(spans ? { pasted: spans } : {}), as, images, is }]);
    this.line();
    return is;
  }

  /** In the terminal's prompt, and sent; what the visitor had there is there again. */
  type({ text, as, pasted: spans = [] }: Pick<Written, 'text' | 'as' | 'pasted'>): void {
    const had = this.terminals.typed(this.id);
    if (had) this.terminals.input(this.id, CLEAR_LINE);
    // Claude's prompt leaves out the spaces around it.
    const whole = bare(text), at = (n: number) => bare(text.slice(0, n)).length;
    this.typing = moved(spans.map((s) => ({ from: at(s.from), to: at(s.to) })), whole.trimStart().length - whole.length, whole.trim().length);
    this.terminals.input(this.id, `${pasted(as === 'shell' ? `!${text}` : text)}\r`);
    this.typing = [];
    if (had) this.terminals.input(this.id, pasted(had));
  }
}

/** The chats of a demo; `terminals`: where what is said in them is typed. */
export function createPlayer(talk: ChatWorld, ctx: DemoContext, terminals: ChatTerminals): ChatPlayer {
  const rooms = new Map<string, Room>();
  let count = 0;
  const number = () => ++count;
  /** Null once its terminal is closed, or where no Claude ever was. */
  const room = (id: string): Room | null => {
    const is = rooms.get(id);
    if (ctx.state.told.has(id)) {
      if (is) return is;
      const made = new Room(id, ctx, talk, terminals, number);
      rooms.set(id, made);
      return made;
    }
    is?.dispose();
    rooms.delete(id);
    return null;
  };
  ctx.state.hears = (id, e) => rooms.get(id)?.told(e);
  ctx.events.on.exit((id) => { rooms.get(id)?.dispose(); rooms.delete(id); });
  const none = async () => null;
  /** An answer being typed in the terminal gives way: the menu is there again. */
  const toMenu = (id: string) => { if (terminals.typed(id) === null) terminals.input(id, ESC); };

  return {
    async open(id) {
      const r = room(id);
      if (!r) return null;
      r.open = true;
      return r.view();
    },
    close(id) { const r = rooms.get(id); if (r) r.open = false; },
    // A conversation here is never longer than a page.
    older: none, newer: none, around: none, image: none, past: none, mentioned: none, mentionedClose: () => {},
    whole: async (id, key, item) => { const r = room(id); return r?.is(key) ? r.turns.flatMap((t) => t.items).find((i) => i.id === item) ?? null : null; },
    marks: async (id, key) => { const r = room(id); return r?.is(key) ? { marks: marksOf(r.turns.map(markedOf)), changed: [], next: null } : null; },
    find: async () => ({ rows: [], done: true }),
    async send(id, m) {
      const r = room(id);
      if (!r) return null;
      if (r.blocked || r.pending.some((p) => p.is !== 'stopped')) return { ok: true, waits: r.queue(m) as 'working' };
      r.type(m);
      return { ok: true, waits: null };
    },
    sendWaiting(id, key) {
      room(id)?.again(key);
    },
    async stop(id, how) {
      const r = room(id);
      if (!r) return null;
      if (r.status === 'idle') return { ok: false, why: 'idle' };
      const asked = r.asks.length > 0;
      toMenu(id);
      if (asked) r.mine = { a: 'no', words: '' };
      r.sends = how === 'send';
      terminals.input(id, ESC);
      r.sends = false;
      // While agents work behind Claude it goes on, whatever is pressed.
      return asked || r.blocked !== 'working' ? { ok: true } : { ok: false, why: 'busy' };
    },
    async takeBack(id, key) {
      const r = room(id);
      if (!r) return null;
      const p = r.pending.find((x) => x.key === key);
      if (!p) return { ok: false, why: 'went' };
      r.take(key);
      return { ok: true, message: { text: p.text ?? '', ...(p.pasted ? { pasted: p.pasted } : {}), as: p.as, images: p.images } };
    },
    async mode(id) { notInDemo('Permission modes'); return room(id) && { ok: false, why: 'not-offered' }; },
    closeMenu: none, leave: none, unwait: none,
    async answer(id, n, a) {
      const r = room(id), ask = r?.asks.find((x) => x.n === n);
      if (!r) return null;
      if (!ask) { const at = r.over.get(n); return { ok: false, why: 'gone', ...(at ? { in: at } : {}) }; }
      const keys = keysOf(ask, a);
      toMenu(id);
      r.mine = a;
      terminals.input(id, keys);
      r.mine = null;
      return r.asks.includes(ask) ? { ok: false, why: 'busy' } : { ok: true };
    },
    commands: async (id) => room(id) && { all: COMMANDS, whole: false },
    async draft(id, take) {
      const text = room(id) && terminals.typed(id);
      if (!text) return null;
      if (take) terminals.input(id, CLEAR_LINE);
      return text.startsWith('!') ? { text: text.slice(1), shell: true } : { text, shell: false };
    },
    async keepPicture() { notInDemo('Pictures'); return null; }
  };
}

/** An answer as it is typed in the terminal's menu: Yes, Yes for good, Esc for No; a question's options, and after them one's own words. */
function keysOf(ask: Ask, a: Answer): string {
  if (ask.k !== 'question') return a.a === 'once' ? '1' : a.a === 'always' ? '2' : ESC;
  const options = ask.questions[0]!.options.map((o) => o.label), words = a.a === 'answers' ? a.answers[0]?.join(', ') ?? '' : '', at = options.indexOf(words);
  // Left to Claude, it is the last: what the column starts with by itself.
  if (a.a === 'decide') return String(options.length);
  return at >= 0 ? String(at + 1) : words.trim() === '' ? ESC : `${options.length + 1}${pasted(words)}\r`;
}
