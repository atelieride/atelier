import { describe, expect, test } from 'vitest';
import { agent, edit, mcp, other, read, run, search, skill, think, tool, web } from '../../../tests/support/chat-steps';
import { duration, stepWords, workWords } from './step-words';

/** A step's line as it reads: what stands out between stars, code between backticks. */
const line = (i: Parameters<typeof stepWords>[0]) => { const w = stepWords(i); return [w.lead, w.name === null ? '' : w.code ? `\`${w.name}\`` : `*${w.name}*`, w.tail ?? ''].filter(Boolean).join(' '); };

test('how long: tenths up to ten seconds, then seconds, minutes and hours', () => {
  expect([400, 950, 1000, 3140, 6240, 6000, 9960, 10_400, 38_000, 59_700, 72_000, 60_000, 3_600_000, 7_440_000, 0].map(duration)).toEqual(['0.4 s', '1 s', '1 s', '3.1 s', '6.2 s', '6 s', '10 s', '10 s', '38 s', '1 min', '1 min 12 s', '1 min', '1 h', '2 h 4 min', '0 s']);
});

describe('steps that share a line', () => {
  test('are told by kind, in the order they came', () => {
    expect(workWords([think(), read('/p/a.ts'), read('/p/b.tsx'), read('/p/c.ts'), search()])).toBe('Thought for 6 s, read 3 files, searched once');
    expect(workWords([search(), read('/p/a.ts'), search(), think(1200), think(1200)])).toBe('Searched twice, read a.ts, thought for 2 s');
    expect(workWords([search(), search(), search()])).toBe('Searched 3 times');
  });

  test('one file is named, however many times it was read; of several, each counts once', () => {
    expect(workWords([read('/p/a.ts'), read('/p/b.ts'), read('/p/a.ts'), web({ url: 'https://example.com/a' }), web({ url: 'https://example.com/b' }), web({ url: 'https://example.com/a' })])).toBe('Read 2 files, read 2 web pages');
    expect(workWords([think(400), read('/p/a.ts', { from: 1, to: 9 }), read('/p/a.ts', { from: 10, to: 40 })])).toBe('Thought, read a.ts');
  });

  test('pictures, folders, pages, the web, services, skills', () => {
    expect(workWords([read('/p/shot.png', { media: 'image' }), search({ words: '', where: '/p/src' }), search({ words: '', where: '/p/lib' }), web({ url: 'https://www.example.com/a/b' }), web({ query: 'vite 8' }), web({ query: 'vite 9' })]))
      .toBe('Looked at shot.png, listed 2 folders, read example.com, searched the web twice');
    expect(workWords([mcp('Search'), mcp('Get ticket'), skill('tools:tidy-notes'), other('ToolSearch'), other('LSP')])).toBe('Asked Tickets twice, used the skill tidy-notes, looked up its tools, looked through the code');
    expect(workWords([web({ url: 'https://example.com/a' }), web({ url: 'https://example.com/b' }), read('/a.png', { media: 'image' }), read('/b.png', { media: 'image' }), skill('a'), skill('b')])).toBe('Read 2 web pages, looked at 2 pictures, used 2 skills');
  });

  test('skills, messages, its plan', () => {
    const wrote = (to: string, o = {}) => tool('SendMessage', { t: 'message', to, about: null, text: 'x', report: null }, o);
    expect(workWords([skill('a'), skill('b'), skill('a'), wrote('Build it'), wrote('Build it')])).toBe('Used 2 skills, wrote 2 messages');
    expect(workWords([wrote('Build it'), edit({ plan: true })])).toBe('Wrote to Build it, wrote its plan');
    expect(workWords([edit(), edit({ plan: true }, { status: 'running' }), other('ToolSearch', '', { status: 'running' })])).toBe('Edited total.ts, writing its plan, looking up its tools');
  });

  test('what goes on comes last, as something going on', () => {
    expect(workWords([read('/p/a.ts'), read('/p/b.ts', {}, { status: 'running' }), read('/p/c.ts')])).toBe('Read 2 files, reading b.ts');
    expect(workWords([think(3000), search({}, { status: 'running' })])).toBe('Thought for 3 s, searching');
    expect(workWords([read('/p/a.ts', {}, { status: 'running' }), read('/p/b.ts', {}, { status: 'running' })])).toBe('Reading 2 files');
  });

  test('a long list counts the others', () => {
    expect(workWords([run(), run(), read('/p/a.ts'), mcp('Create ticket'), other('NewTool'), other('NewTool')], true)).toBe('Ran 2 more commands, read a.ts, used Tickets once, used NewTool twice');
    expect(workWords([run(), run({}, { status: 'running' })], true)).toBe('Ran 1 more command, running another');
    expect(workWords([read('/p/a.ts'), run()])).toBe('Read a.ts, ran 1 command');
  });
});

describe('a step', () => {
  test('files read, looked at, searched', () => {
    expect([line(read('/p/src/a.ts')), line(read('/p/a.ts', { from: 10, to: 40 })), line(read('/p/a.ts', { from: 10 })), line(read('/p/a.png', { media: 'image' })), line(search()), line(search({ where: '/p/src/cart' })), line(search({ words: '', where: '/p/src' }))])
      .toEqual(['Read *a.ts*', 'Read *a.ts* lines 10–40', 'Read *a.ts* from line 10', 'Looked at *a.png*', 'Searched for `addVat(`', 'Searched for `addVat(` in cart', 'Listed *src*']);
    expect([line(read('/p/a.ts', { from: 10, to: 10 })), line(search({ words: 'addVat(\nround(' })), line(search({ words: '', where: '/p/src/' })), line(search({ words: '', where: '/' })), line(read('C:\\Users\\me\\shop\\a.ts'))])
      .toEqual(['Read *a.ts* line 10', 'Searched for `addVat(`', 'Listed *src*', 'Listed */*', 'Read *a.ts*']);
    expect(stepWords(read('/p/src/a.ts')).tip).toBe('/p/src/a.ts');
  });

  test('files changed', () => {
    expect([line(edit()), line(edit({ made: true })), line(edit({ plan: true })), line(edit({}, { status: 'running' })), line(edit({}, { status: 'running', tool: 'Write' })), line(edit({}, { status: 'error' })), line(edit({}, { status: 'stopped' }))])
      .toEqual(['Edited *total.ts*', 'Created *total.ts*', 'Wrote its plan', 'Editing *total.ts*', 'Writing *total.ts*', 'Couldn’t edit *total.ts*', 'Editing *total.ts*']);
  });

  test('a command goes by what Claude says of it; without words, by its first line', () => {
    expect([line(run({}, { title: 'Create the sample orders' })), line(run()), line(run({}, { status: 'running' })), line(run({ background: true }, { status: 'running' })), line(run({ background: true }, { status: 'running', title: 'Start the site' })), line(run({ background: true }, { title: 'Build in background' }))])
      .toEqual(['Create the sample orders', 'Ran `npm run seed -- --orders 200`', 'Running `npm run seed -- --orders 200`', 'Started `npm run seed -- --orders 200` in the background', 'Start the site in the background', 'Build in background']);
    expect(stepWords(run({}, { title: 'Create the sample orders' })).tip).toBe('npm run seed -- --orders 200\necho done');
    // While it runs, as something going on; one in the background goes on long after it was started.
    expect([line(run({}, { status: 'running', title: 'Create the sample orders' })), line(run({}, { status: 'error', title: 'Create the sample orders' }))]).toEqual(['Creating the sample orders', 'Create the sample orders']);
  });

  test('pages, searches of the web, services', () => {
    expect([line(web({ url: 'https://www.example.com/a/b?c=1' })), line(web({ url: 'not an address' })), line(web({ query: 'vite 8' })), line(web({ url: 'https://example.com' }, { status: 'error' })), line(mcp('Search', 'limit: 5\ntitle: Discounts\nquery: discount')), line(mcp('Create ticket', 'body: [1]\ntitle: Tiered discount')), line(mcp('List', 'title: {"a": 1}'))])
      .toEqual(['Read *example.com/a/b*', 'Read *not an address*', 'Searched the web for *“vite 8”*', 'Couldn’t read *example.com*', 'Tickets: search *“discount”*', 'Tickets: create ticket *Tiered discount*', 'Tickets: list']);
  });

  test('messages, tasks stopped, skills, code', () => {
    expect([line(tool('SendMessage', { t: 'message', to: 'Build it', about: 'Ask for the log', text: 'x', report: null }, { status: 'running' })), line(tool('TaskStop', { t: 'stop', what: 'npm run dev' })), line(tool('TaskStop', { t: 'stop', what: null })), line(skill('tools:tidy-notes')), line(tool('Code', { t: 'code', code: 'x()', out: null }))])
      .toEqual(['Wrote to *Build it* Ask for the log', 'Stopped `npm run dev`', 'Stopped a background task', 'Used the skill *tidy-notes*', 'Ran code']);
  });

  test('a tool never seen keeps its name, one known has words', () => {
    expect([line(other('SomeNewTool', 'name: total')), line(other('SomeNewTool')), line(other('ToolSearch', 'query: select:X')), line(other('CronCreate', 'cron: * * * * *\nprompt: Say two.')), line(other('PushNotification'))])
      .toEqual(['SomeNewTool *total*', 'SomeNewTool', 'Looked up its tools', 'Scheduled a prompt', 'Sent you a notification']);
  });

  test('every tool Claude Code comes with has words of its own, done and going on', () => {
    // As its documentation lists them, with a few older ones; not those with a row of another kind.
    const TOOLS = `Artifact CodeHost CronCreate CronDelete CronList EndConversation EnterPlanMode EnterWorktree ExitWorktree ListAgents ListConnectors ListMcpResourcesTool ListPlugins ListSkills LSP McpEvents Projects propose_skills
      PushNotification ReadMcpResourceDirTool ReadMcpResourceTool ReadNotifications RefreshMcpTools RemoteTrigger ReportFindings ScheduleWakeup SearchMcpRegistry SearchPlugins SearchSkills SendFeedback SendUserFile
      ShareOnboardingGuide SuggestConnectors SuggestPluginInstall SuggestSkills TaskOutput TeamCreate TeamDelete ToolSearch WaitForMcpServers Workflow BashOutput AgentOutputTool`.split(/\s+/);
    const technical = /[a-z][A-Z]|_|\bMcp\b/;
    for (const name of TOOLS) for (const status of ['ok', 'running', 'error'] as const) {
      const words = line(other(name, 'name: total', { status }));
      expect(words, name).not.toContain(name);
      expect(words, name).not.toMatch(technical);
      expect(words, name).toMatch(/^[A-Z][a-z’]+ /);
      expect(workWords([other(name, '', { status })]), name).not.toMatch(technical);
    }
    expect([line(other('Workflow')), line(other('ReportFindings', '', { status: 'running' })), line(other('SendUserFile', '', { status: 'error' }))]).toEqual(['Started a workflow', 'Reporting what it found', 'Couldn’t send you a file']);
  });

  test('a sub-agent: its kind, and what for', () => {
    expect([line(agent('Explore')), line(agent('tools:code-reviewer')), line(agent(null))]).toEqual(['Explore: Find who uses the total', 'code-reviewer: Find who uses the total', 'Find who uses the total']);
  });

  test('thinking', () => {
    expect([line(think()), line(think(null)), line(think(200)), line(think(74_000))]).toEqual(['Thought for 6 s', 'Thought', 'Thought', 'Thought for 1 min 14 s']);
  });
});
