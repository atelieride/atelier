import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ChatFeeds, type ChatFeed, type ChatState } from './feed';
import { finished } from './markdown/writing';
import { ofWindow } from './pace';

let feeds: ChatFeeds | null = null;

/** What the window knows of a terminal's conversation by now. */
export const chatNow = (terminalId: string): ChatState | null => feeds?.now(terminalId) ?? null;

/** A terminal's conversation, followed for as long as the component is there. */
export function useChat(terminalId: string): [ChatState, ChatFeed] {
  const feed = useMemo(() => (feeds ??= new ChatFeeds(window.atelier.chat, window.atelier.on.chat, ofWindow(), finished)).of(terminalId), [terminalId]);
  useEffect(() => { feed.show(); return () => feed.hide(); }, [feed]);
  return [useSyncExternalStore(feed.subscribe, feed.get), feed];
}
