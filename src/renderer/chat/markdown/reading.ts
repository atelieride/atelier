// What the parts of a text need to know of the whole of it.
import { createContext, useContext } from 'react';
import type { Notes } from './writing';

export interface Reading {
  /** The numbers of its notes. */
  notes: Notes;
  /** It is about to be on screen: what costs a question (is this a file?) or a drawing (colors) is worth it. */
  near: boolean;
  /** Nothing of it is folded away, or out of sight at the side: it is about to be approved. */
  whole: boolean;
}
const Now = createContext<Reading>({ notes: new Map(), near: false, whole: false });
export const ReadingProvider = Now.Provider;
export const useReading = (): Reading => useContext(Now);
