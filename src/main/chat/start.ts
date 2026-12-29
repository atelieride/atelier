// The chat's parts in the main process, put together. Off, its setting's default, there is nothing of them: no file is read
// or written, nothing listens, and nothing is asked of a terminal, of Claude Code or of the computer.
import { changesOf } from '@shared/chat/did';
import type { ChatEvent } from '@shared/chat/types';
import { currentPlatform } from '@shared/platform';
import type { TerminalInfo } from '@shared/protocol';
import type { TerminalHub } from '../terminal-hub';
import { nothingBelow, type BelowReads } from './below';
import { BridgeBook } from './book';
import { BridgeServer } from './bridge';
import type { ManagedPlugins } from './claude-install';
import { ChatHub, type ChatWorker } from './hub';
import { BridgeLoading } from './loading';
import { BridgePlugin } from './plugin';
import { Saying } from './saying';
import { chatSock, signOf } from './sock';

export type ChatTerminals = Pick<TerminalHub, 'bridge' | 'words' | 'allTerminals' | 'onTerminals' | 'onShown' | 'screenView' | 'permissionScreen' | 'runInShell' | 'sessionsOf' | 'wordsChanged'>;

export interface StartDeps {
  /** Atelier's folder; the person's, as pages write it. */
  home: string;
  userHome: string | null;
  /** The chat's setting. */
  on(): boolean;
  hub: ChatTerminals;
  /** Where the transcript of a terminal's session is now. */
  transcriptOf(t: TerminalInfo): string | null;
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
}

export interface ChatMain {
  chats: ChatHub;
  /** Some setting is another. */
  changed(): void;
  /** Atelier quits. */
  quit(): void;
}

export function startChat(d: StartDeps): ChatMain {
  const { hub, log } = d, sock = chatSock(d.home), windows = currentPlatform() === 'win32';
  const terminal = (id: string) => hub.allTerminals().find((t) => t.id === id);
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
  // The conversations its views show, read in a thread of their own while they do.
  const chats = new ChatHub({
    on: d.on, terminal, transcriptOf: d.transcriptOf, home: d.userHome, spawn: d.spawn, emit: d.emit, log,
    without: (id) => { const s = book.get(id); return s ? s.why ?? 'away' : 'restart'; },
    screen: (id) => hub.permissionScreen(id),
    changed: (t) => changesOf(hub.sessionsOf(t.projectRoot).attributions, t.session?.sessionId),
    heard: (id) => saying.told(id)
  });
  // What each session is at reads the same in the chat, in its bar and in the sidebar.
  const saying = hub.words = new Saying({ on: d.on, live: (id) => chats.live(id), changed: () => hub.wordsChanged() });
  // Where those sessions' bridges call. What they tell goes to the windows; a request is asked in the terminal.
  const bridges = new BridgeServer({
    sock, sign: signOf(d.home, sock), log,
    sessionOf: (id) => { const t = terminal(id); return t && (t.session && !t.asleep ? t.session.sessionId : null); },
    secretOf: (id) => book.get(id)?.secret,
    keep: (id, secret) => book.set(id, { dir: null, why: null, ...book.get(id), secret }),
    bridge: (id, hello) => chats.bridge(id, hello),
    said: (id, messages) => chats.said(id, messages),
    ask: (line) => { line.destroy(); }
  });

  /** `listed`: atelierd told which terminals there are. `swept`: what no session needs of an earlier Atelier's is gone. */
  let on = false, listed = false, swept = false;
  const lists = () => {
    const all = hub.allTerminals();
    loading.terminals(all);
    book.keep(new Set(all.map((t) => t.id)));
    bridges.sessions();
    const inUse = swept ? null : book.dirs();
    swept = true;
    if (inUse) plugin.sweep(inUse).catch(() => {});
  };
  hub.onTerminals(() => { listed = true; if (on) lists(); });
  hub.onShown(() => { if (on) chats.terminals(hub.allTerminals()); });
  const changed = () => {
    if (d.on() === on) return;
    on = !on;
    bridges.listen(on).catch(() => {});
    if (!on) { chats.dispose(); loading.off(); } else if (listed) lists();
    hub.wordsChanged();
  };
  changed();
  return { chats, changed, quit: () => { chats.dispose(); book.last(); void bridges.listen(false); } };
}
