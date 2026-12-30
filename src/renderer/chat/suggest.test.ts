import { afterEach, describe, expect, it } from 'vitest';
import type { Command } from '@shared/chat/commands';
import { fuzzyFilter } from '@shared/fuzzy';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { atOnce } from './bits';
import type { Place } from './places';
import { commandsFor, filesFor, looking, NOWHERE, spotAt, type Looking } from './suggest';

afterEach(resetPlatformForTests);

/** A text with the caret at the bar. */
const caret = (s: string): [string, number] => [s.replace('|', ''), s.indexOf('|')];
const spot = (s: string) => { const at = spotAt(...caret(s)); return at && [at.of, at.words, at.from, at.to]; };

describe('what the caret is on', () => {
  it('is a command’s name where the message begins with one, whole wherever the caret is in it', () => {
    expect([spot('/|'), spot('/comp|'), spot('/co|mp the cart'), spot('  /comp|')]).toEqual([['command', '', 0, 1], ['command', 'comp', 0, 5], ['command', 'comp', 0, 5], ['command', 'comp', 2, 7]]);
    // Before it, or on the words after it, it is on nothing.
    for (const s of ['|/comp', '/comp |', '/comp the| cart', 'say /comp|', '|', '']) expect([s, spot(s)]).toEqual([s, null]);
  });
  it('a path isn’t one', () => {
    for (const s of ['/usr/|', '/usr|/bin', '//|']) expect([s, spot(s)]).toEqual([s, null]);
  });
  it('is a file’s name after an @, as far as it is written', () => {
    expect([spot('@|'), spot('look at @src/to|'), spot('one\n@to|\ntwo'), spot('(see) @a|')]).toEqual([['file', '', 0, 1], ['file', 'src/to', 8, 15], ['file', 'to', 4, 7], ['file', 'a', 6, 8]]);
    // An address, a name with more of it after the caret, one that is over.
    for (const s of ['me@example.com|', '@src/to|tal.ts', '@src |', '@|src', 'a@|', 'Look at "the @cat"|']) expect([s, spot(s)]).toEqual([s, null]);
  });
  it('in quotes it may have blanks', () => {
    expect([spot('@"My n|'), spot('see @"|')]).toEqual([['file', 'My n', 0, 6], ['file', '', 4, 6]]);
    expect([spot('@"My notes"|'), spot('@"My\nn|')]).toEqual([null, null]);
  });
});

describe('the menu over the field', () => {
  const follow = (...steps: [what: 'types' | 'moves' | 'shuts', s: string][]): Looking =>
    steps.reduce((was, [what, s]) => (what === 'shuts' ? { spot: null, shut: was.spot!.from } : looking(was, ...caret(s), what === 'types')), NOWHERE);
  const open = (...steps: Parameters<typeof follow>) => follow(...steps).spot?.words ?? null;

  it('opens as a name is written, and follows it', () => {
    expect([open(['types', '/|']), open(['types', '/|'], ['types', '/c|']), open(['types', '@to|'], ['types', '@t|'])]).toEqual(['', 'c', 't']);
    expect(open(['types', '@to|'], ['types', '@to |'])).toBeNull();
  });
  it('doesn’t because the caret comes by, and goes when it leaves', () => {
    expect([open(['moves', '@to|']), open(['types', 'see @to|'], ['moves', 'se|e @to']), open(['types', 'see @to|'], ['moves', 'se|e @to'], ['moves', 'see @to|'])]).toEqual([null, null, null]);
    expect(open(['types', '/comp|'], ['moves', '/co|mp'])).toBe('comp');
  });
  it('closed for a name it stays closed until another one', () => {
    expect(open(['types', '@ang|'], ['shuts', ''], ['types', '@angu|'], ['moves', '@ang|u'], ['types', '@angul|'])).toBeNull();
    expect(open(['types', '@ang|'], ['shuts', ''], ['types', '@ang |'], ['types', '@ang @to|'])).toBe('to');
    expect(open(['types', '@ang|'], ['shuts', ''], ['types', '|'], ['types', '@|'])).toBe('');
  });
  it('is the same one as long as nothing of it changed', () => {
    const at = looking(NOWHERE, '/comp', 5, true), none = looking(NOWHERE, 'words', 2, true);
    expect([looking(at, '/comp', 5, false) === at, looking(none, 'words', 3, false) === none, looking(NOWHERE, 'words', 5, true) === NOWHERE]).toEqual([true, true, true]);
  });
});

const c = (name: string, o: Partial<Command> = {}): Command => ({ name, about: '', ...o });

describe('the commands for what is written', () => {
  const all = [
    c('add-dir'), c('clear'), c('code-review', { about: 'Review the changes for bugs' }), c('color'), c('compact', { about: 'Free up context, keep a summary' }), c('config'), c('context'), c('copy'), c('usage'),
    c('agents', { hidden: true }), c('commit', { own: true }), c('front:part', { own: true }), c('tools:compile', { own: true }), c('mcp__docs__compare', { own: true })
  ];
  const names = (words: string) => commandsFor(all, words).map((r) => (r.as ? `${r.command.name} (${r.as})` : r.command.name));

  it('with nothing but the slash are those used most, then the person’s own, then the rest', () => {
    expect(names('')).toEqual(['context', 'compact', 'clear', 'commit', 'front:part', 'mcp__docs__compare', 'tools:compile', 'add-dir', 'code-review', 'color', 'config', 'copy', 'usage']);
  });
  it('are those that begin with it, one’s own first, then those with a word of theirs that does, then those that hold it', () => {
    expect(names('com')).toEqual(['commit', 'compact', 'tools:compile', 'mcp__docs__compare']);
    expect(names('par')).toEqual(['front:part', 'mcp__docs__compare']);
    expect(names('ont')).toEqual(['context', 'front:part']);
    // One letter is in nearly all of them.
    expect(names('x')).toEqual([]);
    expect(names('p')).toEqual(['front:part']);
  });
  it('how well they fit goes before whose they are', () => {
    const some = [c('context'), c('goal'), c('usage'), c('clear'), c('goal-tracker', { own: true }), c('discount', { own: true }), c('newsletter', { own: true }), c('front:context', { own: true })];
    const found = (words: string) => commandsFor(some, words).map((r) => r.command.name);
    // The one that is written whole, by any of its names; those that begin so, by their own names first; a word of theirs; within.
    expect([found('goal'), found('new'), found('co')]).toEqual([['goal', 'goal-tracker'], ['clear', 'newsletter'], ['context', 'usage', 'front:context', 'discount']]);
  });
  it('the one of that very name first, whatever its case, also by another name it goes by', () => {
    expect([names('Color')[0], names('cost'), names('ne'), names('new')]).toEqual(['color', ['usage (cost)'], ['clear (new)'], ['clear (new)']]);
    expect(names('review')).toEqual(['code-review (review)']);
  });
  it('those whose description alone says so are offered where there is no other, and not taken by themselves', () => {
    expect(commandsFor(all, 'summ')).toEqual([{ command: all[4], as: null, loose: true }]);
    expect(commandsFor(all, 'bugs').map((r) => r.loose)).toEqual([true]);
    expect([names('su'), names('ummary'), names('nothing')]).toEqual([[], [], []]);
    const some = [c('sort', { about: 'Put the lines in order' }), c('ordering'), c('città', { about: 'Elenca le città' })], found = (words: string) => commandsFor(some, words).map((r) => r.command.name);
    // Not beside one that has it in its name; in any case, and in any language.
    expect([found('order'), found('put'), found('elenca'), commandsFor(some.slice(2).map((x) => ({ ...x, name: 'x' })), 'città').length]).toEqual([['ordering'], ['sort'], ['città'], 1]);
    expect(commandsFor(all, 'com').some((r) => r.loose)).toBe(false);
  });
  it('one that isn’t offered never is', () => {
    expect(names('agents')).toEqual([]);
  });
});

describe('the files for what is written', () => {
  const p = (text: string): Place => ({ text: text.replace(/\/$/, ''), path: `/w/shop/${text.replace(/\/$/, '')}`, dir: text.endsWith('/') });
  const all = ['.github/', '.github/ci.yml', '.gitignore', 'README.md', 'api/', 'api/total.ts', 'src/', 'src/cart/', 'src/cart/lines.ts', 'src/cart/total.ts', 'src/app.ts', 'src/cat.ts', 'My notes/', 'My notes/a list.md'].map(p);
  const found = (all: Place[], words: string, recent: Place[] = []) => atOnce(filesFor(all, words, recent));
  const texts = (words: string, recent: Place[] = []) => found(all, words, recent).map((x) => x.text + (x.dir ? '/' : ''));

  it('with nothing but the @ are those opened last, then what is at the top', () => {
    expect(texts('', [p('src/app.ts'), p('README.md')])).toEqual(['src/app.ts', 'README.md', 'api/', 'My notes/', 'src/', '.github/', '.gitignore']);
  });
  it('are ranked as Quick Open ranks them, folders among them', () => {
    expect(texts('total').slice(0, 2)).toEqual(['api/total.ts', 'src/cart/total.ts']);
    expect(texts('cart')[0]).toBe('src/cart/');
    expect(texts('zzz')).toEqual([]);
    // One at the top is a name like any other.
    const money = [...all, p('src/money.ts')];
    expect(found(money, 'my').slice(0, 2).map((x) => x.text)).toEqual(['My notes', 'src/money.ts']);
  });
  it('at the top, where the names begin the same, go as Quick Open has them', () => {
    expect(found(['package-lock.json', 'package.json'].map(p), 'pack').map((x) => x.text)).toEqual(['package.json', 'package-lock.json']);
  });
  it('in a folder are those that are in it, by name, then the others', () => {
    // The shorter name would be the first by itself.
    for (const [dir, written] of [['src/', 'src/'], ['src/', 'SRC/'], ['Src/', 'Src/']] as const) {
      expect(found([`${dir}zoo.ts`, `${dir}a-long-name-of-one.ts`, `My notes/${dir}zoo.ts`].map(p), written).map((x) => x.text)).toEqual([`${dir}a-long-name-of-one.ts`, `${dir}zoo.ts`, `My notes/${dir}zoo.ts`]);
    }
    expect(texts('my notes/')).toEqual(['My notes/a list.md']);
    expect(texts('src/').slice(0, 3)).toEqual(['src/cart/', 'src/app.ts', 'src/cat.ts']);
    expect(texts('src/ca').slice(0, 2)).toEqual(['src/cart/', 'src/cat.ts']);
    expect(texts('SRC/CA')[0]).toBe('src/cart/');
    expect(new Set(texts('src/')).size).toBe(texts('src/').length);
    expect(texts('My notes/')[0]).toBe('My notes/a list.md');
  });
  it('however the path is written', () => {
    expect([texts('./src/ap')[0], texts('src\\ap')]).toEqual(['src/app.ts', []]);
    initPlatform('win32');
    expect([texts('src\\ap')[0], texts('.\\src\\')[0]]).toEqual(['src/app.ts', 'src/cart/']);
  });
  it('are forty at most', () => {
    const many = Array.from({ length: 200 }, (_, i) => p(`src/part-${i}.ts`));
    expect([found(many, 'part').length, found(many, 'src/').length]).toEqual([40, 40]);
  });
  it('are the best of a great many, in their order', () => {
    const names = ['part', 'a-part', 'apart', 'PartOf', 'p-a-r-t', 'party', 'prat'], many = Array.from({ length: 6000 }, (_, i) => p(`src/of-${i % 5}/${names[i % names.length]!}-${i}.ts`));
    for (const words of ['part', 'pt', 'part-1']) expect(found(many, words)).toEqual(fuzzyFilter(many, words, (x) => `/${x.text}`, 40));
    const flat = Array.from({ length: 3000 }, (_, i) => p(`src/${(i * 7919) % 3000}.ts`));
    expect(found(flat, 'src/')).toEqual([...flat].sort((a, b) => a.text.localeCompare(b.text, 'en')).slice(0, 40));
  });
  it('are looked at a few at a time', () => {
    let looked = new Set<number>(), most = 0;
    const many = Array.from({ length: 5000 }, (_, i) => ({ ...p(''), get text() { looked.add(i); return `src/part-${i}.ts`; } }));
    for (const words of ['', 'part', 'src/']) {
      for (const _ of filesFor(many, words, [])) { most = Math.max(most, looked.size); looked = new Set(); }
      expect(looked.size).toBeLessThan(1000);
    }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThan(1000);
  });
});
