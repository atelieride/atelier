// The chat's channels: a trusted app page of a project window only (its pop-outs included), about that project's
// terminals, input parsed strictly. What a page showed ends with it.
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { IPC } from '@shared/api';
import type { TerminalInfo } from '@shared/protocol';
import { chatImageSchema, chatItemSchema, chatOlderSchema, chatOpenSchema, chatSchema } from '../ipc-schemas';
import type { ChatHub } from './hub';

export interface ChatIpcDeps {
  /** A window's project (pop-outs included); null for the welcome window. */
  projectOf(wcId: number): string | null;
  isTrusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean;
  handle(channel: string, fn: (e: IpcMainInvokeEvent, arg: unknown) => unknown): void;
  on(channel: string, fn: (e: IpcMainEvent, arg: unknown) => void): void;
  terminal(id: string): TerminalInfo | undefined;
}

export function installChatIpc(hub: Pick<ChatHub, 'open' | 'close' | 'older' | 'whole' | 'image'>, deps: ChatIpcDeps): void {
  const watched = new WeakSet<Electron.WebContents>();
  // The sender first: an untrusted page's input is never even parsed.
  const projectOf = (e: IpcMainInvokeEvent) => {
    const project = deps.projectOf(e.sender.id);
    if (!project || !deps.isTrusted(e)) throw new Error('unauthorized sender');
    return project;
  };
  const watch = (wc: Electron.WebContents) => {
    if (watched.has(wc)) return;
    watched.add(wc);
    const id = wc.id, gone = () => hub.close(id);
    wc.once('destroyed', gone);
    wc.on('render-process-gone', gone);
    // A reload: the new page opens what it shows by itself.
    wc.on('did-navigate', gone);
  };
  deps.handle(IPC.chatOpen, (e, arg) => {
    const project = projectOf(e), { terminalId, from } = chatOpenSchema.parse(arg), t = deps.terminal(terminalId);
    if (!t) return null;
    if (t.projectRoot !== project) throw new Error('terminal of another project');
    watch(e.sender);
    return hub.open(e.sender.id, terminalId, from);
  });
  deps.on(IPC.chatClose, (e, arg) => {
    const p = deps.isTrusted(e) ? chatSchema.safeParse(arg) : null;
    if (p?.success) hub.close(e.sender.id, p.data.terminalId);
  });
  // The rest only of a conversation that window has open: opening it was checked.
  deps.handle(IPC.chatOlder, (e, arg) => { projectOf(e); const o = chatOlderSchema.parse(arg); return hub.older(e.sender.id, o.terminalId, o.key, o.before); });
  deps.handle(IPC.chatWhole, (e, arg) => { projectOf(e); const o = chatItemSchema.parse(arg); return hub.whole(e.sender.id, o.terminalId, o.key, o.item); });
  deps.handle(IPC.chatImage, (e, arg) => { projectOf(e); const o = chatImageSchema.parse(arg); return hub.image(e.sender.id, o.terminalId, o.key, o.image); });
}
