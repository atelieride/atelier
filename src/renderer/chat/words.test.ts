import { describe, expect, test } from 'vitest';
import type { ChatItem, ChatNote, Decision } from '@shared/chat/types';
import { agent, edit, mcp, other, read, run, search, skill, think, web, type Tool } from '../../../tests/support/chat-steps';
import { chosenOn, decisionWords, dividerWords, endWords, errorLine, metaOf, noteWords, spanOf, testWords, todoWords, type LineNote } from './words';

test('what was chosen on a question; or that it was left to Claude, unless that is one of the choices', () => {
  const q = (...labels: string[]) => ({ question: 'Which?', header: null, several: false, options: labels.map((label) => ({ label, description: null, preview: null })) });
  expect([['A'], ['A', 'my own words'], [], ['Decide yourself']].map((its) => chosenOn(q('A', 'B'), its))).toEqual([['A'], ['A', 'my own words'], [], null]);
  expect(chosenOn(q('A', 'Decide yourself'), ['Decide yourself'])).toEqual(['Decide yourself']);
});

describe('at the end of a step’s line', () => {
  test('several steps’ time goes from where the first began to where the last ended', () => {
    // Thinking is written down when it is over, a step when it begins.
    expect(spanOf([think(6000, 6000), read('/p/a.ts', {}, { at: 6000, ms: 4000 }), read('/p/b.ts', {}, { at: 6100, ms: 5000 })])).toBe(11_100);
    expect(spanOf([read('/p/a.ts', {}, { at: 6000, ms: null, status: 'running' })])).toBeNull();
    expect(spanOf([read('/p/a.ts', {}, { at: 0, ms: 5000 }), read('/p/a.ts', {}, { at: 5000, ms: null, status: 'running' })])).toBeNull();
    expect(spanOf([read('/p/a.ts', {}, { at: null })])).toBeNull();
  });

  test('how it went, then its time when it took one', () => {
    expect([metaOf(run({ exit: 1 }, { status: 'error', ms: 3100 })), metaOf(run({}, { ms: 3100 })), metaOf(run({}, { ms: 300 })), metaOf(run({ exit: null }, { status: 'error', ms: 120_000 })), metaOf(run({}, { status: 'stopped', ms: 4000 })), metaOf(run({}, { status: 'lost', ms: null })), metaOf(run({}, { status: 'running', ms: null }))])
      .toEqual(['exit 1, 3.1 s', '3.1 s', null, 'failed, 2 min', 'stopped, 4 s', 'unfinished', null]);
  });

  test('a service, or a tool never seen, says that it failed; the others say so with their verb', () => {
    const failed = { status: 'error' as const };
    expect([metaOf(mcp('Search', '', failed)), metaOf(other('NewTool', '', failed)), metaOf(other('ToolSearch', '', failed)), metaOf(read('/p/a', {}, failed)), metaOf(edit({}, failed))]).toEqual(['failed', 'failed', null, null, null]);
  });

  test('a sub-agent: its steps, and its time', () => {
    expect([metaOf(agent(null)), metaOf(agent(null, { steps: 1, ms: null, status: 'running' })), metaOf(agent(null, { steps: null, ms: null, status: 'running' }))]).toEqual(['14 steps, 38 s', '1 step', null]);
    expect([metaOf(agent(null, { status: 'error' })), metaOf(agent(null, { status: 'stopped', steps: null }))]).toEqual(['failed, 14 steps, 38 s', 'stopped, 38 s']);
  });

  test('how much a search found', () => {
    const link = { title: 'x', url: 'https://example.com' };
    expect([metaOf(web({ query: 'x', links: [link, link] })), metaOf(web({ query: 'x' }, { status: 'running' })), metaOf(web({ url: 'https://example.com' }))]).toEqual(['2 results', null, null]);
    expect([metaOf(search({ found: 6 })), metaOf(search({ found: 1, unit: 'line' })), metaOf(search({ found: 0 })), metaOf(search({ found: null })), metaOf(search({ found: 1200, unit: 'match' }))]).toEqual(['6 files', '1 line', 'nothing found', null, '1,200 matches']);
  });
});

describe('what the person answered, and what stopped a step', () => {
  const by = (d: Partial<Decision>, i: Tool = run()) => { const w = decisionWords({ ...i, decision: { by: 'you', yes: 'once', words: null, ...d } })!; return `${w.lead} ${w.code ? `\`${w.name}\`` : w.name}${w.tail ? ` ${w.tail}` : ''}${w.words ? `: ${w.words}` : ''}`; };

  test('allowed: what, and for how long', () => {
    expect([by({}), by({ yes: 'session' }), by({ yes: 'always' }), by({ words: 'only this time' })])
      .toEqual(['You allowed `npm run seed -- --orders 200` once', 'You allowed `npm run seed -- --orders 200` for this session', 'You allowed `npm run seed -- --orders 200` from now on', 'You allowed `npm run seed -- --orders 200` once: only this time']);
    expect([by({}, edit()), by({}, read('/etc/hosts')), by({}, web({ url: 'https://example.com/a' })), by({}, mcp('Create ticket')), by({}, other('NewTool')), by({}, skill('a:b'))])
      .toEqual(['You allowed the change to total.ts once', 'You allowed reading hosts once', 'You allowed example.com/a once', 'You allowed Tickets: create ticket once', 'You allowed NewTool once', 'You allowed the skill b once']);
  });

  test('an agent goes by its kind and what for, a tool never seen by what Claude says of it', () => {
    const yes: Decision = { by: 'you', yes: 'once', words: null };
    expect(decisionWords(agent('Explore', { decision: yes }))!.name).toBe('Explore: Find who uses the total');
    expect(by({}, other('NewTool', '', { title: 'Tidy the notes' }))).toBe('You allowed Tidy the notes once');
  });

  test('denied: by the person, by Auto, by a rule, by a hook', () => {
    expect([by({ yes: null }), by({ yes: null, words: 'keep it' }), by({ by: 'auto', yes: null, words: 'It writes outside the project' }), by({ by: 'rule', yes: null }), by({ by: 'hook', yes: null, words: 'No seeds on Friday' })])
      .toEqual(['You denied `npm run seed -- --orders 200`', 'You denied `npm run seed -- --orders 200`: keep it', 'Auto mode blocked `npm run seed -- --orders 200`: It writes outside the project', 'A rule blocks `npm run seed -- --orders 200`', 'A hook blocked `npm run seed -- --orders 200`: No seeds on Friday']);
    // That nobody was in its way is no news.
    expect([decisionWords(run()), decisionWords(run({}, { decision: { by: 'auto', yes: 'once', words: null } }))]).toEqual([null, null]);
  });
});

describe('the line of an error worth reading first', () => {
  const out = (text: string) => ({ text, lines: text.split('\n').length, cut: false });
  test('the first that looks like one, colors left out; else the last printed', () => {
    expect([
      errorLine(run({ exit: 1, out: out('> build\n\u001b[31msrc/a.ts(3,1): error TS2304: Cannot find name\u001b[0m\nsrc/b.ts(9,2): error TS1005') }, { status: 'error', why: 'Exit code 1' })),
      errorLine(run({ exit: 2, out: out('one\ntwo\n\n') }, { status: 'error', why: 'Exit code 2' })),
      errorLine(run({ exit: 1, out: null }, { status: 'error', why: 'Exit code 1' })),
      errorLine(run({ exit: null, out: null }, { status: 'error', why: 'Command timed out after 2m' })),
      errorLine(read('/p/none', {}, { status: 'error', why: 'File does not exist.' })),
      errorLine(run({ exit: 1, out: out('0 errors\nassertion failed: total') }, { status: 'error', why: 'Exit code 1' })),
      errorLine(run({ out: out('error: none of yours') }))
    ]).toEqual(['src/a.ts(3,1): error TS2304: Cannot find name', 'two', null, 'Command timed out after 2m', 'File does not exist.', 'assertion failed: total', null]);
  });
});

const said = (n: LineNote) => { const w = noteWords(n); return `${w.tone === 'plain' ? '' : `${w.tone}: `}${[w.lead, w.name && (w.code ? `\`${w.name}\`` : `*${w.name}*`), w.tail].filter(Boolean).join(' ')}${w.meta ? ` (${w.meta})` : ''}${w.body === null ? '' : ` > ${typeof w.body === 'string' ? w.body : w.body.text}`}`; };
const out = (text: string) => ({ text, lines: text.split('\n').length, cut: false });

describe('what is neither Claude\'s nor a prompt', () => {
  test('commands and what they answered: a few words beside, the rest under', () => {
    expect(said({ t: 'command', name: '/rename', args: 'Cart totals', out: out('Session renamed to: Cart totals'), failed: false })).toBe('You ran `/rename Cart totals` Session renamed to: Cart totals');
    expect(said({ t: 'command', name: '/context', args: '', out: out('Usage\n12%'), failed: false })).toBe('You ran `/context` > Usage\n12%');
    expect(said({ t: 'command', name: '/effort', args: 'high', out: out('x'.repeat(120)), failed: false })).toBe(`You ran \`/effort high\` > ${'x'.repeat(120)}`);
    expect(said({ t: 'command', name: '/export', args: '', out: null, failed: false })).toBe('You ran `/export`');
    expect(said({ t: 'command', name: '/export', args: '', out: out('No room'), failed: true })).toBe('bad: You ran `/export` No room');
    // A color is no word: it is drawn under, as the terminal has it.
    expect(said({ t: 'command', name: '/cost', args: '', out: out('\x1b[1m3\x1b[22m'), failed: false })).toBe('You ran `/cost` > \x1b[1m3\x1b[22m');
    expect(said({ t: 'shell', command: 'ls -a\npwd', out: out('.\n..') })).toBe('You ran `ls -a` > .\n..');
    expect(noteWords({ t: 'shell', command: 'ls -a\npwd', out: null }).tip).toBe('ls -a\npwd');
  });

  test('work in the background: over, on its way', () => {
    const work = (o: Partial<Extract<ChatNote, { t: 'background' }>>) => said({ t: 'background', call: null, what: 'Build it', agent: false, how: 'ok', exit: null, text: null, ...o });
    expect([work({}), work({ how: 'failed', exit: 3 }), work({ how: 'failed' }), work({ how: 'stopped' }), work({ how: 'going', agent: true }), work({ how: 'going', text: 'step 1 of 2' }), work({ what: null })])
      .toEqual(['good: *Build it* is done', 'bad: *Build it* failed (exit 3)', 'bad: *Build it* failed', '*Build it* was stopped', '*Build it* waits for work of its own', '*Build it* “step 1 of 2”', 'good: *A background task* is done']);
    // An agent's report opens; the last line a command printed stands beside.
    expect(work({ agent: true, text: 'Three tests.' })).toBe('good: *Build it* is done > Three tests.');
    expect(work({ text: 'step 2 of 2' })).toBe('good: *Build it* is done: “step 2 of 2”');
  });

  test('words from others', () => {
    expect(said({ t: 'message', from: 'docs', text: 'The prices are ready.' })).toBe('From *docs* “The prices are ready.”');
    expect(said({ t: 'message', from: null, text: 'One.\nTwo.' })).toBe('From *another session* “One.” > One.\nTwo.');
    expect(said({ t: 'scheduled', text: 'Say two.' })).toBe('A scheduled prompt “Say two.”');
    expect(said({ t: 'scheduled', text: `${'long '.repeat(40)}` })).toMatch(/^A scheduled prompt “long .*…” > long/);
  });

  test('hooks, with their reason; the prompt one refused is there to be taken back', () => {
    const hook = (did: 'said' | 'refused' | 'stopped' | 'failed', prompt: string | null = null) => said({ t: 'hook', hook: 'Stop', did, text: 'Because', prompt });
    expect([hook('said'), hook('refused'), hook('refused', 'a prompt'), hook('stopped'), hook('failed')])
      .toEqual(['A hook says: Because', 'warns: A hook told Claude: Because', 'bad: A hook stopped your message: Because > a prompt', 'bad: A hook stopped Claude: Because', 'warns: A hook failed: Because']);
    expect(noteWords({ t: 'hook', hook: 'PostToolUse:Bash', did: 'said', text: 'x', prompt: null }).tip).toBe('PostToolUse:Bash');
  });

  test('what Claude Code says', () => {
    expect([said({ t: 'info', text: 'Unknown command: /x', warns: true }), said({ t: 'info', text: 'While you were away', warns: false }), said({ t: 'error', text: 'API Error: 529', why: 'busy' })]).toEqual(['warns: Unknown command: /x', 'While you were away', 'bad: API Error: 529']);
  });

  test('where the conversation begins again, or was made shorter', () => {
    const compact = (o: Partial<Extract<ChatNote, { t: 'compact' }>>) => dividerWords({ t: 'compact', auto: false, before: 373_039, after: 84_552, ms: 1, words: null, ...o });
    expect([dividerWords({ t: 'clear' }), compact({}), compact({ auto: true, after: 900 }), compact({ after: null }), compact({ words: 'keep the plan' })])
      .toEqual(['New conversation', 'Conversation compacted, from 373K tokens to 85K', 'Conversation compacted by itself, from 373K tokens to 900', 'Conversation compacted', 'Conversation compacted, from 373K tokens to 85K: “keep the plan”']);
  });
});

describe('what a turn came to', () => {
  test('tests', () => {
    expect([testWords({ ok: true, passed: 24 }), testWords({ ok: true, passed: 1 }), testWords({ ok: true }), testWords({ ok: false, passed: 24, failed: 2 }), testWords({ ok: false, failed: 1 }), testWords({ ok: false }), testWords({ ok: null })])
      .toEqual([['good', '24 passed'], ['good', '1 passed'], ['good', 'tests passed'], ['bad', '2 failed, 24 passed'], ['bad', '1 failed'], ['bad', 'tests failed'], ['quiet', 'tests ran']]);
    // Some failed, and it went well all the same: what counts is how it ended.
    expect(testWords({ ok: true, passed: 3, failed: 0 })).toEqual(['good', '3 passed']);
  });

  test('how it ended, when that isn\'t plain already', () => {
    const turn = (how: 'done' | 'stopped' | 'error' | 'next' | 'lost', items: ChatItem[] = []) => endWords({ end: { at: 0, ms: 0, how }, items });
    expect([turn('done'), turn('stopped'), turn('lost'), turn('error'), turn('next'), endWords({ end: null, items: [] })]).toEqual([null, 'You stopped Claude', 'Claude Code closed before this was over', null, null, null]);
    // Its last line says so.
    const no = { by: 'you' as const, yes: null, words: null };
    expect(turn('stopped', [run({}, { status: 'error', decision: no })])).toBeNull();
    expect(turn('stopped', [{ k: 'question', id: 'q', at: 0, questions: [], status: 'error', answers: null, words: null }])).toBeNull();
    expect(turn('stopped', [{ k: 'plan', id: 'p', at: 0, md: '', status: 'error', words: null }])).toBeNull();
    expect(turn('stopped', [run({}, { status: 'error', decision: no }), { k: 'text', id: 't', at: 0, md: 'Then' }])).toBe('You stopped Claude');
    // Let go by the person, or refused by another: neither says that they stopped it.
    expect(turn('stopped', [run({}, { status: 'stopped', decision: { ...no, yes: 'once' } })])).toBe('You stopped Claude');
    expect(turn('stopped', [run({}, { status: 'error', decision: { ...no, by: 'auto' } })])).toBe('You stopped Claude');
  });

  test('a list of things to do', () => {
    const todo = (status: 'pending' | 'in_progress' | 'completed', text = 'x') => ({ text, status });
    expect([todoWords([todo('completed'), todo('in_progress', 'Rename the view'), todo('pending')]), todoWords([todo('completed'), todo('completed')]), todoWords([todo('pending')])])
      .toEqual([['1 of 3 steps done', 'Rename the view'], ['2 of 2 steps done', null], ['0 of 1 step done', null]]);
  });
});
