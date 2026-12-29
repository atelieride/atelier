import { describe, expect, it } from 'vitest';
import { Files, type Found } from './found';

const at = (path: string): Found => ({ path: `/shop/${path}`, rel: path });
function set(there: string[]) {
  const asked: string[] = [], waits: (() => void)[] = [];
  const files = new Files((path) => { asked.push(path); return path === 'broken' ? Promise.reject(new Error('x')) : Promise.resolve(there.includes(path) ? at(path) : null); }, (fn) => { waits.push(fn); });
  const told: string[] = [];
  return { files, asked, there, waits, told, watch: (path: string, who = path) => files.watch('/shop', path, () => told.push(who)), rest: async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); } };
}

describe('the files the conversation names', () => {
  it('one is asked for once, however many name it, and all are told', async () => {
    const s = set(['a.ts']);
    s.watch('a.ts', 'one');
    s.watch('a.ts', 'two');
    expect([s.asked, s.files.get('/shop', 'a.ts')]).toEqual([['a.ts'], null]);
    await s.rest();
    expect([s.told, s.files.get('/shop', 'a.ts')]).toEqual([['one', 'two'], at('a.ts')]);
    s.watch('a.ts', 'three');
    await s.rest();
    expect([s.asked, s.told]).toEqual([['a.ts'], ['one', 'two']]);
  });
  it('one that isn’t there is asked again when the project changes, once for many changes, while it is still looked at', async () => {
    const s = set([]), stop = s.watch('b.ts');
    s.watch('c.ts');
    await s.rest();
    expect([s.told, s.files.get('/shop', 'b.ts'), s.waits.length]).toEqual([[], null, 0]);
    s.files.changed();
    s.files.changed();
    expect(s.waits.length).toBe(1);
    stop();
    s.there.push('b.ts', 'c.ts');
    s.waits.shift()!();
    await s.rest();
    expect([s.asked, s.told]).toEqual([['b.ts', 'c.ts', 'c.ts'], ['c.ts']]);
    s.files.changed();
    expect(s.waits.length).toBe(0);
    s.watch('d.ts');
    await s.rest();
    s.files.changed();
    expect(s.waits.length).toBe(1);
  });
  it('looked at again, one that wasn’t there is asked again', async () => {
    const s = set([]), stop = s.watch('b.ts');
    await s.rest();
    stop();
    s.there.push('b.ts');
    s.watch('b.ts');
    await s.rest();
    expect([s.asked, s.told]).toEqual([['b.ts', 'b.ts'], ['b.ts']]);
  });
  it('a refusal is a file that isn’t there', async () => {
    const s = set([]);
    s.watch('broken');
    await s.rest();
    expect([s.told, s.files.get('/shop', 'broken')]).toEqual([[], null]);
  });
  it('the same name in another folder is another file', async () => {
    const s = set(['a.ts']);
    s.watch('a.ts');
    await s.rest();
    expect(s.files.get('/other', 'a.ts')).toBeNull();
  });
  it('those looked at long ago are forgotten', async () => {
    const s = set(Array.from({ length: 1200 }, (_, i) => `${i}.ts`));
    for (let i = 0; i < 1200; i++) { s.watch(`${i}.ts`)(); s.watch('1.ts')(); }
    await s.rest();
    expect(['0.ts', '1.ts', '1199.ts'].map((path) => s.files.get('/shop', path))).toEqual([null, at('1.ts'), at('1199.ts')]);
    expect(s.asked.filter((path) => path === '1.ts')).toHaveLength(1);
  });
});
