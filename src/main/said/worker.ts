// The worker thread that searches what was said (out/main/said-worker.js): the messages of the conversations it was
// asked about stay in its memory, and go with it. Nothing in it may need Electron: it runs as a plain Node worker.
import { parentPort } from 'node:worker_threads';
import type { SaidAnswer } from '@shared/said';
import { SaidIndexes, type SaidFile } from './index';

export interface SaidAsk { id: number; project: string; files: SaidFile[]; query: string }
export interface SaidReply extends SaidAnswer { id: number }

/** An answer waits this long for conversations still to be read, then says what there is. */
const WAIT_MS = 400;

const port = parentPort;
if (!port) throw new Error('This worker runs only as a worker thread.');
const indexes = new SaidIndexes();
port.on('message', (m: SaidAsk) => { void indexes.of(m.project).ask(m.files, m.query, WAIT_MS).then((a) => port.postMessage({ id: m.id, ...a } satisfies SaidReply)); });
