// What the blob shows for a voice view, and the chip's words. Pure.
import type { SessionInfo } from '@shared/session';
import type { VoiceView } from '@shared/api';
import { tvoice as tv } from '../i18n/voice';

export type BlobState = 'listening' | 'hearing' | 'thinking' | 'speaking' | 'working' | 'needs' | 'muted';

/**
 * One state per view. An open dialog wins (the amber ring is what asks for the person), then a closed microphone, then
 * who has the floor: the voice, the brain, the person; at rest Claude's own work is the slow orbit, else it listens.
 */
export function blobState(v: Pick<VoiceView, 'phase' | 'muted' | 'state' | 'dialog'>): BlobState {
  if (v.dialog || v.state === 'dialog') return 'needs';
  if (v.muted) return 'muted';
  switch (v.phase) {
    case 'speaking': return 'speaking';
    case 'thinking':
    case 'starting': return 'thinking';
    case 'hearing': return 'hearing';
    default: return v.state === 'working' ? 'working' : 'listening';
  }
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

export interface Chip { tone: 'working' | 'waiting' | 'idle'; text: string }

/** The state chip: "Claude · working · 2m", "Claude · waiting for you", "Claude · idle". */
export function chipOf(state: VoiceView['state'], session: Pick<SessionInfo, 'lastMessageAt'> | null | undefined, now: number): Chip {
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
