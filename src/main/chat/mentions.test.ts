import { appendFileSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Mentioned, Written } from '@shared/chat/mentions';
import { ChatModel } from '@shared/chat/model';
import type { ChatTurn } from '@shared/chat/types';
import { partsOf, promptParts } from '../../renderer/chat/find/parts';
import { promptUses, stepFiles, usesIn } from '../../renderer/chat/mentioned/uses';
import { Story } from '../../../tests/support/chat-story';
import { atRest } from '../../../tests/support/timing';
import { ChatFile } from './file';
import { Collector, listed as together } from './mentions';
import { ChatReads } from './reads';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'chat-mentions-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const ROOT = '/Users/me/shop', who = { root: ROOT, home: '/Users/me' };
const story = (o: { session?: string; from?: number; name?: string } = {}) => new Story({ cwd: ROOT, session: 's', ...o });
const at = (name = 'a.jsonl') => join(dir, name);
const save = (s: Story, name = 'a.jsonl') => { writeFileSync(at(name), s.toString()); return at(name); };

/** A conversation as a window lists it: what it was told, put together. */
class Window {
  rows = new Map<string, Written>();
  next: string | undefined;
  /** How many rows each answer had, and whether it was all of them. */
  told: { ids: string[]; all: boolean }[] = [];
  more = false;
  constructor(readonly reads: ChatReads, readonly chat = 't1') {}
  async open(path: string, after?: number) { await this.reads.answer(this.chat, { ask: 'open', path, ...who, ...(after === undefined ? {} : { after }) }); return this; }
  async grown(path: string) { return this.reads.answer(this.chat, { ask: 'grown', path }); }
  async ask(): Promise<this> {
    for (let done = false; !done;) {
      const m: Omit<Mentioned, 'key'> = await this.reads.answer(this.chat, { ask: 'mentioned', ...(this.next === undefined ? {} : { next: this.next }) });
      if (m.all) this.rows.clear();
      for (const r of m.rows) if (r.count > 0 || r.step !== undefined || r.made) this.rows.set(r.id, r); else this.rows.delete(r.id);
      this.told.push({ ids: m.rows.map((r) => r.id), all: m.all === true });
      this.next = m.next;
      this.more = m.more === true;
      done = m.done;
    }
    return this;
  }
  /** Those named in the conversation, the last ones first, with how many times. */
  get named() { return [...this.rows.values()].filter((r) => r.count > 0).sort((a, b) => b.mentions[0]!.n - a.mentions[0]!.n).map((r) => `${name(r)} ×${r.count}`); }
  get steps() { return [...this.rows.values()].filter((r) => r.step !== undefined).sort((a, b) => b.step! - a.step!).map(name); }
  of(id: string) { return this.rows.get(id)!; }
}
const name = (r: Written) => (r.target.t === 'file' ? r.target.path : r.target.url);
const listed = async (path: string, reads = new ChatReads(Date.now)) => (await new Window(reads).open(path)).ask();

describe('what was said', () => {
  test('by either of them, in texts, plans and prompts: the last first, each counted', async () => {
    const s = story().prompt('look at src/cart.ts and https://example.com/rule').says('In `src/cart.ts:4` and [the rule](https://example.com/rule).').over(3)
      .prompt('go on').begins('ExitPlanMode', { plan: 'Change `src/tiers.ts`' }).ends('User has approved your plan.', { plan: 'Change `src/tiers.ts`' }).says('Done: `src/cart.ts`.').over(2);
    const w = await listed(save(s));
    expect(w.named).toEqual(['src/cart.ts ×3', 'src/tiers.ts ×1', 'https://example.com/rule ×2']);
    const [last, before, first] = w.of('file:src/cart.ts').mentions;
    expect([last!.line, before!.line, first!.line]).toEqual([null, 4, null]);
    expect([last!.who, before!.who, first!.who]).toEqual(['claude', 'claude', 'you']);
    expect(first).toMatchObject({ item: null, at: `prompt:${first!.turn}` });
    expect(before!.around.text).toBe('In src/cart.ts:4 and the rule.');
    expect(w.of('web:https://example.com/rule').mentions.map((m) => m.label)).toEqual(['the rule', null]);
    expect(first!.when).toBe(Date.parse(s.lines[0]!.timestamp as string));
  });

  test('not in code, commands, what they print, thinking, or a long text pasted', async () => {
    const long = Array.from({ length: 60 }, (_, i) => `src/log-${i}.ts`).join('\n');
    const w = await listed(save(story().prompt(`see \n\n<pasted_content id="3c1f">\n${long}\n</pasted_content id="3c1f">\n\n and tell me`).thinks(3, '`src/a.ts`').says('```ts\n// src/b.ts https://example.com\n```').runs('cat src/c.ts', 'Show it', 'src/d.ts', 1).over(1)));
    expect(w.steps).toEqual([]);
    expect(w.named).toEqual([]);
  });

  test('a line written twice counts once', async () => {
    const s = story().prompt('hi').says('See `src/a.ts`.').over(1);
    s.lines.push({ ...s.lines[1]! });
    expect((await listed(save(s))).named).toEqual(['src/a.ts ×1']);
  });

  test('two texts of one line have places of their own, and one told again takes only its own away', async () => {
    const s = story().prompt('hi').says('`src/a.ts` and `src/b.ts`').over(1), path = save(s), w = await listed(path), line = s.lines[1]!;
    const message = line.message as { content: { type: string; text: string }[] }, both = { ...line, uuid: 'both', message: { ...message, id: 'both', content: [...message.content, { type: 'text', text: 'Then `src/a.ts` again' }] } };
    appendFileSync(path, `${JSON.stringify(both)}\n`);
    await w.grown(path);
    await w.ask();
    const places = w.of('file:src/a.ts').mentions.map((m) => m.n);
    expect([w.named, new Set(places).size]).toEqual([['src/a.ts ×3', 'src/b.ts ×2'], 3]);
    expect(places).toEqual([...places].sort((a, b) => b - a));
  });

  test('of many mentions the last fifty, and how many there are', async () => {
    const s = story();
    for (let i = 0; i < 70; i++) s.prompt(`${i}`).says(`\`src/a.ts:${i + 1}\``).over(1);
    const r = (await listed(save(s))).of('file:src/a.ts');
    expect([r.count, r.mentions.length, r.mentions[0]!.line, r.mentions[49]!.line]).toEqual([70, 50, 70, 21]);
  });
});

describe('what it worked with', () => {
  test('files read and changed, and those an agent tells of; not one that failed, was refused, or is under way', async () => {
    const s = story().prompt('fix it').read(`${ROOT}/src/a.ts`, 'x').edits(`${ROOT}/src/b.ts`, 1, ['-a', '+b']).step('Read', { file_path: `${ROOT}/src/gone.ts` }, 'File does not exist.', 'Error', 1, { is_error: true })
      .denied('Edit', { file_path: `${ROOT}/src/no.ts`, old_string: 'a', new_string: 'b' }, 'no').step('Task', { description: 'Look', prompt: 'Look', subagent_type: 'Explore' }, [{ type: 'text', text: 'In `src/told.ts`.' }], { status: 'completed', content: [{ type: 'text', text: 'In `src/told.ts`.' }] })
      .begins('Read', { file_path: `${ROOT}/src/now.ts` });
    const w = await listed(save(s));
    expect(w.named).toEqual([]);
    expect(w.steps).toEqual(['src/told.ts', `${ROOT}/src/b.ts`, `${ROOT}/src/a.ts`]);
  });

  test('one under way is there once it is over, and one read may be named later', async () => {
    const s = story().prompt('look').begins('Read', { file_path: `${ROOT}/src/a.ts` }), path = save(s), w = await listed(path), had = s.lines.length;
    expect(w.rows.size).toBe(0);
    s.ends('x', { type: 'text', file: { filePath: `${ROOT}/src/a.ts`, content: 'x', numLines: 1, startLine: 1, totalLines: 1 } }).says(`It is in \`${ROOT}/src/a.ts\`.`);
    appendFileSync(path, s.lines.slice(had).map((l) => `${JSON.stringify(l)}\n`).join(''));
    await w.grown(path);
    await w.ask();
    expect(w.of(`file:${ROOT}/src/a.ts`)).toMatchObject({ count: 1, target: { sure: true } });
    expect(w.steps).toHaveLength(1);
  });

  const url = 'https://claude.ai/artifact/abcdef123';
  const publishes = (s: Story, title: string, o = {}) => s.step('Artifact', { file_path: '/tmp/a.html', title, ...o }, 'Published', { url, title });
  test('an artifact it published, as it was last called, with no text naming it', async () => {
    const s = publishes(publishes(story().prompt('draw it'), 'First'), 'The cart');
    const w = await listed(save(s));
    expect(w.of('artifacts:abcdef123')).toMatchObject({ count: 0, made: { title: 'The cart' }, target: { t: 'page', url } });
  });
  test('very many of them don’t keep the chat waiting', async () => {
    const s = story().prompt('draw them');
    for (let i = 0; i < 500; i++) publishes(s, `Page ${i}`, { html: 'x'.repeat(200) });
    const file = new ChatFile({ file: save(s), ...who }), c = new Collector(() => 'c');
    await file.tail(1);
    let most = 0;
    for (let done = false; !done;) { const start = performance.now(); done = await c.go(file, start); most = Math.max(most, performance.now() - start); }
    expect(together([c], true).rows).toMatchObject([{ made: { title: 'Page 499' } }]);
    expect(atRest(most, 200)).toBeLessThan(200);
  });
  test('one deleted since isn’t there, unless a text names it', async () => {
    const s = publishes(story().prompt('draw it'), 'The cart').step('Artifact', { action: 'delete', url }, 'Deleted', { deleted: true });
    expect((await listed(save(s))).rows.size).toBe(0);
    const w = await listed(save(s.says(`It was at ${url}`), 'b.jsonl'));
    expect(w.of('artifacts:abcdef123')).toMatchObject({ count: 1 });
    expect(w.of('artifacts:abcdef123').made).toBeUndefined();
  });
});

describe('as the conversation goes on', () => {
  test('only what changed is told, and everything to whoever says a word it doesn’t know', async () => {
    const s = story().prompt('hi').says('`src/a.ts` `src/b.ts`').over(1), path = save(s), w = await listed(path), had = s.lines.length;
    s.prompt('and').says('`src/b.ts` `src/c.ts`').over(1);
    appendFileSync(path, s.lines.slice(had).map((l) => `${JSON.stringify(l)}\n`).join(''));
    await w.grown(path);
    w.told = [];
    await w.ask();
    expect(w.told).toEqual([{ ids: expect.arrayContaining(['file:src/b.ts', 'file:src/c.ts']), all: false }]);
    expect(w.told[0]!.ids).toHaveLength(2);
    expect(w.named).toEqual(['src/c.ts ×1', 'src/b.ts ×2', 'src/a.ts ×1']);
    w.told = [];
    await w.ask();
    expect(w.told).toEqual([{ ids: [], all: false }]);
    w.next = 'nothing of ours';
    w.told = [];
    await w.ask();
    expect(w.told[0]).toMatchObject({ all: true });
    expect(w.rows.size).toBe(3);
  });

  test('a turn gone back from takes its own away, and what it worked with', async () => {
    const s = story().prompt('hi').says('`src/a.ts`').over(1), before = s.last, path = save(s);
    s.prompt('wrong').says('`src/a.ts` `src/b.ts`').read(`${ROOT}/src/r.ts`, 'x').over(1);
    writeFileSync(path, s.toString());
    const w = await listed(path), had = s.lines.length;
    expect(w.named).toEqual(['src/b.ts ×1', 'src/a.ts ×2']);
    s.backTo(before).prompt('right').says('`src/c.ts`').over(1);
    appendFileSync(path, s.lines.slice(had).map((l) => `${JSON.stringify(l)}\n`).join(''));
    await w.grown(path);
    await w.ask();
    expect(w.named).toEqual(['src/c.ts ×1', 'src/a.ts ×1']);
    expect(w.steps).toEqual([]);
    // The same for whoever reads it only now.
    expect((await listed(path)).named).toEqual(w.named);
  });

  test('/clear goes on in the same list; another conversation has its own', async () => {
    const now = Date.now(), reads = new ChatReads(() => now), w = new Window(reads);
    await w.open(save(story({ name: 'one', from: now - 60_000 }).prompt('hi').says('`src/a.ts` `src/b.ts`').over(1), 'one.jsonl'));
    await w.ask();
    const next = story({ name: 'two', session: 't', from: now - 1000 }).line({ type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>' } }).prompt('on').says('`src/b.ts`').over(1);
    await w.open(save(next, 'two.jsonl'), now - 1000);
    await w.ask();
    expect(w.named).toEqual(['src/b.ts ×2', 'src/a.ts ×1']);
    await w.open(save(story({ name: 'three' }).prompt('hi').says('`src/z.ts`').over(1), 'three.jsonl'));
    await w.ask();
    expect(w.named).toEqual(['src/z.ts ×1']);
  });
});

describe('once nobody looked for a while', () => {
  test('it goes on from where it was; a file written anew is read anew', async () => {
    const reads = new ChatReads(Date.now), s = story().prompt('hi').says('`src/a.ts`').over(1), path = save(s), w = await listed(path, reads), had = s.lines.length;
    await reads.answer('t1', { ask: 'close' });
    s.says('`src/b.ts`');
    appendFileSync(path, s.lines.slice(had).map((l) => `${JSON.stringify(l)}\n`).join(''));
    w.told = [];
    await (await w.open(path)).ask();
    expect(w.told).toEqual([{ ids: ['file:src/b.ts'], all: false }]);
    expect(w.named).toEqual(['src/b.ts ×1', 'src/a.ts ×1']);
    await reads.answer('t1', { ask: 'close' });
    save(story({ name: 'other' }).prompt('hello there').says('`src/c.ts`').over(1).says('`src/d.ts` and more words than there were'));
    await (await w.open(path)).ask();
    expect(w.named).toEqual(['src/d.ts ×1', 'src/c.ts ×1']);
  });
  test('the file may have moved meanwhile', async () => {
    const reads = new ChatReads(Date.now), s = story().prompt('hi').says('`src/a.ts`').over(1), path = save(s), w = await listed(path, reads);
    renameSync(path, at('moved.jsonl'));
    appendFileSync(at('moved.jsonl'), `${JSON.stringify(s.says('`src/b.ts`').lines.at(-1))}\n`);
    await w.grown(at('moved.jsonl'));
    w.told = [];
    await w.ask();
    expect(w.told).toEqual([{ ids: ['file:src/b.ts'], all: false }]);
  });
  test('two windows have one reading, and each its own place in it', async () => {
    const reads = new ChatReads(Date.now), path = save(story().prompt('hi').says('`src/a.ts`').over(1)), one = await listed(path, reads), two = new Window(reads);
    await two.ask();
    expect(two.named).toEqual(one.named);
    expect(two.told[0]!.all).toBe(true);
  });
});

test('too many are not all listed: the last ones are, and it says so', async () => {
  const s = story();
  for (let i = 0; i < 1100; i++) s.prompt(`${i}`).says(Array.from({ length: 20 }, (_, k) => `\`src/f${i % 60}-${k}.ts\``).join(' ')).over(1);
  const w = await listed(save(s));
  expect(w.more).toBe(true);
  expect(w.named[0]).toMatch(/^src\/f19-19\.ts/);
  const all = [...w.rows.values()].reduce((n, r) => n + r.count, 0);
  expect(all).toBe(20_000);
}, 20_000);

// The page reads the same file with the whole model: what is listed is what is on it, in every sample.
const SAMPLES = 'tests/fixtures/chat';
test.each(readdirSync(SAMPLES).filter((f) => f.endsWith('.jsonl')))('%s: each mention is on the page, where it says', async (sample) => {
  const file = join(SAMPLES, sample), m = new ChatModel(who);
  let pos = 0;
  for (const line of readFileSync(file, 'utf8').split('\n')) { if (line) m.push(JSON.parse(line), pos); pos += Buffer.byteLength(line) + 1; }
  const turns: ChatTurn[] = m.turns.filter((t) => !t.left), w = await listed(file);
  const there = turns.flatMap((t) => [...(t.prompt ? promptUses(t.id, t.prompt).map((u) => `${t.id} null ${u.at} ${u.from}-${u.to}`) : []),
    ...t.items.flatMap((i) => (i.k === 'text' || i.k === 'plan' ? usesIn(i.id, i.md).map((u) => `${t.id} ${i.id} ${u.at} ${u.from}-${u.to}`) : []))]);
  const said = [...w.rows.values()].flatMap((r) => r.mentions.map((x) => `${x.turn} ${x.item} ${x.at} ${x.from}-${x.to}`));
  expect(said.sort()).toEqual(there.sort());
  for (const r of w.rows.values()) for (const x of r.mentions) {
    const t = turns.find((u) => u.id === x.turn)!, parts = x.item === null ? promptParts(t.id, t.prompt!) : partsOf(t.items.find((i) => i.id === x.item)!);
    expect([...parts].some((p) => p.at === x.at && p.text.length >= x.to)).toBe(true);
  }
  const steps = new Set(turns.flatMap((t) => t.items.flatMap((i) => stepFiles(i).map((f) => f.path))));
  expect(new Set(w.steps)).toEqual(steps);
});

describe('however it is read', () => {
  const samples = readdirSync(SAMPLES).filter((f) => f.endsWith('.jsonl'));
  const told = (rows: Iterable<Written>) => [...rows].map((r) => ({ id: r.id, count: r.count, mentions: r.mentions.map(({ n: _, ...m }) => m), step: r.step !== undefined, made: r.made?.title })).sort((a, b) => a.id.localeCompare(b.id));
  test.each(samples)('%s: in small pieces, it is the same', async (sample) => {
    const path = join(SAMPLES, sample), all = told((await listed(path)).rows.values());
    for (const chunk of [97, 700, 3000]) {
      const file = new ChatFile({ file: path, ...who }), c = new Collector(() => 'c');
      await file.tail(1);
      while (!await c.go(file, -Infinity, chunk));
      expect(told(together([c], true).rows), `${chunk}`).toEqual(all);
    }
  });
  test.each(samples)('%s: a line at a time as it is written, it is the same', async (sample) => {
    const lines = readFileSync(join(SAMPLES, sample), 'utf8').split(/(?<=\n)/), path = at('grows.jsonl'), first = Math.ceil(lines.length / 3);
    writeFileSync(path, lines.slice(0, first).join(''));
    const w = await listed(path);
    for (const l of lines.slice(first)) { appendFileSync(path, l); await w.grown(path); await w.ask(); }
    expect(told(w.rows.values())).toEqual(told((await listed(path)).rows.values()));
  });
});
