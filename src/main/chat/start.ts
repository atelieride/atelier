// The chat's parts in the main process, put together. Off, its setting's default, there is nothing of them: no file is read
// or written, nothing listens, and nothing is asked of a terminal, of Claude Code or of the computer. Only what is there
// from when it was on is looked through, once, as Atelier starts.
import { existsSync } from 'node:fs';
import type { Commands } from '@shared/chat/commands';
import { changesOf } from '@shared/chat/did';
import type { Closed, Draft } from '@shared/chat/pending';
import type { ChatEvent } from '@shared/chat/types';
import { currentPlatform } from '@shared/platform';
import type { TerminalInfo } from '@shared/protocol';
import type { ConfigRoots } from '../claude-config';
import { join } from '../cpath';
import type { SessionControl } from '../session-control/control';
import type { TerminalHub } from '../terminal-hub';
import { nothingBelow, type BelowReads } from './below';
import { BridgeBook, waitingBook } from './book';
import { BridgeServer } from './bridge';
import type { ManagedPlugins } from './claude-install';
import { closeMenu } from './close';
import { foldersOf, known, told } from './commands';
import { draft } from './draft';
import { Hand } from './hand';
import { ChatHub, type ChatWorker } from './hub';
import { BridgeLoading } from './loading';
import { Orders } from './orders';
import { PendingMessages } from './pending';
import { Pictures } from './pictures';
import { BridgePlugin } from './plugin';
import { Saying } from './saying';
import { chatSock, signOf } from './sock';
import { unseen } from './unseen';

export type ChatTerminals = Pick<TerminalHub, 'bridge' | 'words' | 'allTerminals' | 'onTerminals' | 'onShown' | 'screenView' | 'permissionScreen' | 'runInShell' | 'sessionsOf' | 'wordsChanged' | 'answerKey' | 'lastWindowInput' | 'scheduledPrompts' | 'wakeSession'>;

export interface StartDeps {
  /** Atelier's folder; the person's, as pages write it. */
  home: string;
  userHome: string | null;
  /** The chat's setting. */
  on(): boolean;
  hub: ChatTerminals;
  /** Where the transcript of a terminal's session is now. */
  transcriptOf(t: TerminalInfo): string | null;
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
  /** The typing of the phones and the voice: the chat's takes turns with it, and is done by it where no bridge is. */
  control(): SessionControl;
}

/** What a person does from the chat in a terminal. */
export interface ChatDoes extends Pick<PendingMessages, 'say' | 'send' | 'stop' | 'takeBack' | 'mode' | 'leave'> {
  commands(id: string): Promise<Commands | null>;
  draft(id: string, take: boolean): Promise<Draft | null>;
  closeMenu(id: string): Promise<Closed>;
  keep(picture: Uint8Array): ReturnType<Pictures['keep']>;
}

export interface ChatMain {
  chats: ChatHub;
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
    started: (id, s) => book.set(id, s)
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
    hand, orders, unseen: unseen(d.control), terminal, commands, live: (id) => chats.live(id), schedules: () => hub.scheduledPrompts(), wake: (id) => hub.wakeSession(id),
    changed: (id) => chats.waits(id), kept: (id) => waiting.get(id) ?? [], keep: (id, all) => waiting.set(id, all.length > 0 ? all : null)
  });
  // The conversations its views show, read in a thread of their own while they do.
  const chats: ChatHub = new ChatHub({
    on: d.on, terminal, transcriptOf: d.transcriptOf, home: d.userHome, spawn: d.spawn, emit: d.emit, log, pending,
    without: (id) => { const s = book.get(id); return s ? s.why ?? 'away' : 'restart'; },
    screen: (id) => hub.permissionScreen(id),
    changed: (t) => changesOf(hub.sessionsOf(t.projectRoot).attributions, t.session?.sessionId),
    heard: (id) => { saying.told(id); pending.heard(id); }
  });
  // What each session is at reads the same in the chat, in its bar and in the sidebar.
  const saying: Saying = hub.words = new Saying({ on: d.on, live: (id) => chats.live(id), changed: () => hub.wordsChanged() });
  // Where those sessions' bridges call. What they tell goes to the windows; a request is asked in the terminal.
  const bridges: BridgeServer = new BridgeServer({
    sock, sign: signOf(d.home, sock), log,
    sessionOf: (id) => (terminal(id) ? session(id) : undefined),
    secretOf: (id) => book.get(id)?.secret,
    keep: (id, secret) => book.set(id, { dir: null, why: null, ...book.get(id), secret }),
    // Whoever is told that it is there finds it taking orders; whoever gets an answer finds all that was told before it.
    // What waits there knows that it is cut before anything is made of what it doesn't tell any more.
    bridge: (id, hello) => { orders.bridge(id, hello); pending.bridge(id, hello); chats.bridge(id, hello); },
    said: (id, messages) => { chats.said(id, messages); orders.said(id, messages); },
    ask: (line) => { line.destroy(); }
  });

  /** `listed`: atelierd told which terminals there are. `swept`: what nobody needs of an earlier Atelier's is gone. */
  let on = false, listed = false, swept = false;
  const tidy = (all: readonly TerminalInfo[]) => {
    const ids = new Set(all.map((t) => t.id));
    book.keep(ids);
    waiting.keep(ids);
    if (swept) return;
    swept = true;
    const inUse = book.dirs();
    if (inUse) plugin.sweep(inUse).catch(() => {});
    for (const left of [book, waiting, pictures]) void left.sweep();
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
    pending.terminals(all);
    chats.terminals(all);
  });
  const changed = () => {
    if (d.on() === on) return;
    on = !on;
    bridges.listen(on).catch(() => {});
    if (!on) { pending.clear(); chats.dispose(); loading.off(); void pictures.sweep(); } else if (listed) lists();
    hub.wordsChanged();
  };
  changed();
  return {
    chats, changed,
    does: {
      say: (id, m) => pending.say(id, m), send: (id, key) => pending.send(id, key), stop: (id, how) => pending.stop(id, how), takeBack: (id, key) => pending.takeBack(id, key),
      mode: (id, to) => pending.mode(id, to), commands: async (id) => (await commands(id)) ?? inFiles(id),
      draft: (id, take) => draft(hand, id, take), closeMenu: (id) => closeMenu(hand, id), leave: (id) => pending.leave(id), keep: (picture) => pictures.keep(picture)
    },
    quit: () => { pending.clear(true); chats.dispose(); book.last(); waiting.last(); void bridges.listen(false); }
  };
}
