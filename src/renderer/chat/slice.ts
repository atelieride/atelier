// The chat in the store: whether it can be used, and which terminals show it. A few bytes in the first bundle, as voice
// mode's: all of the view loads on demand (mount.tsx), and each conversation is kept outside the store, by the view that
// shows it. The live demo, which doesn't offer the chat, has a stand-in for this module and for mount.tsx.
import type { CSSProperties } from 'react';
import { currentPlatform } from '@shared/platform';
import type { TerminalInfo } from '@shared/protocol';
import type { Settings } from '@shared/settings';
import { isShell } from '@shared/shells';
import type { AppState } from '../store';
import { KEY, loadFaces, relinkFace, saveFaces, withFace, type Face } from './faces';

export interface ChatSlice {
  /** The terminals whose chat is in front. */
  chatFaces: string[];
  /** Those that are up over it, for something that lives there: seen again, with the chat dimmed under them (peek.ts). */
  chatPeeks: string[];
  setFace(id: string, face: Face): void;
  /** Something typed into a session must be seen where it lands: one that shows its chat shows its terminal. */
  faceTerminal(id: string): void;
  /** A session resumed in a new terminal shows there what it showed in the old one, and has there what was being written to it. */
  moveFace(from: string, to: string): void;
  /**
   * atelierd's list, where a session whose chat is in front has the one it had while Claude Code is between two of them,
   * as it is for a moment at a /clear.
   */
  holdChats(list: TerminalInfo[]): TerminalInfo[];
}

/** For so long at most. */
const BETWEEN_MS = 2000;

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
  /** Since when each of those has none. */
  let since = new Map<string, number>();
  let over: ReturnType<typeof setTimeout> | undefined;
  return {
    chatFaces: loadFaces(),
    chatPeeks: [],
    setFace,
    faceTerminal: (id) => { if (chatFront(get(), id)) setFace(id, 'terminal'); },
    moveFace: (from, to) => {
      change((ids) => relinkFace(ids, from, to));
      if (chatOn(get())) void import('./draft').then((m) => m.drafts.move(from, to));
    },
    holdChats: (list) => {
      const s = get(), now = Date.now(), still: typeof since = new Map();
      let first = Infinity;
      const held = list.map((t) => {
        // On Windows the shell is said to be in front as soon as a session goes, whatever runs there.
        const holds = !t.session && !s.restarts[t.id] && chatFront(s, t.id) && (currentPlatform() === 'win32' || !isShell(t.foreground));
        const at = since.get(t.id) ?? now;
        if (!holds || now - at >= BETWEEN_MS) return t;
        still.set(t.id, at);
        first = Math.min(first, at + BETWEEN_MS - now);
        return { ...t, session: s.terminals.find((x) => x.id === t.id)!.session };
      });
      since = still;
      clearTimeout(over);
      if (first < Infinity) over = setTimeout(() => get().applyTerminals(list), first);
      return held;
    }
  };
}

/** The faces read again when another window has changed them; null: that storage key isn't theirs. */
export function chatStorage(key: string): Pick<ChatSlice, 'chatFaces'> | null {
  return key === KEY ? { chatFaces: loadFaces() } : null;
}

/** The chat can be used in this window: its setting is on, and this page offers it (the app does; the website's demo doesn't). */
export function chatOn(s: { settings: Pick<Settings, 'chatView'> }): boolean {
  return s.settings.chatView && window.atelier.chat.offered;
}

/** What a terminal's chat has at its bottom, for what floats over that session to be found by. */
export const dockOf = (id: string): string => `--chat-${id}`;

/** What floats at the bottom of a session stands over its chat's field, however tall that is; at the bottom where no chat is. */
export function overDock(id: string | null): CSSProperties | undefined {
  return id ? { ['--dock' as string]: `anchor(${dockOf(id)} top, 0px)` } : undefined;
}

type Shown = Pick<AppState, 'settings' | 'chatFaces' | 'terminals'>;

/**
 * The terminals hidden behind their chat, in one string, for the view that places them all: it draws again only when one of
 * them changes face.
 */
export function chatFronts(s: Shown & Pick<AppState, 'chatPeeks'>): string {
  return chatOn(s) ? s.terminals.filter((t) => t.session && s.chatFaces.includes(t.id) && !s.chatPeeks.includes(t.id)).map((t) => t.id).join(' ') : '';
}

/** This terminal shows its chat, also under itself. One without a Claude session shows the terminal, and keeps its choice for the next one. */
export function chatFront(s: Shown, id: string | null | undefined): boolean {
  return !!id && chatOn(s) && s.chatFaces.includes(id) && s.terminals.some((t) => t.id === id && !!t.session);
}
