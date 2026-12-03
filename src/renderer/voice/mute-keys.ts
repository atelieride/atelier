// The voice mute shortcut's keys as the app writes them. No dependencies: Settings › Keyboard reads it too.
import type { Settings } from '@shared/settings';

/** The mute shortcut's keys, as Settings › Voice, Settings › Keyboard and the view's tips write them; null when off. */
export const MUTE_KEYS: Record<Settings['voiceMuteShortcut'], string | null> = { 'ctrl-alt-m': '⌃⌥M', 'ctrl-alt-shift-m': '⌃⌥⇧M', f6: 'F6', off: null };
