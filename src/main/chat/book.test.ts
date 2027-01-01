import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { initPlatform } from '@shared/platform';
import { describe, expect, it, vi } from 'vitest';
import { took } from '../../../tests/support/in-time';
import { expectMode, posixTest, useMachinePlatform } from '../../../tests/support/platform';
import { BridgeBook, lastBook, waitingBook } from './book';
import type { Kept } from './pending';

useMachinePlatform();

const home = () => mkdtempSync(join(tmpdir(), 'chat-book-'));
const file = (h: string) => join(h, 'chat', 'bridges.json');
const full = { dir: '/h/chat/plugin-a', why: null };
/** The terminals it holds, as written. */
const there = (h: string) => Object.keys((JSON.parse(readFileSync(file(h), 'utf8')) as { terminals: object }).terminals);

describe('which bridge each terminal’s Claude was started with', () => {
  it('is there again after Atelier restarts', async () => {
    const h = home(), book = new BridgeBook(h);
    book.set('t1', full);
    book.set('t2', { dir: '/h/chat/plugin-b', why: 'old', secret: 'a'.repeat(64) });
    book.set('t3', { dir: null, why: 'managed' });
    await book.saved();
    const again = new BridgeBook(h);
    expect([again.get('t1'), again.get('t2'), again.get('t3'), again.get('t4')]).toEqual([full, { dir: '/h/chat/plugin-b', why: 'old', secret: 'a'.repeat(64) }, { dir: null, why: 'managed' }, undefined]);
    expectMode(file(h), 0o600);
    expectMode(join(h, 'chat'), 0o700);
    expect(readdirSync(join(h, 'chat'))).toEqual(['bridges.json']);
  });

  it('isn’t read before something of it is asked for', async () => {
    const h = home(), book = new BridgeBook(h), other = new BridgeBook(h);
    other.set('t1', full);
    await other.saved();
    expect(book.get('t1')).toEqual(full);
  });

  it('keeps only the terminals that are there, and writes only what changed', async () => {
    const h = home(), book = new BridgeBook(h);
    book.keep(new Set(['t1']));
    await book.saved();
    expect(existsSync(file(h))).toBe(false);
    book.set('t1', full);
    book.set('t2', full);
    book.keep(new Set(['t1', 't9']));
    await book.saved();
    expect(new BridgeBook(h).get('t2')).toBeUndefined();
    const at = statSync(file(h)).ino;
    book.keep(new Set(['t1']));
    book.set('t1', { ...full });
    await book.saved();
    expect(statSync(file(h)).ino).toBe(at);
    book.set('t1', null);
    await book.saved();
    expect(new BridgeBook(h).get('t1')).toBeUndefined();
  });

  it('is written once for all that changes in a moment, and one time after the other: nothing waits for a disk', async () => {
    const texts: string[] = [], done: (() => void)[] = [];
    const book = new BridgeBook(home(), (_, pieces) => { texts.push([...pieces].join('')); return new Promise<void>((r) => { done.push(r); }); });
    const written = () => texts.map((t) => Object.keys((JSON.parse(t) as { terminals: object }).terminals));
    book.set('t1', full);
    book.set('t2', full);
    expect(texts).toEqual([]);
    await Promise.resolve();
    expect(written()).toEqual([['t1', 't2']]);
    for (const id of ['t3', 't4', 't5']) { book.set(id, full); await Promise.resolve(); }
    expect(texts).toHaveLength(1);
    let saved = false;
    void book.saved().then(() => { saved = true; });
    done[0]!();
    await new Promise((r) => setTimeout(r, 0));
    expect([written()[1], texts.length, saved]).toEqual([['t1', 't2', 't3', 't4', 't5'], 2, false]);
    done[1]!();
    await book.saved();
    // And so the next ones.
    book.set('t1', null);
    await Promise.resolve();
    expect(written()[2]).toEqual(['t2', 't3', 't4', 't5']);
  });

  it('that isn’t written yet as Atelier quits is before it does, and only the person’s; what was being written doesn’t take its place', async () => {
    const h = home(), book = new BridgeBook(h);
    mkdirSync(join(h, 'chat'), { mode: 0o755 });
    book.set('t1', full);
    book.last();
    expect(there(h)).toEqual(['t1']);
    expectMode(file(h), 0o600);
    expectMode(join(h, 'chat'), 0o700);
    for (let ticks = 0; ticks < 12; ticks++) {
      const other = home(), again = new BridgeBook(other);
      again.set('t1', full);
      for (let i = 0; i < ticks; i++) await new Promise((r) => setImmediate(r));
      again.set('t2', full);
      again.last();
      let saved = false;
      void again.saved().then(() => { saved = true; });
      // From here on the process may end at any moment.
      for (; !saved; await new Promise((r) => setImmediate(r))) expect([ticks, there(other)]).toEqual([ticks, ['t1', 't2']]);
      expect([ticks, there(other)]).toEqual([ticks, ['t1', 't2']]);
    }
    // With nothing to write, nothing is.
    const idle = home();
    new BridgeBook(idle).last();
    expect(existsSync(join(idle, 'chat'))).toBe(false);
  });

  it('leaves nothing beside it when it can’t take its place; on Windows, where something may hold that for a moment, it tries for a while', async () => {
    const h = home(), book = new BridgeBook(h);
    mkdirSync(join(file(h), 'x'), { recursive: true });
    book.set('t1', full);
    await book.saved();
    expect(readdirSync(join(h, 'chat'))).toEqual(['bridges.json']);
    initPlatform('win32');
    book.set('t2', full);
    setTimeout(() => rmSync(file(h), { recursive: true }), 120);
    await book.saved();
    expect([there(h), readdirSync(join(h, 'chat'))]).toEqual([['t1', 't2'], ['bridges.json']]);
  });

  it('what a writing cut short left beside it goes when asked, and nothing else', async () => {
    const h = home(), left = ['bridges.json.0123abcd.tmp', 'bridges.json.ffffffff.tmp'], others = ['bridges.json.0123abcd.tmpl', 'bridges.json.old.tmp', 'plugin-0123456789ab', 'waiting.json.0123abcd.tmp'];
    await new BridgeBook(h).sweep();
    expect(readdirSync(h)).toEqual([]);
    mkdirSync(join(h, 'chat'));
    for (const f of [...left, ...others]) writeFileSync(join(h, 'chat', f), 'x');
    // Asked at any moment of a writing of its own, that comes to its end.
    for (let ticks = 0; ticks < 12; ticks++) {
      const book = new BridgeBook(h), id = `t${ticks}`;
      book.set(id, full);
      for (let i = 0; i < ticks; i++) await new Promise((r) => setImmediate(r));
      await Promise.all([book.sweep(), book.saved()]);
      expect([there(h).at(-1), readdirSync(join(h, 'chat')).sort()]).toEqual([id, ['bridges.json', ...others].sort()]);
    }
  });

  it('knows the folders in use', () => {
    const h = home(), book = new BridgeBook(h);
    expect(book.dirs()).toEqual(new Set());
    book.set('t1', full);
    book.set('t2', full);
    book.set('t3', { dir: null, why: 'failed' });
    book.set('t4', { dir: '/h/chat/plugin-b', why: 'old' });
    expect(book.dirs()).toEqual(new Set(['/h/chat/plugin-a', '/h/chat/plugin-b']));
  });

  it('says it doesn’t know them when what was written can’t be read', async () => {
    for (const text of ['not json', '{"v":2,"terminals":{}}', '{"v":1,"terminals":{"t1":{"dir":"/x"}}}']) {
      const h = home();
      mkdirSync(join(h, 'chat'));
      writeFileSync(file(h), text);
      const book = new BridgeBook(h);
      expect([book.get('t1'), book.dirs()]).toEqual([undefined, null]);
      // From here on it is written again; the folders of before stay unknown for as long as this Atelier runs.
      book.set('t2', full);
      await book.saved();
      expect([new BridgeBook(h).get('t2'), book.dirs()]).toEqual([full, null]);
    }
  });

  it('says so too when one of them can’t be read, and has the others', () => {
    const h = home();
    mkdirSync(join(h, 'chat'));
    writeFileSync(file(h), JSON.stringify({ v: 1, terminals: { t1: { dir: 7, why: null }, t2: full } }));
    const book = new BridgeBook(h);
    expect([book.get('t1'), book.get('t2'), book.dirs()]).toEqual([undefined, full, null]);
  });

  it('what couldn’t be written in its time is as Atelier quits', async () => {
    const h = home(), puts: string[] = [], book = new BridgeBook(h, async (path) => { puts.push(path); throw new Error('no room'); });
    book.set('t1', full);
    await book.saved();
    expect([puts.length, existsSync(file(h))]).toEqual([1, false]);
    book.last();
    expect(there(h)).toEqual(['t1']);
    // Once it is, there is nothing to write: at the first go, or later.
    for (const fails of [0, 1]) {
      let left = fails;
      const other = home(), again = new BridgeBook(other, async (path) => {
        if (left-- > 0) throw new Error('no room');
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, 'as it is');
      });
      for (let i = 0; i <= fails; i++) { again.set(`t${i}`, full); await again.saved(); }
      again.last();
      expect([fails, readFileSync(file(other), 'utf8')]).toEqual([fails, 'as it is']);
    }
  });

  posixTest('goes on without the disk', async () => {
    const h = home(), book = new BridgeBook(h);
    chmodSync(h, 0o500);
    const quits = new BridgeBook(h);
    quits.set('t1', full);
    quits.last();
    book.set('t1', full);
    await book.saved();
    expect(book.get('t1')).toEqual(full);
    chmodSync(h, 0o700);
    book.set('t2', full);
    await book.saved();
    expect(JSON.parse(readFileSync(file(h), 'utf8'))).toEqual({ v: 1, terminals: { t1: full, t2: full } });
  });
});

describe('the messages that wait in each terminal', () => {
  const all: Kept[] = [
    { key: 'a', m: { text: '/compact', as: 'command', images: [] } },
    { key: 'b', m: { text: 'What is this?\n\u001b[2J', as: 'words', images: [{ path: '/tmp/a.png', name: 'a.png', thumb: 'data:image/png;base64,AAAA' }, { path: '/tmp/b.png', name: 'b.png', thumb: null }] }, not: 'typed', since: 1767052800000, had: 1767052801000, undone: 'p1' },
    { key: 'c', m: { text: 'My own draft', pasted: [{ from: 3, to: 6 }], as: 'words', images: [] }, box: true }
  ];

  it('are there again after Atelier restarts, whole, in a file of their own that is only the person’s', async () => {
    const h = home(), book = waitingBook(h), bridges = new BridgeBook(h);
    book.set('t1', all);
    bridges.set('t1', full);
    await Promise.all([book.saved(), bridges.saved()]);
    expect([waitingBook(h).get('t1'), new BridgeBook(h).get('t1'), readdirSync(join(h, 'chat')).sort()]).toEqual([all, full, ['bridges.json', 'waiting.json']]);
    expectMode(join(h, 'chat', 'waiting.json'), 0o600);
    book.set('t1', null);
    await book.saved();
    expect(waitingBook(h).get('t1')).toBeUndefined();
  });

  it('cost what one of them does, however many the others are: when one changes, and when they are written', async () => {
    const h = home(), thumb = `data:image/png;base64,${'Ab9/'.repeat(24_000)}`, pictures = Array.from({ length: 5 }, (_, i) => ({ path: `/tmp/${i}.png`, name: `${i}.png`, thumb }));
    const its = (key: string): Kept[] => [{ key, m: { text: 'Look', as: 'words', images: pictures } }], ids = Array.from({ length: 40 }, (_, i) => `t${i}`);
    const first = waitingBook(h);
    for (const id of ids) first.set(id, its(id));
    await first.saved();
    let n = 0;
    const small = (): Kept[] => [{ key: `n${++n}`, m: { text: 'One', as: 'words', images: [] } }];
    expect(took(() => first.set('new', small()), 1)).toBeLessThan(1);
    await first.saved();
    const read = waitingBook(h);
    expect([ids.every((id) => read.get(id)?.[0]?.key === id), read.get('new')]).toEqual([true, [{ key: `n${n}`, m: { text: 'One', as: 'words', images: [] } }]]);
    // Those of before a restart too: between two moments when something else can run, one of them at most is put in words.
    const said = vi.spyOn(JSON, 'stringify'), sizes: number[] = [];
    const again = waitingBook(h, async (_, pieces) => {
      for (const piece of pieces) { sizes.push(piece.length, said.mock.results.reduce((all, r) => all + String(r.value).length, 0)); said.mockClear(); await null; }
    });
    expect(again.get('t39')).toEqual(its('t39'));
    said.mockClear();
    again.set('new', small());
    await again.saved();
    said.mockRestore();
    const one = JSON.stringify(its('t39')).length;
    expect([sizes.length / 2, Math.max(...sizes) < one + 20]).toEqual([ids.length + 3, true]);
  });

  it('are put into words once, whatever changes beside them', async () => {
    let times = 0;
    const h = home(), book = waitingBook(h), one = Object.assign([...all], { toJSON: () => { times++; return all; } });
    book.set('t1', one);
    for (const id of ['t2', 't3']) { book.set(id, all); await book.saved(); }
    book.set('t1', one);
    expect([times, waitingBook(h).get('t1')]).toEqual([2, all]);
  });

  it('that can’t be read are left out alone', () => {
    const h = home(), odd = { key: 'x', m: { text: 'One', as: 'song', images: [] } };
    mkdirSync(join(h, 'chat'));
    writeFileSync(join(h, 'chat', 'waiting.json'), JSON.stringify({ v: 1, terminals: { t1: [all[0], odd, all[2]], t2: 'none', t3: [all[1]] } }));
    const book = waitingBook(h);
    expect([book.get('t1'), book.get('t2'), book.get('t3')]).toEqual([[all[0], all[2]], undefined, [all[1]]]);
  });
});

describe('the last session of each terminal', () => {
  const s1 = { sessionId: 's1', title: 'Fix the cart', cwd: '/Users/me/shop' }, s2 = { ...s1, sessionId: 's2', empty: true as const };

  it('is there again after Atelier restarts, in a file of its own that is only the person’s', async () => {
    const h = home(), book = lastBook(h);
    book.set('t1', s1);
    book.set('t2', s2);
    await book.saved();
    expect([lastBook(h).get('t1'), lastBook(h).get('t2'), readdirSync(join(h, 'chat'))]).toEqual([s1, s2, ['last.json']]);
    expectMode(join(h, 'chat', 'last.json'), 0o600);
  });

  it('that can’t be read isn’t known', () => {
    const h = home();
    mkdirSync(join(h, 'chat'));
    writeFileSync(join(h, 'chat', 'last.json'), JSON.stringify({ v: 1, terminals: { t1: { sessionId: 's1' }, t2: s1, t3: { ...s1, more: 1 } } }));
    expect(['t1', 't2', 't3'].map((id) => lastBook(h).get(id))).toEqual([undefined, s1, undefined]);
  });
});
