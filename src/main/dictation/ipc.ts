import { BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { IPC } from '@shared/api';
import type { LiveDictationEvent } from '@shared/dictation';
import { dictationLiveStartSchema, dictationTranscribeSchema } from '../ipc-schemas';
import type { DictationContext, DictationService, LiveStartResult } from './service';

// Dictation channels: all from the app's pages; transcription with a strict schema (size-limited PCM, short lists).
/** accountDir: a window's terminal's Claude account dir, when it is a configured account other than the default. */
export function installDictationIpc(service: DictationService, trusted: (e: IpcMainInvokeEvent) => boolean, projectOf: (wcId: number) => string | null, testWav: string | null = null, accountDir: (project: string | null, terminalId: string | undefined) => string | undefined = () => undefined): void {
  const on = (channel: string, fn: (e: IpcMainInvokeEvent, arg: unknown) => unknown) =>
    ipcMain.handle(channel, (e, arg) => (trusted(e) ? fn(e, arg) : undefined));
  on(IPC.dictationStatus, () => service.status());
  on(IPC.dictationDownload, () => { void service.download(); });
  on(IPC.dictationCancel, () => service.cancelDownload());
  on(IPC.dictationRemove, () => service.removeModel());
  on(IPC.dictationRestart, () => service.restartEngine());
  on(IPC.dictationMic, () => service.requestMic());
  on(IPC.dictationPrivacy, () => shell.openExternal(process.platform === 'win32' ? 'ms-settings:privacy-microphone' : 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'));
  // Test only: the PCM of a WAV (16 kHz mono 16 bit, 44-byte header) in place of the microphone.
  on(IPC.dictationTestAudio, () => (testWav ? new Uint8Array(readFileSync(testWav).subarray(44)) : null));
  on(IPC.dictationTranscribe, (e, arg) => {
    const r = dictationTranscribeSchema.safeParse(arg);
    if (!r.success) return { text: '', polished: false, warning: 'engine-error' };
    // Aligned copy: the received buffer may not start at an even offset.
    const bytes = r.data.pcm;
    const pcm = new Int16Array(bytes.byteLength / 2);
    new Uint8Array(pcm.buffer).set(bytes);
    const root = projectOf(e.sender.id);
    return service.transcribe(pcm, r.data.raw, r.data.context, root ? basename(root) : null, accountDir(root, r.data.terminalId));
  });
  on(IPC.dictationInstallApple, () => { void service.installAppleModel(); });
  const live = liveWindows(service);
  on(IPC.dictationLiveStart, (e, arg) => {
    const r = dictationLiveStartSchema.safeParse(arg);
    if (!r.success) return { ok: false, reason: 'not-ready' };
    const root = projectOf(e.sender.id);
    return live.start(e.sender, r.data.context, root ? basename(root) : null);
  });
  on(IPC.dictationLiveStop, (e) => live.stop(e.sender));
  on(IPC.dictationLiveCancel, (e) => live.cancel(e.sender));
}

export function broadcastDictation(status: unknown): void {
  for (const b of BrowserWindow.getAllWindows()) b.webContents.send(IPC.evDictation, status);
}

/** What ends a window's dictation besides its own stop: the window closing, reloading or its page crashing. */
export type LiveWcEvent = 'destroyed' | 'did-navigate' | 'render-process-gone';
const ENDS_LIVE: readonly LiveWcEvent[] = ['destroyed', 'did-navigate', 'render-process-gone'];

/** What a live dictation needs of the window that started it. */
export interface LiveWc {
  id: number;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
  on(event: LiveWcEvent, listener: () => void): unknown;
  removeListener(event: LiveWcEvent, listener: () => void): unknown;
}

/**
 * Live dictation for the windows: its events go to the window that started it and nowhere else, only that window stops
 * or cancels it, and closing, reloading or crashing that window cancels it. The window owns it from the start (the language may take seconds
 * to load) until it ends or the start is refused; then its listener goes.
 */
export function liveWindows(service: Pick<DictationService, 'liveStart' | 'liveStop' | 'liveCancel'>) {
  let owner: LiveWc | null = null;
  let gone: (() => void) | null = null;
  const release = (wc: LiveWc) => {
    if (owner !== wc) return;
    owner = null;
    if (gone) for (const ev of ENDS_LIVE) wc.removeListener(ev, gone);
    gone = null;
  };
  return {
    async start(wc: LiveWc, context: DictationContext, project: string | null): Promise<LiveStartResult> {
      if (owner) return { ok: false, reason: 'busy' };
      if (wc.isDestroyed()) return { ok: false, reason: 'not-ready' };
      owner = wc;
      const onGone = () => { if (owner === wc) service.liveCancel(); };
      gone = onGone;
      for (const ev of ENDS_LIVE) wc.on(ev, onGone);
      const send = (e: LiveDictationEvent) => {
        if (e.kind === 'ended') release(wc);
        if (!wc.isDestroyed()) wc.send(IPC.evDictationLive, e);
      };
      try {
        const r = await service.liveStart({ send, context, project });
        // Refused: it never began, and sends no `ended`.
        if (!r.ok) release(wc);
        return r;
      } catch (err) {
        release(wc);
        throw err;
      }
    },
    stop(wc: LiveWc): void { if (owner === wc) service.liveStop(); },
    cancel(wc: LiveWc): void { if (owner === wc) service.liveCancel(); }
  };
}
