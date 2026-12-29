import type { ChatPatch, ChatTurn } from './types';

/** The turns with what changed in them (oldest first); what didn't change stays the same object. */
export function applied(turns: ChatTurn[], patches: readonly ChatPatch[]): ChatTurn[] {
  if (patches.length === 0) return turns;
  const out = [...turns];
  for (const { turn, items } of patches) {
    // Nearly always the last one.
    const at = out.findLastIndex((t) => t.id === turn.id);
    const rows = at < 0 ? [] : [...out[at]!.items];
    for (const item of items) {
      const i = rows.findLastIndex((r) => r.id === item.id);
      if (i < 0) rows.push(item); else rows[i] = item;
    }
    const now: ChatTurn = { ...turn, items: at >= 0 && items.length === 0 ? out[at]!.items : rows };
    if (at < 0) out.push(now); else out[at] = now;
  }
  return out;
}
