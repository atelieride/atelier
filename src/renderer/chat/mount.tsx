// What the rest of the window holds of the chat's view: its place over a terminal, the switch in the session bar, the
// menu's command, the palette's entries, and the way into its field. Each loads when it is first wanted; none of it is
// in the first bundle.
import { Suspense, lazy, useEffect, useMemo, useState, type ComponentProps, type CSSProperties } from 'react';
import type { TerminalInfo } from '@shared/protocol';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { useApp } from '../store';
import type { Added } from '../terminal/add-to-prompt';
import type { ChatItem } from './actions';
import { chatFront, chatOn } from './slice';

const Switch = lazy(() => import('./ChatSwitch').then((m) => ({ default: m.ChatSwitch })));
const loadActions = () => import('./actions');

type View = typeof import('./ChatHost').ChatHost;
/** The view, once it has loaded: soon after the app shows that there is one, so that it is there at the first click. */
let view: View | null = null;
const loadView = () => import('./ChatHost').then((m) => (view = m.ChatHost));

/** The view, or nothing until it has loaded. (Waiting for it as for a lazy component would take a third of a second at least.) */
function ChatView(props: ComponentProps<View>) {
  const [Is, setIs] = useState<View | null>(() => view);
  const [broke, setBroke] = useState<unknown>(null);
  useEffect(() => { if (!Is) void loadView().then((v) => setIs(() => v), setBroke); }, [Is]);
  if (broke) throw broke;
  return Is && <Is {...props} />;
}

/** The view broke, or couldn't load: the terminal, which has everything, comes back at once. Choosing the chat again tries again. */
function backToTerminal(terminalId: string): void {
  useApp.getState().setFace(terminalId, 'terminal');
  void import('../i18n/chat').then((m) => useApp.getState().showToast(m.tchat.broke)).catch(() => {});
}

/**
 * The chat over a session's terminal, which goes on running under it: nothing unless that terminal shows its chat.
 * `focused`: the keyboard is its pane's.
 */
export function ChatMount({ terminalId, place, focused = true }: { terminalId: string; place?: CSSProperties; focused?: boolean }) {
  const front = useApp((s) => chatFront(s, terminalId));
  // Its terminal was in front until now, in the same pane: a session began there, or someone asked for the chat.
  const [turned, setTurned] = useState(false);
  useEffect(() => { if (!front) setTurned(true); }, [front]);
  if (!front) return null;
  return (
    <ErrorBoundary id="chat" panel="the chat" quiet onCatch={() => backToTerminal(terminalId)}>
      <ChatView terminalId={terminalId} place={place} focused={focused} turned={turned} />
    </ErrorBoundary>
  );
}

/** The session bar's Chat | Terminal: nothing while the chat is off. */
export function ChatSwitch({ term }: { term: TerminalInfo }) {
  const on = useApp(chatOn);
  useEffect(() => {
    if (!on) return;
    const idle = window.requestIdleCallback(() => { void loadView().catch(() => {}); });
    return () => window.cancelIdleCallback(idle);
  }, [on]);
  return on ? <Suspense fallback={null}><Switch term={term} /></Suspense> : null;
}

/** ⌘⌥J, or its row in the menu. Neither is there while the chat is off; should it come all the same, nothing happens and nothing loads. */
export function toggleChat(): void {
  if (chatOn(useApp.getState())) void loadActions().then((m) => m.toggleChat()).catch(() => {});
}

type Adding = typeof import('./adding');
/** What writes in the field, asked for once: what comes one after the other is done in that order. */
let adding: Promise<Adding> | null = null;
function inField(id: string, does: (m: Adding) => void): boolean {
  if (!chatFront(useApp.getState(), id)) return false;
  void (adding ??= import('./adding')).then(does);
  return true;
}

/** What Atelier adds to a session lands in the field of its chat when that is in front. False: it isn't, and nothing was done. */
export const addToChat = (id: string, text: string, as: Added): boolean => inField(id, (m) => m.add(id, text, as));

/** And is sent from there. */
export const sendFromChat = (id: string): boolean => inField(id, (m) => m.send(id));

/** The palette's entries once loaded (kept, so a palette opened again has them at once). */
let loaded: Awaited<ReturnType<typeof loadActions>> | null = null;
const NONE: ChatItem[] = [];

/** The palette's entries for its selected session: the other face, and on its chat how much it shows. `keys`: how ⌘⌥J is written here. */
export function useChatItems(selected: TerminalInfo | null, keys: string): ChatItem[] {
  const on = useApp(chatOn);
  const front = useApp((s) => chatFront(s, selected?.id));
  const [actions, setActions] = useState(loaded);
  useEffect(() => { if (on && !actions) void loadActions().then((m) => setActions(loaded = m)).catch(() => {}); }, [on, actions]);
  return useMemo(() => (on && actions ? actions.chatItems(selected, front, keys) : NONE), [on, actions, selected, front, keys]);
}
