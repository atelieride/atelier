import { appendFileSync, mkdtempSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { SaidIndex, SaidIndexes, type SaidFile } from './index';
import { messagesIn } from './messages';

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 10, n)).toISOString();
const line = (o: object) => JSON.stringify({ parentUuid: null, isSidechain: false, ...o });
const you = (text: unknown, n = 0, extra: object = {}) => line({ type: 'user', message: { role: 'user', content: text }, timestamp: at(n), ...extra });
const claude = (content: object[], n = 0, extra: object = {}) => line({ message: { role: 'assistant', content }, type: 'assistant', timestamp: at(n), ...extra });
const text = (t: string) => ({ type: 'text', text: t });
const found = (l: string) => messagesIn(Buffer.from(l)).map((m) => `${m.who}: ${m.text}`);

test('a line’s messages: what the person wrote and what Claude replied, never what tools gave back', () => {
  expect(found(you('Why the **clock skew**?'))).toEqual(['you: Why the clock skew?']);
  expect(found(you([{ type: 'image', source: { data: 'AAAA' } }, text('this screen')]))).toEqual(['you: this screen']);
  expect(found(claude([{ type: 'thinking', thinking: 'secret thoughts' }, text('Because the store rounds.'), { type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }]))).toEqual(['claude: Because the store rounds.']);
  expect(found(line({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'and the tests', commandMode: 'prompt' } }))).toEqual(['you: and the tests']);
  expect([
    you([{ type: 'tool_result', tool_use_id: 't', content: 'clock skew in a log' }]),
    claude([{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'grep "clock skew"' } }]),
    you('Caveat: written by Claude Code', 0, { isMeta: true }),
    claude([text('a subagent')], 0, { isSidechain: true }),
    '{"type":"user","message":{"content":"cut'
  ].map(found)).toEqual([[], [], [], [], []]);
  // An older Claude Code's reply, a plain text.
  expect(found(line({ message: { type: 'message', role: 'assistant', content: 'As it was.' }, type: 'assistant' }))).toEqual(['claude: As it was.']);
  // The words a line's kind is told by, quoted in a message, change nothing.
  expect(found(you('what is a "type":"tool_result" line?'))).toEqual(['you: what is a "type":"tool_result" line?']);
});

test('a long message is searched whole: nothing of it is cut, and nobody wrote that it was', () => {
  const long = (n: number) => `${'before '.repeat(n)}needle ${'after '.repeat(n)}`.trim();
  expect(found(you(long(3000)))).toEqual([`you: ${long(3000)}`]);
  expect(found(claude([text(long(6000))]))).toEqual([`claude: ${long(6000)}`]);
});

test('secrets never get in: not found, not shown', () => {
  expect(found(you('use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 for it'))[0]).not.toContain('abcdefghij');
});

const dir = mkdtempSync(join(tmpdir(), 'atl-said-'));
let n = 0;
function conversation(title: string, ...lines: string[]): SaidFile {
  const path = join(dir, `${++n}.jsonl`);
  writeFileSync(path, lines.map((l) => `${l}\n`).join(''));
  return { sessionId: title, title, cwd: '/p', branch: 'main', path, mtimeMs: statSync(path).mtimeMs };
}
const again = (f: SaidFile): SaidFile => ({ ...f, mtimeMs: statSync(f.path).mtimeMs + 1 });

test('one hit a conversation, in the order given: the words in a row before the words apart, then the latest', async () => {
  const a = conversation('a', you('keep the clock skew in one place', 1), claude([text('The skew of the clock is 30 s.')], 2), claude([text('Tests pass.')], 3));
  const b = conversation('b', claude([text('A clock, and no other word.')]));
  const c = conversation('c', you('Clock Skew?', 5), claude([text('A clock skew it is.')], 6));
  const r = await new SaidIndex().ask([a, b, c], 'clock skew', 5000);
  expect(r.done).toBe(true);
  expect(r.hits.map((h) => [h.sessionId, h.who, h.snippet, h.more])).toEqual([['a', 'you', 'keep the clock skew in one place', 1], ['c', 'claude', 'A clock skew it is.', 1]]);
  expect(r.hits[1]).toMatchObject({ title: 'c', cwd: '/p', branch: 'main', at: Date.parse(at(6)), ranges: [[2, 12]] });
});

test('a conversation that goes on is read from where it was left, a line still being written included; one that got shorter from its start', async () => {
  const f = conversation('a', you('one needle'));
  const x = new SaidIndex();
  const count = async (g: SaidFile) => (await x.ask([g], 'needle', 5000)).hits[0]?.more;
  expect(await count(f)).toBe(0);
  const next = you('another needle');
  appendFileSync(f.path, next.slice(0, 30));
  expect(await count(again(f))).toBe(0);
  appendFileSync(f.path, `${next.slice(30)}\n`);
  expect(await count({ ...again(f), mtimeMs: f.mtimeMs + 5 })).toBe(1);
  writeFileSync(f.path, `${you('needle')}\n`);
  expect(await count({ ...again(f), mtimeMs: f.mtimeMs + 9 })).toBe(0);
});

test('what was read is not read again, unless the conversation left the list meanwhile', async () => {
  const f = conversation('a', you('one needle'));
  const other = conversation('b', you('nothing here'));
  const same = () => { utimesSync(f.path, f.mtimeMs / 1000, f.mtimeMs / 1000); return f; };
  const x = new SaidIndex();
  const hits = async (files: SaidFile[], query: string) => (await x.ask(files, query, 5000)).hits.length;
  expect(await hits([f, other], 'needle')).toBe(1);
  // Its start rewritten, and a line more: only that line is read.
  writeFileSync(f.path, `${you('one PILLOW')}\n${you('and a cushion')}\n`);
  const more = again(f);
  expect([await hits([more, other], 'needle'), await hits([more, other], 'pillow'), await hits([more, other], 'cushion')]).toEqual([1, 0, 1]);
  expect(await hits([other], 'needle')).toBe(0);
  expect([await hits([same(), other], 'needle'), await hits([same(), other], 'pillow')]).toEqual([0, 1]);
});

test('lines longer than what is read at a time, and cut anywhere by it', async () => {
  const lines = [you('però a needle'), claude([text('x'.repeat(300))]), you('the last needle, perché')];
  for (const chunk of [1, 7, 64, 100]) {
    const r = await new SaidIndex(undefined, chunk).ask([conversation(`c${chunk}`, ...lines)], 'needle', 5000);
    expect(r.hits[0], String(chunk)).toMatchObject({ snippet: 'the last needle, perché', more: 1 });
  }
});

test('a link is never read, nor a file that went; the rest is', async () => {
  const real = conversation('real', you('a needle'));
  const link = join(dir, 'link.jsonl');
  symlinkSync(real.path, link);
  const r = await new SaidIndex().ask([{ ...real, sessionId: 'link', path: link }, { ...real, sessionId: 'gone', path: join(dir, 'gone.jsonl') }, real], 'needle', 5000);
  expect([r.hits.map((h) => h.sessionId), r.done]).toEqual([['real'], true]);
});

test('an answer that can’t wait says so, and the reading goes on; past what is kept in memory, the older ones are left out', async () => {
  const files = ['a', 'b', 'c'].map((t) => conversation(t, you(`needle ${'x'.repeat(100)}`)));
  const x = new SaidIndex();
  // Asked with no wait it answers at once, whatever the disk does.
  expect(await x.ask(files, 'needle', 0)).toEqual({ hits: [], done: false });
  expect((await x.ask(files, 'needle', 5000)).hits).toHaveLength(3);
  const small = new SaidIndex(150);
  const ids = async (list: SaidFile[]) => (await small.ask(list, 'needle', 5000)).hits.map((h) => h.sessionId);
  expect(await ids(files)).toEqual(['a', 'b']);
  // One that comes later takes the place of the oldest, and one that goes on is still read.
  const d = conversation('d', you(`needle ${'x'.repeat(100)}`));
  expect(await ids([d, ...files])).toEqual(['d', 'a']);
  appendFileSync(files[2]!.path, `${you('needle again')}\n`);
  expect(await ids([again(files[2]!), d, ...files.slice(0, 2)])).toEqual(['c', 'd']);
});

test('two projects searched in turn: neither loses what was read of the other', async () => {
  const [a, b] = [conversation('a', you('one needle')), conversation('b', you('a needle too'))];
  const x = new SaidIndexes();
  for (const [project, f] of [['/a', a], ['/b', b]] as const) expect((await x.of(project).ask([f], 'needle', 5000)).done).toBe(true);
  for (const [project, f] of [['/a', a], ['/b', b]] as const) expect(await x.of(project).ask([f], 'needle', 0)).toMatchObject({ hits: [{ sessionId: f.sessionId }], done: true });
});

test('one at work outside Atelier says so', async () => {
  const f = conversation('a', you('one needle'));
  expect((await new SaidIndex().ask([{ ...f, active: true }], 'needle', 5000)).hits[0]).toMatchObject({ active: true });
});
