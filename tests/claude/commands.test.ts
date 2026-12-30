import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SendAs } from '@shared/chat/text';
import { describe, expect, it } from 'vitest';
import { known } from '../../src/main/chat/commands';
import { claudeConfigRoots } from '../../src/main/claude-config';
import { toOut } from '../../src/main/cpath';
import { mentionOf } from '../../src/renderer/mention';
import { chat, type Chat } from './chat';
import { BIN, KIND, VERSION } from './claude';
import { WINDOWS } from './home';
import { say, type Script } from './model';
import { PICTURE } from './seen';

const as = (text: string, how: SendAs) => ({ text, as: how, images: [] });
const TIDY = '---\ndescription: Tidies the shelves\n---\nPut the imports of $ARGUMENTS in order';
/** The pictures Claude was given, by the lines they came in; and those of the conversation's commands. */
const given = (c: Chat) => c.transcript().flatMap(({ type, message: m }) => { const all = type === 'user' && Array.isArray(m?.content) ? m.content.map((b) => b.type) : []; return all.includes('image') ? [all.join(' ')] : []; });
const shown = async (c: Chat) => (await c.view()).turns.flatMap(({ prompt: p }) => (p?.command ? [[p.command.name, p.command.args.trim(), p.images.length]] : []));
const SCRIPT: Script = { 'Put the imports': [[say('Done.')]], '': [] };
const pictures = (home: string) => ['a.png', 'My b.png'].map((name) => { writeFileSync(join(home, name), PICTURE); return { path: toOut(join(home, name)), name, thumb: null }; });
/** Commands and skills of the project's, and of the person's own. */
const FILES = {
  '.claude/commands/tidy.md': '---\ndescription: "Tidies the shelves"\nargument-hint: [shelf]\n---\nPut the imports of $ARGUMENTS in order',
  '.claude/commands/front/part.md': '# The part\nof the front', '.claude/commands/called.md': '---\nname: otherwise\ndescription: Has a name of its own\n---\nx',
  '.claude/skills/shopping/SKILL.md': '---\nname: other-name\ndescription: >\n  Folded over\n  two lines\n---\nShop.'
};
const OWN = {
  '.claude/commands/mine.md': 'Say hello to everyone\n\nand more', '.claude/commands/tidy.md': '---\ndescription: Tidies the person’s\n---\nx',
  '.claude/skills/plain/SKILL.md': '---\ndescription: Goes by its folder\n---\nx', '.claude/skills/other-name/SKILL.md': '---\ndescription: The person’s\n---\nx'
};

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`the commands of Claude Code ${VERSION}, %s`, (renderer) => {
  it('those of files are the ones Atelier finds there by itself', async () => {
    const c = await chat({ renderer, script: SCRIPT, files: FILES, own: OWN }), all = (await c.does.commands('a1'))!;
    expect([all.whole, all.all.length > 60]).toEqual([true, true]);
    const found = await known(claudeConfigRoots({}, c.home), [c.project]);
    expect(all.all.filter((x) => x.own).toSorted((a, b) => a.name.localeCompare(b.name, 'en'))).toEqual(found.all.filter((x) => x.own));
  });

  it('go by any of their names, in any case; one it doesn’t have is never typed', async () => {
    const c = await chat({ renderer, script: SCRIPT, files: { ...FILES, '.claude/commands/new.md': 'Something new' } });
    // Right after a turn's end one waits a moment.
    for (const text of ['/Context', '/tidy the cart', '/Front:Part', '/Name the-cart']) { expect([text, (await c.say(as(text, 'command'))).ok]).toEqual([text, true]); await c.rests(); }
    for (const text of ['/nonesiste', '/comp', '/otherwise']) expect([text, await c.say(as(text, 'command'))]).toEqual([text, { ok: false, why: 'unknown', key: expect.any(String) }]);
    expect(await c.went()).toEqual(['/context', '/tidy the cart', '/front:part', '/rename']);
    // A person's own, by a name that Claude Code has for another of its own: theirs runs, and no other conversation is waited for.
    const session = c.session()!.session_id;
    expect([(await c.say(as('/new', 'command'))).ok, (await c.say('Hello')).ok]).toEqual([true, true]);
    await c.until('its words', async () => (await c.went()).includes('Hello'));
    expect([c.session()!.session_id === session, (await c.went()).slice(-2)]).toEqual([true, ['/new', 'Hello']]);
  });

  it('take pictures with them, for Claude to look at with what they say; one that takes none isn’t typed with any', async () => {
    const c = await chat({ renderer, script: SCRIPT, files: { '.claude/commands/tidy.md': TIDY } }), images = pictures(c.home);
    expect(await c.say({ text: '/Tidy the cart', as: 'command', images })).toEqual({ ok: true, waits: null });
    await c.rests();
    expect([given(c), await shown(c)]).toEqual([['image image text'], [['/tidy', 'the cart [Image #1] [Image #2]', 2]]]);
    // However long it is.
    const long = Array.from({ length: 900 }, (_, i) => `shelf ${i}`).join('\n');
    expect((await c.say({ text: `/tidy ${long}`, as: 'command', images: images.slice(1) })).ok).toBe(true);
    await c.rests();
    expect([given(c), (await shown(c)).at(-1)]).toEqual([['image image text', 'image text'], ['/tidy', `${long} [Image #3]`, 1]]);
    await c.say({ text: '/compact', as: 'command', images });
    await c.rests();
    expect([await c.waiting(), (await shown(c)).length]).toEqual([['stopped: /compact (pictures)'], 2]);
  });

  it('what is mentioned comes with the message, a folder too, however it has to be written', async () => {
    // Windows has no name that ends in a dot.
    const files = ['src/total.ts', 'My notes/a list.md', WINDOWS ? 'v1!' : 'v1.', 'f(x)', '[id]/page.tsx'], c = await chat({ renderer, script: { '': [] }, files: Object.fromEntries(files.map((f) => [f, 'x\n'])) });
    mkdirSync(join(c.home, 'flows'));
    writeFileSync(join(c.home, 'flows', 'invoice.json'), '{}\n');
    const far = toOut(join(c.home, 'flows', 'invoice.json'));
    expect(await c.say([...files.map(mentionOf), mentionOf('src/'), mentionOf('My notes/'), mentionOf(far)].join('and '))).toEqual({ ok: true, waits: null });
    await c.rests();
    const came = c.transcript().flatMap(({ attachment: a }) => (a && /^(?:file|directory)$/.test(a.type) ? [`${a.type} ${(a as { displayPath?: string }).displayPath?.replaceAll('\\', '/')}`] : []));
    expect(came.toSorted()).toEqual([...files.map((f) => `file ${f}`), 'directory src', 'directory My notes', 'file ../flows/invoice.json'].toSorted());
  });
});

describe.skipIf(!BIN).each(['fullscreen', 'classic'] as const)(`the commands of a Claude Code ${VERSION} with no bridge, %s`, (renderer) => {
  it('those known and those of files go in; another is said not to be known', async () => {
    const c = await chat({ bridge: false, renderer, script: SCRIPT, files: FILES });
    expect((await c.does.commands('a1'))).toMatchObject({ whole: false, all: expect.arrayContaining([{ name: 'tidy', about: 'Tidies the shelves', own: true }]) });
    for (const text of ['/tidy the cart', '/Context']) { expect([text, (await c.say(as(text, 'command'))).ok]).toEqual([text, true]); await c.rests(); }
    expect(await c.say(as('/nonesiste', 'command'))).toEqual({ ok: false, why: 'unlisted', key: expect.any(String) });
    expect(await c.went()).toEqual(['/tidy the cart', '/context']);
  });

  it('however long it is one is a command, and something pasted that begins like one is words', async () => {
    const c = await chat({ bridge: false, renderer, script: SCRIPT, files: FILES }), long = Array.from({ length: 60 }, (_, i) => `shelf ${i}`).join('\n'), code = `/** The total\n${' * of the cart\n'.repeat(30)} */ is this right?`;
    for (const m of [as(`/tidy ${long}`, 'command'), as(`/tidy\n${long}`, 'command'), as(`/tidy ${'the cart '.repeat(120)}`, 'command'), as(code, 'words')]) { expect([m.text.slice(0, 12), (await c.say(m)).ok]).toEqual([m.text.slice(0, 12), true]); await c.rests(); }
    expect(await shown(c)).toEqual([['/tidy', long, 0], ['/tidy', long, 0], ['/tidy', 'the cart '.repeat(120).trim(), 0]]);
    expect((await c.went()).at(-1)).toBe(code);
  });

  it('take pictures with them too', async () => {
    const c = await chat({ bridge: false, renderer, script: SCRIPT, files: { '.claude/commands/tidy.md': TIDY } });
    expect(await c.say({ text: '/tidy the cart', as: 'command', images: pictures(c.home) })).toEqual({ ok: true, waits: null });
    await c.until('Claude has them', () => given(c).length > 0, 20_000);
    await c.rests();
    expect([given(c), await shown(c)]).toEqual([['image image text'], [['/tidy', 'the cart [Image #1] [Image #2]', 2]]]);
  });
});
