// The model Claude Code talks to in these checks: on this computer, with its answers written beforehand.
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Block = { type: 'text'; text: string } | { type: 'thinking'; text: string } | { type: 'tool_use'; name: string; input: Record<string, unknown> };
type Fail = 'busy' | 'cut' | 'cut-call' | 'limit';
/** One answer. `fails`: how it goes wrong before that, once each: the API has too much to do, or the connection goes after a few pieces of words, or of a call, or the account is at its limit for the next hour. `wait`: milliseconds before it begins; `pace`: from a piece to the next. */
export interface Step { blocks: Block[]; fails?: Fail[]; wait?: number; pace?: number }
/** What it does after a prompt that begins with these words: an answer for each step. */
export type Script = Record<string, (Block[] | Step)[]>;

interface Message { role: 'user' | 'assistant'; content: string | { type: string; text?: string }[] }
interface Asked { model: string; stream?: boolean; tools?: unknown[]; messages: Message[] }

export const say = (text: string): Block => ({ type: 'text', text });
export const think = (text: string): Block => ({ type: 'thinking', text });
export const run = (command: string, description: string, more: object = {}): Block => ({ type: 'tool_use', name: 'Bash', input: { command, description, ...more } });

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const chunks = (s: string, size: number) => s.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) ?? [];

/** What a person or an agent's caller wrote in a message: not what Claude Code puts beside it. */
function wordsOf(m: Message): string[] {
  if (m.role !== 'user') return [];
  const all = typeof m.content === 'string' ? [m.content] : m.content.map((b) => b.text ?? '');
  return all.map((t) => t.replace(/<(system-reminder|local-command-[a-z]+|command-[a-z]+)>[\s\S]*?<\/\1>/g, '').trim());
}

export async function model(script: Script): Promise<{ url: string; close(): void }> {
  const failed = new Map<string, number>();
  let ids = 0;
  const id = (prefix: string) => `${prefix}_made${String(++ids).padStart(18, '0')}`;

  /** The answer to give now, and how many times it went wrong before. */
  function next(asked: Asked): { step: Step; key: string } {
    // Not the conversation: a title, a summary.
    if (!asked.tools?.length) return { step: { blocks: [say('{"title":"Made up","isNewTopic":false}')] }, key: '' };
    const starts = Object.keys(script), at = asked.messages.findLastIndex((m) => wordsOf(m).some((w) => starts.some((s) => w.startsWith(s))));
    if (at < 0) return { step: { blocks: [say('Nothing is written for this.')] }, key: '' };
    const prompt = starts.find((s) => wordsOf(asked.messages[at]!).some((w) => w.startsWith(s)))!, n = asked.messages.slice(at).filter((m) => m.role === 'assistant').length;
    const step = script[prompt]![n] ?? [say('Ok.')];
    // The file Claude Code wants its plan in is named in what it tells the model. As it stands in JSON, and goes in it again.
    const plan = /((?:[A-Za-z]:|\/)[^" ]+[\\/]plans[\\/]+[^"\\/ ]+\.md)/.exec(JSON.stringify(asked.messages))?.[1] ?? '';
    const written = JSON.parse(JSON.stringify(Array.isArray(step) ? { blocks: step } : step).replaceAll('PLANFILE', plan)) as Step;
    return { step: written, key: `${prompt}/${n}` };
  }

  async function stream(res: ServerResponse, asked: Asked, step: Step, how?: Fail): Promise<void> {
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const usage = { input_tokens: 1200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 }, pace = step.pace ?? 4;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'request-id': id('req') });
    send('message_start', { message: { id: id('msg'), type: 'message', role: 'assistant', model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage } });
    for (const [index, b] of step.blocks.entries()) {
      send('content_block_start', { index, content_block: b.type === 'text' ? { type: 'text', text: '' } : b.type === 'thinking' ? { type: 'thinking', thinking: '', signature: '' } : { type: 'tool_use', id: id('toolu'), name: b.name, input: {} } });
      const pieces = b.type === 'tool_use' ? chunks(JSON.stringify(b.input), 16).map((partial_json) => ({ type: 'input_json_delta', partial_json }))
        : b.type === 'text' ? chunks(b.text, 7).map((text) => ({ type: 'text_delta', text })) : chunks(b.text, 12).map((thinking) => ({ type: 'thinking_delta', thinking }));
      for (const [i, delta] of pieces.entries()) {
        send('content_block_delta', { index, delta });
        // A timer takes at least 15 ms on Windows, and there may be thousands of these.
        if (pace > 0) await sleep(pace); else if (i % 50 === 0) await sleep(0);
        if (how === (b.type === 'text' ? 'cut' : b.type === 'tool_use' ? 'cut-call' : null) && i === 4) { res.destroy(); return; }
      }
      if (b.type === 'thinking') send('content_block_delta', { index, delta: { type: 'signature_delta', signature: 'bWFkZQ==' } });
      send('content_block_stop', { index });
    }
    send('message_delta', { delta: { stop_reason: step.blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 180 } });
    send('message_stop', {});
    res.end();
  }

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const json = (status: number, o: object) => { res.writeHead(status, { 'content-type': 'application/json', 'request-id': id('req') }); res.end(JSON.stringify(o)); };
    const path = req.url!.split('?')[0]!;
    if (path.endsWith('/count_tokens')) { json(200, { input_tokens: 1000 }); return; }
    if (req.method !== 'POST' || !path.endsWith('/v1/messages')) { json(404, { type: 'error', error: { type: 'not_found_error', message: 'Not here' } }); return; }
    const asked = JSON.parse(raw) as Asked, { step, key } = next(asked), n = failed.get(key) ?? 0, how = step.fails?.[n];
    if (how) failed.set(key, n + 1);
    if (how === 'busy') { json(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }); return; }
    if (how === 'limit') {
      const reset = String(Math.floor(Date.now() / 1000) + 3600);
      res.writeHead(429, { 'content-type': 'application/json', 'request-id': id('req'), 'retry-after': '3600', 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-reset': reset, 'anthropic-ratelimit-unified-representative-claim': 'five_hour', 'anthropic-ratelimit-unified-5h-status': 'rejected', 'anthropic-ratelimit-unified-5h-reset': reset, 'anthropic-ratelimit-unified-5h-utilization': '1' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'This one has had enough' } }));
      return;
    }
    await sleep(step.wait ?? 0);
    if (asked.stream) { await stream(res, asked, step, how); return; }
    json(200, { id: id('msg'), type: 'message', role: 'assistant', model: asked.model, stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 }, content: step.blocks.filter((b) => b.type === 'text') });
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', () => r()); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
