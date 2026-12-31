import { describe, expect, test } from 'vitest';
import type { Ask, Offer } from '@shared/chat/asks';
import type { ToolWhat } from '@shared/chat/types';
import { asker, byFigure, denialOf, held, intoModes, notIn, offerWords, somethingFor, stillOn, titleOf, waitsFor, whereAnswered } from './words';

type Permission = Extract<Ask, { k: 'permission' }>;
const permission = (what: ToolWhat, o: Partial<Permission> = {}): Permission => ({ n: 1, at: 1, who: null, by: 'line', k: 'permission', tool: 'Bash', what, why: null, offers: [], ...o });
const run = (command: string, background = false): ToolWhat => ({ t: 'run', command, out: null, exit: null, tests: null, background });
const edit = (path: string, o: Partial<Extract<ToolWhat, { t: 'edit' }>> = {}): ToolWhat => ({ t: 'edit', path, made: false, added: null, removed: null, hunks: [{ oldStart: 0, newStart: 0, lines: ['-a', '+b', '+c', ' d'] }], cut: false, plan: false, ...o });
const its = (what: ToolWhat, tool = 'Bash') => held(permission(what, { tool }));
const ZWSP = '\u200b', RLO = '\u202e';

describe('what a card is called', () => {
  test('each kind of step, in a line, with the name of what it is about', () => {
    const named: [ToolWhat, string, string?][] = [
      [run('npm test'), 'Run a command?'],
      [run('npm run dev', true), 'Start a command in the background?'],
      [edit('/shop/src/totals.ts'), 'Edit totals.ts?', 'Edit'],
      [edit('/shop/src/totals.ts'), 'Write totals.ts?', 'Write'],
      [edit('C:\\shop\\src\\totals.ts'), 'Edit totals.ts?', 'Edit'],
      [{ t: 'read', path: '/shop/.env', from: null, to: null, media: null }, 'Read .env?'],
      [{ t: 'read', path: '/shop/cart.png', from: null, to: null, media: 'image' }, 'Look at cart.png?'],
      [{ t: 'search', words: 'TODO', where: '/shop', found: null, unit: 'match' }, 'Search the files?'],
      [{ t: 'search', words: '', where: '/shop', found: null, unit: 'file' }, 'List a folder?'],
      [{ t: 'web', url: 'https://example.com/a', query: null, links: [], out: null }, 'Read a web page?'],
      [{ t: 'web', url: null, query: 'vat rates', links: [], out: null }, 'Search the web?'],
      [{ t: 'mcp', service: 'GitHub', tool: 'Create issue', input: '', out: null }, 'Use GitHub: create issue?'],
      [{ t: 'code', code: 'x', out: null }, 'Run code?'],
      [{ t: 'skill', name: 'shop:tidy', args: '' }, 'Use the skill tidy?'],
      [{ t: 'message', to: 'tests', about: null, text: 'Hi', report: null }, 'Write to tests?'],
      [{ t: 'stop', what: 'npm run dev' }, 'Stop a background task?'],
      [{ t: 'other', input: '', out: null }, 'Use KillShell?', 'KillShell']
    ];
    expect(named.map(([what, , tool]) => titleOf(permission(what, { tool: tool ?? 'Bash' })))).toEqual(named.map(([, words]) => words));
  });

  test('a name that hides something says so', () => {
    expect(titleOf(permission(edit(`/shop/pay${ZWSP}load.ts`), { tool: 'Edit' }))).toBe('Edit pay⟨U+200B⟩load.ts?');
    expect(titleOf(permission({ t: 'mcp', service: `Git${RLO}Hub`, tool: 'Read', input: '', out: null }))).toBe('Use Git⟨U+202E⟩Hub: read?');
    expect(titleOf(permission({ t: 'other', input: '', out: null }, { tool: `Kill${ZWSP}` }))).toBe('Use Kill⟨U+200B⟩?');
  });

  test('who asks, when it isn’t Claude itself', () => {
    expect([null, 'tests', 'Explore', 'general-purpose', 'shop:reviewer', 'review agent', 'Test Agent', '', '  ', `te${ZWSP}sts`].map(asker)).toEqual([
      null, 'The tests agent asks', 'The Explore agent asks', 'The general-purpose agent asks', 'The reviewer agent asks', 'The review agent asks', 'The Test Agent asks', 'An agent asks', 'An agent asks', 'The te⟨U+200B⟩sts agent asks'
    ]);
  });

  test('what the line above it says of it', () => {
    const q = { question: 'Which?', header: null, several: false, options: [] }, its = { n: 1, at: 1, who: null, by: 'line' as const };
    expect(waitsFor(permission(run('ls')))).toBe('Waiting for your answer');
    expect(waitsFor({ ...its, k: 'question', questions: [q] })).toBe('Claude has a question');
    expect(waitsFor({ ...its, k: 'question', questions: [q, q] })).toBe('Claude has 2 questions');
    expect(waitsFor({ ...its, k: 'plan', md: '# A', auto: false })).toBe('The plan is ready for you');
    expect(waitsFor({ ...its, by: null, k: 'something' })).toBe('Waiting for your answer');
  });

  test('of a request nobody can tell more of, whose it is', () => {
    expect([somethingFor(null), somethingFor('tests'), somethingFor('  ')]).toEqual(['An agent asks something', 'The tests agent asks something', 'An agent asks something']);
  });
});

describe('all of what is allowed', () => {
  test('a command, as it is; code in its language', () => {
    expect(its(run('npm test &&\nnpm run lint'))).toEqual({ over: null, is: { t: 'code', text: 'npm test &&\nnpm run lint', lang: 'shellscript' }, more: null, note: null, whole: true });
    expect(its({ t: 'code', code: 'await a()', out: null }).is).toEqual({ t: 'code', text: 'await a()', lang: 'javascript' });
  });

  test('a file: its whole path, and what changes in it', () => {
    const hunks = [{ oldStart: 0, newStart: 0, lines: ['-a', '+b', '+c', ' d'] }], path = '/shop/src/totals.ts';
    expect(its(edit(path), 'Edit')).toEqual({ over: path, is: { t: 'change', hunks, path, added: 2, removed: 1 }, more: null, note: null, whole: true });
    // What was in it goes: all of it is what is written.
    expect(its(edit(path), 'Write')).toEqual({ over: path, is: { t: 'change', hunks, path, added: 2, removed: 1 }, more: null, note: 'The whole file, as it will be', whole: true });
    expect(its(edit(path, { hunks: [] }), 'Write')).toEqual({ over: path, is: null, more: null, note: 'An empty file', whole: true });
    // It isn't all there, or nobody can tell what changes: what is shown isn't what would be allowed.
    expect(its(edit(path, { cut: true }), 'Edit').whole).toBe(false);
    expect(its(edit(path, { cut: true }), 'Write').whole).toBe(false);
    expect(its(edit(path, { hunks: [] }), 'Edit')).toEqual({ over: path, is: null, more: null, note: null, whole: false });
  });

  test('a path, an address, a pattern and where, what a tool is given', () => {
    expect(its({ t: 'read', path: '/shop/.env', from: null, to: null, media: null })).toEqual({ over: null, is: { t: 'code', text: '/shop/.env', lang: null }, more: null, note: null, whole: true });
    expect(its({ t: 'read', path: '/shop/a.log', from: 10, to: 20, media: null }).note).toBe('lines 10–20');
    expect(its({ t: 'read', path: '/shop/a.log', from: 10, to: null, media: null }).note).toBe('from line 10');
    expect(its({ t: 'read', path: '/shop/a.log', from: 10, to: 10, media: null }).note).toBe('line 10');
    expect(its({ t: 'search', words: 'TODO', where: '/etc', found: null, unit: 'match' })).toEqual({ over: '/etc', is: { t: 'code', text: 'TODO', lang: null }, more: null, note: null, whole: true });
    expect(its({ t: 'search', words: '', where: '/etc', found: null, unit: 'file' })).toEqual({ over: null, is: { t: 'code', text: '/etc', lang: null }, more: null, note: null, whole: true });
    expect(its({ t: 'web', url: 'https://example.com/a?b=c#d', query: null, links: [], out: null }).is).toEqual({ t: 'code', text: 'https://example.com/a?b=c#d', lang: null });
    expect(its({ t: 'web', url: null, query: 'vat rates', links: [], out: null }).is).toEqual({ t: 'words', text: 'vat rates' });
    expect(its({ t: 'mcp', service: 'GitHub', tool: 'Create issue', input: 'title: A\nbody: B', out: null }).is).toEqual({ t: 'words', text: 'title: A\nbody: B' });
    expect(its({ t: 'other', input: 'shell_id: 3', out: null }).is).toEqual({ t: 'words', text: 'shell_id: 3' });
    expect(its({ t: 'skill', name: 'shop:tidy', args: 'src --all' }).is).toEqual({ t: 'code', text: '/shop:tidy src --all', lang: null });
    expect(its({ t: 'skill', name: 'tidy', args: '' }).is).toEqual({ t: 'code', text: '/tidy', lang: null });
    expect(its({ t: 'message', to: 'tests', about: 'Run them again', text: 'All of them.', report: null }).is).toEqual({ t: 'words', text: 'Run them again\n\nAll of them.' });
    expect(its({ t: 'stop', what: 'npm run dev' }).is).toEqual({ t: 'code', text: 'npm run dev', lang: null });
  });

  test('a tool that is given nothing has nothing more to show', () => {
    expect(its({ t: 'other', input: '', out: null })).toEqual({ over: null, is: null, more: null, note: null, whole: true });
    expect(its({ t: 'mcp', service: 'GitHub', tool: 'List issues', input: ' \n', out: null })).toEqual({ over: null, is: null, more: null, note: null, whole: true });
  });

  test('what else it is given, which nothing of that shows', () => {
    const more = (what: ToolWhat, is?: string) => held(permission(what, is === undefined ? {} : { more: is }));
    expect(more(run('npm test'), 'dangerouslyDisableSandbox: true')).toEqual({ over: null, is: { t: 'code', text: 'npm test', lang: 'shellscript' }, more: { t: 'words', text: 'dangerouslyDisableSandbox: true' }, note: null, whole: true });
    expect([more(run('npm test'), ' ').more, more(run('npm test')).more]).toEqual([null, null]);
    // Of what is stopped it may be all that is said; and where what matters isn't there it doesn't stand for it.
    expect(more({ t: 'stop', what: null }, 'task_id: b3')).toEqual({ over: null, is: { t: 'words', text: 'task_id: b3' }, more: null, note: null, whole: true });
    expect(more(run(''), 'dangerouslyDisableSandbox: true')).toMatchObject({ is: null, whole: false });
  });

  test('what isn’t known can’t be allowed by what is shown', () => {
    const none: ToolWhat[] = [run(''), run(' \n'), { t: 'code', code: '', out: null }, { t: 'read', path: '', from: null, to: null, media: null }, { t: 'search', words: '', where: null, found: null, unit: 'file' },
      { t: 'web', url: null, query: null, links: [], out: null }, { t: 'web', url: null, query: ' ', links: [], out: null }, { t: 'skill', name: '', args: '' }, { t: 'message', to: 'tests', about: null, text: '', report: null }, { t: 'stop', what: null }];
    expect(none.map((w) => [its(w).is, its(w).whole])).toEqual(none.map(() => [null, false]));
  });
});

describe('what can be allowed from now on', () => {
  const of = (words: string, kept: Offer['kept'], edits?: true) => offerWords({ words, kept, ...(edits ? { edits } : {}) });
  test('what, for whom, and where it is kept', () => {
    expect(of('npm run seed', 'local')).toEqual({ label: 'Always allow npm run seed in this project', tip: 'Only for you: it is kept in the project’s .claude/settings.local.json' });
    expect(of('npm run seed', 'project')).toEqual({ label: 'Always allow npm run seed in this project, for everyone', tip: 'It is kept in the project’s .claude/settings.json, which others have too' });
    expect(of('npm run seed', 'user')).toEqual({ label: 'Always allow npm run seed in every project', tip: 'It is kept in your own Claude Code settings' });
    expect(of('npm run seed', null)).toEqual({ label: 'Allow npm run seed for this session', tip: 'Until this session ends' });
    // With it the session goes to another mode: that is said by its name.
    const tip = 'File edits and common file commands go ahead without asking, until this session ends';
    expect([of('', null, true), of('access to /tmp/x', null, true)]).toEqual([{ label: 'Allow and switch to Accept edits', tip }, { label: 'Allow access to /tmp/x and switch to Accept edits', tip }]);
  });
  test('it hides nothing', () => { expect([of(`npm run${RLO} seed`, null).label, of(`access to ${RLO}x`, null, true).label]).toEqual(['Allow npm run⟨U+202E⟩ seed for this session', 'Allow access to ⟨U+202E⟩x and switch to Accept edits']); });
});

test('what comes of a denial: Claude stops at one without words, an agent goes on whatever it is', () => {
  expect(denialOf(null)).toEqual({ tip: 'With words Claude goes on by them, without it stops', none: 'Claude stops here', label: 'What Claude should do instead', hint: 'Tell Claude what to do instead, or it stops here' });
  expect(denialOf('tests')).toEqual({ tip: 'The agent goes on without this, and by your words if there are any', none: 'The agent goes on without this', label: 'What the agent should do instead', hint: 'Tell the agent what to do instead' });
});

test('a plan may go on in what Claude Code offers for it, and nothing else: in its order, where that is all there is', () => {
  const into = (o: object) => intoModes({ n: 1, at: 1, who: null, by: 'line', k: 'plan', md: '# Tiers', auto: false, ...o });
  expect([into({}), into({ auto: true })]).toEqual([['acceptEdits', 'default'], ['acceptEdits', 'default', 'auto']]);
  expect([into({ then: ['default'], auto: true }), into({ then: ['acceptEdits'] }), into({ then: [], auto: true })]).toEqual([['auto', 'default'], ['acceptEdits'], ['auto']]);
});

test('a figure is the terminal’s for the same choice, the third the one that says no: what it has none for has none here', () => {
  expect([['a'], ['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd']].map((ways) => byFigure(ways, 'no'))).toEqual([['a', 'no'], ['a', 'b', 'no'], ['a', 'b', 'no'], ['a', 'b', 'no']]);
  // With nothing to say yes to, the first would be a no.
  expect(byFigure([], 'no')).toEqual([]);
});

test('why Claude still goes on by itself at the reset', () => {
  expect((['draft', 'silent', 'menu', 'lost'] as const).map(stillOn)).toEqual([
    'Still on: the terminal holds a text that can’t be put aside', 'Still on: Claude Code didn’t answer', 'Still on: Claude Code has a menu open', 'Still on: try again'
  ]);
  // Not seen to wait: it may be off already, or be told in words nobody here knows.
  expect(stillOn('idle')).toBe('The terminal doesn’t show that Claude waits: have a look there');
});

test('where it was answered; and why an answer did nothing', () => {
  expect((['chat', 'terminal', 'phone', 'voice', 'over'] as const).map(whereAnswered)).toEqual([null, 'Answered in the terminal', 'Answered on the phone', 'Answered by voice', null]);
  expect(notIn({ ok: true })).toBe(null);
  expect(notIn({ ok: false, why: 'gone', in: 'phone' })).toBe('Answered on the phone first: yours did nothing');
  expect(notIn({ ok: false, why: 'gone', in: 'terminal' })).toBe('Answered in the terminal first: yours did nothing');
  expect(notIn({ ok: false, why: 'gone', in: 'over' })).toBe('It isn’t asked any more: your answer did nothing');
  expect(notIn({ ok: false, why: 'gone' })).toBe('It isn’t asked any more: your answer did nothing');
  expect(notIn({ ok: false, why: 'changed' })).toBe('Not answered: the terminal shows another request by now');
  expect(notIn({ ok: false, why: 'busy' })).toBe('Not answered: something else was being typed there');
  expect(notIn({ ok: false, why: 'menu' })).toBe('Not answered: Claude Code has a menu open');
  expect(notIn({ ok: false, why: 'silent' })).toBe('Not answered: Claude Code didn’t answer');
  expect(notIn(null)).toBe('Not answered: try again');
});
