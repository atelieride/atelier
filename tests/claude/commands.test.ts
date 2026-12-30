import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SendAs } from '@shared/chat/text';
import { describe, expect, it } from 'vitest';
import { known } from '../../src/main/chat/commands';
import { claudeConfigRoots } from '../../src/main/claude-config';
import { toOut } from '../../src/main/cpath';
import { mentionOf } from '../../src/renderer/mention';
import { chat } from './chat';
import { BIN, KIND, VERSION } from './claude';
import { WINDOWS } from './home';
import { say, type Script } from './model';

const as = (text: string, how: SendAs) => ({ text, as: how, images: [] });
const SCRIPT: Script = { 'Put the imports': [[say('Done.')]], '': [] };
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
});
