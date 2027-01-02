// From elsewhere to a point of a session's conversation: it waits here until that session's chat is on screen, which takes it.
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { Mention } from '@shared/chat/mentions';
import type { Density } from '@shared/chat/work';
import { tchat as tc } from '../i18n/chat';
import { useApp } from '../store';
import { Each, useEach } from './each';
import { onPage, type ChatFeed } from './feed';
import { glow } from './find/glow';
import { openTo, toSight } from './find/show';
import { stretchOf } from './find/stretch';

export type Place = Pick<Mention, 'turn' | 'item' | 'at' | 'from' | 'to' | 'around'>;

const waiting = new Each<Place>(8);

/** That session comes forward with its chat in front, at that point. */
export function goThere(terminalId: string, { turn, item, at, from, to, around }: Place): void {
  waiting.set(terminalId, { turn, item, at, from, to, around });
  const s = useApp.getState();
  // A window of its own has it in front already.
  if (!s.popout) s.activate(`t:${terminalId}`);
  s.setFace(terminalId, 'chat');
}

/** How long it is marked, for the eye to find it. */
const MARKED_MS = 1600;

interface There {
  feed: ChatFeed;
  page: RefObject<HTMLElement | null>;
  view: RefObject<HTMLElement | null>;
  put: (to: (page: HTMLElement) => void) => void;
  density: Density;
  alive: boolean;
}

/** Takes the conversation to where somebody asked for from elsewhere. What it gives back: the page goes somewhere else, and that is over. */
export function useThere(terminalId: string, now: There): () => void {
  const to = useEach(waiting, terminalId), as = useRef(now), going = useRef<Place | null>(null), dark = useRef<(() => void) | null>(null);
  as.current = now;
  useEffect(() => {
    if (!to) return;
    waiting.set(terminalId, undefined);
    going.current = to;
    void (async () => {
      const { feed } = as.current, name = () => to.item && feed.nameOf(to.item);
      const there = await feed.ask(() => feed.reach(to.turn, to.item ?? undefined));
      if (going.current !== to) return;
      going.current = null;
      const turns = onPage(feed.get()), turn = there ? turns.find((t) => (t.of ?? t.id) === to.turn && (to.item === null || t.items.some((i) => i.id === name()))) : undefined;
      if (!turn) { useApp.getState().showToast(tc.mentioned.notThere, undefined, 'info'); return; }
      const { page: { current: page }, view: { current: view }, put, density, alive } = as.current;
      if (!page || !view) return;
      const item = turn.items.find((i) => i.id === name()) ?? null;
      const at = openTo({ turn, item, hit: { at: item ? item.id + to.at.slice(to.item!.length) : `prompt:${turn.id}`, from: to.from, to: to.to } }, { turns, density, alive });
      const found = stretchOf(page, turn.id, item, at, to);
      dark.current?.();
      dark.current = glow(view, found.ranges, MARKED_MS);
      toSight(page, put, { first: () => found.ranges()[0], instead: () => found.row(), over: view.querySelector('.chat-find'), end: page });
    })();
  }, [terminalId, to]);
  useEffect(() => () => { going.current = null; dark.current?.(); }, [terminalId]);
  return useCallback(() => { going.current = null; }, []);
}
