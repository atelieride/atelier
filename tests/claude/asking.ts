// What the checks of Claude Code's requests have in common: what makes it ask, and what came of that.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Ask } from '@shared/chat/asks';
import { expect } from 'vitest';
import { chat, type Chat } from './chat';
import { run, say, type Block } from './model';

export const use = (name: string, input: Record<string, unknown>): Block => ({ type: 'tool_use', name, input });
/** Something that is asked about in any mode, and leaves its mark in the project. */
export const mark = (name: string) => run(`sh -c 'echo made >> ${name}.txt'`, `Make ${name}`);
export const Q = (question: string, labels: string[], multiSelect = false) => ({ question, header: question.slice(0, 6), options: labels.map((label) => ({ label, description: `${label}, then` })), multiSelect });
/** Its plan is written first, in the file it was told. */
export const plans = (md: string, ...then: Block[][]) => [[say('I write it down.'), use('Write', { file_path: 'PLANFILE', content: md })], [use('ExitPlanMode', {})], ...then];

export const made = (c: Chat, file: string) => { const path = join(c.project, file); return existsSync(path) ? readFileSync(path, 'utf8').split('\n').length - 1 : 0; };
/** What Claude was told of each call of a tool, in the order it made them. */
export const results = (c: Chat, tool: string) => {
  const blocks = c.transcript().flatMap((r) => (Array.isArray(r.message?.content) ? r.message.content as { type: string; id?: string; name?: string; tool_use_id?: string; content?: unknown }[] : []));
  return blocks.filter((b) => b.type === 'tool_use' && b.name === tool).map((b) => { const is = blocks.find((x) => x.type === 'tool_result' && x.tool_use_id === b.id)?.content; return is === undefined ? null : typeof is === 'string' ? is : JSON.stringify(is); });
};
export const command = (a: Ask) => (a.k === 'permission' && a.what.t === 'run' ? a.what.command : a.k);
/** Its dialog about that is on its screen, and has been long enough to take a key. An older form's last option has a rule of its own above it. */
export const drawn = async (c: Chat, words: RegExp) => {
  await c.until(`a dialog with "${words.source}"`, () => { const [above = '', last = ''] = c.screen().split(/^[─▔]{20,}.*$/m).slice(-2), at = /❯ 1\. /.test(last) ? last : above; return /❯ 1\. /.test(at) && words.test(at); });
  await c.sleep(600);
};
/** What came of the calls of a tool, once so many have come to something. */
export const came = (c: Chat, tool: string, n: number) => c.until(`what came of ${n} calls`, () => { const all = results(c, tool); return all.length === n && all.every((r) => r !== null) && all; });
export const OK = { ok: true };
/** The last turn is over that way. */
export const ends = (c: Chat, how: string) => c.until(`its turn is ${how}`, async () => (await c.view()).turns.at(-1)?.end?.how === how);
/** What the rows of the last turn say of who let each of its calls go: for how long, or no, with the words of it. */
export const decided = async (c: Chat) => (await c.view()).turns.at(-1)!.items.flatMap((i) => (i.k !== 'tool' ? [] : !i.decision ? ['-'] : [`${i.decision.by} ${i.decision.yes ?? 'no'}${i.decision.words ? `: ${i.decision.words}` : ''}`]));
/** A session whose chat a window has open. */
export async function open(o: Parameters<typeof chat>[0]): Promise<Chat> { const c = await chat(o); await c.view(); return c; }
export const goes = async (c: Chat, text: string) => { expect(await c.say(text)).toMatchObject(OK); };
