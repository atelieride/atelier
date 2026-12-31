import { afterEach, describe, expect, it } from 'vitest';
import { DECIDE, type Answer, type Ask } from '@shared/chat/asks';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { posixTest } from '../../../tests/support/platform';
import { answerTo, requestOf, requestOfCall, type Request } from './request';

// Those with a Mac's folders are for a machine whose own paths are written so.
afterEach(resetPlatformForTests);
const CWD = '/Users/me/shop';
const said = (tool_name: string, tool_input: object, more: object = {}) => `${JSON.stringify({
  session_id: 's1', transcript_path: '/x/s1.jsonl', cwd: CWD, prompt_id: 'p1', permission_mode: 'default', hook_event_name: 'PermissionRequest', tool_name, tool_input, ...more
})}\n`;
const of = (tool: string, input: object, more: object = {}): Request => { const r = requestOf(said(tool, input, more)); if (!r) throw new Error('not understood'); return r; };
const shown = (tool: string, input: object, more: object = {}) => of(tool, input, more).shown;
const offers = (tool: string, input: object, permission_suggestions: object[]) => { const s = shown(tool, input, { permission_suggestions }); return s.k === 'permission' ? s.offers.map((o) => [o.words, o.kept, ...(o.edits ? ['edits'] : [])]) : null; };
/** What the hook prints for an answer. */
const decision = (r: Request, a: Answer) => { const text = answerTo(r, a); return text === null ? null : (JSON.parse(text) as { hookSpecificOutput: { hookEventName: string; decision: object } }).hookSpecificOutput; };
const allow = (more: object = {}) => ({ hookEventName: 'PermissionRequest', decision: { behavior: 'allow', ...more } });
const TOLD = 'The user doesn\'t want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\n';

const rule = (toolName: string, ruleContent?: string) => ({ toolName, ...(ruleContent === undefined ? {} : { ruleContent }) });
const rules = (destination: string, ...all: object[]) => ({ type: 'addRules', rules: all, behavior: 'allow', destination });
const edits = { type: 'setMode', mode: 'acceptEdits', destination: 'session' };
const folder = (...directories: string[]) => ({ type: 'addDirectories', directories, destination: 'session' });

describe('a request, as Claude Code’s hook says it', () => {
  it('is a command with Claude’s words for it, the whole of it', () => {
    const command = `node -e "${'x'.repeat(100_000)}"\n${Array.from({ length: 900 }, (_, i) => `echo ${i}`).join('\n')}`;
    expect(shown('Bash', { command, description: 'Fill the shop' })).toEqual({
      k: 'permission', tool: 'Bash', what: { t: 'run', command, out: null, exit: null, tests: null, background: false }, why: 'Fill the shop', offers: []
    } satisfies Partial<Ask>);
    expect(of('Bash', { command: 'ls' })).toMatchObject({ session: 's1', agent: null, input: { command: 'ls' }, shown: { why: null } });
  });

  it('is a change with every line of it', () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `${i} ${'y'.repeat(i === 7 ? 90_000 : 5)}`), content = lines.join('\n');
    const s = shown('Write', { file_path: `${CWD}/a.ts`, content }) as Extract<Ask, { k: 'permission' }>;
    expect(s.what).toMatchObject({ t: 'edit', path: `${CWD}/a.ts`, cut: false });
    expect(s.what.t === 'edit' && s.what.hunks.flatMap((h) => h.lines)).toEqual(lines.map((l) => `+${l}`));
    expect(s.why).toBeNull();
  });

  it('is a change with what differs in it, where no line does', () => {
    const ends = (tool: string, input: object) => { const { what, more } = shown(tool, { file_path: '/a.sh', ...input }) as Extract<Ask, { k: 'permission' }>; return [what.t === 'edit' && what.hunks, more]; };
    expect(ends('Edit', { old_string: 'echo hi\n', new_string: 'echo hi\r\n' })).toEqual([[], 'old_string: "echo hi\\n"\nnew_string: "echo hi\\r\\n"']);
    expect(ends('Edit', { old_string: 'a\n', new_string: 'a', replace_all: true })).toEqual([[], 'old_string: "a\\n"\nnew_string: "a"\nreplace_all: true']);
    expect(ends('MultiEdit', { edits: [{ old_string: 'a\n', new_string: 'a' }] })).toEqual([[], 'edits: [{"old_string":"a\\n","new_string":"a"}]']);
    // An empty file has nothing that differs.
    expect(ends('Write', { content: '' })).toEqual([[], undefined]);
  });

  it('is a sub-agent’s when it says so', () => {
    expect(of('Bash', { command: 'ls' }, { agent_id: 'a1b2', agent_type: 'general-purpose' }).agent).toEqual({ id: 'a1b2', name: 'general-purpose' });
    expect(of('Bash', { command: 'ls' }, { agent_id: 'a1b2' }).agent).toEqual({ id: 'a1b2', name: 'agent' });
  });

  it('says what else the call is given, where its row doesn’t show it', () => {
    const more = (tool: string, input: object) => (shown(tool, input) as Extract<Ask, { k: 'permission' }>).more;
    expect(more('Bash', { command: 'ls', description: 'List', timeout: 1000, run_in_background: true })).toBeUndefined();
    expect(more('Bash', { command: 'ls', dangerouslyDisableSandbox: true })).toBe('dangerouslyDisableSandbox: true');
    expect(more('Bash', { command: 'ls', dangerouslyDisableSandbox: false })).toBeUndefined();
    expect(more('Edit', { file_path: '/a', old_string: 'x', new_string: 'y', replace_all: false })).toBeUndefined();
    expect(more('Edit', { file_path: '/a', old_string: 'x', new_string: 'y', replace_all: true })).toBe('replace_all: true');
    expect(more('MultiEdit', { file_path: '/a', edits: [{ old_string: 'x', new_string: 'y' }, { old_string: 'a', new_string: 'b', replace_all: true }] })).toBe('replace_all: true');
    expect(more('NotebookEdit', { notebook_path: '/a.ipynb', new_source: '', cell_id: 'c4', edit_mode: 'delete' })).toBe('cell_id: c4\nedit_mode: delete');
    expect(more('WebFetch', { url: 'https://example.com', prompt: 'What is it for?' })).toBe('prompt: What is it for?');
    expect(more('WebSearch', { query: 'shops', allowed_domains: ['example.com'] })).toBe('allowed_domains: ["example.com"]');
    expect(more('Read', { file_path: '/a.pdf', offset: 3, limit: 10, pages: '1-5' })).toBe('pages: 1-5');
    expect(more('Grep', { pattern: 'x', path: '/etc', glob: '*.conf' })).toBe('glob: *.conf');
    expect(more('TaskStop', { task_id: 'b12' })).toBe('task_id: b12');
    expect(more('Odd', { code: 'x()', safe: false, where: 'here' })).toBe('where: here');
    // All of it is there already.
    expect(more('mcp__lab__make_note', { text: 'x', kind: 'y' })).toBeUndefined();
    expect(more('Skill', { skill: 'tidy', args: 'x' })).toBeUndefined();
    // Nothing in it reads as something else it is given.
    const input = (o: object) => (shown('mcp__db__execute', o) as { what: { input: string } }).what.input;
    expect(input({ sql: 'DROP TABLE users', note: 'cleanup\ndry_run: true\r\nmode: read-only', force: null })).toBe('sql: DROP TABLE users\nnote: cleanup\n  dry_run: true\n  mode: read-only\nforce: null');
    expect(input({ 'a: 1\nb': 2, 'è-chiaro.x': 3 })).toBe('"a: 1\\nb": 2\nè-chiaro.x: 3');
    // As long as it is.
    expect(more('WebFetch', { url: 'https://example.com', prompt: 'x'.repeat(9000) })).toBe(`prompt: ${'x'.repeat(9000)}`);
  });

  it('is questions, all of them, or isn’t understood', () => {
    const q = (question: string, more: object = {}) => ({ question, header: 'One', options: [{ label: 'A', description: 'a' }, { label: 'B' }], ...more });
    expect(shown('AskUserQuestion', { questions: [q('Which?'), q('And?', { multiSelect: true })] })).toEqual({ k: 'question', questions: [
      { question: 'Which?', header: 'One', several: false, options: [{ label: 'A', description: 'a', preview: null }, { label: 'B', description: null, preview: null }] },
      { question: 'And?', header: 'One', several: true, options: [{ label: 'A', description: 'a', preview: null }, { label: 'B', description: null, preview: null }] }
    ] });
    // An answer goes by the question's words: two with the same would have one.
    for (const questions of [[], undefined, [q('Which?'), q('Which?')], [q('')], [q('Which?', { options: [{ description: 'no name' }] })], [q('Which?'), 'And?']]) expect(requestOf(said('AskUserQuestion', { questions }))).toBeNull();
  });

  it('is a plan, with what else approving it allows', () => {
    expect(shown('ExitPlanMode', { plan: '# Do it', planFilePath: '/Users/me/.claude/plans/a.md' }, { permission_mode: 'plan' })).toEqual({ k: 'plan', md: '# Do it', auto: false });
    const more = (extra: object) => (shown('ExitPlanMode', { plan: 'x', planFilePath: '/p.md', ...extra }) as { more?: string }).more;
    expect(more({ allowedPrompts: [{ tool: 'Bash', prompt: 'run tests' }, { tool: 'Bash', prompt: 'install\nBash: what it needs' }] })).toBe('Bash: run tests\nBash: install\n  Bash: what it needs');
    // What isn't known is shown as it came.
    expect(more({ allowedPrompts: [{ tool: 'Bash', prompt: 'run tests', always: true }], push: true })).toBe('allowedPrompts: [{"tool":"Bash","prompt":"run tests","always":true}]\npush: true');
    expect(more({ allowedPrompts: [{ tool: 'Bash', prompt: 'run tests' }], push: true })).toBe('Bash: run tests\npush: true');
    expect([more({ allowedPrompts: [] }), more({})]).toEqual([undefined, undefined]);
    // Nothing to look at: the terminal knows better.
    for (const plan of [undefined, '', ' \n', 4]) expect(requestOf(said('ExitPlanMode', { plan, planFilePath: '/p.md' }))).toBeNull();
  });

  it('isn’t one at all when it can’t be read, or is of something else', () => {
    expect(requestOf('')).toBeNull();
    expect(requestOf('{"tool_name":"Bash","tool_in')).toBeNull();
    expect(requestOf('null')).toBeNull();
    expect(requestOf(said('', { command: 'x' }))).toBeNull();
    expect(requestOf(said('Bash', []))).toBeNull();
    expect(requestOf(said('Bash', { command: 'x' }, { hook_event_name: 'PreToolUse' }))).toBeNull();
    expect(requestOf(said('Bash', { command: 'x' }, { session_id: undefined }))).toBeNull();
    // No command to show: not one to allow from here.
    expect(requestOf(said('Bash', { description: 'Something' }))).toBeNull();
    // What is offered and can't be read is only not offered.
    expect(offers('Bash', { command: 'x' }, ['x' as never, {}, rules('localSettings', rule('Bash', 'x *'))])).toEqual([['x *', 'local']]);
    expect(shown('Bash', { command: 'x' }, { permission_suggestions: 'none' })).toMatchObject({ offers: [] });
  });
});

describe('a call of Claude’s that no hook told of', () => {
  it('is its session’s request, with nothing offered; one with nothing to look at is none', () => {
    const input = { command: 'npm run seed', description: 'Fill the shop' };
    expect(requestOfCall('s1', 'Bash', input)).toEqual({ ...of('Bash', input), cwd: null });
    expect([requestOfCall('s1', 'Bash', { description: 'Something' }), requestOfCall('s1', 'ExitPlanMode', {})]).toEqual([null, null]);
  });
});

describe('what Claude Code offers to allow from now on', () => {
  it('is said as it writes it, with where it is kept', () => {
    expect(offers('Bash', { command: 'npm run seed' }, [rules('localSettings', rule('Bash', 'npm run *'))])).toEqual([['npm run *', 'local']]);
    expect(offers('Bash', { command: 'a && b' }, [rules('projectSettings', rule('Bash', 'a *'), rule('Bash', 'b'))])).toEqual([['a * and b', 'project']]);
    expect(offers('Bash', { command: 'a' }, [rules('userSettings', rule('Bash', 'a'), rule('Bash', 'b'), rule('Bash', 'c'))])).toEqual([['a, b and c', 'user']]);
    expect(offers('WebFetch', { url: 'https://example.com' }, [rules('localSettings', rule('WebFetch', 'domain:example.com'))])).toEqual([['fetching from example.com', 'local']]);
    expect(offers('WebSearch', { query: 'x' }, [rules('localSettings', rule('WebSearch'))])).toEqual([['web searches', 'local']]);
    expect(offers('Skill', { skill: 'tidy' }, [rules('localSettings', rule('Skill', 'tidy'))])).toEqual([['the skill tidy', 'local']]);
    expect(offers('mcp__lab__make_note', { text: 'x' }, [rules('localSettings', rule('mcp__lab__make_note'))])).toEqual([['Make note of Lab', 'local']]);
    // One whose words we have none for is said as it is.
    expect(offers('Odd', { x: 1 }, [rules('localSettings', rule('Odd', 'x:1'))])).toEqual([['Odd(x:1)', 'local']]);
    expect(offers('Odd', { x: 1 }, [rules('localSettings', rule('Odd'))])).toEqual([['Odd', 'local']]);
    expect(offers('Bash', { command: 'x' }, [rules('localSettings', rule('Bash'))])).toEqual([['every command', 'local']]);
  });

  posixTest('says folders as a person would', () => {
    const file = { file_path: '/etc/hosts' };
    expect(offers('Read', file, [rules('session', rule('Read', '//etc/**')), rules('session', rule('Read', '//private/etc/**'))])).toEqual([['reading from /etc and /private/etc', null]]);
    expect(offers('Edit', { file_path: 'x', old_string: 'a', new_string: 'b' }, [rules('session', rule('Edit', '/.claude/skills/x/**'))])).toEqual([['edits in .claude/skills/x', null]]);
    expect(offers('Read', file, [rules('session', rule('Read', '~/notes/**'))])).toEqual([['reading from ~/notes', null]]);
    expect(offers('Read', file, [rules('session', rule('Read'))])).toEqual([['reading any file', null]]);
    expect(offers('Edit', { file_path: 'x', old_string: 'a', new_string: 'b' }, [rules('session', rule('Edit'))])).toEqual([['any file edit', null]]);
    expect(offers('Bash', { command: 'cd /x && touch y' }, [rules('localSettings', rule('Read', '//x/**'), rule('Bash', 'touch y *'))])).toEqual([['reading from /x and touch y *', 'local']]);
    expect(offers('Bash', { command: 'ls /tmp/x' }, [folder('/tmp/x', '/tmp/y')])).toEqual([['access to /tmp/x and /tmp/y', null]]);
    // All there is, and all of the project.
    expect(offers('Read', file, [rules('session', rule('Read', '//**'))])).toEqual([['reading from /', null]]);
    expect(offers('Read', file, [rules('session', rule('Read', '/**'))])).toEqual([['reading from this project', null]]);
    // A command that is named like what is said of another is said all the same.
    expect(offers('Bash', { command: 'x' }, [rules('session', rule('Bash', 'access to')), folder('/tmp/x')])).toEqual([['access to and access to /tmp/x', null]]);
  });

  posixTest('is one offer for all that is kept in one place, and all it does is said', () => {
    // Taken together they turn Accept edits on, and that is told by its name.
    expect(offers('Bash', { command: 'touch /tmp/x/a' }, [folder('/tmp/x'), edits])).toEqual([['access to /tmp/x', null, 'edits']]);
    expect(offers('Bash', { command: 'a' }, [rules('localSettings', rule('Bash', 'a')), edits])).toEqual([['a', 'local'], ['', null, 'edits']]);
    // The folder Claude is in, or one inside it, is nothing new.
    expect(offers('Bash', { command: 'touch a' }, [folder(CWD), edits])).toEqual([['', null, 'edits']]);
    expect(offers('Bash', { command: 'touch a/b' }, [folder(`${CWD}/a`), edits])).toEqual([['', null, 'edits']]);
    expect(offers('Bash', { command: 'touch a' }, [folder(`${CWD}er`), edits])).toEqual([[`access to ${CWD}er`, null, 'edits']]);
    // Wherever its name begins, it is where it leads.
    expect(offers('Bash', { command: 'touch a' }, [folder(`${CWD}/../../../etc`, `${CWD}/a/../b`), edits])).toEqual([['access to /etc', null, 'edits']]);
    // Alone it would allow nothing that can be named.
    expect(offers('Bash', { command: 'a | tee b' }, [folder(CWD)])).toEqual([]);
  });

  it('says a folder of Windows as the app writes it, and knows the one Claude is in however it is written', () => {
    initPlatform('win32');
    const words = (to: string) => { const s = shown('Bash', { command: 'x' }, { cwd: 'C:\\Users\\me\\shop', permission_suggestions: [folder(to), edits] }); return s.k === 'permission' && s.offers.map((o) => o.words); };
    expect(['C:\\Users\\me\\shop\\..\\other', 'C:\\Users\\me\\shopping', 'c:\\users\\ME\\shop\\src'].map(words)).toEqual([['access to C:/Users/me/other'], ['access to C:/Users/me/shopping'], ['']]);
  });

  it('is nothing that opens more than Claude Code’s own dialog could, nor what isn’t understood', () => {
    for (const mode of ['bypassPermissions', 'auto', 'dontAsk', 'plan', 'default']) expect(offers('Bash', { command: 'x' }, [{ ...edits, mode }])).toEqual([]);
    expect(offers('Bash', { command: 'x' }, [{ ...rules('localSettings', rule('Bash', 'x')), behavior: 'deny' }, { ...rules('localSettings', rule('Bash', 'x')), type: 'replaceRules' }, { type: 'removeRules', rules: [rule('Bash', 'x')], behavior: 'allow', destination: 'session' }, { type: 'removeDirectories', directories: ['/x'], destination: 'session' }])).toEqual([]);
    expect(offers('Bash', { command: 'x' }, [rules('policySettings', rule('Bash', 'x'))])).toEqual([]);
    expect(offers('Bash', { command: 'x' }, [rules('localSettings')])).toEqual([]);
    // More than it is known to say: nobody could be told of it.
    expect(offers('Bash', { command: 'x' }, [{ ...rules('localSettings', rule('Bash', 'x')), forEverybody: true }, rules('localSettings', { ...rule('Bash', 'x'), also: 'y' })])).toEqual([]);
  });
});

describe('an answer, as the hook prints it', () => {
  const bash = of('Bash', { command: 'npm run seed', description: 'Seed', odd: [1, { a: null }] }, { permission_suggestions: [rules('localSettings', rule('Bash', 'npm run *')), folder('/tmp/x'), edits, { ...edits, mode: 'auto' }] });

  it('allows a call once, and says nothing else of it', () => { expect(decision(bash, { a: 'once' })).toEqual(allow()); });

  posixTest('allows from now on what was offered, as it was offered', () => {
    expect(decision(bash, { a: 'always', offer: { words: 'npm run *', kept: 'local' } })).toEqual(allow({ updatedPermissions: [rules('localSettings', rule('Bash', 'npm run *'))] }));
    expect(decision(bash, { a: 'always', offer: { words: 'access to /tmp/x', kept: null, edits: true } })).toEqual(allow({ updatedPermissions: [folder('/tmp/x'), edits] }));
    // To the last of it: what a card said, or nothing.
    for (const offer of [{ words: 'npm run', kept: 'local' }, { words: 'npm run *', kept: null }, { words: 'access to /tmp/x', kept: null }, { words: 'npm run *', kept: 'local', edits: true }] as const) expect(answerTo(bash, { a: 'always', offer })).toBeNull();
  });

  it('refuses, and says why as the terminal does; with nothing said Claude stops', () => {
    expect(decision(bash, { a: 'no', words: ' use npx\n' })).toEqual({ hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: `${TOLD}use npx` } });
    for (const words of ['', ' \n']) expect(decision(bash, { a: 'no', words })).toEqual({ hookEventName: 'PermissionRequest', decision: { behavior: 'deny', interrupt: true } });
  });

  const input = { questions: [{ question: 'Which?', header: 'One', options: [{ label: 'A' }, { label: 'B' }], multiSelect: false }, { question: 'And?', options: [{ label: 'C' }, { label: 'D' }], multiSelect: true }], metadata: { source: 'x' } };
  const asked = of('AskUserQuestion', input);
  it('answers questions with what they were, by their words', () => {
    expect(decision(asked, { a: 'answers', answers: [['B'], ['C', 'my own, really']] })).toEqual(allow({ updatedInput: { ...input, answers: { 'Which?': 'B', 'And?': 'C, my own, really' } } }));
    expect(decision(asked, { a: 'answers', answers: [[], ['C']] })).toEqual(allow({ updatedInput: { ...input, answers: { 'And?': 'C' } } }));
    expect(decision(asked, { a: 'answers', answers: [['  '], [' C ', '']] })).toEqual(allow({ updatedInput: { ...input, answers: { 'And?': 'C' } } }));
    expect(decision(asked, { a: 'decide' })).toEqual(allow({ updatedInput: { ...input, answers: { 'Which?': DECIDE, 'And?': DECIDE } } }));
    // Not as many as were asked; two where one is wanted; none at all.
    for (const answers of [[['A']], [['A'], ['C'], ['x']], [['A', 'B'], ['C']], [[], []]]) expect(answerTo(asked, { a: 'answers', answers })).toBeNull();
  });

  it('a question named like what every object has is one like the others', () => {
    const odd = of('AskUserQuestion', { questions: [{ question: '__proto__', options: [{ label: 'A' }, { label: 'B' }] }] });
    expect(answerTo(odd, { a: 'answers', answers: [['A']] })).toContain('"answers":{"__proto__":"A"}');
  });

  it('approves a plan into the mode chosen, as it was given', () => {
    const its = { plan: '# Do it\n', planFilePath: '/p.md' }, plan = of('ExitPlanMode', its);
    for (const then of ['acceptEdits', 'default'] as const) expect(decision(plan, { a: 'plan', then })).toEqual(allow({ updatedInput: its, updatedPermissions: [{ type: 'setMode', mode: then, destination: 'session' }] }));
    // Only where Claude Code offers it: anywhere else it would go on asking, with no word of it.
    expect(answerTo(plan, { a: 'plan', then: 'auto' })).toBeNull();
    expect(decision({ ...plan, shown: { k: 'plan', md: '# Do it\n', auto: true } }, { a: 'plan', then: 'auto' })).toEqual(allow({ updatedInput: its, updatedPermissions: [{ type: 'setMode', mode: 'auto', destination: 'session' }] }));
    expect(decision(plan, { a: 'change', words: 'smaller' })).toEqual({ hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: `${TOLD}smaller` } });
    expect(decision(plan, { a: 'change', words: ' ' })).toEqual({ hookEventName: 'PermissionRequest', decision: { behavior: 'deny', interrupt: true } });
  });

  it('is none when it is one for something else', () => {
    const plan = of('ExitPlanMode', { plan: 'x' });
    const never: [Request, Answer][] = [
      [asked, { a: 'once' }], [plan, { a: 'once' }], [asked, { a: 'always', offer: { words: 'x', kept: null } }], [plan, { a: 'always', offer: { words: 'x', kept: null } }], [bash, { a: 'answers', answers: [] }], [plan, { a: 'answers', answers: [] }],
      [bash, { a: 'decide' }], [plan, { a: 'decide' }], [bash, { a: 'plan', then: 'default' }], [asked, { a: 'plan', then: 'default' }], [bash, { a: 'change', words: 'x' }], [asked, { a: 'change', words: 'x' }]
    ];
    for (const [r, a] of never) expect(answerTo(r, a)).toBeNull();
    // No is an answer to anything.
    for (const r of [asked, plan]) expect(decision(r, { a: 'no', words: '' })).toMatchObject({ decision: { behavior: 'deny' } });
  });
});
