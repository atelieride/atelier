import type { SpeechEvent } from '@shared/speech/protocol';
import type { VoiceIO } from './io';

/**
 * Voice mode's ears and mouth when they can change under a conversation: a paired phone's, which go away when its
 * channel drops and come back on a new one. Everything goes to the io held now, and its events reach the listeners,
 * which stay across a swap. Holding nothing (the phone is away), it plays nothing, hears nothing and is not running.
 */
export class SwitchIO implements VoiceIO {
  private io: VoiceIO | null = null;
  private off: (() => void) | null = null;
  private readonly listeners = new Set<(e: SpeechEvent) => void>();

  constructor(io: VoiceIO | null) { this.attach(io); }

  /** Holds `io` from now on (null: nothing); events from the one held before no longer come through. */
  attach(io: VoiceIO | null): void {
    this.off?.();
    this.io = io;
    this.off = io ? io.on((e) => { for (const l of [...this.listeners]) l(e); }) : null;
  }

  start(o: Parameters<VoiceIO['start']>[0]): Promise<void> {
    return this.io ? this.io.start(o) : Promise.reject(new Error('there is no microphone to open'));
  }

  stop(): void { this.io?.stop(); }
  running(): boolean { return this.io?.running() ?? false; }
  mute(muted: boolean, o?: { send?: boolean }): void { this.io?.mute(muted, o); }
  play(id: string, pcm: Uint8Array, rate: number): void { this.io?.play(id, pcm, rate); }
  playEnd(id: string): void { this.io?.playEnd(id); }
  cue(id: string, pcm: Uint8Array, rate: number): void { this.io?.cue(id, pcm, rate); }
  stopPlayback(): void { this.io?.stopPlayback(); }
  say(id: string, text: string, voice: string): void { this.io?.say(id, text, voice); }
  context(words: string[]): void { this.io?.context(words); }
  voices(): ReturnType<VoiceIO['voices']> { return this.io ? this.io.voices() : Promise.resolve([]); }

  on(listener: (e: SpeechEvent) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}
