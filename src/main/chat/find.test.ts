import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Among, Found, FoundRow } from '@shared/chat/find';
import { ChatModel } from '@shared/chat/model';
import type { ChatTurn } from '@shared/chat/types';
import { looked } from '../../renderer/chat/find/match';
import { hitsIn, partsOf, promptParts, withWhole } from '../../renderer/chat/find/parts';
import { bigTranscript } from '../../../tests/support/big-transcript';
import { Story } from '../../../tests/support/chat-story';
import { ChatFile } from './file';
import { Search } from './find';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'chat-find-')); });
afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

const SAMPLES = 'tests/fixtures/chat';
const samples = readdirSync(SAMPLES).filter((f) => f.endsWith('.jsonl'));
const who = { root: '/Users/me/shop', home: '/Users/me' };
const story = () => new Story({ cwd: who.root, session: 's' });
const saved = (text: { toString(): string }, name = 'a.jsonl') => { const file = join(dir, name); writeFileSync(file, text.toString()); return file; };
/** The conversation read all at once, each line at its place in the file. */
const atOnce = (file: string, whole = false): ChatTurn[] => {
  const m = new ChatModel({ ...who, whole });
  let pos = 0;
  for (const line of readFileSync(file, 'utf8').split('\n')) { if (line) m.push(JSON.parse(line), pos); pos += Buffer.byteLength(line) + 1; }
  return [...m.turns];
};
type Count = Omit<FoundRow, 'at'>;
/** The turns the page has something of: a prompt that went back to the field before anything came of it isn't there. */
const onPage = (turns: ChatTurn[]) => turns.filter((t) => !t.left || t.items.length > 0);
/** What there is to find, from the first to the last: in every row as the page has it, with all it can be asked for. */
function there(file: string, words: string, among: Among = 'all'): Count[] {
  const l = looked(words)!, whole = new Map(atOnce(file, true).flatMap((t) => t.items).map((i) => [i.id, i]));
  return onPage(atOnce(file)).flatMap((t) => [
    { turn: t.id, item: null, count: t.prompt ? hitsIn(promptParts(t.id, t.prompt), l, among).length : 0 },
    ...t.items.map((i) => ({ turn: t.id, item: i.id, count: hitsIn(partsOf(withWhole(i, whole.get(i.id)!)), l, among).length }))
  ]).filter((r) => r.count > 0);
}

type Asked = Partial<ConstructorParameters<typeof Search>[1]>;
async function search(files: string | string[], words: string, o: Asked & { chunk?: number } = {}): Promise<{ told: Found[]; rows: Count[] }> {
  const { chunk, ...asked } = o, all = [files].flat().map((file) => new ChatFile({ file, ...who, ...(chunk ? { limits: { chunk } } : {}) }));
  for (const f of all) await f.tail(1);
  const s = new Search(all, { words, among: 'all', cut: [], ...(chunk ? { chunk } : {}), ...asked });
  const told: Found[] = [];
  do told.push(await s.more()); while (!told.at(-1)!.done);
  const at = new Map<string, FoundRow>();
  for (const r of told.flatMap((t) => t.rows)) { expect(at.has(`${r.turn} ${r.item}`), 'a row told twice').toBe(false); at.set(`${r.turn} ${r.item}`, r); }
  return { told, rows: [...at.values()].sort((a, b) => a.at - b.at).map(({ at: _, ...r }) => r) };
}

/** Words of a conversation, one by one and two at a time: from every kind of row it has. */
function wordsOf(file: string): string[] {
  const all = new Set<string>();
  for (const t of atOnce(file)) for (const p of [...(t.prompt ? promptParts(t.id, t.prompt) : []), ...t.items.flatMap((i) => [...partsOf(i)])]) {
    const words = p.text.split(/[\s\0]+/).filter(Boolean).slice(0, 12);
    for (const [n, w] of words.entries()) { all.add(w); if (n % 5 === 1) all.add(`${words[n - 1]} ${w}`); }
  }
  return [...all];
}

describe('what the page shows is what is found', () => {
  test.each(samples)('%s: each of its words, in every row that says it, as often as it does', async (name) => {
    const file = join(SAMPLES, name), words = wordsOf(file);
    expect(words.length).toBeGreaterThan(3);
    for (const [n, w] of words.entries()) {
      const chunk = [undefined, 97, 700, 3000][n % 4];
      expect((await search(file, w, chunk ? { chunk } : {})).rows, `“${w}”, ${chunk} bytes at a time`).toEqual(there(file, w));
    }
  });

  type Row = Record<string, unknown>;
  type Said = { id?: string; role: string; content: string | Row[] };
  /** The same conversation as other versions write it: the keys of a line in another order, what was said or given at once in one line. */
  const AS: [string, (lines: Row[]) => Row[]][] = [
    ['where a session is before what it says', (lines) => lines.map(({ cwd, sessionId, version, ...l }) => ({ cwd, sessionId, version, ...l }))],
    ['what a line is after what it says', (lines) => lines.map((l) => (l.message ? { message: l.message, ...l } : l))],
    ['which call a result is of after it', (lines) => lines.map((l) => {
      const { content, ...m } = (l.message ?? {}) as Said;
      return Array.isArray(content) && l.type === 'user' ? { ...l, message: { ...m, content: content.map(({ tool_use_id, ...b }) => (tool_use_id ? { ...b, tool_use_id } : b)) } } : l;
    })],
    ['a call’s name after what it asks', (lines) => lines.map((l) => {
      const { content, ...m } = (l.message ?? {}) as Said;
      return Array.isArray(content) && l.type === 'assistant' ? { ...l, message: { ...m, content: content.map(({ id, name, ...b }) => (id ? { ...b, id, name } : b)) } } : l;
    })],
    ['what came of a step before all else', (lines) => lines.map(({ toolUseResult, ...l }) => (toolUseResult ? { toolUseResult, ...l } : l))],
    ['a message in one line', (lines) => lines.reduce<Row[]>((all, l) => {
      const was = all.at(-1), [a, b] = [was?.message, l.message] as (Said | undefined)[];
      if (l.type !== 'assistant' || was?.type !== 'assistant' || !a?.id || a.id !== b?.id) return [...all, l];
      return [...all.slice(0, -1), { ...was, message: { ...a, content: [...a.content as Row[], ...b.content as Row[]] } }];
    }, [])]
  ];
  test.each(AS)('however it is written: %s', async (_, as) => {
    for (const name of samples) {
      const lines = readFileSync(join(SAMPLES, name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row);
      // Long enough that a look at its beginning isn't enough.
      const long = (l: Row): Row => JSON.parse(JSON.stringify(l).replace(/Exit code 1\\n/g, `$&${'x'.repeat(3000)}\\n`)) as Row;
      const file = saved(as(lines.map(long)).map((l) => `${JSON.stringify(l)}\n`).join(''), name), words = wordsOf(file).filter((_w, n) => n % 3 === 0);
      for (const w of words) expect((await search(file, w)).rows, `${name}: “${w.slice(0, 60)}”`).toEqual(there(file, w));
    }
  });

  test('by whose words they are', async () => {
    for (const name of ['work.jsonl', 'questions.jsonl', 'commands.jsonl']) for (const among of ['mine', 'claude', 'work'] as const) for (const w of ['a', 'the', 'e']) {
      expect((await search(join(SAMPLES, name), w, { among })).rows, `${name}: “${w}” ${among}`).toEqual(there(join(SAMPLES, name), w, among));
    }
  });

  test('a long conversation, in a few answers: the last rows first', async () => {
    const file = join(dir, 'big.jsonl');
    bigTranscript(file, { turns: 200, bytes: 12e6 });
    for (const w of ['never drifts', '17', 'run discount']) {
      const { told, rows } = await search(file, w), at = told.flatMap((t) => t.rows).map((r) => r.at);
      expect(rows, w).toEqual(there(file, w));
      expect(at, w).toEqual([...at].sort((a, b) => b - a));
    }
  });
});

describe('in the lines Claude Code writes', () => {
  const found = async (s: Story, words: string, o: Asked = {}) => (await search(saved(s), words, o)).rows.map((r) => `${r.item === null ? 'prompt' : r.item} ${r.count}`);

  test('capitals, accents and marks are no matter, in a long line as in a short one', async () => {
    const s = story().prompt('Perché il totale cambia?').runs('ls', 'List', 'Città: perché\nPERCHE\nperche\u0301', 1).says('Il **to**tale, `perché`…').over(3);
    for (const w of ['perche', 'PERCHÉ', 'perché']) expect(await found(s, w), w).toEqual(['prompt 1', 'toolu_1 3', 'story-0004 1']);
    expect(await found(s, 'citta')).toEqual(['toolu_1 1']);
    expect(await found(s, 'totale')).toEqual(['prompt 1', 'story-0004 1']);
    expect(await found(s, 'il totale')).toEqual(['prompt 1', 'story-0004 1']);
    expect(await found(story().prompt('Привет, мир').runs('ls', 'x', 'ПРИВЕТ', 1).says('漢字を読む'), 'привет')).toEqual(['prompt 1', 'toolu_1 1']);
    expect(await found(story().prompt('x').runs('ls', 'x', '漢字を読む', 1), '漢字')).toEqual(['toolu_1 1']);
  });

  test('what a command printed as it is left on the screen, whatever codes are in the middle of a word', async () => {
    const s = story().prompt('Go').runs('a', 'x', '\u001b[32mto\u001b[0mtal', 1).runs('b', 'x', 'to\rtotal', 1).runs('c', 'x', 'tot\u001b[2Dotal', 1).runs('d', 'x', 'to\u001b[31m\ntal', 1);
    expect(await found(s, 'total')).toEqual(['toolu_1 1', 'toolu_2 1', 'toolu_3 1']);
    expect(await found(s, '32m')).toEqual([]);
  });

  test('a call with a lot in it, and one that failed with a lot to say: which call it was comes after that', async () => {
    const s = story().prompt('Go'), long = Array.from({ length: 100 }, (_, i) => `const v${i} = 1;`).join('\n');
    s.step('mcp__shop__save', { note: long, last: 'the total' }, 'saved the tax', undefined, 1);
    const [call, gave] = [`toolu_9`, `Exit code 1\n${long}\nthe total is wrong`];
    s.line({ type: 'assistant', message: { id: 'msg_9', role: 'assistant', content: [{ type: 'tool_use', id: call, name: 'Bash', input: { command: 'npm test', description: 'Test' } }] } });
    s.line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: gave, is_error: true, tool_use_id: call }] }, toolUseResult: `Error: ${gave}` });
    const file = saved(s);
    for (const w of ['the total', 'saved the tax', 'total is wrong']) expect((await search(file, w)).rows, w).toEqual(there(file, w));
    expect(await found(s, 'the total')).toEqual(['toolu_1 1', 'toolu_9 1']);
  });

  test('two calls and what they gave, each pair in one line', async () => {
    const s = story().prompt('Go'), run = (id: string, command: string) => ({ type: 'tool_use', id, name: 'Bash', input: { command } }), gave = (id: string, content: string) => ({ tool_use_id: id, type: 'tool_result', content });
    s.line({ type: 'assistant', message: { id: 'm', role: 'assistant', content: [run('one', 'npm run a'), run('two', 'npm run b')] } });
    s.line({ type: 'user', message: { role: 'user', content: [gave('one', 'the total'), gave('two', 'the tax')] } });
    s.says('ok');
    for (const [w, id] of [['the total', 'one'], ['the tax', 'two'], ['run b', 'two']] as const) for (const chunk of [undefined, 60]) expect(await found(s, w, chunk ? { chunk } as Asked : {}), w).toEqual([`${id} 1`]);
  });

  test('two calls one after the other, and what they gave after both: in a line each, or in the same', async () => {
    const run = (n: number) => ({ type: 'assistant', message: { id: 'm', role: 'assistant', content: [{ type: 'tool_use', id: `call_${n}`, name: 'Bash', input: { command: `npm run ${n}` } }] } });
    const gave = (...all: [n: number, content: string][]) => ({ type: 'user', message: { role: 'user', content: all.map(([n, content]) => ({ tool_use_id: `call_${n}`, type: 'tool_result', content })) } });
    const each = story().prompt('Go').line(run(1)).line(run(2)).line(gave([1, 'the total'])).line(gave([2, 'the tax'])).says('ok');
    const same = story().prompt('Go').line(run(1)).line(run(2)).line(gave([1, 'the total'], [2, 'the tax'])).says('ok');
    // Wherever a piece of the file ends.
    for (const s of [each, same]) for (let chunk = 60; chunk < 2200; chunk += 45) for (const [w, id] of [['the total', 'call_1'], ['the tax', 'call_2']] as const) {
      expect(await found(s, w, { chunk } as Asked), `“${w}”, ${chunk} bytes at a time`).toEqual([`${id} 1`]);
    }
  });

  test('a plan with marks among its letters; a question whose words go on in what is said of a choice', async () => {
    const s = story().prompt('Go').step('ExitPlanMode', { plan: '# The **to**tal\n\nThen the tax.' }, 'User has approved your plan', { plan: '# The **to**tal\n\nThen the tax.' });
    const questions = [{ question: 'What of it?', header: 'It', multiSelect: false, options: [{ label: 'Keep it', description: 'With a note' }, { label: 'Drop it', description: 'x' }] }];
    const file = saved(s.step('AskUserQuestion', { questions }, 'Answered', { questions, answers: { 'What of it?': 'Drop it' } }));
    for (const [w, id] of [['the total', 'toolu_1'], ['it with', 'toolu_2']] as const) {
      expect(await found(s, w), w).toEqual([`${id} 1`]);
      expect((await search(file, w)).rows, w).toEqual(there(file, w));
    }
  });

  test('a call that names a folder as the line itself does; the lines around a change, before the change', async () => {
    const s = story().prompt('Go').step('mcp__shop__run', { command: 'x', cwd: '/tmp/a', more: 'the total' }, 'ok', undefined);
    const { cwd, sessionId, version, ...call } = s.lines[1]!;
    s.lines[1] = { cwd, sessionId, version, ...call };
    expect(await found(s, 'the total')).toEqual(['toolu_1 1']);
    const path = '/Users/me/shop/b.ts', lines = [...Array.from({ length: 60 }, (_, i) => ` const v${i} = 1; // the ${i === 3 ? 'total' : 'tax'}`), '-one', '+two'];
    s.begins('Edit', { file_path: path, old_string: 'one', new_string: 'two' });
    s.line({ toolUseResult: { filePath: path, structuredPatch: [{ oldStart: 1, newStart: 1, lines }] }, type: 'user', message: { role: 'user', content: [{ tool_use_id: s.call, type: 'tool_result', content: 'ok' }] } });
    expect(await found(s, 'the total')).toEqual(['toolu_1 1', 'toolu_2 1']);
  });

  test('lines without a name of their own', async () => {
    const s = story().prompt('The total').says('the total').over(1).prompt('And the total?').says('the total').over(1);
    for (const l of s.lines) { delete l.uuid; delete l.parentUuid; }
    const file = saved(s), { rows } = await search(file, 'the total');
    expect(rows).toHaveLength(4);
    expect(rows).toEqual(there(file, 'the total'));
  });

  test('signs alone', async () => {
    const s = story().prompt('a => b').runs('x => y', 'Run', '=>\n=>', 1).says('`=>`');
    expect(await found(s, '=>')).toEqual(['prompt 1', 'toolu_1 3', 'story-0004 1']);
  });

  test('all that was printed or changed, though the row has the end of it alone', async () => {
    const lines = Array.from({ length: 300 }, (_, i) => `line ${i} of many`);
    const s = story().prompt('Go').runs('a', 'x', lines.join('\n'), 1).edits('/Users/me/shop/a.ts', 1, Array.from({ length: 900 }, (_, i) => `+const v${i} = 1;`)).shell('b', lines.join('\n'));
    const file = saved(s);
    expect(atOnce(file)[0]!.items.map((i) => JSON.stringify(i).includes('line 5 of') || JSON.stringify(i).includes('v880 '))).toEqual([false, false, false]);
    expect(await found(s, 'line 5 of many')).toEqual(['toolu_1 1', 'story-0006 1']);
    expect(await found(s, 'const v880')).toEqual(['toolu_2 1']);
    expect(await found(s, 'of many')).toEqual(['toolu_1 300', 'story-0006 300']);
  });

  test('nothing the page doesn’t have: the text of a file read, what the file was before, the words around a line', async () => {
    const s = story().prompt('Go').read('/Users/me/shop/a.ts', 'the secret total').grep('x', '/Users/me/shop', 2);
    s.step('Edit', { file_path: '/Users/me/shop/b.ts', old_string: 'one', new_string: 'two' }, 'ok', { filePath: '/Users/me/shop/b.ts', originalFile: 'the secret total\none', structuredPatch: [{ oldStart: 1, newStart: 1, lines: ['-one', '+two'] }] });
    s.line({ type: 'attachment', attachment: { type: 'nested_memory', content: 'the secret total' } }).line({ type: 'user', isMeta: true, message: { role: 'user', content: 'the secret total' } });
    s.line({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'the secret total' } });
    for (const w of ['secret', 'total', 'tool_use', 'sessionId', '2.1.358']) expect(await found(s, w), w).toEqual([]);
    // Why one couldn't be read is there.
    expect(await found(story().prompt('Go').step('Read', { file_path: '/a/b.ts' }, 'File does not exist: the total', 'Error', 1, { is_error: true }), 'the total')).toEqual(['toolu_1 1']);
  });

  test('a long text pasted in a prompt, that stands there as one word', async () => {
    const long = Array.from({ length: 60 }, (_, i) => `row ${i} of the log`).join('\n');
    const s = story().prompt(`Look:\n<pasted_content id="1a2b">\n${long}\n</pasted_content id="1a2b">\nwhat is it?`);
    const file = saved(s), [t] = atOnce(file);
    expect(t!.prompt!.pasted).toHaveLength(1);
    expect((await search(file, 'of the log')).rows).toEqual([{ turn: t!.id, item: null, count: 60 }]);
    expect((await search(file, 'row 31')).rows).toEqual([{ turn: t!.id, item: null, count: 1 }]);
  });

  test('turns the person went back from', async () => {
    const s = story().prompt('One').says('first').over(1), before = s.last;
    s.prompt('Two').says('taken back').over(1).backTo(before).prompt('Three').says('third').over(1);
    const { rows } = await search(saved(s), 'taken back');
    expect(rows).toHaveLength(1);
    expect(atOnce(saved(s)).find((t) => t.id === rows[0]!.turn)).toMatchObject({ left: true, prompt: { text: 'Two' } });
  });

  test('one line said twice is found once', async () => {
    const file = saved(story().prompt('Go').says('the total').over(1)), lines = readFileSync(file, 'utf8').split('\n');
    appendFileSync(file, `${lines[1]}\n`);
    expect((await search(file, 'total')).rows).toHaveLength(1);
  });

  describe('what is told long after it began', () => {
    const agent = (s: Story, n: string) => s.step('Agent', { description: `Agent ${n}`, subagent_type: 'Explore', prompt: 'Go' }, `Async agent launched successfully.\nagentId: a${n.repeat(16)}`, { isAsync: true, status: 'async_launched', agentId: `a${n.repeat(16)}`, description: `Agent ${n}` });
    const reports = (s: Story, n: string, call: string | null, report: string) => s.line({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: `<task-notification>\n<task-id>a${n.repeat(16)}</task-id>\n${call === null ? '' : `<tool-use-id>${call}</tool-use-id>\n`}<status>completed</status>\n<summary>Agent "Agent ${n}" completed</summary>\n<result>${report}</result>\n</task-notification>` } });
    const talk = (s: Story, turns: number) => { for (let i = 0; i < turns; i++) s.prompt(`Turn ${i}`).runs('ls', 'List', 'x'.repeat(200), 1).says('ok').over(1); return s; };

    test.each([['that names its call', true], ['that names the agent alone', false]])('an agent’s report, on its row: with a notice %s', async (_, names) => {
      const s = agent(talk(story(), 3).prompt('Send'), '1'), call = s.call;
      s.over(1);
      reports(talk(s, 60), '1', names ? call : null, 'The **to**tal is in two places.');
      const file = saved(talk(s, 3));
      for (const chunk of [undefined, 500]) {
        const { rows } = await search(file, 'the total is', chunk ? { chunk } : {});
        expect(rows).toEqual([{ turn: atOnce(file)[3]!.id, item: call, count: 1 }]);
        expect(rows).toEqual(there(file, 'the total is'));
      }
    });

    test('a report whose agent isn’t there: on the notice', async () => {
      const file = saved(reports(talk(story(), 3), '2', 'toolu_gone', 'The total is in two places.'));
      const { rows } = await search(file, 'the total is');
      expect(rows).toHaveLength(1);
      expect(rows).toEqual(there(file, 'the total is'));
    });

    test('what an agent written to is called', async () => {
      const s = agent(story().prompt('Send'), '3').over(1);
      talk(s, 40).prompt('And?').step('SendMessage', { to: `a${'3'.repeat(16)}`, summary: 'x', message: 'Look at the **to**tal' }, 'ok', { success: true, message: 'ok' });
      const file = saved(s);
      expect((await search(file, 'agent 3', { chunk: 500 })).rows).toEqual(there(file, 'agent 3'));
      expect((await search(file, 'agent 3', { chunk: 500 })).rows).toHaveLength(2);
      expect((await search(file, 'the total', { chunk: 500 })).rows).toEqual([{ turn: atOnce(file).at(-1)!.id, item: s.call, count: 1 }]);
    });

    test('a list of tasks made in one turn and gone through in others: in each, as it was left there', async () => {
      const s = story().prompt('Plan'), made = (id: string, subject: string) => s.step('TaskCreate', { subject, description: 'x' }, `Task #${id} created successfully: ${subject}`, { task: { id, subject } });
      made('1', 'Mind the total'); made('2', 'Then the tax');
      s.over(1);
      talk(s, 30).prompt('Go').step('TaskUpdate', { taskId: '1', status: 'completed' }, 'Updated', { success: true }).step('TaskUpdate', { taskId: '2', status: 'in_progress' }, 'Updated', { success: true }).over(1);
      talk(s, 5).prompt('More').step('TaskUpdate', { taskId: '2', status: 'completed' }, 'Updated', { success: true });
      const file = saved(s);
      for (const w of ['the total', 'the tax']) {
        const { rows } = await search(file, w, { chunk: 700 });
        expect(rows, w).toEqual(there(file, w));
        expect(rows.length, w).toBe(w === 'the total' ? 2 : 3);
      }
      expect((await search(file, 'the total', { among: 'mine' })).rows).toEqual([]);
    });

    test('however much of it there is, a bit at a time: whoever asks something else meanwhile doesn’t wait for all of it', async () => {
      const s = story();
      for (let i = 0; i < 400; i++) s.prompt(`Turn ${i}`).step('SendMessage', { to: 'cart', summary: 'x', message: `The total is ${i}` }, 'ok', { success: true, message: 'ok' }).over(1);
      const file = new ChatFile({ file: saved(s), ...who }), all = new Search([file], { words: 'the total', among: 'all', cut: [], chunk: 3000 });
      await file.tail(1);
      await file.outline(null);
      // A millisecond goes by with each line that is read.
      let ms = 0, most = 0;
      const { push } = ChatModel.prototype;
      vi.spyOn(performance, 'now').mockImplementation(() => ms);
      vi.spyOn(ChatModel.prototype, 'push').mockImplementation(function (this: ChatModel, ...a) { ms++; push.apply(this, a); });
      const rows: FoundRow[] = [];
      for (let done = false; !done;) { const from = ms, now = await all.more(); most = Math.max(most, ms - from); rows.push(...now.rows); done = now.done; }
      expect([rows.length, most < 60]).toEqual([400, true]);
      expect(rows.map((r) => r.at)).toEqual(rows.map((r) => r.at).sort((a, b) => b - a));
    });
  });
});

describe('beside what a window has already', () => {
  const s = () => story().prompt('One total').runs('a', 'x', `total\n${'x\n'.repeat(50)}`, 1).says('total').over(1).prompt('Two total').runs('b', 'x', `total\n${'x\n'.repeat(50)}`, 1).says('total').over(1);

  test('the turns before the first it has; of the others the rows it has a part of', async () => {
    const file = saved(s()), [one, two] = atOnce(file);
    expect((await search(file, 'total')).rows).toHaveLength(6);
    expect((await search(file, 'total', { before: two!.id })).rows.map((r) => [r.turn, r.item])).toEqual([[one!.id, null], [one!.id, 'toolu_1'], [one!.id, 'story-0004']]);
    expect((await search(file, 'total', { before: two!.id, cut: ['toolu_2'] })).rows.at(-1)).toEqual({ turn: two!.id, item: 'toolu_2', count: 1 });
    expect((await search(file, 'total', { before: one!.id, cut: ['toolu_2'] })).rows).toEqual([{ turn: two!.id, item: 'toolu_2', count: 1 }]);
  });

  test('in the middle of a turn, when it has only the end of a long one', async () => {
    const long = story().prompt('A long one');
    for (let i = 0; i < 400; i++) long.runs(`echo total ${i}`, `Step ${i}`, 'x'.repeat(300), 1);
    const file = saved(long.says('total')), f = new ChatFile({ file, ...who, limits: { chunk: 4000, soft: 20_000, hard: 40_000 } });
    const part = (await f.tail(1)).turns[0]!;
    expect(part.part).toBe('last');
    const search = new Search([f], { words: 'echo total', among: 'all', before: part.id, cut: [] }), rows: FoundRow[] = [];
    for (let r; !r?.done;) rows.push(...(r = await search.more()).rows);
    expect(rows).toHaveLength(400 - (part.items.length - 1));
    // By the turn's own name: a part is only what was read of it.
    expect(new Set(rows.map((r) => r.turn))).toEqual(new Set([part.of]));
    expect(rows.some((r) => part.items.some((i) => i.id === r.item))).toBe(false);
  });

  test('what /clear left in other files, each before the next', async () => {
    const files = [1, 2, 3].map((n) => saved(new Story({ cwd: who.root, session: `s${n}`, name: `s${n}` }).prompt(`Total ${n}`).says('the total').over(1), `${n}.jsonl`));
    const all = files.flatMap((f) => there(f, 'total'));
    expect(all).toHaveLength(6);
    expect((await search(files, 'total')).rows).toEqual(all);
    const last = atOnce(files[2]!)[0]!.id;
    expect((await search(files, 'total', { before: last })).rows).toEqual(all.slice(0, 4));
    // The first it has is in the file before the last.
    expect((await search(files, 'total', { before: atOnce(files[1]!)[0]!.id })).rows).toEqual(all.slice(0, 2));
  });
});

test('where a turn is among the rows, whatever it says: told once its file is come to', async () => {
  const s = story();
  for (let i = 0; i < 30; i++) s.prompt(`Turn ${i}${i % 10 === 0 ? ' total' : ''}`).says('ok').over(1);
  const files = [saved(s), saved(new Story({ cwd: who.root, session: 's2', name: 's2' }).prompt('The total').over(1), 'b.jsonl')], [, at5] = [0, 5].map((n) => atOnce(files[0]!)[n]!.id);
  const { told } = await search(files, 'total', { place: at5!, chunk: 1500 }), before = told.findIndex((t) => t.place !== undefined);
  expect(told[before]!.rows.length).toBeGreaterThan(0);
  const place = told.at(-1)!.place!, rows = told.flatMap((t) => t.rows);
  expect(rows.map((r) => r.at > place)).toEqual([true, true, true, false]);
  // A row of the turn itself comes after it.
  const [own] = (await search(files, 'Turn 5', { place: at5! })).told.flatMap((t) => t.rows);
  expect(own!.at).toBe(place);
  // In a later file, after all that the ones before it say.
  const later = await search(files, 'total', { place: atOnce(files[1]!)[0]!.id }), at = later.told.at(-1)!.place!;
  expect(later.told.flatMap((t) => t.rows).map((r) => r.at - at)).toEqual([0, expect.any(Number), expect.any(Number), expect.any(Number)]);
  expect(later.told.flatMap((t) => t.rows).slice(1).every((r) => r.at < at)).toBe(true);
  for (const o of [{}, { place: 'nobody' }]) expect((await search(files, 'total', o)).told.at(-1)).not.toHaveProperty('place');
});

test('nothing to look for: nothing is read', async () => {
  const file = saved(story().prompt('One')), f = new ChatFile({ file, ...who });
  await f.tail(1);
  for (const words of ['', '  \n']) expect(await new Search([f], { words, among: 'all', cut: [] }).more()).toEqual({ rows: [], done: true });
});

test('so many that nobody goes through them: the last ones, and that there are more', async () => {
  const s = story();
  for (let i = 0; i < 40; i++) s.prompt(`Turn ${i}`).says('a '.repeat(500)).over(1);
  const { told, rows } = await search(saved(s), 'a', {});
  const count = rows.reduce((n, r) => n + r.count, 0);
  expect(count).toBe(10_000);
  expect(told.at(-1)).toMatchObject({ done: true, more: true });
  expect(rows.at(-1)!.turn).toBe(atOnce(saved(s)).at(-1)!.id);
  expect((await search(saved(s), 'Turn 3')).told.at(-1)).not.toHaveProperty('more');
});

test('the file has gone: it says so', async () => {
  const file = saved(story().prompt('One total')), f = new ChatFile({ file, ...who });
  await f.tail(1);
  rmSync(file);
  await expect(new Search([f], { words: 'total', among: 'all', cut: [] }).more()).rejects.toThrow(/ENOENT/);
});
