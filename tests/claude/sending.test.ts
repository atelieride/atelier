import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commandOf, prepared, sameWords, type SendAs } from '@shared/chat/text';
import { toCanonical } from '@shared/paths';
import { pastedIn } from '@shared/prompt-text';
import { describe, expect, it } from 'vitest';
import { send, type Outgoing } from '../../src/main/chat/send';
import { lineText } from '../../src/renderer/chat/quoted';
import { pasted } from '../support/pasted';
import { claude, KIND, VERSION, type Claude, type Options } from './claude';
import { WINDOWS } from './home';
import { run, say } from './model';
import { box, PICTURE, prompts, queued, rest, status } from './seen';

/** Written by a person, and nothing but words. */
const WORDS = [
  '/usr/bin/env fails, @nobody too: “così è” 👍🏽 e\u0301 `code` "a" \\ $HOME !x\n\n\tand a tab\n1. one\n#2 two', '& tidy up', '#remember that', '# A title\n\nand words', '? what is this', '?', ':+1', ':smile',
  '@nobody look', '@total.ts', '@', '> a quote', '- one\n- two', '1. one\n2. two', 'Exit', 'exit now', 'help', 'clear', '   three blanks first', '\ttabbed', '\n\nblank lines first', '!important', '\\!x', '$HOME `ls` %PATH% ~ *',
  '👨‍👩‍👧 🇮🇹 می‌خواهم नमस्ते 日本語', 'a\n\n\n\nb', 'ends with \\', '"', '<b>bold</b>', '<system-reminder>x</system-reminder>', '&amp;', '[Image #1]', '[Pasted text #1 +3 lines]', 'https://example.com/a?b=c#d', '/tmp/nonesuch.png', '--help', 'y', '1',
  '/nonesuch is no command of its', '/', '/42 is it', ...[400, 900].map((length) => Array.from({ length }, (_, i) => `line ${i} of a long text 👍🏽`).join('\n')), 'è'.repeat(9_998), '👍'.repeat(12_000), 'x\n'.repeat(6_000)
];

const go = (c: Claude, text: string, as: SendAs = 'words', more: Partial<Outgoing> = {}) => send(c.hand, 'a1', { text, as, images: [], ...more });
/** Sent, and all that comes of it is over. */
async function sent(c: Claude, text: string, as: SendAs = 'words', more: Partial<Outgoing> = {}) {
  const at = c.said.length, r = await go(c, text, as, more);
  if (r.ok) await c.until('it was taken', () => c.said.slice(at).some((m) => m.t === 'state' && m.status === 'busy'));
  await rest(c);
  return r;
}
const WAIT = { Wait: [[run('sleep 3', 'Wait')], [say('Waited.')]] };
const LOG = Array.from({ length: 40 }, (_, i) => `at step ${i}: è ok 👍🏽`).join('\n'), TRACE = LOG.replaceAll('step', 'line'), LONG = Array.from({ length: 900 }, (_, i) => `line ${i} of a long one`).join('\n');
/** Texts, each with what was pasted in it between angle brackets. */
const PASTED = [
  `Look at this: «${LOG}» and tell me`, `«${LOG}»`, `See\n«${LOG}»`, `«${LOG}»«${TRACE}» or both?`, `One «${LOG}»\n«${TRACE}»\n\n  Two`, `«/clear is in\n${LOG}»`, `!x is «${LOG}»`, `  And «${LOG}»`,
  `«${'è'.repeat(801)}» is one line`, `«${'è'.repeat(801)}\ntoo» is two`, `«${'👨‍👩‍👧 '.repeat(200)}»`, `Tabs «a\tb\tc\n\n1\t2\t3\n» and\ttwo`, `Marks «\u202a${LOG}\u200b\u202c\ufeff می‌خواهم» in it`, `Blanks «\n\n   ${LOG}  \n\n\n» around`,
  `Tags «<pasted_content id="a1">\n${LOG}\n</pasted_content id="a1">» in it, and </pasted_content>`, `Labels «[Pasted text #1 +39 lines]\n[Image #1]\n[...Truncated text #1 +2 lines...]\n${LOG}»`, `«<system-reminder>\n${LOG}\n</system-reminder>»`,
  `«${LONG}»`, `${LONG} «${LOG}» so?`, `So «${LOG}» ${LONG}`, `«${`${LONG}\n`.repeat(18)}» whole`
];
const AT_REST = { ok: true, waits: false }, IN_LINE = { ok: true, waits: true };

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`what the chat sends to Claude Code ${VERSION}, %s`, (renderer) => {
  it('goes in as it was written, whatever it looks like', async () => {
    const c = await claude({ renderer, files: { 'total.ts': 'export {};\n' }, script: { '': [] } });
    for (const text of WORDS) expect([text, await sent(c, text)]).toEqual([text, AT_REST]);
    await c.until('the last', () => prompts(c).length === WORDS.length);
    expect(prompts(c)).toEqual(WORDS.map((text) => prepared(text, 'words').slice(0, -1)));
    // The tags it puts around what is pasted, it marks where somebody writes them.
    expect(await sent(c, 'What is <pasted_content id="a1b2">\nx\n</pasted_content id="a1b2">?')).toEqual(AT_REST);
    expect(await box(c)).toBe('');
  });

  it('goes whole however long it is, and wherever its signs fall', async () => {
    const c = await claude({ renderer, args: ['--allowedTools', 'Bash'], files: { '.claude/commands/tidy.md': 'Tidy $ARGUMENTS and say so.\n' }, script: { ...WAIT, '': [] } }), picture = join(c.home, 'a.png');
    writeFileSync(picture, PICTURE);
    const x = (n: number) => 'x'.repeat(n), family = '👨‍👩‍👧‍👦', texts = [1, 4, 8].map((i) => `${x(488 + i)}${i}${family}${x(9_500)}${family}${i}${x(487 + i)}`), all = [...texts, `a${'👍'.repeat(6000)}`];
    for (const text of all) expect(await sent(c, text)).toEqual(AT_REST);
    for (const text of texts) expect(await sent(c, text, 'words', { images: [picture] })).toEqual(AT_REST);
    for (const text of texts) expect(await sent(c, `/tidy ${text.slice(6)}`, 'command')).toEqual(AT_REST);
    expect(await sent(c, `echo ${'è'.repeat(12_000)} | wc -m`, 'shell')).toEqual(AT_REST);
    expect(await go(c, 'Wait')).toEqual(AT_REST);
    await c.until('its command', () => c.said.some((m) => m.t === 'row' && m.n > all.length));
    for (const text of all) expect(await go(c, text)).toEqual(IN_LINE);
    // As words, with a picture, in line; and without its first letters behind the command.
    const went = () => [...queued(c), ...prompts(c)], times = (text: string) => went().join('\n').split(text).length - 1;
    await c.until('all of it', () => all.every((text) => times(text) === (texts.includes(text) ? 3 : 2)));
    for (const text of texts) expect(went().some((p) => p!.includes(text.slice(6)) && !p!.includes(text))).toBe(true);
    expect(went().some((p) => /<bash-stdout>\s*12001/.test(p!))).toBe(true);
  });

  it('never becomes a command that wasn’t asked for: it is stopped, and nothing of it stays', async () => {
    const c = await claude({ renderer, args: ['--allowedTools', 'Bash'], script: WAIT }), first = c.session()!.session_id;
    const its = ['exit', 'quit', ':q', ':wq', '/clear is what I typed', '\n/exit', '/cost so far'];
    for (const text of its) { expect([text, await go(c, text), await box(c)]).toEqual([text, { ok: false, why: 'command' }, '']); await rest(c); }
    // Nor when its turn comes, for what would have waited.
    expect(await go(c, 'Wait')).toEqual(AT_REST);
    for (const text of its) expect([text, await go(c, text), await box(c)]).toEqual([text, { ok: false, why: commandOf(text) ? 'working' : 'command' }, '']);
    await c.until('its end', () => c.ends() === 1);
    await c.sleep(500);
    expect([c.session()!.session_id, prompts(c).filter((p) => !p.startsWith('<')), status(c)]).toEqual([first, ['Wait'], 'idle']);
  });

  it('a command goes with its words', async () => {
    const c = await claude({ renderer, files: { '.claude/commands/tidy.md': '---\ndescription: Tidy a file\n---\nTidy $ARGUMENTS and say so.\n' }, script: { Tidy: [[say('It is tidy.')]] } });
    expect(await sent(c, '/tidy my cart.md\nand then\nsay so', 'command')).toEqual(AT_REST);
    await c.until('its prompt', () => prompts(c).includes('Tidy my cart.md\nand then\nsay so and say so.') || prompts(c).some((p) => /<command-args>my cart\.md\nand then\nsay so<\/command-args>/.test(p)));
    expect(await sent(c, '/effort high', 'command')).toEqual(AT_REST);
    expect(await go(c, '/config', 'command')).toEqual(AT_REST);
    await c.until('its panel', () => status(c) === 'waiting');
    // Nothing is typed there.
    expect(await go(c, 'Go on')).toEqual({ ok: false, why: 'menu' });
    expect(c.said.filter((m) => m.t === 'stray')).toEqual([]);
  });

  it('a line for the shell runs as one, also from vim’s normal mode', async () => {
    const c = await claude({ renderer, settings: { editorMode: 'vim' }, script: { '': [] } });
    const lines = ['echo one\necho "è 👨‍👩‍👧"\n# end', `echo ${'x'.repeat(2000)} | wc -c`, 'printf \'a\tb\''], out = ['one\nè 👨‍👩‍👧', '2001', 'a\tb'];
    for (const line of lines) {
      c.key('\x1b');
      await c.sleep(1000);
      expect(await sent(c, line, 'shell')).toEqual(AT_REST);
    }
    await c.until('what the last says', () => prompts(c).filter((p) => p.startsWith('<bash-stdout>')).length === lines.length);
    const said = prompts(c), of = (tag: string) => said.flatMap((p) => new RegExp(`^<${tag}>([\\s\\S]*?)</${tag}>`).exec(p)?.[1]!.trim() ?? []);
    expect([of('bash-input'), of('bash-stdout')]).toEqual([lines, out]);
    c.key('\x1b');
    await c.sleep(1000);
    expect(await sent(c, 'And words')).toEqual(AT_REST);
    await c.until('its line', () => prompts(c).includes('And words'));
  });

  it('a file dropped in one is that file for the shell it runs in, whatever its name has', async () => {
    const plain = ['plain.txt', 'My notes (1) & more.txt', 'it’s è.txt', 'the “so”.txt', "it's.txt", 'a$HOME.txt', 'a`b`.txt', '#1 {2} [3].txt'], both = ["it's $5.txt", 'it’s “so”.txt'];
    // On Windows that is Git Bash unless it is told otherwise: then no way of writing the last two is read by both.
    const ways: [cat: string, string[], Partial<Options>][] = [['cat', [...plain, ...both, ...(WINDOWS ? [] : ['a"b\\c.txt', 'what?*.txt'])], {}]];
    // A `cat` of its own takes what is in brackets for one of many names.
    if (WINDOWS) ways.push(['Get-Content -LiteralPath', plain, { settings: { defaultShell: 'powershell' }, env: { CLAUDE_CODE_USE_POWERSHELL_TOOL: '1' } }]);
    for (const [cat, names, more] of ways) {
      const c = await claude({ renderer, script: { '': [] }, files: Object.fromEntries(names.map((n) => [n, `[${n}]`])), ...more }), at = prompts(c).length;
      for (const n of names) expect(await sent(c, `${cat} ${lineText([toCanonical(join(c.project, n))])}`, 'shell')).toEqual(AT_REST);
      const out = () => prompts(c).slice(at).flatMap((p) => /^<bash-stdout>([^]*?)<\/bash-stdout>/.exec(p)?.[1]!.trim() ?? []);
      await c.until('all of them', () => out().length === names.length);
      expect(out()).toEqual(names.map((n) => `[${n}]`.replaceAll('&', '&amp;')));
    }
  });

  it('waits in line while Claude works, and goes in as it is', async () => {
    const c = await claude({ renderer, args: ['--allowedTools', 'Bash'], files: { '.claude/commands/tidy.md': 'Tidy $ARGUMENTS and say so.\n' }, script: { ...WAIT, Tidy: [[say('It is tidy.')]], 'CRITICAL: Respond with TEXT ONLY': [{ blocks: [say('<summary>They waited, twice.</summary>')], pace: 400 }] } });
    expect(await go(c, 'Wait')).toEqual(AT_REST);
    await c.until('its command', () => c.said.some((m) => m.t === 'row'));
    for (const [text, as] of [['One more thing', 'words'], ['/usr/bin/env too', 'words'], ['!this too', 'words'], ['/tidy it', 'command'], ['echo x', 'shell']] as const) expect([text, await go(c, text, as)]).toEqual([text, IN_LINE]);
    // Some don't wait.
    expect(await go(c, '/effort high', 'command')).toEqual(AT_REST);
    await c.until('the last', () => prompts(c).some((p) => p.startsWith('<bash-stdout>x')), 30_000);
    await rest(c);
    const all = [...queued(c), ...prompts(c)].map((p) => p!.trim());
    for (const text of ['One more thing', '/usr/bin/env too', '!this too', '<bash-input>echo x</bash-input>']) expect(all).toContain(text);
    expect(all.some((p) => /^Tidy it and say so/.test(p) || p.includes('<command-name>/tidy</command-name>'))).toBe(true);
    // Behind a context being compacted, and behind a command in the shell, as well.
    expect(await go(c, '/compact', 'command')).toEqual(AT_REST);
    await c.sleep(500);
    expect([status(c), await go(c, 'After the summary')]).toEqual(['busy', IN_LINE]);
    await c.until('it went in', () => prompts(c).includes('After the summary'), 30_000);
    await rest(c);
    expect(await go(c, 'sleep 2', 'shell')).toEqual(AT_REST);
    await c.sleep(300);
    expect([status(c), await go(c, 'After the shell')]).toEqual(['busy', IN_LINE]);
    await c.until('it went in', () => prompts(c).includes('After the shell'), 30_000);
    expect(c.said.filter((m) => m.t === 'stray')).toEqual([]);
  });

  it('takes pictures with it, before its words', async () => {
    const c = await claude({ renderer, script: { '': [] } }), dir = join(c.home, 'My Pictures (1)'), [a, b, not] = ['a.png', 'è b.png', 'not.png'].map((n) => join(dir, n)) as [string, string, string];
    mkdirSync(dir);
    for (const f of [a, b]) writeFileSync(f, PICTURE);
    writeFileSync(not, 'not a picture');
    expect(await sent(c, 'What are these?', 'words', { images: [a, b] })).toEqual(AT_REST);
    expect(await sent(c, '', 'words', { images: [a] })).toEqual(AT_REST);
    expect([await go(c, 'And this?', 'words', { images: [a, not] }), await box(c)]).toEqual([{ ok: false, why: 'image' }, '']);
    await c.until('the second', () => prompts(c).filter((p) => !p.startsWith('[Image: ')).length === 2);
    expect(prompts(c).filter((p) => !p.startsWith('[Image: ')).map((p) => p.replaceAll('] [', ']['))).toEqual(['[Image #1][Image #2] What are these?', '[Image #3]']);
    const pictures = c.transcript().filter((r) => r.type === 'user' && !r.isMeta && typeof r.message?.content !== 'string').map((r) => (r.message!.content as { type: string }[]).filter((x) => x.type === 'image').length);
    expect(pictures.filter((n) => n > 0)).toEqual([2, 1]);
  });

  it('tells Claude what was pasted, wherever that is, and all of it goes', async () => {
    const c = await claude({ renderer, args: ['--allowedTools', 'Bash'], script: { ...WAIT, '': [] } }), picture = join(c.home, 'a.png');
    writeFileSync(picture, PICTURE);
    const its = (told: string) => { const is = pastedIn(told); return { text: is.text.replace(/^(?:\[Image #\d+\] ?)+/, ''), pasted: is.pasted.map((p) => is.text.slice(p.from, p.to)) }; };
    const isTold = (told: string, marked: string) => { const m = pasted(marked), is = its(told); return sameWords(is.text, m.text) && is.pasted.length === m.pasted.length && is.pasted.every((x, i) => sameWords(x, m.text.slice(m.pasted[i]!.from, m.pasted[i]!.to))); };
    const all = () => prompts(c).filter((p) => !p.startsWith('[Image: '));
    for (const [i, marked] of PASTED.entries()) {
      const { text, ...its } = pasted(marked);
      expect([marked.slice(0, 60), await sent(c, text, 'words', { ...its, ...(i % 5 === 1 ? { images: [picture, picture] } : {}) })]).toEqual([marked.slice(0, 60), AT_REST]);
      await c.until('its line', () => all().length === i + 1);
      expect([marked.slice(0, 60), isTold(all()[i]!, marked)]).toEqual([marked.slice(0, 60), true]);
    }
    // Word for word, where nothing is lost of the breaks.
    expect(its(all()[0]!)).toEqual({ text: `Look at this: ${LOG} and tell me`, pasted: [LOG] });
    // Pasted twice, or with long words on both sides, or after a slash, where Claude Code tells of nothing pasted, it goes all the same, and only once.
    for (const [marked, told] of [[`«${LOG}» is «${LOG}»`, [LOG]], [`${LONG} «${LOG}» ${LONG}`, []], [`/nonesuch is «${LOG}»`, []]] as const) {
      const { text, ...more } = pasted(marked), had = all().length;
      expect(await sent(c, text, 'words', more)).toEqual(AT_REST);
      await c.until('its line', () => all().length > had);
      expect([all().length - had, sameWords(its(all().at(-1)!).text, text), its(all().at(-1)!).pasted]).toEqual([1, true, told]);
    }
    expect(await go(c, 'Wait')).toEqual(AT_REST);
    await c.until('its command', () => c.said.some((m) => m.t === 'row' && m.n > 20));
    for (const { text, ...more } of [pasted(PASTED[5]!), pasted(PASTED[0]!)]) expect(await go(c, text, 'words', more)).toEqual(IN_LINE);
    await c.until('they went in', () => queued(c).length === 2);
    await rest(c);
    expect([isTold(queued(c)[0]!, PASTED[5]!), isTold(queued(c)[1]!, PASTED[0]!), await box(c), c.said.filter((m) => m.t === 'stray')]).toEqual([true, true, '', []]);
  });

  it('leaves what a person had in the box as it was', async () => {
    const c = await claude({ renderer, script: { '': [] } }), draft = 'My own draft, è mio\nand goes on ';
    for (const [text, as] of [['Go on', 'words'], ['/effort high', 'command'], ['echo x', 'shell'], ['/compact', 'command'], ['/clear', 'command'], ['exit', 'words']] as const) {
      expect(await c.order({ t: 'fill', text: draft })).toMatchObject({ ok: true });
      expect([text, await go(c, text, as), await box(c)]).toEqual([text, text === 'exit' ? { ok: false, why: 'command' } : AT_REST, draft]);
      // Nor is it gone once all is over.
      await c.sleep(1500);
      await rest(c);
      expect([text, await box(c)]).toEqual([text, draft]);
    }
    // A command for the shell is one again, and doesn't run.
    await c.order({ t: 'fill', text: '' });
    const shown = () => c.lines().filter((l) => l.includes('git sta')).map((l) => l.trim().replace(/\s/, ' '));
    c.key('\x1b[200~!git sta\x1b[201~');
    await c.until('its mark', () => shown()[0] === '! git sta');
    expect(await sent(c, 'Go on')).toEqual(AT_REST);
    await c.until('it is there again', () => shown().length > 0);
    expect([await box(c), shown()]).toEqual(['git sta', ['! git sta']]);
    // What can't be put back stays, and nothing goes.
    await c.order({ t: 'fill', text: '' });
    c.key(`\x1b[200~${Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\r')}\x1b[201~`);
    await c.until('the box', async () => (await box(c))?.startsWith('[Pasted text'));
    const long = await box(c);
    expect([await go(c, 'Go on'), await box(c)]).toEqual([{ ok: false, why: 'draft' }, long]);
    // What a panel is over goes to the chat.
    await c.order({ t: 'fill', text: draft });
    expect(await go(c, '/config', 'command')).toEqual({ ...AT_REST, left: draft });
  });

  it('gets there from wherever the keys go, and leaves who follows them with the truth', async () => {
    const ESC = '\x1b', vim = { settings: { editorMode: 'vim' } }, draft = 'My own draft';
    for (const [more, ways] of [[{}, [['\x0f'], ['\x12', 'F']]], [vim, [[ESC], ['a', ESC, 'd'], ['a', 'b', ESC, 'v']]]] as [Partial<Options>, string[][]][]) {
      const c = await claude({ renderer, script: { '': [[say('Yes.')]] }, ...more });
      expect([await sent(c, 'First'), await box(c), c.counts()]).toEqual([AT_REST, '', false]);
      for (const keys of ways) for (const had of ['', draft]) {
        if (had) { c.key(had); await c.until('the draft', async () => (await box(c))?.endsWith(had)); }
        for (const key of keys) { c.key(key); await c.sleep(key === ESC ? 700 : 150); }
        const was = await box(c), text = `Go on, ${ways.indexOf(keys)}${had ? ' over a draft' : ''}`;
        expect([keys, had, await sent(c, text), await box(c), c.counts()]).toEqual([keys, had, AT_REST, was, was !== '']);
        await c.until('its line', () => prompts(c).includes(text));
        // Nothing is there for the next one.
        await c.order({ t: 'fill', text: '' });
      }
    }
  });

  it('gives way to a person who begins to type there: what they write stays behind what was there, and nothing of the message', async () => {
    const c = await claude({ renderer, script: { '': [] } }), picture = join(c.home, 'a.png'), went: string[] = [];
    writeFileSync(picture, PICTURE);
    for (const images of [[picture], []]) for (const ms of [0, 5, 15, 30, 60]) {
      await c.order({ t: 'fill', text: 'Mine ' });
      const text = `About ${ms}${images.length > 0 ? ' in it' : ''}`, sending = go(c, text, 'words', { images });
      await c.sleep(ms);
      for (const key of 'goes on') { c.types(key); await c.sleep(20); }
      const r = await sending;
      if (r.ok) went.push(text); else expect([text, r]).toEqual([text, { ok: false, why: 'changed' }]);
      await c.sleep(200);
      await rest(c);
      // One typed in the very moment the box is read and filled again may be lost.
      const there = await box(c), [mine, theirs = ''] = there?.split(/(?<=^Mine )/) ?? [];
      expect([text, mine, 'goes on'.length - theirs.length <= 1, [...theirs].reduce((at, key) => (at < 0 ? at : 'goes on'.indexOf(key, at) + 1 || -1), 0) >= 0]).toEqual([text, 'Mine ', true, true]);
      await c.sleep(1600);
    }
    if (went.length > 0) await c.until('the last', () => prompts(c).length === went.length);
    expect(prompts(c).map((p) => p.replace(/^\[Image #\d+\] /, ''))).toEqual(went);
  }, 90_000);

  it('isn’t typed over a request, nor answers one', async () => {
    const c = await claude({ renderer, script: { 'Make a file': [[run('touch made.txt', 'Make a file')], [say('Made.')]] } });
    expect(await go(c, 'Make a file')).toEqual(AT_REST);
    await c.until('its request', () => status(c) === 'waiting');
    // It is told a moment before it is there to see.
    const asks = () => /Do you want to proceed/.test(c.screen()), tries = async () => [await go(c, 'Go on'), await go(c, 'ls', 'shell'), await go(c, '/clear', 'command')];
    expect([asks(), await tries()]).toEqual([false, Array(3).fill({ ok: false, why: 'request' })]);
    await c.until('to see it', asks);
    expect(await tries()).toEqual(Array(3).fill({ ok: false, why: 'request' }));
    await c.sleep(300);
    expect([status(c), asks()]).toEqual(['waiting', true]);
  });
});
