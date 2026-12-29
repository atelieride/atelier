import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { ChatFeeds, type ChatFeed, type ChatState } from './feed';

let feeds: ChatFeeds | null = null;

/** A terminal's conversation, followed for as long as the component is there. */
export function useChat(terminalId: string): [ChatState, ChatFeed] {
  const feed = useMemo(() => (feeds ??= new ChatFeeds(window.atelier.chat, window.atelier.on.chat)).of(terminalId), [terminalId]);
  useEffect(() => { feed.show(); return () => feed.hide(); }, [feed]);
  return [useSyncExternalStore(feed.subscribe, feed.get), feed];
}
