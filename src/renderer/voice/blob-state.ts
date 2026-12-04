// What the blob shows for a voice view, and the chip's words. Pure.
import type { SessionInfo } from '@shared/session';
import type { VoiceView } from '@shared/api';
import { tvoice as tv } from '../i18n/voice';

export type BlobState = 'starting' | 'listening' | 'hearing' | 'thinking' | 'speaking' | 'working' | 'needs' | 'muted';

/**
 * One state per view. An open dialog wins (the amber ring is what asks for the person), then the start (the person
 * can't talk yet, and nothing may look like the blob that listens), then a closed microphone, then who has the floor:
 * the voice, the brain, the person; at rest Claude's own work is the slow orbit, else it listens.
 */
export function blobState(v: Pick<VoiceView, 'phase' | 'muted' | 'state' | 'dialog' | 'paused'>): BlobState {
  if (v.dialog || v.state === 'dialog') return 'needs';
  // Waiting for its phone to come back is a start of its own: nobody can talk yet.
  if (v.phase === 'starting' || v.paused) return 'starting';
  if (v.muted) return 'muted';
  switch (v.phase) {
    case 'speaking': return 'speaking';
    case 'thinking': return 'thinking';
    case 'hearing': return 'hearing';
    default: return v.state === 'working' ? 'working' : 'listening';
  }
}

/**
 * The blob's level when no levels come (a phone hears and speaks, and sends none): a soft pulse while the voice speaks
 * or the person is heard, by time `t` in seconds, so the blob still shows who has the floor; nothing otherwise.
 */
export function phaseLevel(state: BlobState, t: number): number {
  if (state === 'speaking') return 0.38 + 0.2 * Math.sin(t * 7.3) * Math.sin(t * 2.9 + 1);
  if (state === 'hearing') return 0.28 + 0.14 * Math.sin(t * 5.1 + 0.5);
  return 0;
}

/** The chip that says a phone hears and speaks for the conversation, and when the voice waits for it to come back. */
export function deviceChip(v: Pick<VoiceView, 'device' | 'paused'>): { text: string; paused: boolean } | null {
  if (!v.device) return null;
  return v.paused ? { text: tv.chipReconnecting(v.device.name), paused: true } : { text: tv.chipOn(v.device.name), paused: false };
}

/**
 * Whether the blob moves: never under Reduce motion, never while the window is inactive, never while the microphone is
 * closed (muted reads as resting). Null when it does.
 */
export function stillReason(root: Pick<HTMLElement, 'dataset'>, reduced: boolean, state?: BlobState): 'reduced' | 'inactive' | 'muted' | null {
  if (reduced) return 'reduced';
  if (root.dataset.window === 'inactive') return 'inactive';
  return state === 'muted' ? 'muted' : null;
}

/** "2m", "1h 5m": how long Claude has been at it; empty under a minute (no number is better than "0m"). */
export function worked(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (!(minutes >= 1)) return '';
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export interface Chip { tone: 'starting' | 'working' | 'waiting' | 'idle'; text: string }

/**
 * The state chip: "Claude · working · 2m", "Claude · waiting for you", "Claude · idle"; "Getting ready…" while voice mode
 * starts, whatever Claude does (the person can't talk yet).
 */
export function chipOf(state: VoiceView['state'], session: Pick<SessionInfo, 'lastMessageAt'> | null | undefined, now: number, phase?: VoiceView['phase']): Chip {
  if (phase === 'starting') return { tone: 'starting', text: tv.gettingReady };
  switch (state) {
    case 'working': {
      const since = session?.lastMessageAt;
      const time = since ? worked(now - since) : '';
      return { tone: 'working', text: time ? `${tv.chipWorking} · ${time}` : tv.chipWorking };
    }
    case 'dialog': return { tone: 'waiting', text: tv.chipWaiting };
    case 'ended': return { tone: 'idle', text: tv.chipEnded };
    default: return { tone: 'idle', text: tv.chipIdle };
  }
}
