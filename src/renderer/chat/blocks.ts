// The conversation in the pieces the view draws: a turn each, but for those left behind by going back to an earlier
// prompt, which are one. Pure.
import type { ChatTurn } from '@shared/chat/types';

export type ChatBlock = { b: 'turn'; id: string; turn: ChatTurn } | { b: 'left'; id: string; turns: ChatTurn[] };

/** The turn a block is named after. */
export const turnOf = (block: string): string => block.replace(/^left:/, '');

export function blocksOf(turns: readonly ChatTurn[]): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  for (const turn of turns) {
    const last = blocks.at(-1);
    // Stopped before anything was said to it, its prompt went back to the field: there is nothing of it to be read.
    if (turn.left && turn.items.length === 0) continue;
    if (!turn.left) blocks.push({ b: 'turn', id: turn.id, turn });
    // Named after its last one: older ones come before the others.
    else if (last?.b === 'left') { last.turns.push(turn); last.id = `left:${turn.id}`; } else blocks.push({ b: 'left', id: `left:${turn.id}`, turns: [turn] });
  }
  return blocks;
}
