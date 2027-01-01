import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { alike, Drafts, EMPTY, isEmpty, joined, unsent, type Draft } from './draft';
import { marked } from '../../../tests/support/pasted';
import { LEAVES } from '../popout-move';
import { markOf, whole } from './pastes';

const KEY = 'atelier.chat.drafts';
/** A window's storage, that may be full. */
function storage() {
  const saved: Record<string, string> = {};
  const s = { saved, writes: 0, full: false, getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => { if (s.full) throw new Error('full'); s.writes++; saved[k] = v; } };
  return s;
}
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
const picture = { path: '/p/cart.png', name: 'cart.png', thumb: null };
/** As another window, or Atelier started again, finds them. */
const elsewhere = (s: ReturnType<typeof storage>) => new Drafts(s);
const soon = () => { vi.advanceTimersByTime(1000); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('what a person is writing to a session', () => {
  test('is that session’s alone, and whoever draws it hears of that one', () => {
    const d = new Drafts(storage()), heard: string[] = [];
    expect(d.get('a')).toBe(EMPTY);
    const off = d.on('a', () => heard.push(d.get('a').text));
    d.set('a', { text: 'Fix it' });
    d.set('b', { text: 'Not this one' });
    // As it was: nothing to say, and the same object.
    const was = d.get('a');
    d.set('a', { text: 'Fix it', shell: false });
    expect(d.get('a')).toBe(was);
    expect(heard).toEqual(['Fix it']);
    // What goes with its words is as much of it as they are.
    const log = { n: 1, text: lines(42) };
    for (const change of [{ shell: true }, { pastes: [log] }, { images: [picture] }]) d.set('a', change);
    expect([heard.length, d.get('a')]).toEqual([4, { text: 'Fix it', shell: true, pastes: [log], images: [picture] }]);
    off();
    d.set('a', EMPTY);
    expect([heard.length, d.get('a')]).toEqual([4, EMPTY]);
    // A field for the shell with nothing written yet; a paste that was cut and can be put back.
    d.set('a', { shell: true });
    d.set('b', { text: '', pastes: [log] });
    expect([d.get('a').shell, d.get('b').pastes]).toEqual([true, [log]]);
  });

  test('is there again after a reload, with all that goes with it, and nothing is left of one that went', () => {
    const s = storage(), d = new Drafts(s), log = { n: 1, text: lines(42) };
    const written: Draft = { text: 'See [Pasted text #1 +42 lines]', shell: false, pastes: [log], images: [picture] };
    d.set('a', written);
    d.set('b', { text: 'npm test', shell: true });
    d.set('c', { text: 'x' });
    d.set('c', EMPTY);
    soon();
    const again = elsewhere(s);
    expect([again.get('a'), again.get('b'), again.get('c')]).toEqual([written, { text: 'npm test', shell: true, pastes: [], images: [] }, EMPTY]);
    d.set('a', EMPTY);
    d.set('b', EMPTY);
    soon();
    expect(s.saved[KEY]).toBe('[]');
  });

  test('is written a moment after, once for all that was typed in it, and at once when the window goes', () => {
    const s = storage(), d = new Drafts(s);
    for (const text of ['F', 'Fi', 'Fix']) d.set('a', { text });
    expect(s.writes).toBe(0);
    soon();
    expect([s.writes, elsewhere(s).get('a').text]).toEqual([1, 'Fix']);
    d.set('a', { text: 'Fix it' });
    d.save();
    expect([s.writes, elsewhere(s).get('a').text]).toEqual([2, 'Fix it']);
    // All of it is there: nothing to write.
    d.save();
    soon();
    expect(s.writes).toBe(2);
  });

  test('keeps a paste taken out of it for as long as it can come back, and doesn’t save it', () => {
    const s = storage(), d = new Drafts(s), pastes = [{ n: 1, text: lines(42) }, { n: 2, text: lines(50) }];
    d.set('a', { text: 'Only [Pasted text #2 +50 lines] and [Pasted text #2 +50 lines]', pastes });
    soon();
    expect([d.get('a').pastes, elsewhere(s).get('a').pastes]).toEqual([pastes, [pastes[1]]]);
  });

  test('saves which of its words were pasted, as long as they are there as they were, and which are the person’s own', () => {
    const s = storage(), d = new Drafts(s), some = { n: 0, text: lines(5), open: true as const }, own = { n: 1, text: lines(42), own: true as const };
    d.set('a', { text: `See ${some.text} and [Pasted text #1 +42 lines]`, pastes: [some, { ...some, text: lines(6) }, own] });
    d.set('b', { text: 'line 1\nline 2', pastes: [some] });
    soon();
    expect([elsewhere(s).get('a').pastes, elsewhere(s).get('b').pastes]).toEqual([[own, some], []]);
  });

  test('an empty one is no words and no pictures', () => {
    expect([EMPTY, { ...EMPTY, shell: true }, { ...EMPTY, text: ' ' }, { ...EMPTY, images: [picture] }].map(isEmpty)).toEqual([true, true, false, false]);
  });

  test('is the same message however its pictures look by now', () => {
    const d: Draft = { ...EMPTY, text: 'Look', pastes: [{ n: 1, text: 'x' }], images: [picture] };
    expect([alike(d, d), alike(d, { ...d, images: [{ ...picture, thumb: 'data:image/webp;base64,AA' }] })]).toEqual([true, true]);
    const others: Partial<Draft>[] = [{ text: 'Look!' }, { shell: true }, { pastes: [] }, { images: [] }, { images: [picture, picture] }, { images: [{ ...picture, path: '/p/other.png' }] }];
    expect(others.map((o) => alike(d, { ...d, ...o }))).toEqual(others.map(() => false));
  });

  test('moves with its session to another terminal, never over what is written there', () => {
    const s = storage(), d = new Drafts(s);
    d.set('a', { text: 'Fix it' });
    d.set('b', { text: 'Mine' });
    d.move('a', 'b');
    expect([d.get('a').text, d.get('b').text]).toEqual(['Fix it', 'Mine']);
    d.move('a', 'c');
    d.move('nobody', 'b');
    soon();
    expect(['a', 'b', 'c'].map((id) => elsewhere(s).get(id).text)).toEqual(['', 'Mine', 'Fix it']);
  });
});

describe('what is on its way into one', () => {
  test('is waited for until all of it is there, or can’t be', async () => {
    const d = new Drafts(null), done: (() => void)[] = [], later = () => new Promise<void>((ok) => { done.push(ok); });
    expect(d.coming('a')).toBeNull();
    d.expects('a', later(), () => true);
    d.expects('a', later(), () => true);
    let there = false;
    const all = d.coming('a')!.then(() => { there = true; });
    const look = async () => { await vi.advanceTimersByTimeAsync(1); return there; };
    done[1]!();
    expect([await look(), d.coming('b')]).toEqual([false, null]);
    done[0]!();
    await all;
    expect([there, d.coming('a')]).toEqual([true, null]);
    // What is there already lets go of nothing that came after it.
    d.expects('a', later(), () => true);
    d.expects('a', later(), () => true);
    done[2]!();
    await look();
    expect(d.coming('a')).not.toBeNull();
  });

  test('it is known whether all of it is there, and what is put there for it, by when it was given', async () => {
    const d = new Drafts(null), puts: unknown[] = [], put = (all: boolean) => (its: string) => { puts.push([its, d.lands]); return all; };
    const [none, one] = [d.given, (d.expects('a', Promise.resolve('x'), put(true)), d.given)];
    d.expects('a', Promise.resolve('y'), put(true));
    expect([one, d.given, d.lands, await d.coming('a')]).toEqual([none + 1, none + 2, null, true]);
    expect([puts, d.lands]).toEqual([[['x', none + 1], ['y', none + 2]], null]);
    for (const [its, all] of [[Promise.resolve('z'), false], [Promise.reject(new Error('gone')), true]] as const) {
      d.expects('a', its, put(all));
      d.expects('a', Promise.resolve('z'), put(true));
      expect(await d.coming('a')).toBe(false);
    }
    // One that breaks takes nothing with it.
    d.expects('a', Promise.resolve('z'), () => { throw new Error('gone'); });
    expect([await d.coming('a'), d.lands]).toEqual([false, null]);
  });
});

describe('two of them in one field', () => {
  const log = { n: 1, text: lines(42) }, trace = { n: 1, text: lines(50) };
  const of = (d: Partial<Draft>): Draft => ({ ...EMPTY, ...d });

  test('each is on lines of its own, with its pictures', () => {
    expect(joined(of({ text: 'First', images: [picture] }), of({ text: 'Then\nthis', images: [{ ...picture, name: 'b.png' }] }))).toEqual(of({ text: 'First\nThen\nthis', images: [picture, { ...picture, name: 'b.png' }] }));
    expect([joined(EMPTY, of({ text: 'Only', shell: true })), joined(of({ text: 'Only', shell: true }), EMPTY)]).toEqual([of({ text: 'Only', shell: true }), of({ text: 'Only', shell: true })]);
    // Pictures alone, and words after them: no empty line for them.
    expect(joined(of({ images: [picture] }), of({ text: 'What is this?' }))).toEqual(of({ text: 'What is this?', images: [picture] }));
    // To be copied: what waited, then what the field has, every paste whole.
    expect(unsent([{ text: 'First', as: 'words' }, { text: null, as: 'words' }, { text: 'git status', as: 'shell' }, { text: ' ', as: 'words' }], of({ text: `See ${markOf(log)}`, pastes: [log] }))).toBe(`First\n\n!git status\n\nSee ${log.text}`);
    expect([unsent([], EMPTY), unsent([], of({ text: 'ls', shell: true })), unsent([], of({ images: [picture] }))]).toEqual(['', '!ls', '']);
  });

  test('pastes of the same number stay two', () => {
    const one = joined(of({ text: `See ${markOf(log)}`, pastes: [log] }), of({ text: `and ${markOf(trace)}, twice: ${markOf(trace)}`, pastes: [trace] }));
    expect([one.text, whole(one.text, one.pastes).text, one.pastes.length]).toEqual([
      'See [Pasted text #1 +42 lines]\nand [Pasted text #2 +50 lines], twice: [Pasted text #2 +50 lines]',
      `See ${log.text}\nand ${trace.text}, twice: ${trace.text}`, 2
    ]);
  });

  test('nor does one take the number of what only looks like a paste', () => {
    const one = joined(of({ text: markOf(log), pastes: [log] }), of({ text: `${markOf(trace)} is no [Pasted text #2 +50 lines]`, pastes: [trace] }));
    expect(whole(one.text, one.pastes).text).toBe(`${log.text}\n${trace.text} is no [Pasted text #2 +50 lines]`);
  });

  test('what was pasted in either stays known, however it stands there', () => {
    const some = { n: 0, text: lines(5), open: true as const }, own = { ...log, own: true as const };
    const one = joined(of({ text: `See ${markOf(log)}`, pastes: [log] }), of({ text: `${some.text} or ${markOf(own)}`, pastes: [some, own] }));
    expect(marked(whole(one.text, one.pastes))).toBe(`See «${log.text}»\n«${some.text}» or ${log.text}`);
    expect(joined(of({ text: some.text, pastes: [some] }), of({ text: 'So?', pastes: [{ ...some }] })).pastes).toEqual([some]);
  });

  test('the same paste in both is one', () => {
    const one = joined(of({ text: markOf(log), pastes: [log] }), of({ text: `again ${markOf({ ...log, n: 4 })}`, pastes: [{ ...log, n: 4 }] }));
    expect([one.text, one.pastes]).toEqual([`${markOf(log)}\nagain ${markOf(log)}`, [log]]);
  });

  test('a line for the shell among words says that it is one', () => {
    expect([joined(of({ text: 'npm test', shell: true }), of({ text: 'And then?' })), joined(of({ text: 'Look at' }), of({ text: 'npm test', shell: true }))]).toEqual([of({ text: '!npm test\nAnd then?' }), of({ text: 'Look at\n!npm test' })]);
  });
});

describe('in several windows', () => {
  test('what another one writes is here at once, but for what this one hasn’t saved yet', () => {
    const s = storage(), here = new Drafts(s), there = new Drafts(s), heard: string[] = [];
    here.on('a', () => heard.push(here.get('a').text));
    there.set('a', { text: 'From there' });
    soon();
    here.heard('atelier.pins');
    expect(here.get('a')).toBe(EMPTY);
    here.heard(KEY);
    here.heard(KEY);
    expect([here.get('a').text, heard]).toEqual(['From there', ['From there']]);

    here.set('b', { text: 'Written here' });
    there.set('b', { text: 'And there' });
    there.set('a', EMPTY);
    there.save();
    here.heard(KEY);
    expect([here.get('a').text, here.get('b').text]).toEqual(['', 'Written here']);
    here.save();
    expect(elsewhere(s).get('b').text).toBe('Written here');
  });

  test('one that was sent here is free for what another one writes there', () => {
    const s = storage(), here = new Drafts(s), there = new Drafts(s);
    here.set('a', { text: 'Fix it' });
    here.set('a', EMPTY);
    here.save();
    there.set('a', { text: 'And this' });
    there.save();
    here.heard(KEY);
    expect(here.get('a').text).toBe('And this');
  });

  test('each saves its own, and leaves the others’', () => {
    const s = storage(), here = new Drafts(s), there = new Drafts(s);
    here.set('a', { text: 'A' });
    there.set('b', { text: 'B' });
    here.save();
    there.save();
    here.set('a', { text: 'A again' });
    here.save();
    expect(['a', 'b'].map((id) => elsewhere(s).get(id).text)).toEqual(['A again', 'B']);
  });
});

describe('the room they take', () => {
  test('two hundred at most: the ones changed longest ago go', () => {
    const s = storage(), d = new Drafts(s);
    for (let i = 0; i < 201; i++) d.set(`t${i}`, { text: `${i}` });
    d.set('t1', { text: 'touched' });
    soon();
    const again = elsewhere(s);
    expect([again.get('t0'), again.get('t1').text, again.get('t2').text]).toEqual([EMPTY, 'touched', '2']);
    // In this window it is all there.
    expect(d.get('t0').text).toBe('0');
    // The one that has waited longest is still the next to go.
    again.set('t300', { text: 'one more' });
    again.save();
    expect([elsewhere(s).get('t2'), elsewhere(s).get('t3').text, elsewhere(s).get('t1').text]).toEqual([EMPTY, '3', 'touched']);
  });

  test('a very long one isn’t saved in the place of all the others', () => {
    const s = storage(), d = new Drafts(s);
    d.set('a', { text: 'short' });
    d.set('b', { text: 'x'.repeat(2_000_000) });
    d.set('c', { text: 'y'.repeat(400_000) });
    soon();
    const again = elsewhere(s);
    expect([again.get('a').text, again.get('b'), again.get('c').text.length, d.get('b').text.length]).toEqual(['short', EMPTY, 400_000, 2_000_000]);
    // Another window that writes its own doesn't take it from this one.
    again.set('d', { text: 'there' });
    again.save();
    d.heard(KEY);
    expect([d.get('b').text.length, d.get('d').text]).toEqual([2_000_000, 'there']);
  });

  test('with no room for how its pictures look, it is saved with their paths', () => {
    const s = storage(), d = new Drafts(s), images = Array.from({ length: 12 }, (_, i) => ({ path: `/p/${i}.png`, name: `${i}.png`, thumb: `data:image/webp;base64,${'A'.repeat(90_000)}` }));
    d.set('a', { text: 'short', images: images.slice(0, 1) });
    d.set('b', { text: 'Which one?', images });
    soon();
    const again = elsewhere(s), bare = images.map((i) => ({ ...i, thumb: null }));
    expect([again.get('a'), again.get('b')]).toEqual([{ ...EMPTY, text: 'short', images: images.slice(0, 1) }, { ...EMPTY, text: 'Which one?', images: bare }]);
    // Here they look as they did, whatever is written there: that is what they are.
    again.set('c', { text: 'there' });
    again.save();
    d.heard(KEY);
    expect([d.get('b').images, d.get('c').text]).toEqual([images, 'there']);
    again.set('b', { images: bare.slice(1) });
    again.save();
    d.heard(KEY);
    expect(d.get('b').images.length).toBe(11);
  });

  test('the words of an older one stay there whatever pictures a newer one has, and no other window empties its field', () => {
    const s = storage(), here = new Drafts(s), there = new Drafts(s), log = { n: 1, text: 'x'.repeat(184_000) };
    const question: Draft = { ...EMPTY, text: 'Why does it stop? [Pasted text #1]', pastes: [log] };
    there.set('a', question);
    there.save();
    here.heard(KEY);
    here.set('b', { images: Array.from({ length: 9 }, (_, i) => ({ path: `/p/${i}.png`, name: `${i}.png`, thumb: 'A'.repeat(100_000) })) });
    here.save();
    there.heard(KEY);
    expect([there.get('a'), elsewhere(s).get('a'), elsewhere(s).get('b').images.map((i) => i.path).length]).toEqual([question, question, 9]);
    // As many of them look as they did as there is room for: the last ones written, and all of one or none.
    here.set('c', { text: 'This one', images: [{ ...picture, thumb: 'B'.repeat(100_000) }] });
    here.save();
    expect(['b', 'c'].map((id) => elsewhere(s).get(id).images.map((i) => i.thumb?.length ?? 0))).toEqual([Array.from({ length: 9 }, () => 0), [100_000]]);
  });

  test('one that has no room is told as such: it stays in every field it is in, and is saved again when there is room', () => {
    const s = storage(), here = new Drafts(s), there = new Drafts(s), entries = () => JSON.parse(s.saved[KEY]!) as [string, unknown][];
    here.set('a', { text: 'a'.repeat(600_000) });
    here.save();
    there.heard(KEY);
    there.set('b', { text: 'b'.repeat(600_000) });
    there.save();
    here.heard(KEY);
    expect([here.get('a').text.length, there.get('a').text.length, elsewhere(s).get('a'), entries()[0]]).toEqual([600_000, 600_000, EMPTY, ['a', null]]);
    // A window that never had it says so to the others all the same.
    const third = elsewhere(s);
    third.set('c', { text: 'c' });
    third.save();
    for (const d of [here, there]) { d.heard(KEY); expect(d.get('a').text.length).toBe(600_000); }
    expect([third.get('a'), entries().map(([id]) => id)]).toEqual([EMPTY, ['a', 'b', 'c']]);
    // The other one went: any window that has it saves it.
    there.set('b', EMPTY);
    there.save();
    expect([elsewhere(s).get('a').text.length, entries().map(([id]) => id)]).toEqual([600_000, ['a', 'c']]);
    // Gone in one, it is gone in all.
    there.set('b', { text: 'b'.repeat(600_000) });
    there.save();
    here.set('a', EMPTY);
    here.save();
    there.heard(KEY);
    expect([there.get('a'), entries().map(([id]) => id)]).toEqual([EMPTY, ['c', 'b']]);
  });

  test('nor does one past the two hundredth leave a field for that; of those told so there are as many at most', () => {
    const s = storage(), here = new Drafts(s), there = new Drafts(s), write = (d: Drafts, as: string, n: number) => { for (let i = 0; i < n; i++) d.set(`${as}${i}`, { text: `${as}${i}` }); d.save(); };
    write(here, 'a', 200);
    write(there, 'b', 250);
    here.heard(KEY);
    expect(['b249', 'b50', 'b49', 'a199', 'a50', 'a49'].map((id) => here.get(id).text)).toEqual(['b249', 'b50', '', 'a199', 'a50', '']);
    expect((JSON.parse(s.saved[KEY]!) as [string, unknown][]).map(([id, d]) => `${id}${d === null ? '' : '!'}`).filter((_, i) => [0, 149, 150, 199, 200, 399].includes(i))).toEqual(['a50', 'a199', 'b0', 'b49', 'b50!', 'b249!']);
    // Never saved, nor told of, it holds in the window it was written in.
    write(here, 'c', 450);
    write(there, 'd', 1);
    here.heard(KEY);
    expect(['c0', 'c49', 'c449'].map((id) => here.get(id).text)).toEqual(['c0', 'c49', 'c449']);
  });

  test('a paste that never has room costs nothing each time another one is saved', () => {
    const s = storage(), d = new Drafts(s), made = vi.spyOn(JSON, 'stringify');
    d.set('a', { text: '[Pasted text #1]', pastes: [{ n: 1, text: 'x'.repeat(3_000_000) }] });
    d.save();
    d.set('b', { text: 'And this' });
    d.save();
    expect(Math.max(...made.mock.results.map((r) => String(r.value).length))).toBeLessThan(1000);
    made.mockRestore();
    expect([elsewhere(s).get('b').text, elsewhere(s).get('a'), d.get('a').pastes[0]!.text.length]).toEqual(['And this', EMPTY, 3_000_000]);
  });

  test('a full storage, or none: they are kept in this window, and written once there is room', () => {
    const s = storage(), d = new Drafts(s);
    s.full = true;
    d.set('a', { text: 'Fix it' });
    soon();
    // Something else was written there meanwhile.
    d.heard(KEY);
    expect([d.get('a').text, elsewhere(s).get('a')]).toEqual(['Fix it', EMPTY]);
    s.full = false;
    d.set('b', { text: 'And this' });
    soon();
    expect(['a', 'b'].map((id) => elsewhere(s).get(id).text)).toEqual(['Fix it', 'And this']);

    const none = new Drafts(null);
    none.set('a', { text: 'Fix it' });
    soon();
    expect(none.get('a').text).toBe('Fix it');
  });

  test('what isn’t a draft is left where it was', () => {
    const s = storage();
    for (const [raw, text] of [
      ['{"a":1}', ''], ['not json', ''], ['[["a"],[1,null],[1,{"text":"x"}],["a",{"text":3}]]', ''],
      ['[["a",{"text":"kept","shell":"yes","pastes":[{"n":"1","text":"x"},{"n":1},null],"images":[{"path":1},{"path":"/p"},7]}]]', 'kept'],
      [`[["a",{"text":"pic","images":[${JSON.stringify(picture)}]}]]`, 'pic']
    ] as const) {
      s.saved[KEY] = raw;
      const all = elsewhere(s), got = all.get('a');
      expect([got.text, got.shell, got.pastes, got.images]).toEqual([text, false, [], text === 'pic' ? [picture] : []]);
      // Nor is it written back.
      all.set('b', { text: 'mine' });
      all.save();
      expect((JSON.parse(s.saved[KEY]!) as [unknown, unknown][]).map(([id]) => id)).toEqual(text ? ['a', 'b'] : ['b']);
    }
    s.saved[KEY] = JSON.stringify([['a', { text: '', images: Array.from({ length: 25 }, () => ({ ...picture, thumb: 7 })) }]]);
    expect(elsewhere(s).get('a').images).toEqual(Array.from({ length: 20 }, () => picture));
    // A storage that can't be read is one with nothing in it.
    expect(new Drafts({ getItem: () => { throw new Error('closed'); }, setItem: () => {} }).get('a')).toBe(EMPTY);
  });
});

test('a window saves them as it goes, and as one of its tabs does, and hears of what the others write', async () => {
  const s = storage(), page = new EventTarget();
  vi.stubGlobal('window', page);
  vi.stubGlobal('localStorage', s);
  vi.resetModules();
  const { drafts } = await import('./draft');
  for (const goes of ['pagehide', LEAVES]) {
    drafts.set('a', { text: goes });
    page.dispatchEvent(new Event(goes));
    expect(elsewhere(s).get('a').text).toBe(goes);
  }
  const there = elsewhere(s);
  there.set('b', { text: 'there' });
  there.save();
  page.dispatchEvent(Object.assign(new Event('storage'), { key: KEY }));
  expect(drafts.get('b').text).toBe('there');
});
