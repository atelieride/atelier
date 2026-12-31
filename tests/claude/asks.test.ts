import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Answer } from '@shared/chat/asks';
import { describe, expect, it } from 'vitest';
import { came, command, decided, drawn, ends, goes, made, mark, OK, open, plans, Q, results, use } from './asking';
import type { Chat } from './chat';
import { KIND, VERSION } from './claude';
import { run, say, type Block, type Script } from './model';

const SEED = run('npm run seed', 'Seed the shop'), SHOP = { 'package.json': JSON.stringify({ name: 'shop', version: '1.0.0', scripts: { seed: 'echo seeded >> seeded.txt' } }) };
const PLAN = '# Tiers\n\n1. Read the orders\n2. Add **three** tiers\n';

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`what Claude Code ${VERSION} asks, answered in the chat, %s`, (renderer) => {
  it('a command: once, always, not at all, and something else in its place', async () => {
    const c = await open({ renderer, files: SHOP, script: { Go: [[SEED], [SEED], [SEED], [mark('one')], [say('Fine, not that.')]], Again: [[mark('two')], [say('Never said.')]], Then: [[say('Hello.')]] } });
    await goes(c, 'Go');
    const [first] = await c.asks();
    expect(first).toMatchObject({ who: null, by: 'line', k: 'permission', tool: 'Bash', why: 'Seed the shop', what: { t: 'run', command: 'npm run seed' }, offers: [{ words: 'npm run *', kept: 'local' }] });
    await drawn(c, /npm run seed/);
    expect(await c.answer({ a: 'once' })).toEqual(OK);
    // Once was once.
    await c.until('it is asked again', () => c.now()[0] && c.now()[0]!.n !== first!.n);
    expect([made(c, 'seeded.txt'), await c.answer({ a: 'always', offer: { words: 'npm run *', kept: 'local' } })]).toEqual([1, OK]);
    // And from now on it isn't: the next thing asked is something else.
    await c.until('something else', () => c.now().map(command)[0]?.startsWith('sh'));
    expect([made(c, 'seeded.txt'), JSON.parse(readFileSync(join(c.project, '.claude', 'settings.local.json'), 'utf8'))]).toEqual([3, { permissions: { allow: ['Bash(npm run *)'] } }]);
    expect(await c.answer({ a: 'no', words: 'Use npx for that.' })).toEqual(OK);
    await c.rests();
    expect([made(c, 'one.txt'), (await came(c, 'Bash', 4))[3]]).toEqual([0, expect.stringMatching(/the user said:\nUse npx for that\.$/)]);
    await ends(c, 'done');
    // Its transcript has them as a hook's answers; the one in the middle nobody was asked about.
    expect(await decided(c)).toEqual(['you once', 'you always', '-', 'you no: Use npx for that.']);
    // With nothing said Claude stops, as with the terminal's own No.
    await goes(c, 'Again');
    await c.asks();
    expect(await c.answer({ a: 'no', words: '' })).toEqual(OK);
    await c.rests();
    await ends(c, 'stopped');
    expect([made(c, 'two.txt'), await decided(c)]).toEqual([0, ['you no']]);
    expect(c.gone.map((g) => g.in)).toEqual(['chat', 'chat', 'chat', 'chat']);
    await goes(c, 'Then');
    await c.until('its answer', () => c.screen().includes('Hello.'));
  });

  it('questions: one, several at a time, words of one’s own, and for Claude to decide', async () => {
    const three = [Q('Which color?', ['Blue', 'Red']), Q('Which sizes?', ['Small', 'Large', 'Huge'], true), Q('Which name?', ['Ann', 'Bob'])];
    const c = await open({ renderer, script: { Go: [[use('AskUserQuestion', { questions: three.slice(0, 1) })], [use('AskUserQuestion', { questions: three })], [use('AskUserQuestion', { questions: three.slice(0, 2) })], [say('I see.')]] } });
    await goes(c, 'Go');
    expect(await c.asks()).toMatchObject([{ k: 'question', who: null, by: 'line', questions: [{ question: 'Which color?', several: false, options: [{ label: 'Blue' }, { label: 'Red' }] }] }]);
    await drawn(c, /Which color/);
    const [one] = c.now();
    expect(await c.answer({ a: 'answers', answers: [['Blue']] })).toEqual(OK);
    await c.until('the next', () => c.now()[0] && c.now()[0]!.n !== one!.n);
    const [two] = c.now();
    expect(two).toMatchObject({ questions: [{}, { question: 'Which sizes?', several: true }, {}] });
    expect(await c.answer({ a: 'answers', answers: [['A dark green, "like" this\nand that'], ['Small', 'Huge', 'one more'], []] })).toEqual(OK);
    await c.until('the last', () => c.now()[0] && c.now()[0]!.n !== two!.n);
    expect(await c.answer({ a: 'decide' })).toEqual(OK);
    await c.rests();
    expect(await came(c, 'AskUserQuestion', 3)).toEqual([
      expect.stringContaining('"Which color?"="Blue"'), expect.stringMatching(/"Which color\?"="A dark green, "like" this\nand that".*"Which sizes\?"="Small, Huge, one more"/s),
      expect.stringMatching(/"Which color\?"="Decide yourself".*"Which sizes\?"="Decide yourself"/s)
    ]);
    expect((await c.view()).turns.at(-1)!.items.filter((i) => i.k === 'question')).toMatchObject([{ answers: [['Blue']] }, { answers: [['A dark green, "like" this\nand that'], ['Small', 'Huge', 'one more'], []] }, {}]);
  });

  it('a plan: sent back, then approved in each way, all of it there however long', async () => {
    const long = `# Tiers\n\n${Array.from({ length: 1500 }, (_, i) => `${i + 1}. Step ${i} of a long plan, with "quotes" and è`).join('\n')}\n`, fast = (steps: Block[][]) => steps.map((blocks) => ({ blocks, pace: 0 }));
    const c = await open({
      renderer, args: ['--permission-mode', 'plan'],
      script: { Go: [...plans(PLAN), [use('ExitPlanMode', {})], [use('Write', { file_path: 'made.txt', content: 'x' })], [say('Done.')]], Ask: plans(PLAN, [mark('two')], [say('Done.')]), Long: [...fast(plans(long)), [say('Done.')]] }
    });
    await goes(c, 'Go');
    const [first] = await c.asks();
    await drawn(c, /manually approve edits/);
    // Its dialog may be long in coming: the card has what it offers from then on.
    const offers = /auto mode/i.test(c.screen()), its = (then: string) => c.until(`it is told what may come of it: ${then}`, () => { const [a] = c.now(); return a?.k === 'plan' && a.auto === offers && a; });
    expect(await its('first')).toMatchObject({ n: first!.n, who: null, by: 'line', md: PLAN });
    expect(await c.answer({ a: 'change', words: 'Two tiers are enough.' })).toEqual(OK);
    await c.until('it is asked again', () => c.now()[0] && c.now()[0]!.n !== first!.n);
    expect([c.live().mode, await c.until('what it was told', () => results(c, 'ExitPlanMode')[0])]).toEqual(['plan', expect.stringMatching(/the user said:\nTwo tiers are enough\.$/)]);
    expect(await c.answer({ a: 'plan', then: 'acceptEdits' })).toEqual(OK);
    await c.rests();
    // It writes without asking then; and asks before each thing when that was chosen.
    expect([c.live().mode, (await came(c, 'ExitPlanMode', 2))[1]]).toEqual(['acceptEdits', expect.stringMatching(/approved/i)]);
    expect((await c.view()).turns.at(-1)!.items.filter((i) => i.k === 'plan')).toMatchObject([{ status: 'error', words: 'Two tiers are enough.' }, { status: 'ok', words: null }]);
    for (const then of ['default', ...(offers ? ['auto'] as const : [])] as const) {
      expect(await c.does.mode('a1', 'plan')).toEqual(OK);
      await goes(c, then === 'default' ? 'Ask' : 'Long');
      const [ask] = await c.asks();
      expect(ask).toMatchObject({ k: 'plan', md: then === 'default' ? PLAN : long });
      if (then === 'auto') await its(then);
      expect(await c.answer({ a: 'plan', then })).toEqual(OK);
      await c.until(`the mode is ${then}`, () => c.live().mode === then);
      if (then === 'default') { await c.until('a command', () => c.now().map(command)[0]?.startsWith('sh')); await c.answer({ a: 'once' }); }
      await c.rests();
    }
    expect([made(c, 'two.txt'), (await came(c, 'ExitPlanMode', offers ? 4 : 3)).slice(1).every((r) => /approved/i.test(r!))]).toEqual([1, true]);
  });

  it('several together: each answer is to its own', async () => {
    const at = (c: Chat, name: string) => join(c.home, 'out', name), own = { 'out/a.txt': 'in a\n', 'out/b.txt': 'in b\n', 'out/c.txt': 'in c\n' };
    const script: Script = { Go: [[use('Read', { file_path: '~/out/a.txt' }), use('Read', { file_path: '~/out/b.txt' }), use('Read', { file_path: '~/out/c.txt' })], [say('Read.')]] };
    const c = await open({ renderer, own, script });
    await goes(c, 'Go');
    const all = await c.asks(3);
    expect(all.map((a) => a.k === 'permission' && a.what.t === 'read' && a.what.path)).toEqual(['a.txt', 'b.txt', 'c.txt'].map((n) => at(c, n)));
    // The last, then the one in front, from the terminal; and the one left.
    expect(await c.answer({ a: 'no', words: 'Not that one.' }, 2)).toEqual(OK);
    await drawn(c, /a\.txt/);
    c.key('1');
    expect((await c.asks(1))[0]!.n).toBe(all[1]!.n);
    expect(await c.answer({ a: 'once' })).toEqual(OK);
    await c.rests();
    expect(await came(c, 'Read', 3)).toEqual([expect.stringContaining('in a'), expect.stringContaining('in b'), expect.stringMatching(/Not that one\.$/)]);
    expect(c.gone.map((g) => g.in)).toEqual(['chat', 'terminal', 'chat']);
  });

  it('answered in the terminal first, it is gone here; and Esc there is nobody’s yes', async () => {
    const c = await open({ renderer, script: { Go: [[mark('one')], [mark('two')], [say('Never said.')]] } });
    await goes(c, 'Go');
    const [one] = await c.asks();
    await drawn(c, /one\.txt/);
    c.key('1');
    await c.until('the next', () => c.now()[0] && c.now()[0]!.n !== one!.n);
    expect([c.gone, await c.does.answer('a1', one!.n, { a: 'no', words: '' })]).toEqual([[{ n: one!.n, in: 'terminal' }], { ok: false, why: 'gone', in: 'terminal' }]);
    const [two] = c.now();
    await drawn(c, /two\.txt/);
    expect((await decided(c))[0]).toBe('you once');
    c.key('\x1b');
    await c.asks(0);
    await c.rests();
    expect([c.gone.at(-1), made(c, 'one.txt'), made(c, 'two.txt')]).toEqual([{ n: two!.n, in: 'terminal' }, 1, 0]);
  });

  it('stopped from here it is nobody’s answer; a draft in the terminal’s box keeps nothing from being answered', async () => {
    const c = await open({ renderer, script: { Go: [[mark('one')], [say('Never said.')]], Then: [{ wait: 1200, blocks: [mark('two')] }, [say('Done.')]] } });
    await goes(c, 'Go');
    await c.asks();
    await drawn(c, /one\.txt/);
    expect(await c.does.stop('a1', 'stop')).toEqual(OK);
    await c.rests();
    expect([c.gone.map((g) => g.in), made(c, 'one.txt')]).toEqual([['over'], 0]);
    await goes(c, 'Then');
    c.key('My own draft');
    await c.asks();
    await c.sleep(1000);
    expect(await c.answer({ a: 'once' })).toEqual(OK);
    await c.rests();
    expect([made(c, 'two.txt'), (await c.does.draft('a1', false))?.text]).toEqual([1, 'My own draft']);
  });

  it('under a panel that is open it is answered here all the same, and the panel stays', async () => {
    const c = await open({ renderer, script: { Go: [{ wait: 2500, blocks: [mark('one')] }, [say('Done.')]] } });
    await goes(c, 'Go');
    expect(await c.say({ text: '/model', as: 'command', images: [] })).toMatchObject(OK);
    await c.until('the panel', () => c.screen().includes('Select model'));
    await c.asks();
    await c.sleep(600);
    expect([c.screen().includes('Select model'), await c.answer({ a: 'once' })]).toEqual([true, OK]);
    await c.until('its mark', () => made(c, 'one.txt') === 1);
    expect(c.screen()).toContain('Select model');
    c.key('\x1b');
    await c.rests();
    expect(c.gone.map((g) => g.in)).toEqual(['chat']);
  });

  it('Atelier quits, and the terminal asks as it did', async () => {
    const c = await open({ renderer, script: { Go: [[mark('one')], [say('Done.')]] } });
    await goes(c, 'Go');
    await c.asks();
    await drawn(c, /one\.txt/);
    c.quit();
    await c.sleep(1500);
    expect([made(c, 'one.txt'), /one\.txt/.test(c.screen())]).toEqual([0, true]);
    c.key('1');
    await c.until('its mark', () => made(c, 'one.txt') === 1);
  });

  it('its session is ended, and what it asked is gone', async () => {
    const c = await open({ renderer, script: { Go: [[mark('one')]] } });
    await goes(c, 'Go');
    const [ask] = await c.asks();
    await c.kill();
    await c.sleep(500);
    // It may have had the time to decline it by itself.
    expect([c.now(), c.gone, await c.does.answer('a1', ask!.n, { a: 'once' })]).toMatchObject([[], [{ n: ask!.n }], { ok: false, why: 'gone' }]);
  });
});

describe.skipIf(KIND !== 'hook')(`what Claude Code ${VERSION} asks, where only its hooks tell that it waits`, () => {
  it('is answered here all the same', async () => {
    const c = await open({ script: { Go: [[mark('one')], [use('AskUserQuestion', { questions: [Q('Which color?', ['Blue', 'Red'])] })], [mark('two')], [say('Done.')]] } });
    await goes(c, 'Go');
    const answers: Answer[] = [{ a: 'once' }, { a: 'answers', answers: [['Red']] }];
    for (const a of answers) {
      const [ask] = await c.until('it is asked', () => c.now().length > 0 && c.now());
      expect(await c.answer(a)).toEqual(OK);
      await c.until('it is over', () => c.now()[0]?.n !== ask!.n);
    }
    const [last] = await c.asks();
    await drawn(c, /two\.txt/);
    c.key('1');
    await c.until('it is gone', () => c.gone.some((g) => g.n === last!.n && g.in === 'terminal'));
    await c.until('its mark', () => made(c, 'two.txt') === 1);
    expect([made(c, 'one.txt'), results(c, 'AskUserQuestion')]).toEqual([1, [expect.stringContaining('"Which color?"="Red"')]]);
  });
});
