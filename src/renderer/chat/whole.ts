// A row in full, asked for when the person wants the rest of what it shows.
import { useState } from 'react';
import type { ChatItem } from '@shared/chat/types';
import { useWhere } from './context';
import { Each, useEach } from './each';

/** Rows in full that somebody had already: a search, that found something in the rest of one. Each has it from here at once. */
const had = new Each<ChatItem>(4);
export const hand = (whole: ChatItem): void => had.set(whole.id, whole);

export interface Whole<T extends ChatItem> {
  /** null: not asked for, or on its way. */
  item: T | null;
  state: 'part' | 'asked' | 'whole' | 'gone';
  ask(): void;
}

export function useWhole<T extends ChatItem>(id: string): Whole<T> {
  const { terminalId, key, hold } = useWhere();
  const [got, setGot] = useState<{ item: T | null; state: Whole<T>['state'] }>({ item: null, state: 'part' });
  const given = useEach(had, id) as T | undefined;
  // It keeps what it was given: only the last ones are there to be had again.
  if (given && got.state !== 'whole') setGot({ item: given, state: 'whole' });
  const ask = () => {
    if (got.state !== 'part' || key === null) return;
    setGot({ item: null, state: 'asked' });
    const came = (item: ChatItem | null) => {
      hold();
      setGot(item ? { item: item as T, state: 'whole' } : { item: null, state: 'gone' });
    };
    window.atelier.chat.whole(terminalId, key, id).then(came, () => came(null));
  };
  return { ...got, ask };
}
