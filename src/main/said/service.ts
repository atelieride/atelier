// What was said in the project's past conversations, for the palette: main lists the conversations, a worker thread
// reads and searches them, and goes when nobody has asked for a while.
import type { IpcMainInvokeEvent } from 'electron';
import { IPC } from '@shared/api';
import { saidQuery, type SaidAnswer } from '@shared/said';
import type { WrittenConversation } from '../claude-history';
import { claudeSaidSchema } from '../ipc-schemas';
import type { SaidFile } from './index';
import type { SaidAsk, SaidReply } from './worker';

export interface SaidWorker {
  postMessage(m: SaidAsk): void;
  on(ev: 'message' | 'error' | 'exit', cb: (x: unknown) => void): void;
  terminate(): Promise<number>;
}

export interface SaidDeps {
  /** The project's conversations, the latest first, with their transcripts. */
  conversations(project: string, limit: number): Promise<WrittenConversation[]>;
  /** Sessions the project's windows can't go to or resume: at work in another project's window, or being resumed. */
  elsewhere(project: string): ReadonlySet<string>;
  /** A new worker (the one bundled next to the main process). */
  spawn: () => SaidWorker;
  /** How long the worker stays after the last question (tests). */
  keepMs?: number;
}

/** Conversations searched, the latest: years of a busy project. */
const MAX_FILES = 2000;
const KEEP_MS = 3 * 60_000;
/** A list of conversations serves the questions of these moments: they come a key at a time. */
const LIST_MS = 5_000;
const NOTHING: SaidAnswer = { hits: [], done: true };

export class SaidService {
  private worker: SaidWorker | null = null;
  private readonly waiting = new Map<number, (a: SaidAnswer) => void>();
  private seq = 0;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private readonly listed = new Map<string, { at: number; files: Promise<SaidFile[]> }>();

  constructor(private readonly deps: SaidDeps) {}

  async ask(project: string, query: string): Promise<SaidAnswer> {
    if (!saidQuery(query)) return NOTHING;
    const files = await this.files(project);
    if (files.length === 0) return NOTHING;
    const { hits, done } = await this.search(project, files, query);
    const elsewhere = this.deps.elsewhere(project);
    return { hits: hits.filter((h) => !elsewhere.has(h.sessionId)), done };
  }

  private search(project: string, files: SaidFile[], query: string): Promise<SaidAnswer> {
    return new Promise((resolve) => {
      const id = ++this.seq;
      this.waiting.set(id, resolve);
      if (this.idle) { clearTimeout(this.idle); this.idle = null; }
      try { (this.worker ??= this.start()).postMessage({ id, project, files, query }); } catch { this.drop(); }
    });
  }

  private files(project: string): Promise<SaidFile[]> {
    const now = performance.now();
    const last = this.listed.get(project);
    if (last && now - last.at < LIST_MS) return last.files;
    const files = this.deps.conversations(project, MAX_FILES).then((list) =>
      list.map(({ sessionId, account, title, cwd, branch, path, mtimeMs, active }) => ({ sessionId, ...(account ? { account } : {}), title, cwd, branch, path, mtimeMs, ...(active ? { active } : {}) })));
    const listed = { at: now, files };
    this.listed.set(project, listed);
    files.catch(() => { if (this.listed.get(project) === listed) this.listed.delete(project); });
    return files;
  }

  private start(): SaidWorker {
    const w = this.deps.spawn();
    w.on('message', (m) => {
      const { id, hits, done } = m as SaidReply;
      this.waiting.get(id)?.({ hits, done });
      this.waiting.delete(id);
      if (this.waiting.size === 0) this.rest();
    });
    // One that fails answers nothing any more: the next question starts another.
    const gone = () => { if (this.worker === w) this.drop(); };
    w.on('error', gone);
    w.on('exit', gone);
    return w;
  }

  private rest(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.drop(), this.deps.keepMs ?? KEEP_MS);
    this.idle.unref?.();
  }

  private drop(): void {
    const w = this.worker;
    this.worker = null;
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    for (const answer of this.waiting.values()) answer(NOTHING);
    this.waiting.clear();
    this.listed.clear();
    void w?.terminate().catch(() => undefined);
  }
}

export interface SaidIpcDeps {
  projectOf(wcId: number): string | null;
  isTrusted(e: IpcMainInvokeEvent): boolean;
  handle(channel: string, fn: (e: IpcMainInvokeEvent, arg: unknown) => unknown): void;
}

/** A trusted app page of a project window only, about its own project; an untrusted page's input is never parsed. */
export function installSaidIpc(svc: Pick<SaidService, 'ask'>, deps: SaidIpcDeps): void {
  deps.handle(IPC.claudeSaid, (e, arg) => {
    const project = deps.projectOf(e.sender.id);
    if (!project || !deps.isTrusted(e)) throw new Error('unauthorized sender');
    return svc.ask(project, claudeSaidSchema.parse(arg).query);
  });
}
