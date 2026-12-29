import { describe, expect, test } from 'vitest';
import { begins, calls, hear, on, row, words, type Told } from '../../../tests/support/chat-live';
import { doing } from './doing';
import { NOT_LIVE, type LiveState } from './live';
import { plainly } from './step-words';

const says = (s: LiveState, now: number) => { const d = doing(s, now); return d && plainly(d.words); };
/** Claude at its first answer, from 1000 on. */
const at = (...told: Told[]) => hear(on, 1000, begins(), { t: 'step', n: 1 }, ...told);
const done = (i: number): Told => ({ t: 'done', id: `c${i}` });
const bash = (i: number, description: string): Told => calls(i, 'Bash', { command: 'npm test', description });
const reads = (i: number, name: string): Told => calls(i, 'Read', { file_path: `/p/src/${name}` });

describe('what Claude is at', () => {
  test('nothing to say when it isn’t at work, or nobody tells', () => {
    const over = hear(at(...words(0, 'Done.'), row(0)), 2000, { t: 'end' }), gone = hear(at(...words(0, 'The su')), 2000, { t: 'gone', why: 'away' });
    expect([NOT_LIVE, on, over, gone, hear(on, 1000, { t: 'step', n: 1 })].map((s) => doing(s, 3000))).toEqual([null, null, null, null, null]);
  });

  test('before its first word', () => {
    expect(says(hear(on, 1000, begins()), 1100)).toBe('Thinking');
    expect(says(at(), 1100)).toBe('Thinking');
  });

  test('what it is writing', () => {
    expect(says(at({ t: 'block', i: 0, kind: 'thinking' }), 9000)).toBe('Thinking');
    expect(says(at(...words(0, 'The sum')), 9000)).toBe('Writing the answer');
    // It goes on with the same until something else begins.
    expect(says(at({ t: 'block', i: 0, kind: 'thinking' }, row(0)), 9000)).toBe('Thinking');
    expect(says(at(...words(0, 'The sum.'), row(0)), 9000)).toBe('Writing the answer');
    expect(says(at(...words(0, 'I look.'), row(0), { t: 'block', i: 1, kind: 'thinking' }), 9000)).toBe('Thinking');
  });

  describe('a call being written, by as much as is known of it', () => {
    test.each<[string, Record<string, unknown>, string]>([
      ['Bash', {}, 'Writing a command'],
      ['Bash', { command: 'npm test', description: 'Run the cart tests' }, 'Writing a command'],
      ['Write', {}, 'Writing a file'],
      ['Write', { file_path: '/p/src/tiers.ts' }, 'Writing tiers.ts'],
      ['Write', { file_path: '/Users/me/.claude/plans/brave-otter.md' }, 'Writing its plan'],
      ['Edit', {}, 'Editing a file'],
      ['Edit', { file_path: '/p/src/total.ts' }, 'Editing total.ts'],
      ['NotebookEdit', {}, 'Editing a file'],
      ['Read', {}, 'Reading a file'],
      ['Read', { file_path: '/p/src/total.ts', offset: 10, limit: 20 }, 'Reading total.ts lines 10–29'],
      ['Grep', {}, 'Searching'],
      ['Grep', { pattern: 'addVat(', path: '/p/src' }, 'Searching for addVat( in src'],
      ['LS', {}, 'Listing a folder'],
      ['LS', { path: '/p/src' }, 'Listing src'],
      ['WebFetch', {}, 'Reading a web page'],
      ['WebFetch', { url: 'https://example.com/vat/' }, 'Reading example.com/vat'],
      ['WebSearch', {}, 'Searching the web'],
      ['WebSearch', { query: 'vat rates' }, 'Searching the web for “vat rates”'],
      ['Skill', {}, 'Reading a skill'],
      ['Skill', { skill: 'shop:refunds' }, 'Reading the skill refunds'],
      ['Agent', {}, 'Preparing an agent'],
      ['Agent', { description: 'Find who uses the total' }, 'Preparing an agent'],
      ['TodoWrite', {}, 'Updating its list'],
      ['TaskCreate', {}, 'Updating its list'],
      ['TaskUpdate', {}, 'Updating its list'],
      ['TaskList', {}, 'Looking at its list'],
      ['TaskGet', {}, 'Looking at its list'],
      ['AskUserQuestion', {}, 'Preparing questions'],
      ['ExitPlanMode', {}, 'Finishing the plan'],
      ['ExitPlanMode', { plan: '# Tiers' }, 'Finishing the plan'],
      ['SendMessage', {}, 'Writing a message'],
      ['SendMessage', { to: 'review' }, 'Writing to review'],
      ['TaskStop', {}, 'Stopping a background task'],
      ['ToolSearch', {}, 'Looking up its tools'],
      ['mcp__tickets__search', {}, 'Tickets: search'],
      ['mcp__tickets__search', { query: 'refunds' }, 'Tickets: search “refunds”'],
      ['StructuredOutput', {}, 'StructuredOutput']
    ])('%s %j', (tool, input, words) => {
      const call = calls(0, tool, input);
      // As main tells it: with no row where there is none to show yet.
      const told = call.t === 'call' && ((tool === 'AskUserQuestion') || (tool === 'ExitPlanMode' && !input.plan)) ? { ...call, item: null } : call;
      expect(says(at(told), 9000)).toBe(words);
    });
  });

  test('a name is told apart, for whoever shows it', () => {
    expect(doing(at(reads(0, 'total.ts')), 1100)!.words).toEqual({ lead: 'Reading', name: 'total.ts', code: false, tail: null, tip: '/p/src/total.ts' });
    expect(doing(at(calls(0, 'Bash', { command: 'npm test' }), row(0)), 1100)!.words).toEqual({ lead: 'Running', name: 'npm test', code: true, tail: null, tip: 'npm test' });
  });

  test('a step at work, in Claude’s own words', () => {
    expect(says(at(bash(0, 'Run the cart tests'), row(0)), 90_000)).toBe('Running the cart tests');
    expect(says(at(calls(0, 'Edit', { file_path: '/p/src/total.ts' }), row(0)), 90_000)).toBe('Editing total.ts');
  });

  test('several steps at once', () => {
    const two = (a: Told, b: Told, ...more: Told[]) => says(at(a, row(0), b, row(1), ...more), 90_000);
    expect(two(bash(0, 'Run the cart tests'), bash(1, 'Check the types'))).toBe('Running 2 commands');
    expect(two(reads(0, 'total.ts'), reads(1, 'Summary.tsx'), calls(2, 'Grep', { pattern: 'x' }), row(2))).toBe('Reading 2 files, searching');
    expect(two(calls(0, 'Edit', { file_path: '/p/a.ts' }), calls(1, 'Write', { file_path: '/p/b.ts' }))).toBe('Editing 2 files');
    expect(two(calls(0, 'Edit', { file_path: '/p/a.ts' }), calls(1, 'Edit', { file_path: '/p/a.ts' }))).toBe('Editing a.ts');
    // While the last of them is still written, that is what Claude is at.
    expect(two(reads(0, 'total.ts'), reads(1, 'Summary.tsx'), bash(2, 'Run the cart tests'))).toBe('Writing a command');
  });

  test('agents, first of all: they take the longest', () => {
    const agent = (i: number, description: string) => [calls(i, 'Agent', { description, subagent_type: 'Explore' }), row(i)];
    expect(says(at(...agent(0, 'Find who uses the total')), 90_000)).toBe('An agent is working: Find who uses the total');
    expect(says(at(...agent(0, 'Find who uses the total'), ...agent(1, 'Read the tax rules'), reads(2, 'total.ts'), row(2)), 90_000)).toBe('2 agents working');
    // One that ended while something else goes on isn't what the words are about.
    const s = hear(at(...agent(0, 'Find who uses the total'), bash(1, 'Run the cart tests'), row(1)), 5000, done(0));
    expect([doing(s, 5100)!.agents, says(s, 6000), doing(s, 6000)!.agents]).toEqual([true, 'Running the cart tests', false]);
  });

  test('steps that end one after the other: words that last long enough to be read', () => {
    // At 1100, 1110 and 1120 the three are over.
    const s = hear(at(reads(0, 'a.ts'), row(0), reads(1, 'b.ts'), row(1), reads(2, 'c.ts'), row(2)), 1100, done(0));
    expect([says(s, 1105), doing(s, 1105)!.until]).toEqual(['Reading 3 files', 2100]);
    expect([says(s, 2100), doing(s, 2100)!.until]).toEqual(['Reading 2 files', null]);
    const two = hear(s, 1500, done(1));
    expect([says(two, 1600), doing(two, 1600)!.until]).toEqual(['Reading 3 files', 2100]);
    expect([says(two, 2200), doing(two, 2200)!.until]).toEqual(['Reading 2 files', 2500]);
    // The words of a look stay until Claude goes on: there is nothing better to say.
    const all = hear(s, 1110, done(1), done(2));
    expect([says(all, 1130), says(all, 9000), doing(all, 9000)!.until]).toEqual(['Reading 3 files', 'Reading 3 files', null]);
    // Only of those that were still told when the last one ended.
    expect(says(hear(s, 5000, done(1), done(2)), 9000)).toBe('Reading 2 files');
  });

  test('a command that ended isn’t running any more', () => {
    const s = hear(at(bash(0, 'Run the cart tests'), row(0)), 5000, done(0));
    expect([says(s, 5100), doing(s, 5100)!.until]).toEqual(['Running the cart tests', 6000]);
    expect([says(s, 6000), doing(s, 6000)!.until]).toEqual(['Thinking', null]);
  });

  test('the next answer is asked for: what was last done, then that it takes long', () => {
    const looked = hear(at(reads(0, 'total.ts'), row(0)), 5000, done(0), { t: 'step', n: 2 });
    expect([says(looked, 5100), doing(looked, 5100)!.until]).toEqual(['Reading total.ts', 25_010]);
    expect([says(looked, 25_010), doing(looked, 25_010)!.until]).toEqual(['The API is slow to answer', null]);
    const ran = hear(at(bash(0, 'Run the cart tests'), row(0)), 5000, done(0), { t: 'step', n: 2 });
    expect([says(ran, 5100), doing(ran, 5100)!.until]).toEqual(['Running the cart tests', 6000]);
    expect([says(ran, 6000), doing(ran, 6000)!.until]).toEqual(['Thinking', 25_010]);
    expect([says(at(), 1100), doing(at(), 1100)!.until, says(at(), 21_010)]).toEqual(['Thinking', 21_010, 'The API is slow to answer']);
    // It has begun.
    expect(says(hear(looked, 30_000, { t: 'block', i: 0, kind: 'thinking' }), 90_000)).toBe('Thinking');
  });

  test('what an answer long before did, or another turn, isn’t told any more, though its line is still to be read', () => {
    const looked = hear(at(bash(0, 'Run the cart tests'), row(0)), 1500, done(0), { t: 'step', n: 2 }, reads(0, 'total.ts'), row(0, 2), done(0), { t: 'step', n: 3 });
    expect([looked.blocks.length, says(looked, 9000)]).toEqual([2, 'Reading total.ts']);
    // Stopped by the person: nobody said that it had ended.
    const stopped = hear(at(bash(0, 'Run the cart tests'), row(0)), 1500, { t: 'end' }, begins('p2', 'b'));
    expect([says(stopped, 1600), says(hear(stopped, 1600, { t: 'step', n: 2 }), 1700)]).toEqual(['Thinking', 'Thinking']);
  });

  test('a call without a row of its own isn’t a step to tell of', () => {
    const s = at(calls(0, 'TodoWrite'), row(0));
    expect(says(s, 1100)).toBe('Thinking');
    // The next call began before its line was known.
    expect(says(at(calls(0, 'TodoWrite'), bash(1, 'Run the cart tests'), row(1)), 1100)).toBe('Running the cart tests');
    // Questions wait for the person: that is told by who asks them.
    expect(says(at(calls(0, 'AskUserQuestion', { questions: [{ question: 'Which one?', options: [{ label: 'A' }] }] }), row(0)), 1100)).toBe('Thinking');
  });

  test('the API is asked again: why', () => {
    const retry = at(...words(0, 'The su'), { t: 'retry', n: 2 });
    const why = (w: 'busy' | 'network' | 'limit' | 'other') => says(hear(retry, 2000, { t: 'wait', n: 2, of: 10, until: 9000, why: w }), 2100);
    expect(says(retry, 1100)).toBe('The API didn’t answer, trying again');
    expect([why('busy'), why('network'), why('limit'), why('other')]).toEqual(['The API is busy, trying again', 'The API can’t be reached, trying again', 'The limit is reached, trying again', 'The API didn’t answer, trying again']);
    // Until its first word.
    const again = hear(retry, 3000, { t: 'step', n: 2 });
    expect(says(again, 90_000)).toBe('The API didn’t answer, trying again');
    expect(says(hear(again, 4000, ...words(0, 'The')), 90_000)).toBe('Writing the answer');
  });
});
