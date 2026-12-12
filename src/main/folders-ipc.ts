// A window's extra folders: the IPC. Every handler checks the sender is an app page of a project window (pop-outs and the
// welcome window get nothing) and parses its input with a strict schema; the window is always the sender's own. No
// handler takes a folder to add from the page: an add comes from main's open panel, or from main's question after a
// folder was dropped on Files (the page answers by a one-time token, never naming the path).
import { randomBytes } from 'node:crypto';
import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '@shared/api';
import type { AddResult } from '@shared/folders';
import type { MovePart, MoveResult } from '@shared/popout';
import { foldersColorSchema, foldersDropAnswerSchema, foldersMoveOutSchema, foldersPathSchema, foldersTokenSchema } from './ipc-schemas';
import type { WindowFolders } from './folders-service';
import type { WindowKind } from './popout-wiring';

type Sender = Pick<IpcMainInvokeEvent, 'sender'>;

/** How long a dropped folder's question can be answered. */
export const DROP_MS = 2 * 60_000;

interface Drop { wcId: number; root: string; path: string; at: number }

/** Folders dropped on a window's Files view, held by main behind one-time tokens while the page asks. */
export class FolderDrops {
  private readonly held = new Map<string, Drop>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Holds `path`, dropped on window `wcId` of project `root`; the token the page answers with. */
  offer(wcId: number, root: string, path: string): string {
    this.prune();
    const token = randomBytes(18).toString('base64url');
    this.held.set(token, { wcId, root, path, at: this.now() });
    return token;
  }

  /** The folder behind `token`, once, for the window it was dropped on and within DROP_MS; else null. */
  take(wcId: number, token: string): { root: string; path: string } | null {
    const d = this.held.get(token);
    if (!d || d.wcId !== wcId) return null;
    this.held.delete(token);
    return this.now() - d.at > DROP_MS ? null : { root: d.root, path: d.path };
  }

  /** The window closed (or reloaded): its questions die. */
  dropWindow(wcId: number): void {
    for (const [k, d] of this.held) if (d.wcId === wcId) this.held.delete(k);
  }

  private prune(): void {
    const now = this.now();
    for (const [k, d] of this.held) if (now - d.at > DROP_MS) this.held.delete(k);
  }
}

export interface FoldersIpcHost {
  isTrusted(e: Sender): boolean;
  kindOf(wcId: number): WindowKind | undefined;
  projectOf(wcId: number): string | null;
  folders: Pick<WindowFolders, 'add' | 'remove' | 'undo' | 'recolor' | 'info'>;
  /** Main's open panel for a folder to add to window `wcId`; null when canceled. */
  choose(wcId: number): Promise<string | null>;
  /** Opens a folder in a window of its own. */
  openOwn(path: string): void;
  /** Remove › Move to …: what uses one of window `wcId`'s folders (`root`'s) goes to its home window, then it leaves. */
  moveOut(wcId: number, root: string, r: { path: string; parts: MovePart[] }): Promise<{ moved: string[]; result: MoveResult }>;
  drops: FolderDrops;
}

const NOT_MOVED = { moved: [], result: { ok: false, reason: 'failed' } as MoveResult };

export function installFoldersIpc(host: FoldersIpcHost): void {
  /** The sender's project, when it is an app page of a project window. */
  const rootOf = (e: Sender): string | null => {
    if (!host.isTrusted(e) || host.kindOf(e.sender.id) !== 'project') return null;
    return host.projectOf(e.sender.id);
  };

  ipcMain.handle(IPC.foldersAdd, async (e): Promise<AddResult | { canceled: true } | null> => {
    const root = rootOf(e);
    if (!root) return null;
    const path = await host.choose(e.sender.id);
    if (path === null) return { canceled: true };
    // The window may have closed while the panel was open.
    return host.projectOf(e.sender.id) === root ? host.folders.add(root, path) : null;
  });

  ipcMain.handle(IPC.foldersRemove, (e, arg) => {
    const root = rootOf(e);
    if (!root) return null;
    return host.folders.remove(root, foldersPathSchema.parse(arg).path);
  });

  ipcMain.handle(IPC.foldersUndo, (e, arg) => {
    const root = rootOf(e);
    if (!root) return null;
    return host.folders.undo(root, foldersTokenSchema.parse(arg).token);
  });

  ipcMain.handle(IPC.foldersColor, (e, arg) => {
    const root = rootOf(e);
    if (!root) return null;
    const { path, color } = foldersColorSchema.parse(arg);
    return host.folders.recolor(root, path, color);
  });

  // Remove › Move to …: one of the sender window's extra folders, as main lists it, and its parts.
  ipcMain.handle(IPC.foldersMoveOut, async (e, arg) => {
    const root = rootOf(e);
    if (!root) return null;
    const r = foldersMoveOutSchema.safeParse(arg);
    if (!r.success || !host.folders.info(root).some((f) => f.path === r.data.path)) return NOT_MOVED;
    return host.moveOut(e.sender.id, root, r.data);
  });

  // Open in Its Own Window: one of the sender window's extra folders, as main lists it.
  ipcMain.handle(IPC.foldersOpenOwn, (e, arg): boolean | null => {
    const root = rootOf(e);
    if (!root) return null;
    const { path } = foldersPathSchema.parse(arg);
    const folder = host.folders.info(root).find((f) => f.path === path);
    if (!folder) return false;
    host.openOwn(folder.path);
    return true;
  });

  ipcMain.handle(IPC.foldersDropAnswer, (e, arg): AddResult | null => {
    const root = rootOf(e);
    if (!root) return null;
    const { token, choice } = foldersDropAnswerSchema.parse(arg);
    const held = host.drops.take(e.sender.id, token);
    if (!held || held.root !== root) return null;
    if (choice === 'add') return host.folders.add(root, held.path);
    if (choice === 'own-window') host.openOwn(held.path);
    return null;
  });
}
