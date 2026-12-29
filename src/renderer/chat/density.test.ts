import { describe, expect, test } from 'vitest';
import type { ChatItem } from '@shared/chat/types';
import { rowsOf } from '@shared/chat/work';
import { DensityStore, sameLine } from './density';

function storage(saved: Record<string, string> = {}, refuses = false) {
  return { saved, getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => { if (refuses) throw new Error('full'); saved[k] = v; } };
}
const KEY = 'atelier.chat.density';

describe('how much the chat shows', () => {
  test('a line for each group of steps, until somebody chooses; what was chosen is kept', () => {
    const s = storage();
    const d = new DensityStore(s);
    expect(d.get()).toBe('normal');
    d.set('calm');
    expect([d.get(), s.saved[KEY], new DensityStore(s).get()]).toEqual(['calm', 'calm', 'calm']);
    expect(new DensityStore(storage({ [KEY]: 'loud' })).get()).toBe('normal');
  });

  test('those who draw it hear when it has changed', () => {
    const d = new DensityStore(storage()), heard: string[] = [];
    const off = d.on(() => heard.push(d.get()));
    d.set('all');
    d.set('all');
    expect(heard).toEqual(['all']);
    off();
    d.set('calm');
    expect(heard).toEqual(['all']);
  });

  test('no storage, or one that refuses: it changes all the same, in this window', () => {
    for (const s of [null, storage({}, true)]) {
      const d = new DensityStore(s);
      d.set('calm');
      expect(d.get()).toBe('calm');
    }
  });

  test('changed in another window, it changes here', () => {
    const s = storage(), d = new DensityStore(s), heard: string[] = [];
    d.on(() => heard.push(d.get()));
    s.saved[KEY] = 'all';
    d.heard('atelier.pins');
    expect(heard).toEqual([]);
    d.heard(KEY);
    expect(heard).toEqual(['all']);
    // The whole storage was emptied.
    delete s.saved[KEY];
    d.heard(null);
    expect(heard).toEqual(['all', 'normal']);
  });
});

describe('the line that takes the place of another', () => {
  let last = 0;
  const id = () => ({ id: `i${++last}`, at: last });
  const step = (t: 'read' | 'run' | 'edit', path = 'a.ts'): ChatItem => ({
    k: 'tool', ...id(), tool: t, title: null, status: 'ok', ms: 1, why: null, decision: null,
    what: t === 'read' ? { t, path, from: null, to: null, media: null } : t === 'run' ? { t, command: 'ls', out: null, exit: 0, tests: null, background: false } : { t, path, made: false, added: 1, removed: 0, hunks: [], cut: false, plan: false }
  });
  const words = (): ChatItem => ({ k: 'text', ...id(), md: 'x' });
  const items = [words(), step('read'), step('read'), step('run'), step('edit'), step('edit'), words(), step('read')];
  const [w1, r1, r2, c, e1, e2, w2, r3] = items.map((i) => i.id);
  const rows = { calm: rowsOf(items, 'calm', true), normal: rowsOf(items, 'normal', true), all: rowsOf(items, 'all', true) };
  const to = (from: keyof typeof rows, now: keyof typeof rows, line: string) => sameLine(rows[from], rows[now], items, line);

  test('the same one, or the one that holds the same steps', () => {
    expect(to('normal', 'calm', w1!)).toBe(w1);
    expect(to('normal', 'all', `work:${r1}`)).toBe(r1);
    expect(to('all', 'normal', r2!)).toBe(`work:${r1}`);
    expect(to('all', 'normal', `file:${e2}`)).toBe(`file:${e1}`);
    expect(to('normal', 'all', `file:${e1}`)).toBe(`file:${e1}`);
  });

  test('gone, the next one there is; none after it, none', () => {
    expect(to('normal', 'calm', `work:${r1}`)).toBe(`file:${e1}`);
    expect(to('normal', 'calm', c!)).toBe(`file:${e1}`);
    expect(to('all', 'calm', r3!)).toBeNull();
    expect(to('normal', 'calm', w2!)).toBe(w2);
    expect(to('normal', 'calm', 'nobody')).toBeNull();
  });
});
