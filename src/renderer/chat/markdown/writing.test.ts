import { describe, expect, it, vi } from 'vitest';
import { SAMPLES, seen } from '../../../../tests/support/chat-words';
import { read } from './tree';
import { Writing, finished, notesOf } from './writing';

// A reader that gives up on some texts: no text is known that does it.
vi.mock('./tree', async (real) => {
  const tree = await real<typeof import('./tree')>();
  return { ...tree, read: vi.fn((text: string, how?: Parameters<typeof tree.read>[1]) => { if (text.includes('\u0000')) throw new Error('unreadable'); return tree.read(text, how); }) };
});

describe('a text while it is written', () => {
  it('what is finished is the same piece every time, what is open is read again', () => {
    const w = new Writing();
    const a = w.read('# One\n\nTwo **thr');
    expect([seen(a.flows), a.done]).toEqual(['One\nTwo thr', 0]);
    const b = w.read('# One\n\nTwo **three**\n\nFour');
    expect([seen(b.flows), b.done]).toEqual(['One\nTwo three\nFour', 1]);
    const c = w.read('# One\n\nTwo **three**\n\nFour\n\n- fi');
    expect([seen(c.flows), c.done]).toEqual(['One\nTwo three\nFour\nfi', 2]);
    expect(c.flows[0]).toBe(b.flows[0]);
    expect(c.flows[1]).not.toBe(b.flows[1]);
    expect(w.read('# One\n\nTwo **three**\n\nFour\n\n- five').flows[1]).toBe(c.flows[1]);
  });
  it('a link’s address that comes later is known by what was finished before', () => {
    const w = new Writing();
    expect(w.read('See [the rule][r].\n\nMore.\n\n').flows[0]).toEqual({ t: 'p', in: ['See the rule.'] });
    expect(w.read('See [the rule][r].\n\nMore.\n\n[r]: https://example.com/r\n').flows[0]).toEqual({ t: 'p', in: ['See ', { t: 'web', url: 'https://example.com/r', in: ['the rule'] }, '.'] });
  });
  it('the end of it is where the writing is: code goes on, an address isn’t a link yet', () => {
    const w = new Writing();
    expect(w.read('a\n\n```ts\nb').flows[1]).toEqual({ t: 'code', lang: 'ts', text: 'b', open: true });
    expect(w.read('a\n\n```ts\nb\n```\n\nhttps://exam').flows.slice(1)).toEqual([{ t: 'code', lang: 'ts', text: 'b', open: false }, { t: 'p', in: ['https://exam'] }]);
  });
  it('another text in its place begins again', () => {
    const w = new Writing();
    w.read('a\n\nb\n\nc');
    const { flows, done } = w.read('x **y');
    expect([seen(flows), done]).toEqual(['x y', 0]);
  });
  it('each sample ends as the whole of it is', () => {
    for (const [name, text] of Object.entries(SAMPLES)) {
      const w = new Writing();
      for (let i = 0; i < text.length; i += 17) w.read(text.slice(0, i));
      expect([name, w.read(text).flows]).toEqual([name, read(text, { live: true })]);
    }
  });
});

describe('a text nobody can read', () => {
  const text = 'a **b** \u0000';
  it('is there as it is written, and what comes after it too', () => {
    expect(finished(text)).toEqual([{ t: 'p', in: [text] }]);
    const w = new Writing();
    vi.mocked(read).mockClear();
    for (const t of [text, `${text}\nb`, `${text}\nb\n\nc`]) expect(w.read(t)).toEqual({ flows: [{ t: 'p', in: [t] }], done: 0 });
    // Tried once, not at every word.
    expect(read).toHaveBeenCalledTimes(1);
    // Another in its place is read as any other.
    expect(seen(w.read('a **b').flows)).toBe('a b');
  });
});

describe('a text that is over', () => {
  it('is read once, however many times it is drawn', () => {
    const text = 'a **b** c';
    expect(finished(text)).toBe(finished(`${text}`));
    expect(finished(text)).toEqual(read(text));
  });
  it('those not drawn for long are forgotten, and so are the largest', () => {
    const first = finished('first');
    for (let i = 0; i < 1000; i++) { finished(`text ${i}`); expect(finished('first')).toBe(first); }
    for (let i = 0; i < 1000; i++) finished(`text ${i}`);
    expect(finished('first')).not.toBe(first);
    const large = 'word '.repeat(100_000);
    expect(finished(large)).not.toBe(finished(large));
    expect(finished('text 999')).toBe(finished('text 999'));
  });
});

describe('the numbers of the notes', () => {
  it('in the order they are named, wherever they are', () => {
    expect([...notesOf(read('a[^x] **b[^2]** [^x]\n\n- c[^y]\n\n| d |\n|---|\n| e[^z] |\n\n<details><summary>f[^t]</summary>g</details>\n\n[^2]: two\n[^x]: ex, as in[^w]\n[^y]: why\n[^z]: zed\n[^never]: named\n[^w]: last\n[^t]: title'))]).toEqual([['x', 1], ['2', 2], ['y', 3], ['z', 4], ['t', 5], ['w', 6], ['never', 7]]);
  });
  it('none is the same nothing', () => {
    expect(notesOf(read('a'))).toBe(notesOf(read('b')));
  });
});
