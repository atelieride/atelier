import { beforeEach, expect, test, vi } from 'vitest';
import { Copies } from './copies';
import type { Paste } from './pastes';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
const log: Paste = { n: 1, text: lines(42) }, own: Paste = { n: 2, text: lines(35), own: true }, some: Paste = { n: 0, text: lines(5), open: true }, gone: Paste = { n: 3, text: lines(60) };
const LOG = '[Pasted text #1 +42 lines]', OWN = '[Pasted text #2 +35 lines]';

/** The storage of two windows, and what each write tells the other one. */
let here: Copies, there: Copies, saved: Map<string, string>, wrote: string[];
beforeEach(() => {
  saved = new Map();
  wrote = [];
  here = new Copies({
    setItem: (k, v) => { saved.set(k, v); wrote.push(k); there.heard(k, v); },
    removeItem: (k) => { saved.delete(k); there.heard(k, null); }
  });
  there = new Copies(null);
});

test('the clipboard has all of it, as it goes to Claude; pasted in a field, of any window, it is what it was', () => {
  const text = `Why?\n${LOG}\nor ${some.text}, and ${OWN}`, all = `Why?\n${log.text}\nor ${some.text}, and ${own.text}`;
  expect(here.take(text, [log, gone, some, own])).toBe(all);
  for (const w of [here, there]) expect(w.find(all)).toEqual({ text, pastes: [log, own, some] });
  // Nothing of it stays in the storage.
  expect([saved.size, wrote.length]).toEqual([0, 1]);
  // Something else was copied since, by whatever program.
  for (const w of [here, there]) expect([w.find(`${all}!`), w.find(LOG), w.find('')]).toEqual([null, null, null]);
  here.take('And then?', []);
  for (const w of [here, there]) expect([w.find('And then?'), w.find(all)]).toEqual([{ text: 'And then?', pastes: [] }, null]);
});

test('a text too long to stand in a field is one paste there, whoever wrote it', () => {
  expect([here.take(lines(31), []), here.find(lines(31)), there.find(lines(31))]).toEqual([lines(31), null, null]);
});

test('where the other windows can’t be told, it is known in this one', () => {
  const alone = new Copies({ setItem: () => { throw new Error('full'); }, removeItem: vi.fn() });
  expect([alone.take('Fix it', []), alone.find('Fix it')]).toEqual(['Fix it', { text: 'Fix it', pastes: [] }]);
});

test('what isn’t one of ours is let go by', () => {
  there.heard('atelier.chat.copied', JSON.stringify({ text: 'Fix it', pastes: [] }));
  for (const [key, raw] of [['atelier.pins', '{"text":"x","pastes":[]}'], ['atelier.chat.copied', 'not json'], ['atelier.chat.copied', '{"text":3}'], ['atelier.chat.copied', 'null'], [null, null]] as const) there.heard(key, raw);
  expect(there.find('Fix it')).toEqual({ text: 'Fix it', pastes: [] });
  there.heard('atelier.chat.copied', JSON.stringify({ text: `See ${LOG}`, pastes: [{ n: 1 }, { ...log, more: 1 }, 7] }));
  expect(there.find(`See ${log.text}`)).toEqual({ text: `See ${LOG}`, pastes: [log] });
});
