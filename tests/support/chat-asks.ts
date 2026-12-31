// What Claude Code asks, as main hears of it: the hook's lines, what the bridge tells, and the terminal it is drawn in, all of
// them made up. With fake timers, and nothing of Claude Code.
import { EventEmitter } from 'node:events';
import { expect, vi } from 'vitest';
import type { Answer, Answered, Ask } from '@shared/chat/asks';
import { NOT_LIVE, type LiveBlock, type LiveState } from '@shared/chat/live';
import { callRow } from '@shared/chat/tool';
import type { TerminalInfo } from '@shared/protocol';
import { Asks, type AskLine } from '../../src/main/chat/asks';
import type { Call } from '../../src/main/chat/file';
import { Hand } from '../../src/main/chat/hand';
import type { ScreenView } from '../../src/main/remote/prompt';
import { AnswerBook } from '../../src/main/session-control/answers';
import { AskingTerminal, type Wants } from './chat-dialogs';

export const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** What a promise has come to by now. */
export const by = async <T,>(p: Promise<T>, ms = 0): Promise<T | 'waits'> => { await pass(ms); return Promise.race([p, Promise.resolve('waits' as const)]); };

/** The end of a line whose other one a hook's program has. */
export class Line extends EventEmitter {
  /** All that the hook prints; `over`: it printed that and is gone. */
  printed = '';
  over = false;
  end(text: string, done: () => void): void { if (!this.over) { this.printed += text; queueMicrotask(done); } }
  destroy(): void { if (!this.over) { this.over = true; queueMicrotask(() => this.emit('close')); } }
  /** What the hook's program says; the end of all it has to say. */
  says(text: string): this { this.emit('data', text); return this; }
  ends(): this { this.emit('end'); return this; }
}

export const request = (tool_name: string, tool_input: object, more: object = {}) => `${JSON.stringify({ session_id: 's1', cwd: '/Users/me/shop', permission_mode: 'default', hook_event_name: 'PermissionRequest', tool_name, tool_input, ...more })}\n`;
export const run = (command: string, more: object = {}) => request('Bash', { command, description: `Run ${command}` }, more);
export const SEED = { permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm run *' }], behavior: 'allow', destination: 'localSettings' }] };
export const QUESTION = request('AskUserQuestion', { questions: [{ question: 'Which?', header: 'One', options: [{ label: 'A' }, { label: 'B' }], multiSelect: false }] });
export const agents = { agent_id: 'a77', agent_type: 'general-purpose' };

/** `shown`: a window shows the conversation. */
export function setup(shown = true) {
  let live: LiveState = { ...NOT_LIVE, bridge: 'on', status: 'busy', mode: 'default' }, n = 0;
  const book = new AnswerBook(), told: { asks: Ask[]; was?: { n: number; in: string } }[] = [], terminals = new Map<string, TerminalInfo>(), looked: string[] = [], kept: [session: string, one: Answered, is: number][] = [];
  const session = (id: string, sessionId: string | null, more: object = {}) => { terminals.set(id, { id, session: sessionId && { sessionId, state: 'running', activity: null, updatedAt: 1, ...more } } as unknown as TerminalInfo); };
  session('t1', 's1');
  /** Its rows; what is typed there, with the orders of the bridge; when a window last did. `reads`: while its calls are read. `refuses`: why the bridge does nothing it is told to; `slow`: how long it takes over each. */
  const screen = { rows: [] as string[], keys: [] as string[], typed: 0, shown, calls: [] as Call[], reads: () => {}, refuses: null as string | null, slow: 0, type: (_: string) => {}, view: async (): Promise<ScreenView> => ({ lines: screen.rows, undimmed: screen.rows, cols: 110, bracketedPaste: true }) };
  const key = (id: string, data: string) => { screen.keys.push(`${id} ${data}`); screen.type(data); };
  const liveOf = (id: string) => (id === 't1' ? live : NOT_LIVE), sessionOf = (id: string) => terminals.get(id)?.session?.sessionId ?? null;
  const orders = { ask: async (_: string, { t }: { t: string }) => { screen.keys.push(t); if (screen.slow) await new Promise((r) => { setTimeout(r, screen.slow); }); return (screen.refuses !== null ? { n: 0, ok: false, why: screen.refuses } : { n: 0, ok: true, ...(t === 'read' ? { text: terminal.draft } : {}) }) as never; }, free: () => { screen.keys.push('free'); }, listen: () => () => {} };
  const hand = new Hand({ orders, lock: book, live: liveOf, session: sessionOf, key, screen: () => screen.view(), schedules: () => [], typed: () => screen.typed });
  const asks = new Asks({
    live: liveOf, terminal: (id) => terminals.get(id), session: sessionOf,
    answers: () => book, waitKey: (t) => (t.session?.state === 'waiting' ? `wait of ${t.id}` : null),
    screen: async (id) => { looked.push(id); return screen.view(); },
    shows: () => screen.shown, calls: async () => { screen.reads(); return screen.calls; }, with: (id, run, how) => hand.with(id, run, how), key, lastInput: () => screen.typed,
    // With how many there still were to tell of then.
    keep: (session, one) => { kept.push([session, one, told.length]); },
    changed: (id, was) => { if (id !== 't1') throw new Error('another terminal’s'); told.push({ asks: [...asks.of(id)], ...(was ? { was } : {}) }); }
  });
  /** What the bridge tells changes what is known of it. Without one hardly anything is. */
  const bridge = (change: Partial<LiveState>) => { live = { ...(change.bridge && change.bridge !== 'on' ? { ...NOT_LIVE, blocks: live.blocks } : live), ...change }; asks.heard('t1'); };
  const waits = () => bridge({ status: 'waiting', waiting: 'permission prompt' }), works = () => bridge({ status: 'busy', waiting: null });
  /** A call Claude made; it has its result. */
  const calls = (tool: string, input: object): string => {
    const key = `call${++n}`, step = { turn: 'x', n: 1, before: null, at: 0, line: null };
    const block: LiveBlock = { key, i: n, step, kind: 'call', tool, from: 0, to: 0, done: null, row: key, item: callRow({ tool, id: key, input: input as Record<string, unknown>, at: 0 }) };
    bridge({ blocks: [...live.blocks, block] });
    return key;
  };
  const done = (key: string) => bridge({ blocks: live.blocks.map((b) => (b.key === key ? { ...b, done: Date.now() } : b)) });
  /** A request's line, with all it says; its first line went to who gave it. One that is whole has nothing more to say, and ends. */
  const comes = (text: string, id = 't1', ends = text.endsWith('\n')): Line => { const line = new Line(); asks.ask(line as unknown as AskLine, id, text); if (ends) line.ends(); return line; };
  /** The terminal as Claude Code draws it: once all that is asked is answered, Claude goes on. */
  const answered: string[] = [], terminal = new AskingTerminal((one, k, words) => { answered.push(`${one.command}: ${k}${words === null ? '' : ` ${words}`}`); if (terminal.all.length === 0) works(); });
  const drawn = () => { screen.view = async () => terminal.view(); screen.type = (data) => terminal.type(data); };
  /** An agent asks: its hook first, which is let go; then Claude Code says that it waits, and draws it. */
  const agentAsks = async (command: string, more: object = agents, wants: Partial<Wants> = {}): Promise<Line> => {
    drawn();
    const line = comes(run(command, more));
    await pass(5);
    waits();
    await pass(terminal.all.length > 0 ? 15 : 250);
    terminal.asks({ command, words: `Run ${command}`, who: 'general-purpose', ...wants });
    return line;
  };
  /** Claude itself does. */
  const claudeAsks = async (command: string): Promise<Line> => {
    drawn();
    const key = calls('Bash', { command });
    waits();
    await pass(16);
    const line = comes(run(command));
    terminal.asks({ command, words: `Run ${command}` });
    return Object.assign(line, { key });
  };
  return {
    asks, book, told, kept, looked, screen, terminal, answered, agentAsks, claudeAsks, bridge, waits, works, calls, done, comes, terminals, session,
    list: () => asks.terminals([...terminals.values()]),
    open: () => asks.of('t1').map((a) => (a.k === 'permission' && a.what.t === 'run' ? a.what.command : a.k)),
    answer: (a: Answer, nth = 0) => asks.answer('t1', asks.of('t1')[nth]!.n, a),
    decision: (line: Line) => (line.printed ? (JSON.parse(line.printed) as { hookSpecificOutput: { decision: object } }).hookSpecificOutput.decision : null)
  };
}
