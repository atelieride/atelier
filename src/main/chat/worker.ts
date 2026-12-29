// The worker thread that reads the conversations windows look at (out/main/chat-worker.js): what it read stays in its
// memory, and goes with it. Nothing in it may need Electron: it runs as a plain Node worker.
import { parentPort } from 'node:worker_threads';
import { ChatReads, replyTo, type ChatMessage } from './reads';

const port = parentPort;
if (!port) throw new Error('This worker runs only as a worker thread.');
const reads = new ChatReads(Date.now);
port.on('message', (m: ChatMessage) => { void replyTo(reads, m).then((r) => port.postMessage(r)); });
