// Voice mode's channels: a trusted app page only, input parsed strictly. Voice is app-wide (one microphone), so its view
// and levels go to every window, which shows the footer pill and the voice view of the session it belongs to.
import type { IpcMainInvokeEvent } from 'electron';
import { IPC, type VoiceLevel, type VoiceStartResult, type VoiceView } from '@shared/api';
import { voiceChooseSchema, voiceHoldSchema, voiceInstallSchema, voiceKeySchema, voiceMuteSchema, voiceStartSchema, voiceStatusSchema } from '../ipc-schemas';
import type { VoiceService } from './service';

export type VoiceIpcService = Pick<VoiceService, 'start' | 'stop' | 'mute' | 'hold' | 'choose' | 'hush' | 'bringForward' | 'view' | 'status' | 'installModel' | 'setKey' | 'removeKey' | 'voices' | 'test'>;

export interface VoiceIpcDeps {
  isTrusted(e: IpcMainInvokeEvent): boolean;
  handle(channel: string, fn: (e: IpcMainInvokeEvent, arg: unknown) => unknown): void;
  /** A window's project (pop-outs included); null for the welcome window. */
  projectOf(wcId: number): string | null;
  /** The project root of a terminal atelierd lists; null otherwise. */
  terminalProject(terminalId: string): string | null;
  /** e2e only: whether this read of the setup fails (asked only by a read that asks about the speech model). */
  statusFails?: () => boolean;
}

export function installVoiceIpc(svc: VoiceIpcService, deps: VoiceIpcDeps): void {
  // The sender first: an untrusted page's input is never even parsed.
  const on = (channel: string, fn: (e: IpcMainInvokeEvent, arg: unknown) => unknown) =>
    deps.handle(channel, (e, arg) => {
      if (!deps.isTrusted(e)) throw new Error('unauthorized sender');
      return fn(e, arg);
    });
  on(IPC.voiceStart, (e, arg): Promise<VoiceStartResult> | VoiceStartResult => {
    const { terminalId } = voiceStartSchema.parse(arg);
    const project = deps.terminalProject(terminalId);
    // A window starts voice only on a session of its own project (the welcome window, on any).
    const own = deps.projectOf(e.sender.id);
    if (project === null || (own !== null && own !== project)) return { ok: false, reason: 'not-claude' };
    return svc.start(terminalId);
  });
  on(IPC.voiceStop, () => { svc.stop('user'); });
  on(IPC.voiceMute, (_e, arg) => { svc.mute(voiceMuteSchema.parse(arg).muted); });
  on(IPC.voiceHold, (_e, arg) => { svc.hold(voiceHoldSchema.parse(arg).on); });
  on(IPC.voiceChoose, (_e, arg) => { const p = voiceChooseSchema.parse(arg); svc.choose(p.n, p.key); });
  on(IPC.voiceHush, () => { svc.hush(); });
  on(IPC.voiceShow, () => { svc.bringForward(); });
  on(IPC.voiceView, () => svc.view());
  on(IPC.voiceStatus, (_e, arg) => {
    const ask: { model?: boolean } = voiceStatusSchema.parse(arg) ?? {};
    if (ask.model !== false && deps.statusFails?.()) throw new Error('voice: the setup could not be read');
    return svc.status(ask);
  });
  on(IPC.voiceInstallModel, (_e, arg) => svc.installModel(voiceInstallSchema.parse(arg).lang));
  // The key goes in and is never read back: the status holds only whether one is saved.
  on(IPC.voiceSetKey, (_e, arg) => svc.setKey(voiceKeySchema.parse(arg).key));
  on(IPC.voiceRemoveKey, () => { svc.removeKey(); });
  on(IPC.voiceVoices, () => svc.voices());
  on(IPC.voiceTest, () => svc.test());
}

export interface VoiceWindow { send(channel: string, payload: unknown): void; isDestroyed(): boolean }

/**
 * The service's listeners: every window gets the view and the levels. Never throws: a window closing meanwhile, or the
 * list failing while the app quits, never breaks the conversation's bookkeeping.
 */
export function broadcastVoice(windows: () => readonly VoiceWindow[]): { view: (v: VoiceView) => void; level: (l: VoiceLevel) => void } {
  const to = (channel: string, payload: unknown) => {
    let list: readonly VoiceWindow[];
    try { list = windows(); } catch { return; }
    for (const w of list) {
      try { if (!w.isDestroyed()) w.send(channel, payload); } catch { /* gone: it asks for the view when it opens */ }
    }
  };
  return { view: (v) => to(IPC.evVoice, v), level: (l) => to(IPC.evVoiceLevel, l) };
}
