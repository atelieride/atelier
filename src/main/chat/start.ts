// The chat's parts in the main process, put together. Off, its setting's default, there is nothing of them: no file is read
// or written, nothing listens, and nothing is asked of a terminal, of Claude Code or of the computer. Only what is there
// from when it was on is looked through, once, as Atelier starts.
import { existsSync } from 'node:fs';
import type { Answer, Replied } from '@shared/chat/asks';
import type { Commands } from '@shared/chat/commands';
import { changesOf } from '@shared/chat/did';
import type { Closed, Draft } from '@shared/chat/pending';
import type { ChatEvent } from '@shared/chat/types';
import { currentPlatform } from '@shared/platform';
import type { TerminalInfo } from '@shared/protocol';
import type { ConfigRoots } from '../claude-config';
import { join } from '../cpath';
import { promptState } from '../remote/dialog';
import type { SessionControl } from '../session-control/control';
import type { TerminalHub } from '../terminal-hub';
import { Asks } from './asks';
import { AnsweredBook } from './answered';
import { goesOn, nothingBelow, startedWith, type BelowReads } from './below';
import { BridgeBook, lastBook, waitingBook } from './book';
import { BridgeServer } from './bridge';
import type { ManagedPlugins } from './claude-install';
import { closeMenu } from './close';
import { foldersOf, known, told } from './commands';
import { draft } from './draft';
import { Hand } from './hand';
import { ChatHub, type ChatWorker } from './hub';
import { LastSessions, type ChatTerminal } from './last';
import { BridgeLoading } from './loading';
import { Orders } from './orders';
import { PastConversations } from './past';
import { PendingMessages } from './pending';
import { Pictures } from './pictures';
import { BridgePlugin } from './plugin';
import { Rests } from './rests';
import { Saying } from './saying';
import { bottomOf } from './screen-asks';
import { chatSock, signOf } from './sock';
import { unseen } from './unseen';

export type ChatTerminals = Pick<TerminalHub, 'bridge' | 'words' | 'last' | 'allTerminals' | 'onTerminals' | 'onShown' | 'screenView' | 'permissionScreen' | 'runInShell' | 'sessionsOf' | 'wordsChanged' | 'answerKey' | 'lastWindowInput' | 'scheduledPrompts' | 'conversationOf' | 'wakeSession'>;

export interface StartDeps {
  /** Atelier's folder; the person's, as pages write it. */
  home: string;
  userHome: string | null;
  /** The chat's setting; and new sessions open with their chat in front. */
  on(): boolean;
  first(): boolean;
  /** The setting of the list of what a conversation names. */
  lists(): boolean;
  hub: ChatTerminals;
  /** Where the transcript of a terminal's session is now. */
  transcriptOf(t: ChatTerminal): string | null;
  /** Where Claude Code keeps what is of the account that a terminal's session has. */
  configOf(t: TerminalInfo): ConfigRoots;
  /** Of the Claude Code installed; null when it can't be told. */
  version(): Promise<string | null>;
  /** What the settings an account's organization gives it say of plugins. */
  managed(configDir: string): Promise<ManagedPlugins>;
  /** The program its sessions speak through; null: macOS has one. */
  program: string | null;
  procs: BelowReads;
  /** A new thread for reading transcripts. */
  spawn: () => ChatWorker;
  emit(wcId: number, e: ChatEvent): void;
  log(message: string): void;
  /** The chat was turned off with so many messages that had not gone to Claude: they are kept, for when it is on again. */
  left(count: number): void;
  /** The typing of the phones and the voice: the chat's takes turns with it, and is done by it where no bridge is. */
  control(): SessionControl;
}

/** What a person does from the chat in a terminal. */
export interface ChatDoes extends Pick<PendingMessages, 'say' | 'send' | 'stop' | 'takeBack' | 'mode' | 'unwait' | 'leave'> {
  /** What Claude asked, by its number, is answered. */
  answer(id: string, n: number, a: Answer): Promise<Replied>;
  commands(id: string): Promise<Commands | null>;
  draft(id: string, take: boolean): Promise<Draft | null>;
  closeMenu(id: string): Promise<Closed>;
  keep(picture: Uint8Array): ReturnType<Pictures['keep']>;
}

export interface ChatMain {
  chats: ChatHub;
  /** Those that windows read with no terminal. */
  past: PastConversations;
  does: ChatDoes;
  /** Some setting is another. */
  changed(): void;
  /** Atelier quits. */
  quit(): void;
}

export function startChat(d: StartDeps): ChatMain {
  const { hub, log } = d, sock = chatSock(d.home), windows = currentPlatform() === 'win32';
  const terminal = (id: string) => hub.allTerminals().find((t) => t.id === id);
  const session = (id: string) => { const t = terminal(id); return t?.session && !t.asleep ? t.session.sessionId : null; };
  // The sessions started here have its bridge: a plugin of Claude Code's.
  const book = new BridgeBook(d.home), plugin = new BridgePlugin(d.home, sock, d.program);
  const loading = hub.bridge = new BridgeLoading({
    on: d.on, version: d.version, managed: d.managed, terminal, log,
    dir: (kind) => plugin.dir(kind),
    alone: (id, dir) => nothingBelow(terminal(id)?.pid, dir, d.procs),
    guessed: windows,
    screen: async (id) => { const view = await hub.screenView(id); return { text: view.lines.join('\n'), atPrompt: windows ? null : view.bracketedPaste, before: view.before ?? '' }; },
    run: (id, command, paste) => hub.runInShell(id, command, paste),
    known: (id) => book.get(id),
    // Where that is told by its shell in front, the last sessions look at it themselves.
    started: (id, s) => { book.set(id, s); if (!s && windows) last.ended(id); },
    nothing: (id) => last.comesNot(id)
  });
  // The conversations of terminals whose Claude is over: read, and told to the windows, as if it were there.
  const ended = lastBook(d.home);
  const last: LastSessions = hub.last = new LastSessions({
    on: d.on, first: d.first, guessed: windows, book: ended, terminal, alone: (id) => nothingBelow(terminal(id)?.pid, undefined, d.procs), left: (id) => nothingBelow(terminal(id)?.pid, 'claude', d.procs),
    open: async (id) => goesOn((await hub.screenView(id)).lines),
    ready: async (id) => promptState(await hub.screenView(id)) !== 'none',
    changed: () => hub.wordsChanged(), moves: (from, to) => pending.move(from, to), nothing: (id) => pending.heard(id)
  });
  // What is written there, and typed into those sessions: by one hand at a time, the phones' included.
  const orders: Orders = new Orders((id, m) => bridges.say(id, m)), waiting = waitingBook(d.home);
  const pictures = new Pictures(d.home, () => { const all = waiting.all(); return all && new Set(all.flat().flatMap((w) => w.m.images.map((i) => i.path))); });
  const hand = new Hand({
    orders, session, live: (id) => chats.live(id), lock: { hold: (id) => d.control().answers.hold(id), release: (id) => d.control().answers.release(id) },
    key: (id, data) => hub.answerKey(id, data), screen: (id) => hub.screenView(id), schedules: () => hub.scheduledPrompts(), typed: (id) => hub.lastWindowInput(id)
  });
  // What a session can be told to do, as far as files say; and all of it, from its bridge: null where that doesn't answer.
  const inFiles = async (id: string): Promise<Commands | null> => { const t = terminal(id); return t ? known(d.configOf(t), foldersOf(t.session?.cwd ?? t.cwd, t.projectRoot)) : null; };
  const commands = async (id: string): Promise<Commands | null> => {
    if (!orders.takes(id)) return inFiles(id);
    const { commands: all } = await orders.ask(id, { t: 'commands' });
    return all ? told(all) : null;
  };
  const pending: PendingMessages = new PendingMessages({
    hand, orders, unseen: unseen(d.control), terminal, last: (id) => last.of(id), commands, live: (id) => chats.live(id), schedules: () => hub.scheduledPrompts(), wake: (id) => hub.wakeSession(id),
    changed: (id) => chats.waits(id), lastInput: (id) => hub.lastWindowInput(id), kept: (id) => waiting.get(id) ?? [], keep: (id, all) => waiting.set(id, all.length > 0 ? all : null)
  });
  const rests: Rests = new Rests({ terminal, live: (id) => chats.live(id) });
  const past = new PastConversations({ on: d.on, find: (project, id, account) => hub.conversationOf(project, id, account) });
  // What Claude asks there: answered on the line it came by, or with a key where it is drawn; and a record of that.
  const answered = new AnsweredBook(d.home);
  const asks: Asks = new Asks({
    live: (id) => chats.live(id), terminal, session, answers: () => d.control().answers, waitKey: (t) => d.control().asks.keyOf(t), screen: async (id) => bottomOf(await hub.screenView(id)),
    shows: (id) => chats.shows(id), calls: (id) => chats.calls(id), with: (id, run, how) => hand.with(id, run, how), key: (id, data) => hub.answerKey(id, data), lastInput: (id) => hub.lastWindowInput(id),
    keep: (its, one) => answered.add(its, one), changed: (id, was) => chats.asked(id, was)
  });
  // The conversations its views show, read in a thread of their own while they do.
  const chats: ChatHub = new ChatHub({
    on: d.on, lists: d.lists, terminal: (id) => { const t = terminal(id); return t ? last.as(t) : past.of(id); }, opened: (id) => last.shown(id),
    transcriptOf: (t) => { const path = past.of(t.id)?.path ?? last.path(t.id); return path === undefined ? d.transcriptOf(t) : path; }, home: d.userHome, spawn: d.spawn, emit: d.emit, log, pending, asks, answered: (its) => answered.of(its),
    rests: (id) => past.rests(id) ?? rests.since(id),
    without: (id) => { const s = book.get(id); return s ? s.why ?? 'away' : 'restart'; },
    screen: (id) => hub.permissionScreen(id),
    changed: (t) => changesOf(hub.sessionsOf(t.projectRoot).attributions, t.session?.sessionId),
    heard: (id) => { saying.told(id); pending.heard(id); asks.heard(id); }
  });
  // What each session is at reads the same in the chat, in its bar and in the sidebar.
  const saying: Saying = hub.words = new Saying({ on: d.on, live: (id) => chats.live(id), changed: () => hub.wordsChanged() });
  // Where those sessions' bridges call, and the hooks of what Claude asks.
  const bridges: BridgeServer = new BridgeServer({
    sock, sign: signOf(d.home, sock), log,
    sessionOf: (id) => (terminal(id) ? session(id) : undefined),
    // Only what was started with the whole bridge has one: anything else that calls merely knows where.
    secretOf: (id) => { const its = book.get(id); return its && its.dir !== null && its.why === null ? its.secret : null; },
    // The command Atelier gave, run again from the shell's history, or before it was known here: its processes say it.
    find: async (id) => {
      const was = book.get(id), name = await startedWith(terminal(id)?.pid, join(d.home, 'chat'), d.procs), dir = name && await plugin.full(name);
      if (!dir || !on || book.get(id) !== was) return false;
      book.set(id, { dir, why: null });
      return true;
    },
    keep: (id, secret) => { const its = book.get(id); if (its) book.set(id, { ...its, secret }); },
    // Whoever is told that it is there finds it taking orders; whoever gets an answer finds all that was told before it.
    // What waits there knows that it is cut before anything is made of what it doesn't tell any more.
    bridge: (id, hello) => { orders.bridge(id, hello); pending.bridge(id, hello); chats.bridge(id, hello); },
    said: (id, messages) => { chats.said(id, messages); orders.said(id, messages); },
    ask: (line, id, said) => asks.ask(line, id, said)
  });

  /** `listed`: atelierd told which terminals there are. `swept`: what nobody needs of an earlier Atelier's is gone. */
  let on = false, listed = false, swept = false;
  const tidy = (all: readonly TerminalInfo[]) => {
    const ids = new Set(all.map((t) => t.id));
    book.keep(ids);
    waiting.keep(ids);
    ended.keep(ids);
    if (swept) return;
    swept = true;
    const inUse = book.dirs();
    if (inUse) plugin.sweep(inUse).catch(() => {});
    for (const left of [book, waiting, answered, ended, pictures]) void left.sweep();
  };
  const lists = () => {
    const all = hub.allTerminals();
    loading.terminals(all);
    tidy(all);
    bridges.sessions();
  };
  hub.onTerminals(() => {
    const first = !listed;
    listed = true;
    if (on) lists(); else if (first && existsSync(join(d.home, 'chat'))) tidy(hub.allTerminals());
  });
  hub.onShown(() => {
    if (!on) return;
    const all = hub.allTerminals();
    last.terminals(all);
    pending.terminals(all);
    chats.terminals([...all.map((t) => last.as(t)), ...past.all()]);
    asks.terminals(all);
  });
  const changed = () => {
    if (d.on() === on) return;
    on = !on;
    bridges.listen(on).catch(() => {});
    if (!on) { const count = pending.clear(); if (count > 0) d.left(count); asks.clear(); chats.dispose(); past.clear(); loading.off(); last.off(); void pictures.sweep(); } else if (listed) { lists(); last.terminals(hub.allTerminals()); }
    hub.wordsChanged();
  };
  changed();
  /** Claude stops, and what it asks with it. */
  const stop: ChatDoes['stop'] = (id, how) => { const over = asks.stopping(id); return pending.stop(id, how).finally(over); };
  return {
    chats, past, changed,
    does: {
      say: (id, m) => pending.say(id, m), send: (id, key) => pending.send(id, key), stop, takeBack: (id, key) => pending.takeBack(id, key),
      mode: (id, to) => pending.mode(id, to), answer: (id, n, a) => asks.answer(id, n, a), unwait: (id) => pending.unwait(id), commands: async (id) => (await commands(id)) ?? inFiles(id),
      draft: (id, take) => draft(hand, id, take), closeMenu: (id) => closeMenu(hand, id), leave: (id) => pending.leave(id), keep: (picture) => pictures.keep(picture)
    },
    quit: () => { pending.clear(true); asks.clear(true); chats.dispose(); book.last(); waiting.last(); answered.last(); ended.last(); void bridges.listen(false); }
  };
}
