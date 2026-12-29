import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { callRow, mcpName, outputOf, toolEnd, toolWhat, WHOLE } from './tool';
import type { ToolWhat } from './types';

type Obj = Record<string, unknown>;
const ended = (what: ToolWhat, content: unknown, result: unknown = undefined, failed = false) => toolEnd(what, { content, result, failed });
/** A call and its result as Claude Code wrote them (tests/fixtures/chat). */
function recorded(file: string, name: string, nth = 0): { input: Obj; content: unknown; result: unknown; failed: boolean } {
  const lines = readFileSync(`tests/fixtures/chat/${file}.jsonl`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Obj);
  const blocks = lines.flatMap((l) => { const c = (l.message as Obj | undefined)?.content; return Array.isArray(c) ? (c as Obj[]).map((b) => ({ b, l })) : []; });
  const call = blocks.filter(({ b }) => b.type === 'tool_use' && b.name === name)[nth]!.b;
  const { b, l } = blocks.find(({ b }) => b.type === 'tool_result' && b.tool_use_id === call.id)!;
  return { input: call.input as Obj, content: b.content, result: l.toolUseResult, failed: b.is_error === true };
}
const run = (file: string, name: string, nth = 0) => { const r = recorded(file, name, nth); return toolEnd(toolWhat(name, r.input), r); };

describe('files', () => {
  test('read: the lines asked for, then those read; nothing when it is the whole file', () => {
    expect(toolWhat('Read', { file_path: '/a/b.ts' })).toEqual({ t: 'read', path: '/a/b.ts', from: null, to: null, media: null });
    const part = toolWhat('Read', { file_path: '/a/b.ts', offset: 10, limit: 20 });
    expect(part).toMatchObject({ from: 10, to: 29 });
    expect(ended(part, '…', { type: 'text', file: { filePath: '/a/b.ts', numLines: 12, startLine: 10, totalLines: 21 } })).toMatchObject({ status: 'ok', why: null, what: { from: 10, to: 21 } });
    expect(ended(toolWhat('Read', { file_path: '/a/b.ts', limit: 200 }), '…', { type: 'text', file: { numLines: 21, startLine: 1, totalLines: 21 } }).what).toMatchObject({ from: null, to: null });
    expect(run('permissions', 'Read')).toEqual({ what: { t: 'read', path: '/Users/me/shop/hello.txt', from: null, to: null, media: null }, status: 'ok', why: null });
  });

  test('read: pictures, PDFs and notebooks, by name and by what came back', () => {
    expect(toolWhat('Read', { file_path: '/a/shot.PNG' })).toMatchObject({ media: 'image' });
    expect(toolWhat('Read', { file_path: '/a/spec.pdf' })).toMatchObject({ media: 'pdf' });
    expect(toolWhat('Read', { file_path: '/a/n.ipynb' })).toMatchObject({ media: 'notebook' });
    expect(ended(toolWhat('Read', { file_path: '/a/shot' }), [], { type: 'image', file: { base64: '' } }).what).toMatchObject({ media: 'image' });
  });

  test('edit: the lines it is about to change, then the diff with its place in the file', () => {
    expect(toolWhat('Edit', { file_path: '/a/b.ts', old_string: 'one\ntwo\n', new_string: 'one\n2\n' })).toEqual({
      t: 'edit', path: '/a/b.ts', made: false, added: null, removed: null, cut: false, plan: false, hunks: [{ oldStart: 0, newStart: 0, lines: [' one', '-two', '+2'] }]
    });
    expect(run('permissions', 'Edit')).toEqual({ status: 'ok', why: null, what: {
      t: 'edit', path: '/Users/me/shop/hello.txt', made: false, added: 1, removed: 1, cut: false, plan: false, hunks: [{ oldStart: 1, newStart: 1, lines: ['-Hello, world!', '+Hello, there!', ' This file is for edit tests.'] }]
    } });
  });

  test('edit: a long piece of the file given to change two lines of it is those, with a few around', () => {
    const of = (a: string, b: string) => { const w = toolWhat('Edit', { file_path: '/a', old_string: a, new_string: b }); return w.t === 'edit' ? w.hunks.map((h) => h.lines) : null; };
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`), put = (at: number, s: string) => { const l = [...lines]; l[at] = s; return l.join('\r\n'); };
    expect(of(lines.join('\n'), put(20, 'new'))).toEqual([[' line 17', ' line 18', ' line 19', '-line 20', '+new', ' line 21', ' line 22', ' line 23']]);
    expect(of(put(2, 'was'), put(25, 'is'))).toEqual([
      [' line 0', ' line 1', '-was', '+line 2', ' line 3', ' line 4', ' line 5'], [' line 22', ' line 23', ' line 24', '-line 25', '+is', ' line 26', ' line 27', ' line 28']
    ]);
    expect(of('', 'all\nnew')).toEqual([['+all', '+new']]);
    expect(of('a\n\nb', 'a\nb')).toEqual([[' a', '-', ' b']]);
    // Long, and hardly the same: as it was given, without looking further.
    const long = (x: string) => Array.from({ length: 500 }, (_, i) => (i % 2 ? `same ${i}` : `${x} ${i}`)).join('\n');
    const [all] = of(long('was'), long('is'))!;
    expect([all![0], all![1], all!.length]).toEqual(['-was 0', '-same 1', 400]);
  });

  test('write: a new file is all its lines; one written again is what changed in it', () => {
    expect(run('permissions', 'Write').what).toMatchObject({ made: true, added: 3, removed: 0, hunks: [{ oldStart: 0, newStart: 1, lines: ['+# Notes', '+', '+One line.'] }] });
    const again = ended(toolWhat('Write', { file_path: '/a/b.ts', content: 'x\n' }), 'ok', { type: 'update', filePath: '/a/b.ts', content: 'x\n', structuredPatch: [{ oldStart: 3, newStart: 3, lines: ['-y', '+x'] }] });
    expect(again.what).toMatchObject({ made: false, added: 1, removed: 1, hunks: [{ oldStart: 3, newStart: 3, lines: ['-y', '+x'] }] });
    // Written as it was.
    expect(ended(toolWhat('Write', { file_path: '/a/b.ts', content: 'x\n' }), 'ok', { type: 'update', content: 'x\n', structuredPatch: [] }).what).toMatchObject({ made: false, added: 0, removed: 0, hunks: [] });
  });

  test('several edits in one call, a cell of a notebook', () => {
    expect(toolWhat('MultiEdit', { file_path: '/a/b.ts', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: '' }] })).toMatchObject({ t: 'edit', hunks: [{ lines: ['-a', '+b'] }, { lines: ['-c'] }] });
    expect(toolWhat('NotebookEdit', { notebook_path: '/a/n.ipynb', new_source: 'x = 1' })).toMatchObject({ t: 'edit', path: '/a/n.ipynb', hunks: [{ lines: ['+x = 1'] }] });
  });

  test('a long diff is cut, its counts are of all of it', () => {
    const lines = Array.from({ length: 900 }, (_, i) => `+line ${i}`);
    const { what } = ended(toolWhat('Edit', { file_path: '/a', old_string: 'a', new_string: 'b' }), 'ok', { structuredPatch: [{ oldStart: 1, newStart: 1, lines: lines.slice(0, 300) }, { oldStart: 400, newStart: 700, lines: lines.slice(300) }] });
    expect(what).toMatchObject({ added: 900, removed: 0, cut: true });
    expect((what as Extract<ToolWhat, { t: 'edit' }>).hunks.map((h) => h.lines.length)).toEqual([300, 100]);
    const wide = toolWhat('Write', { file_path: '/a', content: `${'x'.repeat(9000)}\ny` }) as Extract<ToolWhat, { t: 'edit' }>;
    expect(wide.hunks[0]!.lines.map((l) => l.length)).toEqual([2001, 2]);
  });

  test('Claude\'s own plan is no file of the project', () => {
    for (const path of ['/Users/me/.claude/plans/a-b.md', '/Users/me/.claude-work/plans/a-b.md', 'C:\\Users\\me\\.claude\\plans\\a-b.md']) expect(toolWhat('Write', { file_path: path, content: 'x' }), path).toMatchObject({ plan: true });
    for (const path of ['/Users/me/shop/plans/a-b.md', '/Users/me/.claude/skills/plans.md']) expect(toolWhat('Write', { file_path: path, content: 'x' }), path).toMatchObject({ plan: false });
  });
});

describe('searches', () => {
  test('what for and where; what was found, in the unit asked for', () => {
    const files = toolWhat('Grep', { pattern: 'total', path: '/a/src' });
    expect(files).toEqual({ t: 'search', words: 'total', where: '/a/src', found: null, unit: 'file' });
    expect(ended(files, 'Found 2 files', { mode: 'files_with_matches', numFiles: 2, filenames: ['a', 'b'] }).what).toMatchObject({ found: 2, unit: 'file' });
    expect(ended(files, 'x', { mode: 'content', numFiles: 0, numLines: 7, content: '' }).what).toMatchObject({ found: 7, unit: 'line' });
    expect(ended(files, 'x', { mode: 'count', numFiles: 2, numMatches: 9 }).what).toMatchObject({ found: 9, unit: 'match' });
    expect(toolWhat('Grep', { pattern: 'x', glob: '*.ts' })).toMatchObject({ where: '*.ts' });
    expect(ended(toolWhat('Glob', { pattern: '**/*.ts' }), 'x', { filenames: [], numFiles: 31, truncated: false }).what).toMatchObject({ words: '**/*.ts', where: null, found: 31, unit: 'file' });
    expect(toolWhat('LS', { path: '/a' })).toMatchObject({ t: 'search', words: '', where: '/a' });
  });
});

describe('commands', () => {
  test('what it printed, colors and all, and its exit code when it fails', () => {
    expect(run('tasks', 'Bash')).toEqual({ status: 'error', why: 'Exit code 2', what: { t: 'run', command: 'printf \'\\033[32mok\\033[0m\\n\'; exit 2', out: { text: '\u001b[32mok\u001b[0m', lines: 1, cut: false }, exit: 2, tests: null, background: false } });
    expect(run('tasks', 'Bash', 1).what).toMatchObject({ out: { text: 'commands\nskills', lines: 2, cut: false }, exit: 0 });
    expect(run('permissions', 'Bash').what).toMatchObject({ out: null });
    expect(ended(toolWhat('Bash', { command: 'x' }), 'a\nb', { stdout: 'a', stderr: 'b' }).what).toMatchObject({ out: { text: 'a\nb', lines: 2 } });
    // An exit code that says something else than a failure.
    expect(ended(toolWhat('Bash', { command: 'grep x y' }), '', { stdout: '', stderr: '', returnCodeInterpretation: 'No matches found' })).toMatchObject({ status: 'ok', what: { exit: null } });
  });

  test('one that printed a picture says nothing', () => {
    expect(ended(toolWhat('Bash', { command: 'x' }), [], { stdout: 'data:image/png;base64,AAAA', stderr: '', isImage: true }).what).toMatchObject({ out: null });
  });

  test('a long output is its end, and says how long it was', () => {
    const { what } = ended(toolWhat('Bash', { command: 'x' }), '', { stdout: `${Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`).join('\n')}\n`, stderr: '' });
    const out = (what as Extract<ToolWhat, { t: 'run' }>).out!;
    expect(out).toMatchObject({ lines: 5000, cut: true });
    expect(out.text.split('\n')).toHaveLength(20);
    expect(out.text.endsWith('line 5000')).toBe(true);
  });

  test('the tests it ran: how they went, by their counts and its exit code', () => {
    expect(ended(toolWhat('Bash', { command: 'npx vitest run' }), '', { stdout: ' Test Files  2 passed (2)\n      Tests  14 passed (14)\n', stderr: '' }).what).toMatchObject({ tests: { ok: true, passed: 14 } });
    expect(ended(toolWhat('Bash', { command: 'npm test' }), 'Exit code 1\n Tests  2 failed | 12 passed (14)', 'Error: Exit code 1', true)).toMatchObject({ status: 'error', why: 'Exit code 1', what: { exit: 1, tests: { ok: false, passed: 12, failed: 2 } } });
  });

  test('one left in the background, one stopped by its time limit', () => {
    expect(run('background', 'Bash')).toMatchObject({ status: 'running', what: { background: true, out: null, exit: null } });
    expect(ended(toolWhat('Bash', { command: 'sleep 200' }), 'Command timed out after 2m 0.0s\npartial', 'Error: Command timed out after 2m 0.0s', true)).toMatchObject({ status: 'error', why: 'Command timed out after 2m 0.0s', what: { exit: null, out: { text: 'partial' } } });
  });

  test('one that is watched runs in the background until it is told over', () => { expect(run('watch', 'Monitor')).toMatchObject({ status: 'running', what: { t: 'run', background: true, out: null } }); });
  test('a message to an agent or another session; a background task stopped', () => {
    expect(toolWhat('SendMessage', { to: 'cart', summary: 'The prices are ready', message: 'The prices are ready.\nLook.' })).toEqual({ t: 'message', to: 'cart', about: 'The prices are ready', text: 'The prices are ready.\nLook.', report: null });
    const end = (result: Record<string, unknown>) => toolEnd(toolWhat('SendMessage', { to: 'cart', message: 'Hi' }), { content: JSON.stringify(result), result, failed: false });
    expect(end({ success: true, message: 'Sent' })).toMatchObject({ status: 'ok', why: null });
    expect(end({ success: true, message: 'Resuming agent a1', resumedAgentId: 'a1' })).toMatchObject({ status: 'running' });
    expect(end({ success: false, message: 'No session named "cart"' })).toMatchObject({ status: 'error', why: 'No session named "cart"' });
    // What shut a team's agent down, or a plan's answer, isn't words.
    expect(toolWhat('SendMessage', { to: 'x', message: { type: 'shutdown_request', reason: 'Done' } })).toMatchObject({ t: 'message', text: 'type: shutdown_request\nreason: Done' });
    expect(toolEnd(toolWhat('TaskStop', { task_id: 'b1' }), { content: '{}', result: { message: 'Successfully stopped task: b1 (npm run dev)', task_id: 'b1', task_type: 'local_bash', command: 'npm run dev' }, failed: false })).toEqual({ what: { t: 'stop', what: 'npm run dev' }, status: 'ok', why: null });
    expect(toolWhat('KillShell', { shell_id: 'b1' })).toEqual({ t: 'stop', what: null });
  });
  test('the shell of Windows is a shell', () => { expect(toolWhat('PowerShell', { command: 'dir' })).toMatchObject({ t: 'run', command: 'dir' }); });
});

describe('the web and the rest', () => {
  test('a page read, a search with what it found', () => {
    expect(ended(toolWhat('WebFetch', { url: 'https://example.com/a', prompt: 'x' }), 'It says so.', { bytes: 10, code: 200, result: 'It says so.', url: 'https://example.com/a' }).what)
      .toEqual({ t: 'web', url: 'https://example.com/a', query: null, links: [], out: { text: 'It says so.', lines: 1, cut: false } });
    const { what } = ended(toolWhat('WebSearch', { query: 'pty resize' }), 'x', { query: 'pty resize', results: [{ tool_use_id: 'x', content: [{ title: 'Resizing', url: 'https://example.com/r' }, { title: 'Bad', url: 'javascript:alert(1)' }] }, 'In short: yes.'] });
    expect(what).toEqual({ t: 'web', url: null, query: 'pty resize', links: [{ title: 'Resizing', url: 'https://example.com/r' }], out: { text: 'In short: yes.', lines: 1, cut: false } });
  });

  test('a tool of a server: readable names, what it was given, what it answered', () => {
    expect(ended(toolWhat('mcp__claude_ai_Acme__acme_get_task', { task_id: '42', fields: ['name'] }), [{ type: 'text', text: '{"name":"Fix"}' }], [{ type: 'text', text: '{"name":"Fix"}' }]).what)
      .toEqual({ t: 'mcp', service: 'Acme', tool: 'Get task', input: 'task_id: 42\nfields: ["name"]', out: { text: '{"name":"Fix"}', lines: 1, cut: false } });
    expect(mcpName('mcp__docs-server__search')).toEqual({ service: 'Docs server', tool: 'Search' });
    expect(mcpName('mcp__plugin_docs_docs__query-docs')).toEqual({ service: 'Docs', tool: 'Query docs' });
    expect(mcpName('mcp__plugin_acme_tickets__listAll')).toEqual({ service: 'Acme tickets', tool: 'List all' });
    expect(mcpName('Read')).toBeNull();
  });

  test('a skill, a piece of code, a tool nobody knows', () => {
    expect(run('tasks', 'Skill')).toEqual({ what: { t: 'skill', name: 'notes-style', args: '' }, status: 'ok', why: null });
    expect(ended(toolWhat('REPL', { code: 'await read("a")' }), 'x', undefined).what).toEqual({ t: 'code', code: 'await read("a")', out: { text: 'x', lines: 1, cut: false } });
    expect(ended(toolWhat('Teleport', { to: 'Mars', at: 3 }), 'Done', undefined).what).toEqual({ t: 'other', input: 'to: Mars\nat: 3', out: { text: 'Done', lines: 1, cut: false } });
    expect(run('scheduled', 'ToolSearch').what).toEqual({ t: 'other', input: 'query: select:CronCreate', out: null });
    expect(toolWhat('Teleport', {})).toMatchObject({ t: 'other', input: '' });
  });

  test('what older versions called by another name', () => {
    expect(toolWhat('NotebookRead', { notebook_path: '/a/totals.ipynb' })).toEqual({ t: 'read', path: '/a/totals.ipynb', from: null, to: null, media: 'notebook' });
    expect(toolWhat('SlashCommand', { command: '/review the cart\nand its tests' })).toEqual({ t: 'skill', name: 'review', args: 'the cart\nand its tests' });
    expect([toolWhat('SlashCommand', { command: '/fmt' }), toolWhat('SlashCommand', {})]).toEqual([{ t: 'skill', name: 'fmt', args: '' }, { t: 'other', input: '', out: null }]);
  });

  test('why it failed: the first line that says something, without what Claude Code puts around it', () => {
    expect(run('tasks', 'Read')).toMatchObject({ status: 'error', why: 'File does not exist. Note: your current working directory is /Users/me/shop.' });
    expect(ended(toolWhat('Edit', { file_path: '/a', old_string: 'a', new_string: 'b' }), '<tool_use_error>String to replace not found in file.\nString: a</tool_use_error>', 'Error: …', true)).toMatchObject({ status: 'error', why: 'String to replace not found in file.', what: { added: null } });
    expect(ended(toolWhat('Teleport', {}), '', undefined, true)).toMatchObject({ status: 'error', why: null });
    expect(ended(toolWhat('Teleport', {}), 'x'.repeat(5000), undefined, true).why!.length).toBeLessThan(500);
  });

  test('inputs of the wrong kind are no reason to stop', () => {
    for (const name of ['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Skill', 'REPL', 'mcp__a__b', 'Whatever']) {
      for (const input of [{}, { file_path: 3, command: null, pattern: [], edits: 'x', url: {}, query: 1, code: false, skill: 2, content: 5, old_string: 1 }]) {
        const what = toolWhat(name, input);
        for (const result of [undefined, null, 'x', 3, [], { file: 3, structuredPatch: 'x', results: 3, stdout: 4 }, { structuredPatch: [3, { lines: 3 }, { lines: [4] }] }]) for (const content of [undefined, null, 3, 'x', [3, { type: 'text' }]]) {
          for (const failed of [true, false]) expect(() => toolEnd(what, { content, result, failed })).not.toThrow();
        }
      }
    }
  });
});

describe('outputOf', () => {
  test('nothing to see is no output', () => { for (const s of ['', '\n \n', '\u001b[0m\n']) expect(outputOf(s)).toBeNull(); });
  test('blank lines around it go, Windows\' line ends are line ends', () => { expect(outputOf('\n\r\na\r\n\r\nb\r\n\n')).toEqual({ text: 'a\n\nb', lines: 3, cut: false }); });
  test('its start, when asked', () => { expect(outputOf('1\n2\n3\n4', { keep: 'start', lines: 2 })).toEqual({ text: '1\n2', lines: 4, cut: true }); });
  test('few lines, but endless ones: the end of them, never half of a color\'s code nor of a character', () => {
    const s = `${'\u001b[31mred\u001b[0m 😀 '.repeat(2000)}end`, half = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    for (let max = 60; max < 90; max++) {
      const out = outputOf(s, { chars: max })!;
      expect(out.cut).toBe(true);
      expect(out.text.endsWith('😀 end')).toBe(true);
      expect(out.text).toMatch(/^(?:\u001b\[\d+m|red|ed|d| |😀)/);
      expect(out.text).not.toMatch(half);
      const start = outputOf(s, { keep: 'start', chars: max })!;
      expect(start.text).not.toMatch(/\u001b(?:\[\d*)?$/);
      expect(start.text).not.toMatch(half);
    }
  });
});

describe('the row a call has from its start', () => {
  const row = (tool: string, input: Obj = {}) => callRow({ tool, id: 'c1', input, at: 5 });

  test('a tool, an agent, questions and a plan each have their own', () => {
    expect(row('Bash', { command: 'npm test', description: 'Run the tests' })).toEqual({ k: 'tool', id: 'c1', at: 5, status: 'running', tool: 'Bash', title: 'Run the tests', what: toolWhat('Bash', { command: 'npm test' }), ms: null, why: null, decision: null });
    expect(row('Agent', { description: 'Look for the discounts', subagent_type: 'Explore', prompt: 'x' })).toEqual({ k: 'agent', id: 'c1', at: 5, status: 'running', what: 'Look for the discounts', kind: 'Explore', steps: null, ms: null, report: null, why: null, decision: null });
    expect(row('Task', { subagent_type: 'general-purpose' })).toMatchObject({ k: 'agent', what: 'general-purpose', kind: null });
    expect(row('AskUserQuestion', { questions: [{ question: 'Which?', header: 'Way', multiSelect: true, options: [{ label: 'A', description: 'one' }, { label: '' }] }] })).toEqual({
      k: 'question', id: 'c1', at: 5, status: 'running', answers: null, words: null, questions: [{ question: 'Which?', header: 'Way', several: true, options: [{ label: 'A', description: 'one', preview: null }] }]
    });
    expect(row('ExitPlanMode', { plan: '# Plan' })).toEqual({ k: 'plan', id: 'c1', at: 5, status: 'running', md: '# Plan', words: null });
  });

  test('questions that can\'t be read are a tool like the others', () => {
    expect(row('AskUserQuestion', { questions: 'x' })).toMatchObject({ k: 'tool', tool: 'AskUserQuestion', what: { t: 'other' } });
  });

  test('what keeps the list of things to do has none', () => {
    for (const tool of ['TodoWrite', 'TodoRead', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']) expect(row(tool, { subject: 'x', todos: [{ content: 'x' }] }), tool).toBeNull();
  });

  test('as much of it as there is room for', () => {
    const long = { command: 'x', content: 'y\n'.repeat(1000), file_path: '/a' };
    expect((callRow({ tool: 'Write', id: 'c', input: long, at: null })! as { what: { hunks: { lines: string[] }[] } }).what.hunks[0]!.lines).toHaveLength(400);
    expect((callRow({ tool: 'Write', id: 'c', input: long, at: null }, WHOLE)! as { what: { hunks: { lines: string[] }[] } }).what.hunks[0]!.lines).toHaveLength(1000);
  });
});
