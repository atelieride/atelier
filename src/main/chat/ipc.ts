// The chat's channels: a trusted app page of a project window only (its pop-outs included), about that project's
// terminals, input parsed strictly. What a page showed ends with it.
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { IPC } from '@shared/api';
import type { TerminalInfo } from '@shared/protocol';
import type { z } from 'zod';
import {
  chatAnswerSchema, chatAroundSchema, chatDraftSchema, chatFindSchema, chatImageSchema, chatItemSchema, chatMarksSchema, chatMentionedSchema, chatModeSchema, chatNewerSchema, chatOlderSchema, chatOpenSchema, chatPastSchema, chatPictureSchema,
  chatSchema, chatSendSchema, chatSendWaitingSchema, chatStopSchema, chatTakeBackSchema
} from '../ipc-schemas';
import type { ChatHub } from './hub';
import type { PastConversations } from './past';
import type { ChatDoes } from './start';

export interface ChatIpcDeps {
  /** A window's project (pop-outs included); null for the welcome window. */
  projectOf(wcId: number): string | null;
  isTrusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean;
  handle(channel: string, fn: (e: IpcMainInvokeEvent, arg: unknown) => unknown): void;
  on(channel: string, fn: (e: IpcMainEvent, arg: unknown) => void): void;
  terminal(id: string): TerminalInfo | undefined;
  /** The chat's setting. */
  isOn(): boolean;
}

export function installChatIpc({ chats, does, past }: { chats: Pick<ChatHub, 'open' | 'close' | 'older' | 'newer' | 'around' | 'whole' | 'image' | 'marks' | 'find' | 'mentioned' | 'mentionedClose'>; does: ChatDoes; past: Pick<PastConversations, 'find' | 'is' | 'gone'> }, deps: ChatIpcDeps): void {
  const watched = new WeakSet<Electron.WebContents>();
  // The sender first: an untrusted page's input is never even parsed.
  const projectOf = (e: IpcMainInvokeEvent) => {
    const project = deps.projectOf(e.sender.id);
    if (!project || !deps.isTrusted(e)) throw new Error('unauthorized sender');
    return project;
  };
  /** Whether there is such a terminal; one of another project isn't that window's to ask about. */
  const isThere = (project: string, id: string) => {
    const t = deps.terminal(id);
    if (t && t.projectRoot !== project) throw new Error('terminal of another project');
    return t !== undefined;
  };
  const watch = (wc: Electron.WebContents) => {
    if (watched.has(wc)) return;
    watched.add(wc);
    const id = wc.id, gone = () => { chats.close(id); past.gone(id); };
    wc.once('destroyed', gone);
    wc.on('render-process-gone', gone);
    // A reload: the new page opens what it shows by itself.
    wc.on('did-navigate', gone);
  };
  deps.handle(IPC.chatOpen, (e, arg) => {
    const project = projectOf(e), { terminalId, from } = chatOpenSchema.parse(arg);
    if (!past.is(e.sender.id, project, terminalId) && !isThere(project, terminalId)) return null;
    watch(e.sender);
    return chats.open(e.sender.id, terminalId, from);
  });
  deps.handle(IPC.chatMentioned, (e, arg) => {
    const project = projectOf(e), { terminalId, next } = chatMentionedSchema.parse(arg);
    if (!past.is(e.sender.id, project, terminalId) && !isThere(project, terminalId)) return null;
    watch(e.sender);
    return chats.mentioned(e.sender.id, terminalId, next);
  });
  deps.on(IPC.chatMentionedClose, (e, arg) => {
    const p = deps.isTrusted(e) ? chatSchema.safeParse(arg) : null;
    if (p?.success) chats.mentionedClose(e.sender.id, p.data.terminalId);
  });
  deps.handle(IPC.chatPast, (e, arg) => {
    const project = projectOf(e), { sessionId, account } = chatPastSchema.parse(arg);
    watch(e.sender);
    return past.find(e.sender.id, project, sessionId, account);
  });
  deps.on(IPC.chatClose, (e, arg) => {
    const p = deps.isTrusted(e) ? chatSchema.safeParse(arg) : null;
    if (p?.success) chats.close(e.sender.id, p.data.terminalId);
  });
  // The rest of its reading only of a conversation that window has open: opening it was checked.
  deps.handle(IPC.chatOlder, (e, arg) => { projectOf(e); const o = chatOlderSchema.parse(arg); return chats.older(e.sender.id, o.terminalId, o.key, o.before); });
  deps.handle(IPC.chatNewer, (e, arg) => { projectOf(e); const o = chatNewerSchema.parse(arg); return chats.newer(e.sender.id, o.terminalId, o.key, o.after); });
  deps.handle(IPC.chatAround, (e, arg) => { projectOf(e); const o = chatAroundSchema.parse(arg); return chats.around(e.sender.id, o.terminalId, o.key, o.turn, o.row); });
  deps.handle(IPC.chatWhole, (e, arg) => { projectOf(e); const o = chatItemSchema.parse(arg); return chats.whole(e.sender.id, o.terminalId, o.key, o.item); });
  deps.handle(IPC.chatImage, (e, arg) => { projectOf(e); const o = chatImageSchema.parse(arg); return chats.image(e.sender.id, o.terminalId, o.key, o.image); });
  deps.handle(IPC.chatMarks, (e, arg) => { projectOf(e); const o = chatMarksSchema.parse(arg); return chats.marks(e.sender.id, o.terminalId, o.key, o.next); });
  deps.handle(IPC.chatFind, (e, arg) => { projectOf(e); const o = chatFindSchema.parse(arg); return chats.find(e.sender.id, o.terminalId, o.key, o.search); });

  /** What is done in a terminal. */
  const act = <T extends { terminalId: string }>(channel: string, schema: z.ZodType<T>, run: (o: T) => unknown) => deps.handle(channel, (e, arg) => {
    const project = projectOf(e), o = schema.parse(arg);
    return isThere(project, o.terminalId) && deps.isOn() ? run(o) : null;
  });
  act(IPC.chatSend, chatSendSchema, (o) => does.say(o.terminalId, o.message));
  act(IPC.chatStop, chatStopSchema, (o) => does.stop(o.terminalId, o.how));
  act(IPC.chatTakeBack, chatTakeBackSchema, (o) => does.takeBack(o.terminalId, o.key));
  act(IPC.chatMode, chatModeSchema, (o) => does.mode(o.terminalId, o.to));
  act(IPC.chatCloseMenu, chatSchema, (o) => does.closeMenu(o.terminalId));
  act(IPC.chatLeave, chatSchema, (o) => does.leave(o.terminalId));
  act(IPC.chatAnswer, chatAnswerSchema, (o) => does.answer(o.terminalId, o.n, o.answer));
  act(IPC.chatUnwait, chatSchema, (o) => does.unwait(o.terminalId));
  act(IPC.chatCommands, chatSchema, (o) => does.commands(o.terminalId));
  act(IPC.chatDraft, chatDraftSchema, (o) => does.draft(o.terminalId, o.take));
  act(IPC.chatKeepPicture, chatPictureSchema, (o) => does.keep(o.bytes));
  deps.on(IPC.chatSendWaiting, (e, arg) => {
    const project = deps.isTrusted(e) ? deps.projectOf(e.sender.id) : null, p = project ? chatSendWaitingSchema.safeParse(arg) : null;
    if (p?.success && deps.isOn() && deps.terminal(p.data.terminalId)?.projectRoot === project) does.send(p.data.terminalId, p.data.key);
  });
}
