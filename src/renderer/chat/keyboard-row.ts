import type { ShortcutGroup } from '../shortcuts';

/** The chat's row in Settings › Keyboard: its label, as the list has it. */
export const CHAT_KEY_LABEL = 'Switch the focused session between chat and terminal';

/** Settings › Keyboard's list without the chat's row while the chat is off: nothing names what can't be used. */
export function withoutChat(groups: ShortcutGroup[], on: boolean): ShortcutGroup[] {
  return on ? groups : groups.map((g) => ({ ...g, items: g.items.filter((i) => i.label !== CHAT_KEY_LABEL) }));
}
