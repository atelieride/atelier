// Requests that have no line to be answered on, with the real Claude Code: those of agents, and every one where no hook tells
// of any. Each is found where the terminal draws it, and answered with its digit.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Ask } from '@shared/chat/asks';
import { describe, expect, it } from 'vitest';
import { came, command, drawn, ends, goes, made, mark, OK, open, plans, Q, use } from './asking';
import type { Chat } from './chat';
import { KIND, VERSION } from './claude';
import { run, say, type Block, type Script } from './model';

const sends = (...prompts: string[]): Block[] => prompts.map((prompt) => use('Agent', { description: prompt, prompt, subagent_type: 'general-purpose', run_in_background: true }));
/** A request that is another than the last one, known to be in front. */
const next = (c: Chat, last?: Ask) => c.until('the next one in front', () => { const [a] = c.now(); return a && a.n !== last?.n && a.by === 'screen' && a; });
/** What each of them is, who asks, and how it is answered. */
const cards = (c: Chat) => c.now().map((a) => `${command(a).replace(/^sh -c 'echo made >> (\w+)\.txt'$/, '$1')} of ${a.who} by ${a.by}`);
/** All that is written of its agents. */
const agents = (c: Chat): string => { const dir = join(c.session()!.transcript_path.replace(/\.jsonl$/, ''), 'subagents'); return readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => readFileSync(join(dir, f), 'utf8')).join(''); };
/** A card takes no click before this long; nor does a dialog that was just drawn take a key. */
const SEEN_MS = 600;
const answers = async (c: Chat, a: Parameters<Chat['answer']>[0]) => { await c.sleep(SEEN_MS); return c.answer(a); };

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`what agents ask with Claude Code ${VERSION}, %s`, (renderer) => {
  it('each thing once, always, or not at all, with words or none', async () => {
    const long = Array.from({ length: 90 }, (_, i) => `export const n${i} = ${i};`).join('\n');
    const script: Script = {
      Go: [sends('Do them'), [say('Sent.')]],
      'Do them': [
        [mark('one')], [mark('two')], [mark('two')], [mark('three')], [mark('four')], [run('touch ../outside.txt', 'Make one outside')], [use('Write', { file_path: '~/shop/src/long.ts', content: long })], [use('Read', { file_path: '~/shop/src/a.ts' })],
        [use('Edit', { file_path: '~/shop/src/a.ts', old_string: 'const b = 2;', new_string: 'const b = 3;' })], [mark('five')], [say('All done.')]
      ]
    };
    const c = await open({ renderer, files: { 'src/a.ts': 'const a = 1;\nconst b = 2;\n' }, script });
    await goes(c, 'Go');
    const one = await next(c);
    expect(one).toMatchObject({ who: 'general-purpose', k: 'permission', tool: 'Bash', why: 'Make one', what: { t: 'run', command: 'sh -c \'echo made >> one.txt\'' }, offers: [{ words: 'sh -c \'echo made >> one.txt\'', kept: 'local' }] });
    expect(await answers(c, { a: 'once' })).toEqual(OK);
    const two = await next(c, one);
    expect(await answers(c, { a: 'always', offer: { words: 'sh -c \'echo made >> two.txt\'', kept: 'local' } })).toEqual(OK);
    const three = await next(c, two), kept = () => JSON.parse(readFileSync(join(c.project, '.claude', 'settings.local.json'), 'utf8')) as object;
    expect([cards(c), made(c, 'one.txt'), made(c, 'two.txt'), kept()])
      .toEqual([['three of general-purpose by screen'], 1, 2, { permissions: { allow: ['Bash(sh -c \'echo made >> two.txt\')'] } }]);
    expect(await answers(c, { a: 'no', words: 'Not that one, è "chiaro"?' })).toEqual(OK);
    const four = await next(c, three);
    expect(await answers(c, { a: 'no', words: '' })).toEqual(OK);
    // Leave for a folder is this session's alone, whatever its dialog says, and changes nothing else.
    const out = await next(c, four), [offer] = out.k === 'permission' ? out.offers : [];
    expect(offer).toEqual({ words: expect.stringMatching(/^access to \S/), kept: null });
    expect(await answers(c, { a: 'always', offer: offer! })).toEqual(OK);
    // One that is taller than the terminal; then an edit, and all of them from here on.
    const file = await next(c, out);
    expect([existsSync(join(c.project, '../outside.txt')), c.live().mode, kept()]).toEqual([true, 'default', { permissions: { allow: ['Bash(sh -c \'echo made >> two.txt\')'] } }]);
    expect(file).toMatchObject({ tool: 'Write', offers: [{ words: '', kept: null, edits: true }] });
    expect(await answers(c, { a: 'no', words: 'Shorter' })).toEqual(OK);
    const edit = await next(c, file);
    expect(edit).toMatchObject({ tool: 'Edit' });
    expect(await answers(c, { a: 'always', offer: { words: '', kept: null, edits: true } })).toEqual(OK);
    const five = await next(c, edit);
    expect([c.live().mode, cards(c)]).toEqual(['acceptEdits', ['five of general-purpose by screen']]);
    expect(await answers(c, { a: 'once' })).toEqual(OK);
    await c.asks(0);
    await c.rests();
    expect(['three', 'four', 'five'].map((n) => made(c, `${n}.txt`))).toEqual([0, 0, 1]);
    expect([readFileSync(join(c.project, 'src/a.ts'), 'utf8'), c.gone.map((g) => g.in), five.n]).toEqual(['const a = 1;\nconst b = 3;\n', Array.from({ length: 8 }, () => 'chat'), expect.any(Number)]);
    const told = agents(c);
    expect([told.includes('Not that one, è \\"chiaro\\"?'), told.includes('Shorter')]).toEqual([true, true]);
  });

  it('one among Claude’s own, and two agents’: in the terminal’s order, each by its own way', async () => {
    const script: Script = {
      Go: [sends('Make the first', 'Make the second'), { wait: 1500, blocks: [mark('mine')] }, [say('Sent.')]],
      'Make the first': [[mark('first')], [say('Made.')]], 'Make the second': [{ wait: 600, blocks: [mark('second')] }, [say('Made.')]]
    };
    const c = await open({ renderer, script });
    await goes(c, 'Go');
    await c.asks(3);
    await c.until('the first of them in front', () => cards(c)[0] === 'first of general-purpose by screen');
    expect(cards(c)).toEqual(['first of general-purpose by screen', 'mine of null by line', 'second of general-purpose by null']);
    // Its own is answered here whatever is in front.
    expect(await c.answer({ a: 'once' }, 1)).toEqual(OK);
    await c.until('its mark', () => made(c, 'mine.txt') === 1);
    expect([made(c, 'first.txt'), made(c, 'second.txt')]).toEqual([0, 0]);
    // Somebody answers in the terminal: Claude Code says nothing of it.
    const [first] = c.now();
    await drawn(c, /first\.txt/);
    c.types('1');
    const second = await next(c, first);
    expect([cards(c), c.gone.at(-1)]).toEqual([['second of general-purpose by screen'], { n: first!.n, in: 'terminal' }]);
    expect(await answers(c, { a: 'once' })).toEqual(OK);
    await c.asks(0);
    await c.rests();
    expect([made(c, 'first.txt'), made(c, 'second.txt'), c.gone.at(-1)]).toEqual([1, 1, { n: second.n, in: 'chat' }]);
  });

  it('a draft in Claude’s box is put aside for an answer, and is there again after it', async () => {
    const c = await open({ renderer, script: { Go: [sends('Do them'), [say('Sent.')]], 'Do them': [{ wait: 1500, blocks: [mark('one')] }, [mark('two')], [say('Done.')]] } });
    await goes(c, 'Go');
    await c.until('Claude has sent it', () => c.screen().includes('Sent.'));
    c.types('My own draft');
    const one = await next(c);
    expect(/Send or clear your message/.test(c.screen())).toBe(true);
    await c.sleep(1500);
    expect(await c.answer({ a: 'once' })).toEqual(OK);
    await next(c, one);
    expect(await answers(c, { a: 'no', words: 'Not now' })).toEqual(OK);
    await c.rests();
    await c.until('the draft', async () => (await c.does.draft('a1', false))?.text === 'My own draft');
    expect([made(c, 'one.txt'), made(c, 'two.txt'), c.gone.map((g) => g.in)]).toEqual([1, 0, ['chat', 'chat']]);
  });

  it('stopped from here, or its session ended, it is nobody’s answer', async () => {
    const c = await open({ renderer, script: { Go: [sends('Do them'), [say('Sent.')]], 'Do them': [[mark('one')], [say('Done.')]] } });
    await goes(c, 'Go');
    const one = await next(c);
    await c.kill();
    await c.sleep(500);
    expect([c.now(), await c.does.answer('a1', one.n, { a: 'once' }), made(c, 'one.txt')]).toMatchObject([[], { ok: false, why: 'gone' }, 0]);
  });
});

describe.skipIf(KIND === null).each(['fullscreen', 'classic'] as const)(`what Claude Code ${VERSION} asks where nothing of it is told, %s`, (renderer) => {
  it('commands and questions are found among its calls', async () => {
    const two = [Q('Which color?', ['Blue', 'Red']), Q('Which name?', ['Ann', 'Bob'])], many = [Q('Which sizes?', ['Small', 'Large'], true)];
    const c = await open({
      renderer, bridge: false, script: { Go: [[mark('one')], [mark('two')], [use('AskUserQuestion', { questions: two })], [use('AskUserQuestion', { questions: two.slice(0, 1) })], [use('AskUserQuestion', { questions: many })], [mark('three')], [say('Never said.')]] }
    });
    await goes(c, 'Go');
    const one = await next(c);
    expect([cards(c), one]).toMatchObject([['one of null by screen'], { why: 'Make one', offers: [{ kept: 'local' }] }]);
    expect(await answers(c, { a: 'once' })).toEqual(OK);
    const no = await next(c, one);
    expect(await answers(c, { a: 'no', words: 'Not that one' })).toEqual(OK);
    const form = await next(c, no);
    expect(form).toMatchObject({ k: 'question', questions: [{ question: 'Which color?' }, { question: 'Which name?' }] });
    expect(await answers(c, { a: 'answers', answers: [['Red'], ['Carla, "è" lei']] })).toEqual(OK);
    const decide = await next(c, form);
    expect(await answers(c, { a: 'decide' })).toEqual(OK);
    // Several choices at once are made in the terminal.
    const several = await c.until('the one of several', () => { const [a] = c.now(); return a && a.n !== decide.n && a; });
    expect(several).toMatchObject({ k: 'question', by: null, questions: [{ several: true }] });
    await drawn(c, /Which sizes/);
    c.types('\x1b');
    await c.asks(0);
    await c.sleep(1000);
    expect([await came(c, 'AskUserQuestion', 3), (await came(c, 'Bash', 2))[1], made(c, 'one.txt'), made(c, 'two.txt')]).toMatchObject([
      [expect.stringMatching(/"Which color\?"="Red".*"Which name\?"="Carla, "è" lei"/s), expect.stringContaining('"Which color?"="Decide yourself"'), expect.any(String)], expect.stringMatching(/Not that one$/), 1, 0
    ]);
  });

  it('a plan: sent back, then approved in each way it offers', async () => {
    const md = '# Tiers\n\n1. Read the orders\n2. Add **three** tiers\n';
    const c = await open({ renderer, bridge: false, args: ['--permission-mode', 'plan'], script: { Go: [...plans(md), [use('ExitPlanMode', {})], [mark('one')], [say('Done.')]] } });
    await goes(c, 'Go');
    const plan = await next(c);
    expect(plan).toMatchObject({ k: 'plan', md, who: null });
    expect(await answers(c, { a: 'change', words: 'Two tiers are enough' })).toEqual(OK);
    const again = await next(c, plan);
    expect(await answers(c, { a: 'plan', then: 'default' })).toEqual(OK);
    const one = await next(c, again);
    expect(cards(c)).toEqual(['one of null by screen']);
    expect(await answers(c, { a: 'once' })).toEqual(OK);
    await c.asks(0);
    await ends(c, 'done');
    expect([(await came(c, 'ExitPlanMode', 2)), made(c, 'one.txt'), one.n]).toEqual([[expect.stringContaining('Two tiers are enough'), expect.stringMatching(/approved/i)], 1, expect.any(Number)]);
  });
});
