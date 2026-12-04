// Voice mode's actions: the session bar's button, the view's controls and keys, the menus and the palette call these.
import { useApp } from '../store';
import { focusTerminal } from '../terminal/focus';
import { tvoice as tv } from '../i18n/voice';
import type { DialogKey } from '@shared/voice/route';

export { MUTE_KEYS } from './mute-keys';

/** Whether the voice is live on this terminal (any phase but off). */
export function voiceLiveOn(terminalId: string, v = useApp.getState().voice): boolean {
  return !!v && v.phase !== 'off' && v.terminalId === terminalId;
}

/** A start on its way: a second press (a double click, the shortcut held) waits for its answer instead of stopping it. */
let starting = false;

/**
 * The button and the menu: turns voice mode on for the terminal's session, or off when it is already on it here. On a
 * paired phone, it takes the voice to this Mac.
 */
export async function toggleVoiceFor(terminalId: string): Promise<void> {
  if (starting) return;
  // On a phone, the voice comes to this Mac (the last one to start takes it); here already, it stops.
  if (voiceLiveOn(terminalId) && !useApp.getState().voice?.device) { stopVoice(); return; }
  starting = true;
  let r: Awaited<ReturnType<typeof window.atelier.voice.start>> | null;
  try {
    r = await window.atelier.voice.start(terminalId).catch(() => null);
  } finally {
    starting = false;
  }
  if (!r || r.ok) return;
  const st = useApp.getState();
  // 'failed' tells why through the view's own notice; a missing step is shown where it is fixed.
  if (r.reason === 'setup') st.setSettingsOpen('voice');
  else if (r.reason === 'not-claude') st.showToast(tv.notClaude);
  else if (r.reason === 'unsupported') st.showToast(tv.unsupported);
}

/** The menu and palette's gate: voice mode offered here, on in Settings, and this Mac able to run it. */
export function voiceUsable(st = useApp.getState()): boolean {
  return window.atelier.voice.offered && st.settings.voiceEnabled && st.voiceAble;
}

/** View › Talk to Session, ⌘⌥V: the selected session (the same toggle as the session bar's button). */
export function talkSelected(): void {
  const st = useApp.getState();
  if (voiceUsable(st) && st.selectedId) void toggleVoiceFor(st.selectedId);
}

/** The menu's three voice commands (the listener refuses them where voice mode can't run: a hidden item keeps its key). */
export function menuCommand(cmd: 'talk-to-session' | 'stop-talking' | 'voice-mute'): void {
  if (!voiceUsable()) return;
  if (cmd === 'talk-to-session') talkSelected();
  else if (cmd === 'stop-talking') stopVoice();
  else toggleMute();
}

/** Back to the terminal: the microphone closes, the terminal (never paused) gets the keyboard. */
export function stopVoice(): void {
  const id = useApp.getState().voice?.terminalId ?? null;
  void window.atelier.voice.stop().catch(() => {});
  if (id) focusTerminal(id);
}

/** Mute or unmute: the microphone really closes, the voice keeps talking. */
export function toggleMute(): void {
  const v = useApp.getState().voice;
  if (v && v.phase !== 'off') void window.atelier.voice.mute(!v.muted).catch(() => {});
}

/** Settings › Voice's Remove: the saved ElevenLabs key goes; a failure says so. True once it is gone. */
export async function removeVoiceKey(): Promise<boolean> {
  try {
    await window.atelier.voice.removeKey();
    return true;
  } catch {
    useApp.getState().showToast(tv.set.keyRemoveFailed);
    return false;
  }
}

/** A click on a dialog's option: the same as saying it, for the dialog the click was made on. */
export function choose(n: number, key: DialogKey): void {
  void window.atelier.voice.choose(n, key).catch(() => {});
}

/** A click on the blob while the voice speaks. */
export function hush(): void {
  void window.atelier.voice.hush().catch(() => {});
}

/** Holding Space while muted opens the microphone for as long as it is held. */
export function hold(on: boolean): void {
  void window.atelier.voice.hold(on).catch(() => {});
}
