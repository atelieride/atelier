#!/usr/bin/env node
// Fake `claude -p` for the voice's brain tests: the same stream-json protocol, scripted replies.
// FAKE_BRAIN_SCRIPT: JSON list of rules, the first whose `match` (a regex on the user message) fits is used:
//   { match, header, speech, delayMs, usage }  `header` is streamed as the first line, then after `delayMs` the speech, word by
//   word; `usage` replaces the default usage of the result. Without a matching rule the reply is {"speak":false}.
// An interrupt control request is answered with success and ends the turn in flight (after one more word of its speech,
// as a delta already on its way would) with an error_during_execution result.
// A rule with `exitAfter` makes the process exit (code 7) that many ms into the turn, before any result.
// Other rule options: `noNewline` streams the header with no line end after it (and no speech), as the real model does
// for a bare intent; `hang` never answers (no result); `error` ends the turn with an is_error result carrying that text;
// `huge` writes 1.2 MiB with no line end; `slowMs` holds the whole reply that long before anything of it is written, as
// a busy machine slows a process that has just started.
// FAKE_BRAIN_LOG: every message received is appended there as one JSON line, after one `env` line naming the entry
// point, the config dir and the working folder the process started with.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const rules = JSON.parse(process.env.FAKE_BRAIN_SCRIPT || '[]');
const log = (m) => { if (process.env.FAKE_BRAIN_LOG) appendFileSync(process.env.FAKE_BRAIN_LOG, `${JSON.stringify(m)}\n`); };
const out = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const delta = (text) => out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usage = { input_tokens: 3, cache_read_input_tokens: 100, cache_creation_input_tokens: 10, output_tokens: 5 };

log({ type: 'env', entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT, configDir: process.env.CLAUDE_CONFIG_DIR ?? null, cwd: process.cwd() });
out({ type: 'system', subtype: 'init' });

let cancelled = false;
let queue = Promise.resolve();

async function reply(text) {
  cancelled = false;
  const rule = rules.find((r) => new RegExp(r.match).test(text)) ?? { header: { speak: false } };
  if (rule.slowMs) await sleep(rule.slowMs);
  if (rule.exitAfter !== undefined) { await sleep(rule.exitAfter); process.exit(7); }
  if (rule.hang) return new Promise(() => {});
  if (rule.huge) { process.stdout.write('x'.repeat(1.2 * 1024 * 1024)); return new Promise(() => {}); }
  if (rule.error) { out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: rule.error, usage: { input_tokens: 0 } }); return; }
  delta(`${JSON.stringify(rule.header)}${rule.noNewline ? '' : '\n'}`);
  if (rule.speech) {
    await sleep(rule.delayMs ?? 0);
    for (const word of rule.speech.split(/(?<= )/)) {
      // Deltas already in flight when the interrupt lands still arrive: one more word, then the turn ends.
      delta(word);
      if (cancelled) break;
      await sleep(10);
    }
  }
  if (cancelled) out({ type: 'result', subtype: 'error_during_execution', is_error: true, usage: { input_tokens: 0, cache_read_input_tokens: 0 } });
  else out({ type: 'result', subtype: 'success', is_error: false, usage: rule.usage ?? usage });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  log(m);
  if (m.type === 'control_request' && m.request?.subtype === 'interrupt') {
    cancelled = true;
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { still_queued: [] } } });
  } else if (m.type === 'user') {
    const content = m.message.content;
    queue = queue.then(() => reply(typeof content === 'string' ? content : JSON.stringify(content)));
  }
});
