// What brings a session's chat in front and its terminal back: the menu's command and the palette's entry.
import type { OverSession } from '@shared/protocol';
import type { IconName } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { t } from '../i18n/en';
import { kbd } from '../kbd';
import { useApp } from '../store';
import { DENSITIES, density } from './density';
import { MODES, modeLook } from './dock/modes';
import { askFind } from './find/open';
import { resume } from './resume';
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
  if (!id || !s.terminals.some((t) => t.id === id && (t.session || t.over))) return;
  s.setFace(id, front !== null && chatFront(s, id) ? 'terminal' : 'chat');
  if (front === null) s.select(id);
}

const isWide = (): boolean => useApp.getState().settings.chatWidth === 'wide';

export interface ChatItem { key: string; kind: 'command'; label: string; hint: string; icon: IconName; run: () => void }

/**
 * The palette's entries: the selected Claude session's other face and, on its chat, how much of Claude's work is shown and
 * how much of it is done without asking. One that is over can go on.
 * `selected`: the palette's selected terminal; `front`: it shows its chat now; `keys`: how ⌘⌥J is written here.
 */
export function chatItems(selected: { id: string; title: string; session: unknown; over?: OverSession | null } | null, front: boolean, keys: string): ChatItem[] {
  if (!selected?.session && !selected?.over) return [];
  return [{
    key: 'chat-face', kind: 'command', label: front ? tc.showTerminal : tc.showChat, hint: `${selected.title}  ${keys}`, icon: front ? 'terminal' : 'comment',
    run: () => {
      const s = useApp.getState();
      s.setFace(selected.id, chatFront(s, selected.id) ? 'terminal' : 'chat');
      s.select(selected.id);
    }
  }, ...(!selected.session && !selected.over?.comes ? [
    { key: 'chat-resume', kind: 'command' as const, label: tc.over.entry, hint: selected.over!.title, icon: 'resume' as const, run: () => { void resume(selected.id); } }
  ] : []), ...(front ? [
    // The palette has gone by then, and the keyboard with it.
    { key: 'chat-find', kind: 'command', label: tc.find.entry, hint: `${selected.title}  ${kbd('⌘F')}`, icon: 'search', run: () => { setTimeout(() => askFind(selected.id), 0); } } satisfies ChatItem,
    ...DENSITIES.map((d): ChatItem => ({
      key: `chat-density-${d}`, kind: 'command', label: tc.density.entry(tc.density[d][0]!), hint: tc.density[d][1]!, icon: 'eye', run: () => density.set(d)
    })),
    // As every setting that is either on or off there.
    {
      key: 'chat-width', kind: 'command', label: tc.settings.width.entry, hint: isWide() ? t.paletteOn : '', icon: 'expand',
      run: () => { void window.atelier.settings.set({ chatWidth: isWide() ? 'fixed' : 'wide' }); }
    } satisfies ChatItem,
    ...(chatNow(selected.id)?.live.bridge === 'on' ? MODES : []).map((m): ChatItem => ({
      key: `chat-mode-${m}`, kind: 'command', label: tc.mode.is(modeLook(m).name), hint: modeLook(m).does!, icon: 'lock', run: () => { void sending.mode(selected.id, m); }
    }))
  ] : [])];
}
