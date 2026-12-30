// The lines opened and closed by hand: they stay as they were left, whatever the density shows, until the window closes.
import { useCallback } from 'react';
import { Each, useEach } from './each';

export const opened = new Each<boolean>(4000);

/** Whether the line is open: as the person left it, else as the density has it. */
export function useOpen(id: string, open: boolean): [boolean, (open: boolean) => void] {
  const hand = useEach(opened, id);
  return [hand ?? open, useCallback((v) => opened.set(id, v), [id])];
}
