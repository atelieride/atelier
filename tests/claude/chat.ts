// The chat's side in the main process over a real Claude Code, put together as the app does: what is done from a window goes
// in through it, and what comes of it is read from the transcript.
import type { Answer, AnsweredIn, Ask } from '@shared/chat/asks';
import type { Pending, Written } from '@shared/chat/pending';
import type { ChatView } from '@shared/chat/types';
import type { TerminalInfo } from '@shared/protocol';
import { startChat, type ChatMain, type ChatTerminals } from '../../src/main/chat/start';
import { claudeConfigRoots } from '../../src/main/claude-config';
import { claudeWorking, readDialog, type DialogWait } from '../../src/main/remote/dialog';
import { WaitBook } from '../../src/main/remote/rows';
import { AnswerBook } from '../../src/main/session-control/answers';
import { SessionControl } from '../../src/main/session-control/control';
import { InThread } from '../support/chat-thread';
import { KIND, started, VERSION, type Options } from './claude';
import { LINE } from './home';

export const words = (text: string): Written => ({ text, as: 'words', images: [] });

const WAITS: Record<string, DialogWait> = { AskUserQuestion: 'question', ExitPlanMode: 'plan' };

/** `bridge`: whether it has one. `first`: what is done in the chat of a new session as soon as its command runs, before it draws anything. */
export async function chat(o: Options & { bridge?: boolean; first?: (m: ChatMain) => void }) {
  const plugin = o.bridge !== false && KIND !== null, has = plugin && KIND === 'full', lists: (() => void)[] = [], pending: string[][] = [], gone: { n: number; in: AnsweredIn }[] = [], answers = new AnswerBook();
  let main!: ChatMain, working = false, waits: DialogWait | null = null, asks: Ask[] = [], typedAt = 0, flags!: () => Promise<string[]>;
  const c = await started(o, async (p) => {
    /** As atelierd last listed it, and where its transcript is. What is shown is told of first, as in the app. */
    let listed: TerminalInfo[] = [], path: string | null = null;
    const terminal = (): TerminalInfo => {
      const id = p.over() || p.ended() ? undefined : p.session()?.session_id;
      return { id: 'a1', projectRoot: p.project, cwd: p.project, title: 'claude', name: null, color: '#fff', foreground: p.over() ? 'zsh' : 'claude', createdAt: 1, session: id ? { sessionId: id, state: waits ? 'waiting' : working ? 'running' : 'idle', waitingFor: waits && (waits === 'question' ? waits : 'permission'), updatedAt: 1 } : null } as unknown as TerminalInfo;
    };
    const hub: ChatTerminals = {
      bridge: null, words: null, last: null, allTerminals: () => listed, onTerminals: (cb) => { lists.push(cb); return () => {}; }, onShown: (cb) => { lists.unshift(cb); return () => {}; },
      screenView: () => p.view(), permissionScreen: async () => (await p.view()).lines, runInShell: () => {}, sessionsOf: () => ({ attributions: [], terminals: [] }), wordsChanged: () => {},
      answerKey: (_, key) => p.key(key), lastWindowInput: () => typedAt, scheduledPrompts: () => [], wakeSession: async () => {}, conversationOf: async () => null
    };
    const control = new SessionControl({
      host: { terminal: () => listed[0], listed: () => true, claude: () => true, asks: new WaitBook(), answers, statusChanged: () => {}, log: (m) => { p.log.push(m); } },
      terms: { screenView: () => p.view(), answerKey: (_, key) => p.key(key), lastWindowInput: () => 0, canGuardSubmit: () => false, guardedSubmit: async () => 'unsupported', wakeSession: async () => {} },
      // The app's own.
      timing: { chatMs: 100, keyMs: 300, enterMs: 400, enterCapMs: 2000, imageCapMs: 8000, typingCapMs: 20_000 }, outbox: { retryMs: 400, slowMs: 5000, staleMs: 900_000 }, book: {} as never, allowed: () => true, changed: () => {}
    });
    main = startChat({
      home: p.atelier, userHome: null, on: () => true, first: () => o.first !== undefined, lists: () => true, hub, program: LINE, version: async () => (plugin ? VERSION : null), managed: async () => (plugin ? 'free' : 'refused'),
      configOf: () => claudeConfigRoots({}, p.home),
      procs: { tree: async () => new Map(), args: async () => [] }, transcriptOf: () => path, spawn: () => new InThread(), control: () => control,
      emit: (_, e) => {
        const now = e.e === 'pending' || e.e === 'grown' ? e.pending : e.e === 'view' ? e.view.pending : undefined;
        if (now) pending.push(told(now));
        if (e.e === 'asks') { asks = e.asks; if (e.was) gone.push(e.was); }
      }, log: (m) => { p.log.push(m); }, left: () => {}
    });
    p.after(() => main.quit());
    flags = async () => { const start = await hub.bridge!.start(p.home, 'a1'); start.in('a1', 'claude'); return start.flags.flat(); };
    /** atelierd's list, often; what the session is at is read from the screen, but for what its hooks tell. */
    const look = async () => {
      const at = await p.view(), asked = p.asked(), wait = asked === null ? null : WAITS[asked] ?? 'permission';
      working = claudeWorking(at);
      waits = wait && readDialog(at, wait) ? wait : null;
      listed = [terminal()];
      path = p.session()?.transcript_path ?? null;
      for (const cb of lists) cb();
    };
    const watch = setInterval(() => { void look(); }, 50);
    p.after(() => clearInterval(watch));
    if (o.first) setTimeout(() => { hub.last!.begins(terminal()); o.first!(main); }, 100);
    return flags();
  });
  const { does, chats } = main, live = () => chats.live('a1');
  if (has) await c.until('its bridge', () => live().bridge === 'on');
  if (!o.first) await c.sleep(500);
  const view = async (): Promise<ChatView> => { const v = await c.until('its conversation', () => chats.open(1, 'a1')); return v; };
  return {
    ...c, does, live, view,
    /** Claude Code started again in its terminal, as Atelier starts it; `plain`: as a person does, with no bridge. */
    again: async (args: string[] = [], plain = false) => c.again(plain ? [] : await flags(), args),
    /** Its screen, as Atelier reads it. */
    drawn: c.view,
    /** A message, as a window sends it. */
    say: (m: string | Written) => does.say('a1', typeof m === 'string' ? words(m) : m),
    /** What is asked, as a window is told it, once there is so much; the ones that went, and where they were answered. */
    asks: (n = 1) => c.until(`${n} asked`, () => asks.length === n && [...asks]), now: () => asks, gone,
    /** The answer to one of them. */
    answer: (a: Answer, nth = 0) => does.answer('a1', asks[nth]!.n, a),
    /** Typed in its terminal's own window. */
    types: (data: string) => { typedAt = Date.now(); c.key(data); },
    /** Atelier quits. */
    quit: () => main.quit(),
    /** What waits, by its words and what for; and all that a window was told of it. */
    waiting: async () => told((await view()).pending), told: pending,
    /** The prompts of the conversation, with the commands and the lines for the shell that had an answer. */
    went: async () => (await view()).turns.flatMap((t) => [...(t.prompt ? [t.prompt.text] : []), ...t.items.flatMap((i) => (i.k === 'note' && i.note.t === 'command' ? [i.note.name] : i.k === 'note' && i.note.t === 'shell' ? [`!${i.note.command}`] : []))]),
    /** Claude rests, and nothing more goes in by itself. */
    rests: () => c.until('it rests, and nothing waits', async () => (has ? live().status === 'idle' : !working) && (await view()).pending.every((p) => p.is === 'stopped'), 30_000)
  };
}
const told = (all: readonly Pending[]) => all.map((p) => `${p.is}: ${p.text}${p.not ? ` (${p.not})` : ''}`);
export type Chat = Awaited<ReturnType<typeof chat>>;
