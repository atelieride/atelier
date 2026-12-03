import type { Settings } from '@shared/settings';
import { VOICE_MUTE_LABEL, type ShortcutGroup } from '../shortcuts';
import { MUTE_KEYS } from './mute-keys';

/**
 * Settings › Keyboard's list with voice mode's mute row as Settings › Voice has it now: its keys, or Off when no
 * shortcut is set. Its own module, so the list's (loaded with its section) is imported alone.
 */
export function withVoiceMute(groups: ShortcutGroup[], shortcut: Settings['voiceMuteShortcut']): ShortcutGroup[] {
  const keys = MUTE_KEYS[shortcut] ?? null;
  return groups.map((g) => ({
    ...g,
    items: g.items.map((i) => i.label !== VOICE_MUTE_LABEL ? i
      : keys ? { ...i, keys } : { keys: 'Off', label: 'Mute or unmute the microphone while talking: no shortcut in other apps' })
  }));
}
