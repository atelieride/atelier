// What a session shows of what went in.
import type { Claude } from './claude';

/** A picture of 16 by 16, all of one color. */
export const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFElEQVR4nGOoIBEwjGoY1TB8NQAAY1loECb4YI4AAAAASUVORK5CYII=', 'base64');

/** What was said to Claude, in its transcript. */
export const prompts = (c: Claude) => c.transcript().flatMap((r) => (r.type === 'user' && !r.isMeta ? [typeof r.message?.content === 'string' ? r.message.content : r.message?.content.find((b) => b.type === 'text')?.text ?? ''] : [])).filter(Boolean);
/** What was said to it while it worked. */
export const queued = (c: Claude) => c.transcript().flatMap((r) => (r.attachment?.type === 'queued_command' ? [r.attachment.prompt] : []));
export const status = (c: Claude) => c.said.findLast((m) => m.t === 'state' || m.t === 'now')?.status;
export const mode = (c: Claude) => { const m = c.said.findLast((x) => x.t === 'mode' || (x.t === 'now' && x.mode !== undefined)); return m && 'mode' in m ? m.mode : undefined; };
export const rest = (c: Claude) => c.until('it rests', () => status(c) === 'idle', 30_000);
export const box = async (c: Claude) => (await c.order({ t: 'read' })).text;
