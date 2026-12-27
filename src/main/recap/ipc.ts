import type { IpcMainInvokeEvent } from 'electron';
import { IPC } from '@shared/api';
import type { Away } from '@shared/recap/types';
import { claudeRecapSchema } from '../ipc-schemas';
import type { RecapService } from './service';

// Recap's channels: a trusted app page of a project window only, about its own project.

export interface RecapIpcDeps {
  /** The last absence, as Recap opens on it. */
  away(): Away | null;
  projectOf(wcId: number): string | null;
  isTrusted(e: IpcMainInvokeEvent): boolean;
  handle(channel: string, fn: (e: IpcMainInvokeEvent, arg: unknown) => unknown): void;
  now(): number;
}

/** No further back than this, whatever is asked: a recap is of the last days. */
export const RECAP_MAX_MS = 8 * 24 * 3600_000;

/** An absence with its start no further back than what is read: what the sheet says it shows is what it shows. */
const within = (away: Away | null, now: number): Away | null => away && { ...away, from: Math.max(away.from, now - RECAP_MAX_MS) };

export function installRecapIpc(svc: Pick<RecapService, 'read'>, deps: RecapIpcDeps): void {
  // The sender first: an untrusted page's input is never even parsed.
  const project = (e: IpcMainInvokeEvent) => {
    const p = deps.projectOf(e.sender.id);
    if (!p || !deps.isTrusted(e)) throw new Error('unauthorized sender');
    return p;
  };
  deps.handle(IPC.claudeRecap, (e, arg) => {
    const p = project(e);
    return svc.read(p, Math.max(claudeRecapSchema.parse(arg).since, deps.now() - RECAP_MAX_MS));
  });
  deps.handle(IPC.claudeRecapAway, (e) => { project(e); return within(deps.away(), deps.now()); });
}
