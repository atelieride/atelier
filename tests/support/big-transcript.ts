// A long conversation, written as Claude Code writes them: for the tests that say how fast one is read. Seeded: the same
// numbers give the same file.
import { closeSync, openSync, writeSync } from 'node:fs';

/** `turns` prompts with what Claude did after each, about `bytes` long in all; gives the prompts back. `names`: Claude's answers name files and pages. */
export function bigTranscript(file: string, o: { turns: number; bytes: number; seed?: number; names?: boolean }): string[] {
  let x = o.seed ?? 7;
  const random = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; };
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const WORDS = 'the cart total reads each line then adds the discount by tier and the tax once at the end so a price never drifts'.split(' ');
  const words = (n: number) => Array.from({ length: n }, () => pick(WORDS)).join(' ');
  let n = 0, at = Date.parse('2026-11-25T08:00:00.000Z'), parent: string | null = null;
  const lines: string[] = [];
  const add = (o2: Record<string, unknown>) => {
    const uuid = `line-${String(++n).padStart(7, '0')}`;
    at += 400 + Math.floor(random() * 3000);
    lines.push(JSON.stringify({ parentUuid: parent, isSidechain: false, ...o2, uuid, timestamp: new Date(at).toISOString(), cwd: '/Users/me/shop', sessionId: 'big', version: '2.1.358' }));
    parent = uuid;
  };
  const says = (block: Record<string, unknown>) => add({ type: 'assistant', message: { id: `msg_${n}`, role: 'assistant', model: 'claude-sonnet-5-6', content: [block] } });
  const answer = (id: string, content: string, toolUseResult: unknown) => add({ type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content }] }, toolUseResult });
  const each = Math.max(2000, Math.floor(o.bytes / o.turns));
  const prompts: string[] = [];
  const fd = openSync(file, 'w');
  try {
    for (let t = 0; t < o.turns; t++) {
      const text = `${t + 1}. ${words(12)}`;
      prompts.push(text);
      add({ type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' }, promptSource: 'typed' });
      says({ type: 'thinking', thinking: '', signature: words(20) });
      says({ type: 'text', text: `I look at **${pick(WORDS)}** first.\n\n- ${words(8)}\n- \`${words(2)}\`` });
      // What takes the room in a real one: files read and outputs, a few big ones for each turn.
      const steps = 3 + Math.floor(random() * 5), room = Math.floor((each - 1500) / steps / 1.45);
      for (let s = 0; s < steps; s++) {
        const id = `toolu_${t}_${s}`, body = Array.from({ length: Math.max(1, Math.floor(room / 60)) }, (_, i) => `${i + 1}\t${words(9)}`).join('\n');
        if (s % 3 === 0) { says({ type: 'tool_use', id, name: 'Read', input: { file_path: `/Users/me/shop/src/${pick(WORDS)}.ts` } }); answer(id, body, { type: 'text', file: { filePath: '/Users/me/shop/src/a.ts', content: body, numLines: 40, startLine: 1, totalLines: 40 } }); }
        else if (s % 3 === 1) { says({ type: 'tool_use', id, name: 'Bash', input: { command: `npx vitest run ${pick(WORDS)}`, description: words(5) } }); answer(id, body, { stdout: body, stderr: '', interrupted: false, isImage: false }); }
        else {
          says({ type: 'tool_use', id, name: 'Edit', input: { file_path: `/Users/me/shop/src/${pick(WORDS)}.ts`, old_string: words(20), new_string: words(24) } });
          answer(id, 'The file has been updated.', { filePath: '/Users/me/shop/src/a.ts', originalFile: body, structuredPatch: [{ oldStart: 3, oldLines: 2, newStart: 3, newLines: 2, lines: [` ${words(6)}`, `-${words(6)}`, `+${words(7)}`] }] });
        }
      }
      says({ type: 'text', text: `## Done\n\n${words(60)}${o.names ? `\n\n- \`src/${pick(WORDS)}/${pick(WORDS)}.ts:${t + 1}\`: ${words(12)}\n- [${words(3)}](src/${pick(WORDS)}.ts) and [${words(4)}](https://example.com/${pick(WORDS)}/${t % 400})` : ''}\n\n\`\`\`ts\nexport const ${pick(WORDS)} = ${t};\n\`\`\`` });
      add({ type: 'system', subtype: 'turn_duration', durationMs: 20_000 });
      if (lines.length > 200) { writeSync(fd, `${lines.join('\n')}\n`); lines.length = 0; }
    }
    if (lines.length > 0) writeSync(fd, `${lines.join('\n')}\n`);
  } finally { closeSync(fd); }
  return prompts;
}
