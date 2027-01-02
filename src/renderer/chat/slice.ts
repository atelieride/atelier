// The chat in the store: whether it can be used, and which terminals show it. A few bytes in the first bundle, as voice
// mode's: all of the view loads on demand (mount.tsx), and each conversation is kept outside the store, by the view that
// shows it.
import type { CSSProperties } from 'react';
import type { ClaudeConversation } from '@shared/history';
import type { Resumable, TerminalInfo } from '@shared/protocol';
import type { SaidHit } from '@shared/said';
import type { Settings } from '@shared/settings';
import type { AppState } from '../store';
import { KEY, loadFaces, relinkFace, saveFaces, withFace, type Face } from './faces';

/** A conversation to read, as the row that lists it knows it: by its account, or by that one's folder; and, for one found by its words, what was found. */
export type PastAsk = Pick<ClaudeConversation, 'sessionId' | 'title' | 'account'> & Pick<Resumable, 'configDir'> & Partial<Pick<SaidHit, 'who' | 'snippet' | 'ranges'>>;

export interface ChatSlice {
  /** The terminals whose chat is in front. */
  chatFaces: string[];
  /** Those that are up over it, for something that lives there: seen again, with the chat dimmed under them (peek.ts). */
  chatPeeks: string[];
  setFace(id: string, face: Face): void;
  /** A session resumed in a new terminal shows there what it showed in the old one, and has there what was being written to it. */
  moveFace(from: string, to: string): void;
  /**
   * atelierd's list as this window shows it. A session made to open with its chat has it in front from here on. A terminal
   * whose chat is in front keeps the session it had until it has another, as a moment later at a /clear, or main says that
   * this one is over (TerminalInfo.over).
   */
  holdChats(list: TerminalInfo[]): TerminalInfo[];
  /** In a window of its own, what its chat mentions is open over it. */
  mentionedPop: boolean;
  /** The past conversation read in a sheet over the window, with no Claude. */
  past: PastAsk | null;
  readPast(past: PastAsk | null): void;
}

export function createChatSlice(set: (p: Partial<AppState>) => void, get: () => AppState): ChatSlice {
  // Each change starts from what is saved: another window may have made one this window hasn't heard of yet. Once storage
  // has refused a change, it starts from what this window holds.
  let refused = false;
  const change = (to: (ids: string[]) => string[]): void => {
    const from = refused ? get().chatFaces : loadFaces();
    const chatFaces = to(from);
    if (chatFaces !== from) refused = !saveFaces(chatFaces);
    if (chatFaces.join() !== get().chatFaces.join()) set({ chatFaces });
  };
  const setFace = (id: string, face: Face): void => change((ids) => withFace(ids, id, face));
  /** Those that opened with their chat here: which face they show is the person's from then on. */
  const opened = new Set<string>();
  return {
    chatFaces: loadFaces(),
    chatPeeks: [],
    setFace,
    moveFace: (from, to) => {
      change((ids) => relinkFace(ids, from, to));
      if (chatOn(get())) void import('./draft').then((m) => m.drafts.move(from, to));
    },
    holdChats: (list) => {
      for (const { id, opens } of list) if (opens && !opened.has(id)) { opened.add(id); setFace(id, opens); }
      const s = get();
      return list.map((t) => (!t.session && t.over === undefined && chatFront(s, t.id) ? { ...t, session: s.terminals.find((x) => x.id === t.id)!.session } : t));
    },
    mentionedPop: false,
    past: null,
    readPast: (past) => set({ past, ...(past ? { sessionPanel: null, paletteOpen: false, menu: null, bgPopover: null } : {}) })
  };
}

/** The faces read again when another window has changed them; null: that storage key isn't theirs. */
export function chatStorage(key: string): Pick<ChatSlice, 'chatFaces'> | null {
  return key === KEY ? { chatFaces: loadFaces() } : null;
}

/** The chat can be used in this window: its setting is on, and this page offers it. */
export function chatOn(s: { settings: Pick<Settings, 'chatView'> }): boolean {
  return s.settings.chatView && window.atelier.chat.offered;
}

/** What the chat mentions has a view of its own among the side views: with the chat, unless it was hidden. */
export const mentionedOn = (s: { settings: Pick<Settings, 'chatView' | 'chatMentioned'> }): boolean => s.settings.chatMentioned && chatOn(s);

/** What a terminal's chat has at its bottom, for what floats over that session to be found by. */
export const dockOf = (id: string): string => `--chat-${id}`;

/** What floats at the bottom of a session stands over its chat's field, however tall that is; at the bottom where no chat is. */
export function overDock(id: string | null): CSSProperties | undefined {
  return id ? { ['--dock' as string]: `anchor(${dockOf(id)} top, 0px)` } : undefined;
}

type Shown = Pick<AppState, 'settings' | 'chatFaces' | 'terminals'>;
/** It has a conversation to show: its session's, or that of the one that is over there. */
export const has = (t: Pick<TerminalInfo, 'session' | 'over'>): boolean => !!(t.session || t.over);

/**
 * The terminals hidden behind their chat, in one string, for the view that places them all: it draws again only when one of
 * them changes face.
 */
export function chatFronts(s: Shown & Pick<AppState, 'chatPeeks'>): string {
  return chatOn(s) ? s.terminals.filter((t) => has(t) && s.chatFaces.includes(t.id) && !s.chatPeeks.includes(t.id)).map((t) => t.id).join(' ') : '';
}

/** This terminal shows its chat, also under itself. One without a conversation shows the terminal, and keeps its choice for the next one. */
export function chatFront(s: Shown, id: string | null | undefined): boolean {
  return !!id && chatOn(s) && s.chatFaces.includes(id) && s.terminals.some((t) => t.id === id && has(t));
}
