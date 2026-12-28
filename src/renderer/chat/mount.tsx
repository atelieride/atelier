// What the rest of the window holds of the chat's view: its place over a terminal, the switch in the session bar, the
// menu's command and the palette's entry. Each loads when it is first wanted; none of it is in the first bundle.
import { Suspense, lazy, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { TerminalInfo } from '@shared/protocol';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { useApp } from '../store';
import type { ChatItem } from './actions';
import { chatFront, chatOn } from './slice';

const ChatHost = lazy(() => import('./ChatHost').then((m) => ({ default: m.ChatHost })));
const Switch = lazy(() => import('./ChatSwitch').then((m) => ({ default: m.ChatSwitch })));
const loadActions = () => import('./actions');

/** The view broke, or couldn't load: the terminal, which has everything, comes back at once. Choosing the chat again tries again. */
function backToTerminal(terminalId: string): void {
  useApp.getState().setFace(terminalId, 'terminal');
  void import('../i18n/chat').then((m) => useApp.getState().showToast(m.tchat.broke)).catch(() => {});
}

/** The chat over a session's terminal, which goes on running under it: nothing unless that terminal shows its chat. */
export function ChatMount({ terminalId, place }: { terminalId: string; place?: CSSProperties }) {
  const front = useApp((s) => chatFront(s, terminalId));
  if (!front) return null;
  return (
    <ErrorBoundary id="chat" panel="the chat" quiet onCatch={() => backToTerminal(terminalId)}>
      <Suspense fallback={null}><ChatHost terminalId={terminalId} place={place} /></Suspense>
    </ErrorBoundary>
  );
}

/** The session bar's Chat | Terminal: nothing while the chat is off. */
export function ChatSwitch({ term }: { term: TerminalInfo }) {
  return useApp(chatOn) ? <Suspense fallback={null}><Switch term={term} /></Suspense> : null;
}

/** ⌘⌥J. While the chat is off its key still comes: nothing happens, and nothing of the chat loads. */
export function toggleChat(): void {
  if (chatOn(useApp.getState())) void loadActions().then((m) => m.toggleChat()).catch(() => {});
}

/** The palette's entry once loaded (kept, so a palette opened again has it at once). */
let loaded: Awaited<ReturnType<typeof loadActions>> | null = null;
const NONE: ChatItem[] = [];

/** The palette's entry for its selected session: the other face. `keys`: how ⌘⌥J is written here. */
export function useChatItems(selected: TerminalInfo | null, keys: string): ChatItem[] {
  const on = useApp(chatOn);
  const front = useApp((s) => chatFront(s, selected?.id));
  const [actions, setActions] = useState(loaded);
  useEffect(() => { if (on && !actions) void loadActions().then((m) => setActions(loaded = m)).catch(() => {}); }, [on, actions]);
  return useMemo(() => (on && actions ? actions.chatItems(selected, front, keys) : NONE), [on, actions, selected, front, keys]);
}
