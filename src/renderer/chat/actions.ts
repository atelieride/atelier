// What brings a session's chat in front and its terminal back: the menu's command and the palette's entry.
import type { IconName } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { useApp } from '../store';
import { DENSITIES, density } from './density';
import { MODES, modeLook } from './dock/modes';
import { sending } from './sending';
import { chatFront, chatOn } from './slice';
import { chatNow } from './use-chat';

/**
 * ⌘⌥J: the session in front changes face. From another tab (a file, Changes) the selected session comes in front, with
 * its chat.
 */
export function toggleChat(): void {
  const s = useApp.getState();
  if (!chatOn(s)) return;
  const key = s.activeKey();
  const front = key?.startsWith('t:') ? key.slice(2) : null;
  const id = front ?? s.selectedId;
  if (!id || !s.terminals.some((t) => t.id === id && t.session)) return;
  s.setFace(id, front !== null && chatFront(s, id) ? 'terminal' : 'chat');
  if (front === null) s.select(id);
}

export interface ChatItem { key: string; kind: 'command'; label: string; hint: string; icon: IconName; run: () => void }

/**
 * The palette's entries: the selected Claude session's other face and, on its chat, how much of Claude's work is shown and
 * how much of it is done without asking.
 * `selected`: the palette's selected terminal; `front`: it shows its chat now; `keys`: how ⌘⌥J is written here.
 */
export function chatItems(selected: { id: string; title: string; session: unknown } | null, front: boolean, keys: string): ChatItem[] {
  if (!selected?.session) return [];
  return [{
    key: 'chat-face', kind: 'command', label: front ? tc.showTerminal : tc.showChat, hint: `${selected.title}  ${keys}`, icon: front ? 'terminal' : 'comment',
    run: () => {
      const s = useApp.getState();
      s.setFace(selected.id, chatFront(s, selected.id) ? 'terminal' : 'chat');
      s.select(selected.id);
    }
  }, ...(front ? [
    ...DENSITIES.map((d): ChatItem => ({
      key: `chat-density-${d}`, kind: 'command', label: tc.density.entry(tc.density[d][0]!), hint: tc.density[d][1]!, icon: 'eye', run: () => density.set(d)
    })),
    ...(chatNow(selected.id)?.live.bridge === 'on' ? MODES : []).map((m): ChatItem => ({
      key: `chat-mode-${m}`, kind: 'command', label: tc.mode.is(modeLook(m).name), hint: modeLook(m).does!, icon: 'lock', run: () => { void sending.mode(selected.id, m); }
    }))
  ] : [])];
}
