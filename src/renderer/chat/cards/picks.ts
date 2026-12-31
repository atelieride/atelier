// What a person answers one of Claude's questions with: what is marked in its card is what is sent. Pure.
import type { Asked } from '@shared/chat/types';

/** `at`: the options picked, by their places. `words`: what is written in their place, or with them; `meant`: it is part of the answer. */
export interface Picked { readonly at: readonly number[]; readonly words: string; readonly meant: boolean }
export const NOT_PICKED: Picked = { at: [], words: '', meant: false };

/** That option is pressed: where one is chosen, it is this one; else it is in or out. */
export function picked({ several, options }: Asked, p: Picked, n: number): Picked {
  if (!options[n]) return p;
  if (!several) return { ...p, at: [n], meant: false };
  return { ...p, at: p.at.includes(n) ? p.at.filter((x) => x !== n) : [...p.at, n].sort((a, b) => a - b) };
}

/** Something is written: where one is chosen, that is it. */
export function wrote({ several }: Asked, p: Picked, words: string): Picked {
  const meant = words.trim() !== '';
  return { at: several || !meant ? p.at : [], words, meant };
}

/** What Claude is told: the options by their labels, then the words. */
export const answerOf = ({ options }: Asked, { at, words, meant }: Picked): string[] => [...at.flatMap((n) => options[n]?.label ?? []), ...(meant ? [words.trim()] : [])];
