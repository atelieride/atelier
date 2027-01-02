// What the rest of the window holds of the chat's view: its place over a terminal, the switch in the session bar, the
// menu's command, the palette's entries, and the ways into its field and through it. Each loads when it is first wanted;
// none of it is in the first bundle.
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TerminalInfo } from '@shared/protocol';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Icon } from '../components/Icon';
import { t } from '../i18n/en';
import { tpast } from '../i18n/past';
import { late, useAhead } from '../late';
import type { MenuItem } from '../menu-model';
import { useApp } from '../store';
import type { Added } from '../terminal/add-to-prompt';
import type { ChatItem } from './actions';
import { chatFront, chatOn, has, mentionedOn, type PastAsk } from './slice';

const Switch = lazy(() => import('./ChatSwitch').then((m) => ({ default: m.ChatSwitch })));
const Past = lazy(() => import('./Past').then((m) => ({ default: m.Past })));
const loadActions = () => import('./actions');

/** The view. It loads soon after the app shows that there is one, so that it is there at the first click; where new sessions open with it, soon after the app itself. */
const ChatView = late(() => import('./ChatHost').then((m) => m.ChatHost));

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
  useAhead(ChatView, on);
  return on ? <Suspense fallback={null}><Switch term={term} /></Suspense> : null;
}

/** Settings › Chat. */
export const ChatSettings = late(() => import('./ChatSettings').then((m) => m.ChatSettings));

/** What the chat of the session in front mentions, in the side view that lists it. */
const Mentioned = late(() => import('./mentioned/MentionedView').then((m) => m.MentionedView));
export function MentionedView() {
  return <ErrorBoundary id="mentioned" panel={t.activity.mentioned}><Mentioned /></ErrorBoundary>;
}

/**
 * How many things that is, for what shows the view's number: known while that is on screen, in Sessions' own space. 0: none,
 * or nobody knows yet. Nothing is read where there is no such view.
 */
export function useMentionedCount(wanted: boolean): number {
  const count = useCountOf(useApp((s) => (wanted && s.space === 'sessions' && mentionedOn(s) ? s.mentionedSession : null)));
  return wanted ? count : 0;
}
/** A window shows one such number. */
function useCountOf(id: string | null): number {
  useEffect(() => {
    if (id === null) return;
    let leave: (() => void) | null = null, left = false;
    void import('./mentioned/watch').then((m) => { if (!left) leave = m.watch(id); }).catch(() => {});
    return () => { left = true; leave?.(); useApp.setState({ mentionedCount: 0 }); };
  }, [id]);
  return useApp((s) => s.mentionedCount);
}

const Popover = late(() => import('./mentioned/Popover').then((m) => m.MentionedPopover));
/** In a window of its own a session has no side views: what its chat mentions opens from its bar. */
export function MentionedButton({ term }: { term: TerminalInfo }) {
  const on = useApp(mentionedOn) && has(term);
  return on ? <MentionedOpener id={term.id} /> : null;
}
function MentionedOpener({ id }: { id: string }) {
  const count = useCountOf(id), open = useApp((s) => s.mentionedPop), its = useRef<HTMLButtonElement>(null);
  const set = (mentionedPop: boolean) => useApp.setState({ mentionedPop });
  useEffect(() => () => useApp.setState({ mentionedPop: false }), []);
  useAhead(Popover, true);
  return (
    <>
      <button ref={its} type="button" className={`sb-btn sb-mentioned${open ? ' is-open' : ''}`} aria-haspopup="dialog" aria-expanded={open} aria-label={[t.activity.mentioned, count > 0 && t.sideViews.named(count)].filter(Boolean).join(', ')}
        data-tip={open ? undefined : t.sideViews.mentionedTip} onClick={() => set(!open)}>
        <Icon name="link" size={13} stroke={1.7} />{count > 0 && <span>{count.toLocaleString('en-US')}</span>}
      </button>
      {open && its.current && <ErrorBoundary id="mentioned" panel={t.activity.mentioned}><Popover terminalId={id} opener={its.current} onClose={() => set(false)} /></ErrorBoundary>}
    </>
  );
}

/** The sheet broke, or couldn't load: it goes, and says so. */
function closePast(): void {
  useApp.getState().readPast(null);
  void import('../i18n/chat').then((m) => useApp.getState().showToast(m.tchat.past.broke)).catch(() => {});
}

/** A past conversation over the window, while one is read. */
export function PastMount() {
  const on = useApp(chatOn), past = useApp((s) => s.past);
  useAhead(ChatView, useApp((s) => chatOn(s) && s.settings.newSessionsIn === 'chat'));
  // The chat was turned off: it isn't there again by itself when it is back.
  useEffect(() => { if (!on && past) useApp.getState().readPast(null); }, [on, past]);
  return on && past && (
    <ErrorBoundary id="past" panel="the conversation" quiet onCatch={closePast}>
      <Suspense fallback={null}><Past key={past.sessionId} ask={past} /></Suspense>
    </ErrorBoundary>
  );
}

/** Once the palette, or the menu, has gone: it hands the keyboard back as it goes. */
const read = (past: PastAsk) => () => { setTimeout(() => useApp.getState().readPast(past), 0); };
/** ⌥Enter on a conversation that isn't open, in the palette: it is read. Nothing more than before while the chat is off. */
export const readSide = (past: PastAsk): { side: () => void; sideLabel: string } | undefined => (chatOn(useApp.getState()) ? { side: read(past), sideLabel: tpast.toRead } : undefined);
/** And in its row's menu. */
export const readItems = (past: PastAsk | undefined): MenuItem[] => (past && chatOn(useApp.getState()) ? [{ id: 'read-conversation', label: tpast.read, icon: 'comment', run: read(past) }] : []);

/** ⌘⌥J, or its row in the menu. Neither is there while the chat is off; should it come all the same, nothing happens and nothing loads. */
export function toggleChat(): void {
  if (chatOn(useApp.getState())) void loadActions().then((m) => m.toggleChat()).catch(() => {});
}

/**
 * Something is done by a part of the chat, asked for once: what comes one after the other is done in that order. False:
 * that session doesn't show its chat, and nothing was done. It couldn't load: the terminal is there, and that is said.
 */
function inFront<M>(load: () => Promise<M>): (id: string, does: (m: M) => unknown) => boolean {
  let its: Promise<M> | null = null;
  return (id, does) => {
    if (!chatFront(useApp.getState(), id)) return false;
    void (its ??= load()).then(does, () => { its = null; backToTerminal(id); });
    return true;
  };
}
/** What writes in the field. */
const inField = inFront(() => import('./adding'));
/** What is done to a session from around its chat goes through that while it is in front. */
export const throughChat = inFront(() => import('./around'));

/**
 * What Atelier adds to a session lands in the field of its chat when that is in front. False: it isn't, and nothing was
 * done; nor for what is dictated while its terminal is up over it, with the keyboard: that is meant for what is open there,
 * unless that is only a shell which a session has left.
 */
export const addToChat = (id: string, text: string, as: Added): boolean => {
  const { chatPeeks, terminals } = useApp.getState();
  return !(as === 'dictated' && chatPeeks.includes(id) && terminals.some((t) => t.id === id && t.session)) && inField(id, (m) => m.add(id, text, as));
};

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
