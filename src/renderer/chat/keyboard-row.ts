import type { ShortcutGroup } from '../shortcuts';

/** The chat's row in Settings › Keyboard: its label, as the list has it. */
export const CHAT_KEY_LABEL = 'Switch the focused session between chat and terminal';

/** The keys pressed in it: a group of their own. */
export const CHAT_KEYS = {
  title: 'Chat',
  items: [
    { keys: '⏎', label: 'Send what is in the field' },
    { keys: '⇧⏎', label: 'A new line in it (also ⌥⏎)' },
    { keys: '/', label: 'First in the field: commands and skills' },
    { keys: '@', label: 'In the field: files and folders' },
    { keys: '!', label: 'First in the empty field: a command for the shell' },
    { keys: '⌘.', label: 'Stop Claude' },
    { keys: '⌘F', label: 'Find in the conversation' },
    { keys: '↑', label: 'In the empty field: take back the last message in line' },
    { keys: '⇧Tab', label: 'From the field to what waits over it, then to the conversation' },
    { keys: '⌥↑ ⌥↓', label: 'To your message before or after (from the field, while it is empty)' },
    { keys: 'Esc', label: 'In the field: stop Claude; in the conversation: back to the field' }
  ]
};

/** Settings › Keyboard's list without the chat's keys while the chat is off: nothing names what can't be used. */
export function withoutChat(groups: ShortcutGroup[], on: boolean): ShortcutGroup[] {
  return on ? groups : groups.filter((g) => g.title !== CHAT_KEYS.title).map((g) => ({ ...g, items: g.items.filter((i) => i.label !== CHAT_KEY_LABEL) }));
}
