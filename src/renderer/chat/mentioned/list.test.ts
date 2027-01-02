import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Mention, Mentioned, Written } from '@shared/chat/mentions';
import type { ChatEvent } from '@shared/chat/types';
import { Mentions, type Listed } from './list';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const ROOT = '/Users/me/shop';
/** A mention at a place, of a line, with an address of its own, by a link's words. */
const at = (n: number, o: Partial<Mention> = {}): Mention => ({ turn: 't', item: 'i', at: 'i:0', from: 0, to: 1, n, who: 'claude', when: n, line: null, label: null, around: { text: `at ${n}`, from: 0, to: 2 }, ...o });
const file = (path: string, ns: (number | Mention)[], o: Partial<Written> & { sure?: boolean } = {}): Written => {
  const { sure = false, ...rest } = o, mentions = ns.map((n) => (typeof n === 'number' ? at(n) : n)).sort((a, b) => b.n - a.n);
  return { id: `file:${path}`, target: { t: 'file', path, sure }, count: mentions.length, mentions, ...rest };
};
const page = (id: string, url: string, ns: (number | Mention)[], o: Partial<Written> = {}): Written => ({ ...file('x', ns), id, target: { t: 'page', url }, ...o });
const gone = (w: Written): Written => ({ id: w.id, target: w.target, count: 0, mentions: [] });

function setup(o: { there?: string[]; task?: { url: string; title: string }; slow?: boolean } = {}) {
  const there = new Set(o.there ?? []), asked: string[] = [], nexts: (string | undefined)[] = [], closed: string[] = [], waits: (() => void)[] = [];
  let answers: (Mentioned | null)[] = [], tell: (e: ChatEvent) => void = () => {}, count = 0;
  const list = new Mentions('t1', {
    api: {
      mentioned: async (_, next) => { nexts.push(next); return answers.length > 0 ? answers.shift()! : { key: 'k', rows: [], next: next ?? 'n', done: true }; },
      mentionedClose: (id) => { closed.push(id); }
    },
    on: (cb) => { tell = cb; return () => { tell = () => {}; }; },
    resolve: async (path) => {
      asked.push(path);
      if (o.slow) await new Promise<void>((r) => { waits.push(r); });
      const real = path.startsWith('/') ? path : `${ROOT}/${path.replace(/^\.\//, '')}`;
      return there.has(real) ? { path: real, rel: real.slice(ROOT.length + 1) } : null;
    },
    away: (path, sure) => (sure ? /^[~/]/ : /^(?:~|\/(?:Users|etc)\/)/).test(path) && !path.startsWith(`${ROOT}/`),
    here: (path) => (path.startsWith(`${ROOT}/`) ? path.slice(ROOT.length + 1) : path),
    task: () => o.task ?? null
  });
  const settle = async (ms = 0) => { await vi.advanceTimersByTimeAsync(ms); };
  const answer = (rows: Written[], more: Partial<Mentioned> = {}): Mentioned => ({ key: 'k', rows, next: `n${++count}`, done: true, ...more });
  /** What main has to say next, and that it does. */
  const says = async (...its: (Mentioned | null)[]) => { answers.push(...its); tell({ terminalId: 't1', e: 'mentioned' }); await settle(100); };
  const first = async (...rows: Written[]) => { answers = [answer(rows, { all: true })]; const stop = list.look('list'); await settle(100); return stop; };
  return { list, there, asked, nexts, closed, waits, settle, says, answer, first, answers: (...a: (Mentioned | null)[]) => { answers = a; }, tell: (e: ChatEvent) => tell(e) };
}
const names = (l: Listed) => l.rows.map((r) => `${r.in} ${r.name}${r.count === 1 ? '' : ` ×${r.count}`}`);
const shop = (...rels: string[]) => rels.map((r) => `${ROOT}/${r}`);

describe('which row a name belongs to', () => {
  test('a file written in many ways is one, with the mentions of all of them, the last first', async () => {
    const s = setup({ there: shop('src/panels.ts') });
    await s.first(file('src/panels.ts', [5, 9]), file(`${ROOT}/src/panels.ts`, [7], { sure: true }), file('./src/panels.ts', [at(8, { line: 12 })]));
    const { rows } = s.list.get();
    expect(rows).toMatchObject([{ id: `file:${ROOT}/src/panels.ts`, in: 'files', name: 'panels.ts', under: 'src', path: `${ROOT}/src/panels.ts`, count: 4, away: false, gone: false, line: null }]);
    expect(rows[0]!.mentions.map((m) => m.n)).toEqual([9, 8, 7, 5]);
  });

  test('it opens at the line it was named with last', async () => {
    const s = setup({ there: shop('a.ts') });
    await s.first(file('a.ts', [at(3, { line: 4 }), at(1, { line: 9 })]));
    expect(s.list.get().rows[0]).toMatchObject({ line: 4, under: '' });
  });

  test('a name alone is the file of the steps that ends with it, when there is one', async () => {
    const s = setup({ there: shop('src/panels.ts', 'src/a/index.ts', 'src/b/index.ts') });
    const step = (rel: string, n: number) => file(`${ROOT}/${rel}`, [], { step: n, sure: true });
    await s.first(file('panels.ts', [9]), file('index.ts', [8]), step('src/panels.ts', 3), step('src/a/index.ts', 2), step('src/b/index.ts', 1));
    expect(names(s.list.get())).toEqual(['files panels.ts']);
    expect(s.list.get().rows[0]!.path).toBe(`${ROOT}/src/panels.ts`);
    expect(s.list.get().steps.map((r) => r.path)).toEqual(shop('src/a/index.ts', 'src/b/index.ts'));
  });

  test('a name the project has nothing for is nothing, unless a link or a step is sure of it: that file has gone', async () => {
    const s = setup();
    await s.first(file('user.name', [9]), file('docs/old.md', [8], { sure: true }), file(`${ROOT}/tmp.ts`, [], { step: 3, sure: true }));
    expect(s.list.get().rows).toMatchObject([{ name: 'old.md', under: 'docs', gone: true }]);
    expect(s.list.get().steps).toMatchObject([{ name: 'tmp.ts', gone: true }]);
    expect(s.list.get().count).toBe(1);
  });

  test('a file from elsewhere is taken at its word: nobody looks for it', async () => {
    const s = setup();
    await s.first(file('~/Desktop/pricing.md', [9]), file('/etc/hosts', [], { step: 2, sure: true }));
    expect(s.asked).toEqual([]);
    expect(s.list.get().rows).toMatchObject([{ name: 'pricing.md', under: '~/Desktop', away: true, gone: false }]);
    expect(s.list.get().steps).toMatchObject([{ name: 'hosts', under: '/etc', away: true }]);
  });

  test('one a link or a step is sure of is from elsewhere wherever it is; a name alone that begins like an address is not', async () => {
    const s = setup();
    await s.first(file('/srv/app/a.ts', [9], { sure: true }), file('/api/users.json', [8]), file('/bin/zsh', [], { step: 2, sure: true }));
    expect(s.asked).toEqual(['/api/users.json']);
    expect(s.list.get().rows).toMatchObject([{ name: 'a.ts', under: '/srv/app', away: true, gone: false }]);
    expect(s.list.get().steps).toMatchObject([{ name: 'zsh', under: '/bin', away: true, gone: false }]);
  });

  test('names are told on one line, without what can’t be seen, and no longer than they can be read', async () => {
    const odd = 'src/in\u202evoice\u200b.ts', long = `${'x'.repeat(260)}.ts`, url = 'https://app.clickup.com/t/86abc12', s = setup({ there: shop(odd, long), task: { url, title: `Fix\n the\u202e cart ${'x'.repeat(300)}` } });
    await s.first(file(odd, [9]), file(long, [8]));
    const [a, b, c] = s.list.get().rows;
    expect([a!.name, a!.under, a!.path]).toEqual(['invoice.ts', 'src', `${ROOT}/${odd}`]);
    expect([b!.name.length, c!.name.length, c!.name.slice(0, 13)]).toEqual([200, 200, 'Fix the cart ']);
  });

  test('pages: each in its section, by what the last link that has words calls it, opened as it was written last', async () => {
    const s = setup();
    await s.first(
      page('web:https://example.com/docs', 'https://example.com/docs', [at(1, { label: 'The docs' }), at(5, { url: 'https://example.com/docs#two' })]),
      page('code:github.com/acme/shop#128', 'https://github.com/acme/shop/pull/128', [at(4)]),
      page('tasks:app.clickup.com/86abc12', 'https://app.clickup.com/t/86abc12', [at(3)]),
      page('artifacts:11111111-2222-3333-4444-555555555555', 'https://claude.ai/code/artifact/11111111-2222-3333-4444-555555555555', [at(2, { label: 'here' })], { made: { title: 'Prices', n: 2 } })
    );
    expect(s.list.get().rows).toMatchObject([
      { in: 'artifacts', name: 'Prices' }, { in: 'code', name: 'acme/shop#128', url: 'https://github.com/acme/shop/pull/128' }, { in: 'tasks', name: '86abc12' },
      { in: 'web', name: 'The docs', under: 'example.com', url: 'https://example.com/docs#two', count: 2 }
    ]);
  });

  test('an artifact nobody named is listed all the same', async () => {
    const s = setup();
    await s.first(page('artifacts:11111111-2222-3333-4444-555555555555', 'https://claude.ai/code/artifact/11111111-2222-3333-4444-555555555555', [], { made: { title: 'Prices', n: 2 } }));
    expect([names(s.list.get()), s.list.get().count]).toEqual([['artifacts Prices ×0'], 1]);
  });

  test('the task the session was started from is one of its tasks, named or not, whatever its site', async () => {
    const url = 'https://www.notion.so/8f0a11112222333344445555aaaabbbb', s = setup({ task: { url, title: 'Fix the cart' } });
    await s.first();
    expect(s.list.get().rows).toMatchObject([{ in: 'tasks', name: 'Fix the cart', under: 'notion.so', url, count: 0 }]);
    await s.says(s.answer([page(`web:${url}`, url, [4])]));
    s.list.arrange();
    expect(s.list.get().rows.filter((r) => r.in === 'tasks')).toMatchObject([{ name: 'Fix the cart', count: 1 }]);
  });
});

describe('looking for the files', () => {
  test('twenty at a time, those named last first', async () => {
    const s = setup({ slow: true, there: shop(...Array.from({ length: 50 }, (_, i) => `f${i}.ts`)) });
    await s.first(...Array.from({ length: 50 }, (_, i) => file(`f${i}.ts`, [i + 1])));
    expect([s.asked.length, s.asked[0], s.asked[19]]).toEqual([20, 'f49.ts', 'f30.ts']);
    s.waits.splice(0, 5).forEach((r) => r());
    await s.settle();
    expect(s.asked.length).toBe(25);
    while (s.waits.length > 0) { s.waits.splice(0).forEach((r) => r()); await s.settle(); }
    await s.settle(100);
    expect([s.asked.length, s.list.get().rows.length, s.list.get().rows[0]!.name]).toEqual([50, 50, 'f49.ts']);
  });

  test('one that isn’t there is looked for again once the project changes, a few changes at a time; one that is there isn’t', async () => {
    const s = setup({ there: shop('a.ts') });
    await s.first(file('a.ts', [1]), file('new.ts', [2]));
    expect(names(s.list.get())).toEqual(['files a.ts']);
    s.asked.length = 0;
    s.there.add(`${ROOT}/new.ts`);
    s.list.changed(); s.list.changed();
    await s.settle(5000);
    expect(s.asked).toEqual(['new.ts']);
    expect([names(s.list.get()), s.list.get().waiting]).toEqual([['files a.ts'], 1]);
  });

  test('one that isn’t there is looked for again when it is named again, and when the list is put in order', async () => {
    const s = setup();
    await s.first(file('new.ts', [2]), file('other.ts', [1]));
    s.there.add(`${ROOT}/new.ts`);
    await s.says(s.answer([file('new.ts', [2, 5])]));
    expect(names(s.list.get())).toEqual(['files new.ts ×2']);
    s.there.add(`${ROOT}/other.ts`);
    s.list.arrange();
    await s.settle(100);
    expect([s.list.get().rows.length, s.list.get().waiting]).toEqual([1, 1]);
  });

  test('put in order, those that were there are looked at again: one may have gone; so is one alone', async () => {
    const s = setup({ there: shop('a.ts', 'b.ts') });
    await s.first(file('a.ts', [1], { sure: true }), file('b.ts', [2]));
    s.there.clear();
    s.list.arrange();
    expect(names(s.list.get())).toEqual(['files b.ts', 'files a.ts']);
    await s.settle(100);
    // It was a file of the project: what it says now is that it was.
    expect(s.list.get().rows.map((r) => [r.name, r.gone])).toEqual([['b.ts', true], ['a.ts', true]]);
    s.there.add(`${ROOT}/a.ts`);
    s.list.check(s.list.get().rows[1]!);
    await s.settle(100);
    expect(s.list.get().rows.map((r) => r.gone)).toEqual([true, false]);
  });
});

describe('nothing moves by itself', () => {
  const abc = { there: shop('a.ts', 'b.ts', 'c.ts') };
  test('the last named first, as of when it came on screen; what is new waits, and is counted', async () => {
    const s = setup(abc);
    await s.first(file('a.ts', [1]), file('b.ts', [2]));
    expect(names(s.list.get())).toEqual(['files b.ts', 'files a.ts']);
    await s.says(s.answer([file('a.ts', [1, 7]), file('c.ts', [8])]));
    expect([names(s.list.get()), s.list.get().waiting, s.list.get().count]).toEqual([['files b.ts', 'files a.ts ×2'], 1, 3]);
    s.list.arrange();
    expect([names(s.list.get()), s.list.get().waiting]).toEqual([['files c.ts', 'files a.ts ×2', 'files b.ts'], 0]);
  });

  test('with nothing listed yet the first ones are there at once', async () => {
    const s = setup(abc);
    await s.first();
    expect(s.list.get()).toMatchObject({ state: 'ready', rows: [], count: 0 });
    await s.says(s.answer([file('a.ts', [3])]));
    expect([names(s.list.get()), s.list.get().waiting]).toEqual([['files a.ts'], 0]);
  });

  test('with nothing listed yet, what comes together is there together, as soon as its files are found', async () => {
    const s = setup({ slow: true, there: shop('a.ts', 'b.ts') }), web = page('web:https://example.com/a', 'https://example.com/a', [4]);
    await s.first();
    await s.says(s.answer([file('a.ts', [5]), file('b.ts', [3]), web]));
    expect([names(s.list.get()), s.list.get().state, s.list.get().waiting]).toEqual([[], 'ready', 0]);
    s.waits.splice(0).forEach((r) => r());
    await s.settle(100);
    expect([names(s.list.get()), s.list.get().waiting, s.list.get().count]).toEqual([['files a.ts', 'files b.ts', 'web a'], 0, 3]);
    // From here on what is new waits.
    s.there.add(`${ROOT}/c.ts`);
    await s.says(s.answer([file('c.ts', [9])]));
    s.waits.splice(0).forEach((r) => r());
    await s.settle(100);
    expect([s.list.get().rows.length, s.list.get().waiting]).toEqual([3, 1]);
  });

  test('a file that takes long to be found doesn’t keep the others: it comes in its place', async () => {
    const s = setup({ slow: true, there: shop('a.ts') }), web = page('web:https://example.com/a', 'https://example.com/a', [4]);
    await s.first();
    await s.says(s.answer([file('a.ts', [5]), web]));
    await s.settle(400);
    expect(names(s.list.get())).toEqual(['web a']);
    s.waits.splice(0).forEach((r) => r());
    await s.settle(100);
    expect([names(s.list.get()), s.list.get().waiting]).toEqual([['files a.ts', 'web a'], 0]);
  });

  test('seen again, it is in order again', async () => {
    const s = setup(abc), stop = await s.first(file('a.ts', [1]), file('b.ts', [2]));
    const tab = s.list.look('count');
    stop();
    await s.says(s.answer([file('a.ts', [9, 1])]));
    s.list.look('list');
    expect([names(s.list.get()), s.closed]).toEqual([['files a.ts ×2', 'files b.ts'], []]);
    tab();
  });

  test('a file of the steps that is named then waits in Files, and stays where it was till then; other steps come last', async () => {
    const s = setup(abc), step = (rel: string, n: number, ns: number[] = []) => file(`${ROOT}/${rel}`, ns, { step: n, sure: true });
    await s.first(file('a.ts', [1]), step('b.ts', 2));
    await s.says(s.answer([step('b.ts', 2, [5]), step('c.ts', 6)]));
    expect([names(s.list.get()), s.list.get().steps.map((r) => r.name), s.list.get().waiting, s.list.get().count]).toEqual([['files a.ts'], ['b.ts', 'c.ts'], 1, 2]);
    s.list.arrange();
    expect([names(s.list.get()), s.list.get().steps.map((r) => r.name)]).toEqual([['files b.ts', 'files a.ts'], ['c.ts']]);
  });

  test('what isn’t named any more goes at once; one a step has goes there', async () => {
    const s = setup(abc), b = file(`${ROOT}/b.ts`, [2], { step: 1, sure: true });
    await s.first(file('a.ts', [1]), b);
    await s.says(s.answer([gone(file('a.ts', [1])), { ...gone(b), step: 1 }]));
    expect([names(s.list.get()), s.list.get().steps.map((r) => r.name), s.list.get().count]).toEqual([[], ['b.ts'], 0]);
  });

  const step = (rel: string, n: number, ns: number[] = []) => file(`${ROOT}/${rel}`, ns, { step: n, sure: true });
  const where = (l: Listed) => l.rows.map((r) => `${r.path!.slice(ROOT.length + 1)}${r.gone ? ' gone' : ''}`);

  test('a name alone stays the file’s it was, though another by that name comes', async () => {
    const s = setup({ there: shop('src/a/index.ts', 'src/b/index.ts', 'c.ts') });
    await s.first(file('index.ts', [5]), step('src/a/index.ts', 3), file('c.ts', [1]));
    expect(where(s.list.get())).toEqual(['src/a/index.ts', 'c.ts']);
    await s.says(s.answer([step('src/b/index.ts', 9)]));
    expect([where(s.list.get()), s.list.get().steps.map((r) => r.under), s.list.get().waiting]).toEqual([['src/a/index.ts', 'c.ts'], ['src/b'], 0]);
    s.list.arrange();
    expect(where(s.list.get())).toEqual(['src/a/index.ts', 'c.ts']);
  });

  test('a file that wasn’t written yet keeps its row once it is, and what is done on it: by its step, or found by itself', async () => {
    for (const how of ['step', 'found']) {
      const s = setup({ there: shop('c.ts') });
      await s.first(file('docs/notes.md', [5], { sure: true }), file('c.ts', [1]));
      expect(s.list.get().rows.map((r) => [r.name, r.gone])).toEqual([['notes.md', true], ['c.ts', false]]);
      const { id } = s.list.get().rows[0]!;
      s.there.add(`${ROOT}/docs/notes.md`);
      if (how === 'step') await s.says(s.answer([step('docs/notes.md', 7)])); else s.list.changed();
      await s.settle(4000);
      expect([where(s.list.get()), s.list.get().rows[0]!.id, s.list.get().waiting, s.list.get().count], how).toEqual([['docs/notes.md', 'c.ts'], id, 0, 2]);
      s.there.clear();
      s.list.check(s.list.get().rows[0]!);
      await s.settle(100);
      expect(where(s.list.get()), how).toEqual(['docs/notes.md gone', 'c.ts']);
      s.list.arrange();
      expect(s.list.get().rows[0]!.id, how).toBe(`file:${ROOT}/docs/notes.md`);
    }
  });

  test('the mentions under a row are those of when it was opened, or the list put in order: what comes is only counted', async () => {
    const s = setup(abc), under = () => s.list.get().rows.map((r) => r.shown.map((m) => m.n));
    await s.first(file('a.ts', [3, 2]), file('b.ts', [1]));
    await s.says(s.answer([file('a.ts', [8, 3, 2]), file('b.ts', [9, 1])]));
    expect([under(), names(s.list.get()), s.list.get().rows[0]!.mentions[0]!.n]).toEqual([[[3, 2], [1]], ['files a.ts ×3', 'files b.ts ×2'], 8]);
    s.list.opens(s.list.get().rows[0]!);
    expect(under()).toEqual([[8, 3, 2], [1]]);
    // One that was taken back goes at once.
    await s.says(s.answer([file('a.ts', [10, 8, 2])]));
    expect(under()).toEqual([[8, 2], [1]]);
    s.list.arrange();
    expect(under()).toEqual([[10, 8, 2], [9, 1]]);
  });

  test('a row that says the same is the same: whoever draws it has nothing to do', async () => {
    const s = setup(abc);
    await s.first(file('a.ts', [1]), file('b.ts', [2]));
    const [b, a] = s.list.get().rows;
    await s.says(s.answer([file('a.ts', [1, 7])]));
    expect([s.list.get().rows[0] === b, s.list.get().rows[1] === a]).toEqual([true, false]);
  });
});

describe('asking', () => {
  test('until it is done, then when there is more, always from where it was', async () => {
    const s = setup({ there: shop('a.ts', 'b.ts') });
    s.answers(s.answer([file('a.ts', [9])], { all: true, done: false }), s.answer([file('b.ts', [2])], { done: false }), s.answer([]));
    s.list.look('list');
    await s.settle(100);
    expect([s.nexts, names(s.list.get()), s.list.get().state]).toEqual([[undefined, 'n1', 'n2'], ['files a.ts', 'files b.ts'], 'ready']);
    await s.says(s.answer([]));
    expect(s.nexts.at(-1)).toBe('n3');
  });

  test('only while somebody looks; whoever comes back has what was there, and asks for the rest', async () => {
    const s = setup({ there: shop('a.ts') }), stop = await s.first(file('a.ts', [1]));
    stop();
    expect(s.closed).toEqual(['t1']);
    s.tell({ terminalId: 't1', e: 'mentioned' });
    await s.settle(5000);
    expect(s.nexts.length).toBe(1);
    const other = s.list.look('count');
    expect(names(s.list.get())).toEqual(['files a.ts']);
    await s.settle(100);
    expect(s.nexts).toEqual([undefined, 'n1']);
    other(); other();
    expect(s.closed.length).toBe(2);
  });

  test('news of other terminals, or of their turns, isn’t for it', async () => {
    const s = setup();
    await s.first();
    s.tell({ terminalId: 't2', e: 'mentioned' });
    s.tell({ terminalId: 't1', e: 'pending', key: 'k', seq: 1, pending: [] });
    await s.settle(100);
    expect(s.nexts.length).toBe(1);
  });

  test('what comes while it asks is asked for after', async () => {
    const s = setup({ there: shop('a.ts') });
    await s.first();
    s.answers(s.answer([]), s.answer([file('a.ts', [1])]));
    s.tell({ terminalId: 't1', e: 'mentioned' }); s.tell({ terminalId: 't1', e: 'mentioned' }); s.tell({ terminalId: 't1', e: 'mentioned' });
    await s.settle(100);
    expect([s.nexts.length, names(s.list.get())]).toEqual([3, ['files a.ts']]);
  });

  test('all of it again takes the place of what was there; another conversation has nothing waiting', async () => {
    const s = setup({ there: shop('a.ts', 'b.ts') });
    await s.first(file('a.ts', [1]));
    await s.says(s.answer([file('b.ts', [1])], { all: true, key: 'k2' }));
    expect([names(s.list.get()), s.list.get().waiting, s.list.get().count]).toEqual([['files b.ts'], 0, 1]);
  });

  test('told that there is nothing new for now, as its next file isn’t there yet, it keeps what it has', async () => {
    const s = setup({ there: shop('a.ts') });
    await s.first(file('a.ts', [1]));
    await s.says({ key: 'k', rows: [], next: 'n1', done: true });
    expect([s.list.get().state, names(s.list.get())]).toEqual(['ready', ['files a.ts']]);
  });

  test('told anew, as its reader began again, what is listed stays until all of it is there', async () => {
    const s = setup({ there: shop('a.ts', 'b.ts') });
    await s.first(file('a.ts', [1]), file('b.ts', [2]));
    let more: (m: Mentioned) => void = () => {};
    await s.says(s.answer([file('b.ts', [2])], { all: true, done: false }), new Promise<Mentioned>((r) => { more = r; }) as never);
    expect([names(s.list.get()), s.list.get().state]).toEqual([['files b.ts', 'files a.ts'], 'ready']);
    more(s.answer([]));
    await s.settle(100);
    expect(names(s.list.get())).toEqual(['files b.ts']);
  });

  test('no conversation there: none, asked again in a while', async () => {
    const s = setup({ there: shop('a.ts') });
    s.answers(null);
    s.list.look('list');
    await s.settle(100);
    expect(s.list.get()).toMatchObject({ state: 'none', rows: [], count: 0 });
    s.answers(s.answer([file('a.ts', [1])], { all: true }));
    await s.settle(3000);
    expect([s.list.get().state, names(s.list.get())]).toEqual(['ready', ['files a.ts']]);
  });

  test('one that can’t be read says so, with what there was; and that the oldest aren’t listed', async () => {
    const s = setup({ there: shop('a.ts') });
    await s.first(file('a.ts', [1]));
    await s.says({ key: 'k', rows: [], next: '', done: true, unreadable: true });
    expect([s.list.get().state, names(s.list.get())]).toEqual(['unreadable', ['files a.ts']]);
    await s.says(s.answer([file('a.ts', [1])], { all: true, more: true }));
    expect(s.list.get()).toMatchObject({ state: 'ready', more: true });
  });
});

describe('while it is first read', () => {
  test('nothing for a moment, then what was found so far, none of it new; its number only once it is known', async () => {
    const s = setup({ there: shop('a.ts', 'b.ts') });
    let more: (m: Mentioned) => void = () => {};
    s.answers(s.answer([file('a.ts', [9])], { all: true, done: false }), new Promise<Mentioned>((r) => { more = r; }) as never);
    s.list.look('list');
    await s.settle(200);
    expect(s.list.get()).toMatchObject({ state: 'reading', rows: [], count: 0 });
    await s.settle(200);
    expect([s.list.get().state, names(s.list.get()), s.list.get().count]).toEqual(['reading', ['files a.ts'], 0]);
    more(s.answer([file('b.ts', [2])]));
    await s.settle(100);
    expect([s.list.get().state, names(s.list.get()), s.list.get().count, s.list.get().waiting]).toEqual(['ready', ['files a.ts', 'files b.ts'], 2, 0]);
  });
});
