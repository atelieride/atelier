// A row in full, asked for when the person wants the rest of what it shows.
import { useState } from 'react';
import type { ChatItem } from '@shared/chat/types';
import { useWhere } from './context';

export interface Whole<T extends ChatItem> {
  /** null: not asked for, or on its way. */
  item: T | null;
  state: 'part' | 'asked' | 'whole' | 'gone';
  ask(): void;
}

export function useWhole<T extends ChatItem>(id: string): Whole<T> {
  const { terminalId, key, hold } = useWhere();
  const [got, setGot] = useState<{ item: T | null; state: Whole<T>['state'] }>({ item: null, state: 'part' });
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
