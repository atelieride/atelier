import { describe, expect, test } from 'vitest';
import { describeTool } from '../session';
import { atelierdWords } from './atelierd-words';

describe('what Claude is at, from what the session’s hooks tell', () => {
  test.each<[string, Record<string, unknown>, string]>([
    ['Read', { file_path: '/p/src/total.ts' }, 'Reading total.ts'],
    ['Read', { file_path: '/p/shots/cart.png' }, 'Looking at cart.png'],
    ['Read', {}, 'Reading a file'],
    ['Edit', { file_path: '/p/src/total.ts' }, 'Editing total.ts'],
    ['MultiEdit', {}, 'Editing a file'],
    ['Write', { file_path: '/p/src/tiers.ts' }, 'Writing tiers.ts'],
    ['Write', {}, 'Writing a file'],
    ['Grep', { pattern: 'addVat(' }, 'Searching for addVat('],
    ['Glob', {}, 'Searching'],
    ['Bash', { command: 'npm test', description: 'Run the cart tests' }, 'Running the cart tests'],
    ['Bash', { command: 'npm test', description: 'Esegui i test del carrello' }, 'Esegui i test del carrello'],
    ['Bash', { command: 'npm test -- cart' }, 'Running npm test -- cart'],
    ['Bash', { command: 'CI=1 npm test' }, 'Running CI=1 npm test'],
    ['Bash', {}, 'Running a command'],
    ['WebSearch', { query: 'vat rates' }, 'Searching the web'],
    ['WebFetch', { url: 'https://example.com' }, 'Reading a web page'],
    ['Skill', { skill: 'refunds' }, 'Reading a skill'],
    ['LS', { path: '/p/src' }, 'Listing a folder'],
    ['Agent', { description: 'Find who uses the total' }, 'An agent is working'],
    ['Task', {}, 'An agent is working'],
    ['TodoWrite', {}, 'Updating its list'],
    ['TaskCreate', {}, 'Updating its list'],
    ['SendMessage', { to: 'review' }, 'Writing a message'],
    ['TaskStop', {}, 'Stopping a background task'],
    ['ToolSearch', {}, 'Looking up its tools'],
    ['mcp__tickets__search', { query: 'refunds' }, 'Tickets: search'],
    ['mcp__docs-server__get_page', {}, 'Docs server: get page'],
    // The person answered, and it goes on.
    ['AskUserQuestion', {}, 'Thinking'],
    ['ExitPlanMode', {}, 'Thinking'],
    ['StructuredOutput', {}, 'StructuredOutput']
  ])('%s %j', (tool, input, words) => { expect(atelierdWords(describeTool(tool, input))).toBe(words); });

  test('nothing told yet, and what isn’t a step', () => {
    expect(atelierdWords(null)).toBe('Thinking');
    expect(atelierdWords('Auto mode blocked: Bash rm -rf build')).toBe('Auto mode blocked: Bash rm -rf build');
  });
});
