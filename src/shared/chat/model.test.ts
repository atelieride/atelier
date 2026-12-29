import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { clean } from '../companion/chat';
import { ConversationParser } from '../conversation/parse';
import { ChatModel, opensTurn, turnOf } from './model';
import { applied } from './patch';
import type { ChatItem, ChatNote, ChatTurn } from './types';

type Line = Record<string, unknown>;
const linesOf = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Line);
/** Recorded from Claude Code 2.1.358 with a scripted model (tests/fixtures/chat/README.md). */
const chat = (name: string) => linesOf(`tests/fixtures/chat/${name}.jsonl`);
const FIXTURES = ['agent', 'background', 'cleared', 'commands', 'crash', 'errors', 'hooks', 'hookwords', 'peer', 'permissions', 'pictures', 'plan', 'questions', 'rewind', 'scheduled', 'stops', 'tasks', 'team', 'watch'];
const OLDER = readdirSync('tests/fixtures/claude-2.1.332').filter((f) => f.endsWith('.jsonl'));
const newModel = () => new ChatModel({ root: '/Users/me/shop', home: '/Users/me' });
const read = (lines: readonly unknown[], m = newModel()) => { lines.forEach((l, i) => m.push(l, i)); return m; };

const note = (n: ChatNote): string => {
  switch (n.t) {
    case 'command': return `${n.name}${n.args ? ` ${n.args}` : ''} = ${n.failed ? 'ERROR ' : ''}${n.out?.text.split('\n')[0]?.trim() ?? '-'}`;
    case 'shell': return `!${n.command} = ${n.out?.text.replace(/\n/g, '|') ?? '-'}`;
    case 'clear': return 'clear';
    case 'compact': return `compact ${n.auto ? 'by itself' : 'asked'} ${n.before} > ${n.after}${n.ms ? ', timed' : ''}${n.words ? `, ${n.words}` : ''}`;
    case 'background': return `${n.how === 'going' ? 'goes on' : 'ended'} ${n.what}${n.agent ? ' (agent)' : ''}${n.how === 'going' ? '' : ` ${n.how}${n.exit ? ` ${n.exit}` : ''}`} of ${n.call}${n.text ? `: ${n.text}` : ''}`;
    case 'message': return `message from ${n.from}: ${n.text}`;
    case 'scheduled': return `scheduled: ${n.text}`;
    case 'hook': return `hook ${n.hook} ${n.did}${n.prompt ? ` "${n.prompt}"` : ''}: ${n.text}`;
    case 'info': return `${n.warns ? 'warning' : 'info'}: ${n.text}`;
    case 'error': return `${n.why}: ${n.text}`;
  }
};
const decision = (i: ChatItem) => ('decision' in i && i.decision ? ` [${i.decision.by} ${i.decision.yes ?? 'no'}${i.decision.words ? `: ${i.decision.words}` : ''}]` : '');
const item = (i: ChatItem): string => {
  switch (i.k) {
    case 'text': return i.md.split('\n')[0]!;
    case 'thinking': return `(thought ${i.ms === null ? '?' : 'for a while'}: ${i.text})`;
    case 'tool': return `${i.tool} ${i.status}${i.why ? ` because ${i.why}` : ''}${decision(i)}`;
    case 'agent': return `agent ${i.what} ${i.status}${i.steps === null ? '' : ` ${i.steps} steps`}${i.report ? `: ${i.report.split('\n')[0]}` : ''}${decision(i)}`;
    case 'question': return `asks ${i.questions.map((q) => q.question).join(' / ')} ${i.status}: ${i.answers?.map((a) => a.join(' + ')).join(' / ') ?? '-'}`;
    case 'plan': return `plan ${i.md.split('\n')[0]} ${i.status}${i.words ? `: ${i.words}` : ''}`;
    case 'todos': return i.items.map((t) => `${{ pending: '☐', in_progress: '▸', completed: '☑' }[t.status]} ${t.text}`).join(', ');
    case 'note': return `* ${note(i.note)}`;
  }
};
/** A conversation as an outline: each prompt, what came of it, how it ended. */
const tell = (turns: readonly ChatTurn[]) => turns.flatMap((t) => [
  `${t.left ? '(left) ' : ''}> ${t.prompt === null ? '-' : `${t.prompt.text}${t.prompt.command ? ` {command ${t.prompt.command.name}}` : ''}${t.prompt.images.map((i) => ` {${i.mime} ${i.n}}`).join('')}`}`,
  ...t.items.map((i) => `  ${item(i)}`), `  = ${t.end ? `${t.end.how}${t.end.ms === null ? '' : ', timed'}` : 'going on'}`
]);

const T = Date.parse('2026-11-25T10:00:00.000Z');
const time = (s: number) => new Date(T + s * 1000).toISOString();
let ids = 0;
const line = (o: Line, s = 0): Line => ({ uuid: `u${++ids}`, timestamp: time(s), ...o });
const prompt = (text: unknown, s = 0, o: Line = {}) => line({ type: 'user', message: { role: 'user', content: text }, ...o }, s);
const says = (blocks: unknown[], s = 0, o: Line = {}) => line({ type: 'assistant', message: { role: 'assistant', content: blocks }, ...o }, s);
const text = (t: string) => ({ type: 'text', text: t });
const use = (id: string, name: string, input: Line, s = 0) => says([{ type: 'tool_use', id, name, input }], s);
const result = (id: string, content: unknown, toolUseResult?: unknown, s = 0, o: Line = {}) => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] }, ...(toolUseResult === undefined ? {} : { toolUseResult }), ...o }, s);
const ended = (s: number, durationMs: number) => line({ type: 'system', subtype: 'turn_duration', durationMs }, s);

describe('turns', () => {
  test('a prompt and what came of it, until the next one: thinking, words, a step, more words', () => {
    const m = read([
      prompt('Add a test', 0, { uuid: 'p1' }),
      says([{ type: 'thinking', thinking: 'The totals first.' }], 6, { uuid: 'a1' }), says([text('I look at the totals.')], 8, { uuid: 'a2' }),
      use('toolu_1', 'Read', { file_path: '/Users/me/shop/src/total.ts' }, 9), result('toolu_1', '1\tx', { type: 'text', file: { filePath: '/Users/me/shop/src/total.ts', numLines: 1, startLine: 1, totalLines: 1 } }, 10),
      says([text('Done.')], 12, { uuid: 'a4' }), line({ type: 'system', subtype: 'turn_duration', durationMs: 12_300 }, 12),
      prompt('Thanks', 30, { uuid: 'p2' }), says([text('You are welcome.')], 31, { uuid: 'a5' })
    ]);
    expect(tell(m.turns)).toEqual([
      '> Add a test', '  (thought for a while: The totals first.)', '  I look at the totals.', '  Read ok', '  Done.', '  = done, timed',
      '> Thanks', '  You are welcome.', '  = going on'
    ]);
    expect(m.turns.map((t) => [t.id, t.at, t.end])).toEqual([['p1', T, { at: T + 12_000, ms: 12_300, how: 'done' }], ['p2', T + 30_000, null]]);
    expect(m.turns[0]!.items.map((i) => [i.id, i.at])).toEqual([['a1', T + 6000], ['a2', T + 8000], ['toolu_1', T + 9000], ['a4', T + 12_000]]);
    // No duration written with it: the time since the row before.
    expect(m.turns[0]!.items[0]).toMatchObject({ ms: 6000 });
    expect(m.turns[0]!.items[2]).toMatchObject({ ms: 1000 });
  });

  test('blocks that share a line have ids of their own; empty words add nothing', () => {
    const m = read([prompt('Go'), says([text('One.'), text('(no content)'), text('  '), text('Two.')], 1, { uuid: 'x' })]);
    expect(m.turns[0]!.items).toMatchObject([{ id: 'x', md: 'One.' }, { id: 'x:3', md: 'Two.' }]);
  });

  test('thinking says how long it took where Claude Code writes it, its text empty or not', () => {
    const m = read([prompt('Go'), says([{ type: 'thinking', thinking: '', signature: 's' }], 60, { thinkingDurationMs: 5400 })]);
    expect(m.turns[0]!.items).toMatchObject([{ k: 'thinking', ms: 5400, text: '' }]);
  });

  test('a turn without a duration of its own took from its prompt to its last row, once the next one comes', () => {
    const m = read([prompt('Go', 0), says([text('Done.')], 40), prompt('Next', 100)]);
    expect(m.turns[0]!.end).toEqual({ at: T + 40_000, ms: 40_000, how: 'done' });
  });

  test('lines nobody shows add nothing: meta ones, a sub-agent\'s, a compaction\'s summary, unknown kinds, broken ones', () => {
    const m = read([
      prompt('x', 0, { isMeta: true }), prompt('x', 0, { isSidechain: true }), prompt('x', 0, { isCompactSummary: true }), says([text('x')], 0, { isSidechain: true }),
      { type: 'mode', mode: 'normal' }, { type: 'ai-title', aiTitle: 'x' }, { type: 'queue-operation', operation: 'enqueue', content: 'x' }, { type: 'nobody-knows' }, null, 'x', 3, { type: 'user' }, { type: 'assistant', message: 3 }
    ]);
    expect(m.turns).toEqual([]);
    expect(m.takeChanged()).toEqual([]);
  });

  test('Claude\'s words before any prompt are kept, in a turn with none', () => {
    expect(tell(read([says([text('Hello.')])]).turns)).toEqual(['> -', '  Hello.', '  = going on']);
  });
});

describe('recorded conversations', () => {
  test('stops: in the middle of its words, of a command, at a request; two messages it took while it worked; one taken back', () => {
    expect(tell(read(chat('stops')).turns)).toEqual([
      '> Explain how the cart works.', '  (thought for a while: I read the cart first, then I explain it step by step.)', '  # How the cart works', '  = stopped, timed',
      '> Wait six seconds.', '  One moment.', '  Bash stopped', '  = stopped, timed',
      '> Create an empty file named made-by-bash.txt, then say done.', '  Bash error [you no]', '  = stopped, timed',
      '> Wait four seconds, then say done.', '  Bash ok', '  = next, timed',
      '> and then say hello', '  = next',
      '> one more thing', '  Done.', '  = done, timed',
      '(left) > Explain how the cart works, again.', '  = done',
      '> Say hello.', '  Hello.', '  = done, timed'
    ]);
  });

  test('the turn a message went in while Claude worked is timed from there, not from the prompt that began the work', () => {
    const last = read(chat('stops')).turns.find((t) => t.prompt?.text === 'one more thing')!;
    // Typed while a command ran, taken up when it ended.
    expect(last.at).toBeLessThan(last.items[0]!.at! - 1500);
    expect(last.end!.ms).toBeLessThan(500);
  });

  test('commands: their answers, bash mode with what it printed and Claude after it, one nobody knows, a compaction', () => {
    expect(tell(read(chat('commands')).turns)).toEqual([
      '> Say hello.', '  Hello.', '  = done, timed',
      '> -', '  * !ls -a = .|..', '  Ok.', '  = done, timed',
      '> -', '  * !nonesuch --now = /bin/bash: nonesuch: command not found', '  Ok.', '  = done, timed',
      '> -', '  * /effort high = Set effort level to high (saved as your default for new sessions): Comprehensive implementation with extensive testing and documentation',
      '  * /context = \u001b[1mContext usage\u001b[22m', '  * /rename Cart totals = Session renamed to: Cart totals', '  * warning: Unknown command: /nonesuch', '  * compact asked 10756 > 3332, timed, keep the plan', '  = done',
      '> Say hello.', '  Hello.', '  = done, timed'
    ]);
  });

  test('a new conversation in the same session', () => {
    expect(tell(read(chat('cleared')).turns)).toEqual(['> -', '  * clear', '  = done', '> Say hello.', '  Hello.', '  = done, timed']);
  });

  test('permissions: once, for the session, refused, refused with words', () => {
    expect(tell(read(chat('permissions')).turns)).toEqual([
      '> Create an empty file named made-by-bash.txt, then say done.', '  Bash ok [you once]', '  Done.', '  = done, timed',
      '> Now create second.txt the same way.', '  Bash ok [you session]', '  Ok.', '  = done, timed',
      '> Now remove second.txt.', '  Bash error [you no]', '  = stopped, timed',
      '> Now remove made-by-bash.txt.', '  Bash error [you no: keep it, just say ok]', '  Kept.', '  = done, timed',
      '> In hello.txt, say hello there instead of hello world.', '  Read ok', '  Edit ok [you once]', '  Done.', '  = done, timed',
      '> Write a file named notes.md with two lines.', '  Write ok [you session]', '  Written.', '  = done, timed'
    ]);
  });

  test('questions: one choice, one\'s own words, several choices, none given', () => {
    const { turns } = read(chat('questions'));
    expect(tell(turns)).toEqual([
      '> Ask me two questions: my favorite season (Summer, Winter) and my favorite drink (Tea, Coffee).', '  asks What is your favorite season? / What is your favorite drink? ok: Winter / Chinotto', '  Winter and tea.', '  = done, timed',
      '> Ask me which pets I like, more than one allowed: Cats, Dogs, Fish.', '  asks Which pets do you like? ok: Cats + Fish', '  Good choice.', '  = done, timed',
      '> Ask me one question: my favorite color, options Red, Green, Blue.', '  asks What is your favorite color? error: -', '  = stopped, timed'
    ]);
    expect(turns[1]!.items[0]).toMatchObject({ questions: [{ header: 'Pets', several: true, options: [{ label: 'Cats', description: 'Cats', preview: null }, { label: 'Dogs' }, { label: 'Fish' }] }] });
  });

  test('plans: sent back with words, then approved; the file Claude keeps its plan in is no file of the project', () => {
    const { turns } = read(chat('plan'));
    expect(tell(turns)).toEqual([
      '> Plan a script that builds and then verifies. Keep it short.', '  Write ok', '  plan # Build script error: Skip the verify step.', '  Plan approved.', '  = done, timed',
      '> Plan a script that builds and then verifies. Keep it short.', '  Write ok', '  plan # Build script ok', '  Plan approved.', '  = done, timed'
    ]);
    expect(turns[0]!.items[0]).toMatchObject({ what: { t: 'edit', plan: true } });
  });

  test('commands left in the background: how each one ended is on its own row, and what Claude did then is a turn of its own', () => {
    const { turns } = read(chat('background'));
    expect(tell(turns)).toEqual([
      '> Run two seconds in the background.', '  Bash ok', '  It runs.', '  = done, timed',
      `> -`, `  * ended Build in the background ok of ${turns[0]!.items[0]!.id}`, '  It is built.', '  = done, timed',
      '> Run one that fails in the background.', '  Bash error because Exit code 3', '  It runs too.', '  = done, timed',
      `> -`, `  * ended Fail in the background failed 3 of ${turns[2]!.items[0]!.id}`, '  It failed.', '  = done, timed'
    ]);
    expect(turns[2]!.items[0]).toMatchObject({ what: { t: 'run', background: true, exit: 3 } });
  });

  test('an agent: at work until it reports back; its report, its steps, its time', () => {
    const lines = chat('agent');
    const over = lines.findIndex((l) => JSON.stringify(l).includes('<task-notification>') && l.type === 'user');
    expect(tell(read(lines.slice(0, over)).turns)).toEqual(['> Send an agent to look for the discounts.', '  I send an agent.', '  agent Look for the discounts running', '  It is at work.', '  = done, timed']);
    const { turns } = read(lines);
    expect(tell(turns)).toEqual([
      '> Send an agent to look for the discounts.', '  I send an agent.', '  agent Look for the discounts ok 1 steps: They are in `applyTiers`, in `src/cart/total.ts`:', '  It is at work.', '  = done, timed',
      `> -`, `  * ended Look for the discounts (agent) ok of ${turns[0]!.items[1]!.id}`, '  The discounts are in `applyTiers`.', '  = done, timed'
    ]);
    expect((turns[0]!.items[1] as Extract<ChatItem, { k: 'agent' }>)).toMatchObject({ report: expect.stringContaining('> `tier > 0 && lines < 10` is the rule.'), kind: null });
  });

  test('an agent that waits on work of its own, and is over later; one written to once it was done; a command Claude stopped', () => {
    const lines = chat('team');
    const row = (n: number, m = read(lines)) => m.turns.flatMap((t) => t.items).filter((i) => i.k === 'agent' || i.k === 'tool')[n]!;
    const waits = lines.findIndex((l) => l.type === 'user' && JSON.stringify(l).includes('is waiting on its own background work'));
    expect(row(0, read(lines.slice(0, waits + 1)))).toMatchObject({ k: 'agent', status: 'running', report: 'I wait for the build.' });
    const { turns } = read(lines);
    const [agent, , message, server, , stop] = turns.flatMap((t) => t.items).filter((i) => i.k === 'agent' || i.k === 'tool');
    expect(tell(turns)).toEqual([
      '> Have an agent build it.', '  agent Build it ok 1 steps: The build is **fine**.', '  It builds.', '  = done, timed',
      '> -', `  * goes on Build it (agent) of ${agent!.id}`, '  It waits for the build.', '  = done, timed',
      '> -', `  * ended Build it (agent) ok of ${agent!.id}`, '  The agent built it.', '  = done, timed',
      '> Write to the agent.', '  ToolSearch ok', '  SendMessage ok', '  I asked.', '  = done, timed',
      '> -', `  * ended Build it (agent) ok of ${message!.id}`, '  It told me.', '  = done, timed',
      '> Start the server, then stop it.', '  Bash stopped', '  ToolSearch ok', '  TaskStop ok', '  Stopped.', '  = done, timed'
    ]);
    // Written to by its id: said by what it was sent for.
    expect(message).toMatchObject({ what: { t: 'message', to: 'Build it', about: 'Ask for the log', text: 'SUBWORK: where is the log?', report: 'In `build.log`.' } });
    expect(server).toMatchObject({ what: { t: 'run', background: true } });
    expect(stop).toMatchObject({ what: { t: 'stop', what: 'sleep 100' } });
    expect(read(lines).takeLoose()).toEqual([]);
  });

  test('an agent nobody here sent, or that has no row left to tell it in: its report is with the note', () => {
    const over = (o: string) => prompt(`<task-notification>\n${o}\n<status>completed</status>\n<summary>Agent "Look" finished</summary>\n<result>Found it.</result>\n</task-notification>`, 9);
    const m = read([prompt('Go'), use('toolu_a', 'Agent', { description: 'Look' }, 1), result('toolu_a', 'Async agent launched successfully.', { isAsync: true, status: 'async_launched', agentId: 'a1' }, 1), over('<task-id>a1</task-id>\n<tool-use-id>toolu_a</tool-use-id>'), over('<task-id>a1</task-id>'), over('<task-id>a2</task-id>')]);
    expect(tell(m.turns).filter((l) => l.includes('*'))).toEqual(['  * ended Look (agent) ok of toolu_a', '  * ended Look (agent) ok of toolu_a: Found it.', '  * ended Look (agent) ok of null: Found it.']);
    // Only the last one may be another page's.
    expect(m.takeLoose()).toHaveLength(1);
  });

  test('pictures: one sent, one sent while Claude worked; a pasted text; a file named', () => {
    const { turns } = read(chat('pictures'));
    expect(tell(turns).filter((l) => l.startsWith('>'))).toEqual([
      '> [Image #1] What is this? {image/png 1}', '> Wait four seconds, then say done.', '> [Image #2] and this? {image/png 2}',
      '> Keep this text: \n\nLine one of a text.\nLine two of it.\nLine three of it.\nLine four.', '> Look at @hello.txt'
    ]);
    expect(turns[0]!.prompt!.images[0]!.id).toBe(`${turns[0]!.id}:1`);
  });

  test('errors: refused, busy, too many requests: each closes its turn with the reason, and the next prompt goes on', () => {
    expect(tell(read(chat('errors')).turns)).toEqual([
      '> Say hello.', '  Hello.', '  = done, timed',
      '> BROKEN please', '  * other: API Error: 400 The lab refuses this one', '  = error, timed',
      '> Say hello.', '  Hello.', '  = done, timed',
      '> BUSY3 please', expect.stringMatching(/^ {2}\* busy: API Error: 529 Overloaded\./), '  = error, timed',
      '> Say hello.', '  Hello.', '  = done, timed',
      '> LIMIT please', '  * limit: API Error: Request rejected (429) · This lab has had enough', '  = error, timed'
    ]);
  });

  test('a prompt taken back to an earlier one: the turn it left is marked, and the conversation goes on from there', () => {
    expect(tell(read(chat('rewind')).turns)).toEqual([
      '> Say hello.', '  Hello.', '  = done, timed', '> Say one.', '  One.', '  = done, timed', '(left) > Say two.', '  Two.', '  = done, timed', '> Say three.', '  Three.', '  = done, timed'
    ]);
  });

  test('a list of tasks in one place; skills, by Claude and by name; steps that fail', () => {
    expect(tell(read(chat('tasks')).turns)).toEqual([
      '> Make a list of three things to do and do the first.', '  ☑ Read the notes, ☐ Write the code, ☐ Test it', '  The first is done.', '  = done, timed',
      '> Read the notes style skill.', '  Skill ok', '  Read.', '  = done, timed',
      '> /tidy hello.txt {command /tidy}', '  Tidied.', '  = done, timed',
      '> /notes-style now {command /notes-style}', '  Ok.', '  = done, timed',
      '> Look for things.', '  Read error because File does not exist. Note: your current working directory is /Users/me/shop.', '  Bash error because Exit code 2', '  Bash ok', '  Looked.', '  = done, timed'
    ]);
  });

  test('hooks: a prompt, a command, a result and a stop refused, each with its reason', () => {
    expect(tell(read(chat('hooks')).turns)).toEqual([
      '> -', '  * hook UserPromptSubmit refused "a forbidden prompt": No forbidden words here', '  = done',
      '> Create an empty file named made-by-bash.txt, then say done.', '  Bash error [hook no: Files are made by hand here]', '  Done.', '  = done, timed',
      '> Now create second.txt the same way.', '  Bash ok', '  * hook PostToolUse:Bash refused: Say who asked for it', '  Ok.', '  = done, timed',
      '> Say hello.', '  Hello.', '  * hook Stop refused: Say goodbye too', '  Ok.', '  = done, timed'
    ]);
  });

  test('hooks: what one has to say, one that fails, one that stops Claude', () => {
    expect(tell(read(chat('hookwords')).turns)).toEqual([
      '> Say hello.', '  * hook UserPromptSubmit said: The style guide is on', '  Hello.', '  = done, timed',
      '> Now create second.txt the same way.', '  Bash ok', '  * hook PostToolUse:Bash failed: lint: not installed', '  Ok.', '  = done, timed',
      '> Say one.', '  One.', '  * hook Stop said: Two steps, one file', '  = done, timed',
      '> Create an empty file named made-by-bash.txt, then say done.', '  Bash ok', '  * hook PreToolUse:Bash stopped: No new files on a Friday', '  = done, timed'
    ]);
  });

  test('a prompt that was scheduled, a message of another session: turns nobody typed', () => {
    expect(tell(read(chat('scheduled')).turns)).toEqual([
      '> Remind me in a minute.', '  ToolSearch ok', '  CronCreate ok', '  It is set.', '  = done, timed', '> -', '  * scheduled: Say two.', '  Two.', '  = done, timed'
    ]);
    expect(tell(read(chat('peer')).turns)).toEqual([
      '> Say hello.', '  Hello.', '  = done, timed', '> -', '  * message from docs: The prices are ready: 12 of them in `prices.json`.', '  Ok.', '  = done, timed'
    ]);
  });

  test('a command that is watched, line by line; a yes with words', () => {
    const { turns } = read(chat('watch'));
    const call = turns[0]!.items[1]!.id;
    expect(tell(turns)).toEqual([
      '> Watch the build.', '  ToolSearch ok', '  Monitor ok', '  I watch it.', '  = done, timed',
      '> -', `  * goes on the steps of the build of ${call}: step 1 of 2`, '  One step.', '  = done, timed',
      '> -', `  * ended the steps of the build ok of ${call}: step 2 of 2`, '  Two steps.', '  = done, timed',
      '> Create an empty file named made-by-bash.txt, then say done.', '  Bash ok [you once: and tell me its size]', '  Done.', '  = done, timed'
    ]);
    expect(turns[0]!.items[1]).toMatchObject({ title: 'the steps of the build', what: { t: 'run', background: true } });
  });

  test('a session that ended in the middle of a command, taken up again', () => {
    expect(tell(read(chat('crash')).turns)).toEqual([
      '> Say hello.', '  Hello.', '  = done, timed', '> Wait six seconds.', '  One moment.', '  Bash lost', '  = lost, timed', '> Say one.', '  One.', '  = done, timed'
    ]);
  });

  test('every line of the older versions\' conversations gives the prompts the phone gets', () => {
    for (const file of ['tests/fixtures/companion/session.jsonl', ...OLDER.map((f) => `tests/fixtures/claude-2.1.332/${f}`)]) {
      const lines = linesOf(file);
      // Read again without the turns a rewind left, as its callers do.
      const skip: [number, number][] = [];
      let phone: ConversationParser;
      do {
        phone = new ConversationParser({ projectRoot: '/Users/me/shop', home: '/Users/me', skip });
        for (const l of lines) phone.push(l);
        if (phone.forked) skip.push([phone.forked.after + 1, phone.forked.at - 1]);
      } while (phone.forked);
      const withArgs = (name: string, args: string | null) => (args ? `${name} ${args}` : name);
      const ofNote = (n: ChatNote): string[] => {
        switch (n.t) {
          case 'shell': return [`! ${n.command}`];
          case 'command': return [withArgs(n.name, n.args)];
          case 'clear': return ['/clear'];
          default: return [];
        }
      };
      const typed = read(lines).turns.filter((t) => !t.left).flatMap((t) => [...(t.prompt ? [t.prompt.text] : []), ...t.items.flatMap((i) => (i.k === 'note' ? ofNote(i.note) : []))]);
      // What leaves the computer has its keys taken out. `/compact` is the compaction itself in a chat.
      expect(typed.map((t) => clean(t, 1e6)), file).toEqual(phone.entries.flatMap((e) => (e.k === 'prompt' && !e.text.startsWith('/compact') ? [e.text] : [])));
      expect(typed.length, file).toBeGreaterThan(0);
    }
  });
});

describe('what changed since the last time', () => {
  const T0 = [prompt('Go', 0, { uuid: 'p' }), use('toolu_a', 'Bash', { command: 'ls' }, 1), use('toolu_b', 'Bash', { command: 'pwd' }, 1)];
  test('the rows added or changed alone, with their turn; nothing twice', () => {
    const m = read(T0);
    expect(m.takeChanged().map((p) => [p.turn.id, p.items.map((i) => i.id)])).toEqual([['p', ['toolu_a', 'toolu_b']]]);
    expect(m.takeChanged()).toEqual([]);
    m.push(result('toolu_b', '/x', { stdout: '/x', stderr: '' }, 2), 3);
    const [p, ...more] = m.takeChanged();
    expect(more).toEqual([]);
    expect(p!.items).toMatchObject([{ id: 'toolu_b', status: 'ok' }]);
    expect(p!.turn).toEqual({ id: 'p', at: T, prompt: { text: 'Go', command: null, images: [] }, end: null });
  });

  test('a turn begins once', () => {
    const m = read(T0);
    expect(m.takeChanged().map((p) => p.begins)).toEqual([true]);
    m.push(prompt('Next', 5, { uuid: 'q', parentUuid: 'p' }), 9);
    expect(m.takeChanged().map((p) => [p.turn.id, p.begins])).toEqual([['p', undefined], ['q', true]]);
    m.push(says([text('Yes.')], 6), 10);
    expect(m.takeChanged().map((p) => [p.turn.id, p.begins])).toEqual([['q', undefined]]);
  });

  test('patches put together give the same turns, whatever the lines read at a time', () => {
    for (const name of FIXTURES) for (const step of [1, 3]) {
      const lines = chat(name);
      const m = newModel();
      let turns: ChatTurn[] = [];
      for (let i = 0; i < lines.length; i += step) {
        lines.slice(i, i + step).forEach((l, j) => m.push(l, i + j));
        turns = applied(turns, structuredClone(m.takeChanged()));
      }
      expect(turns, `${name}, ${step} at a time`).toEqual(m.turns);
    }
  });

  test('a row handed out never changes afterwards', () => {
    const m = read(T0);
    const before = m.takeChanged()[0]!.items[0]!;
    m.push(result('toolu_a', 'x', { stdout: 'x', stderr: '' }, 2), 3);
    expect(before).toMatchObject({ status: 'running' });
  });
});

describe('a page that begins in the middle of a conversation', () => {
  test('a prompt whose parent isn\'t among its lines says where it goes on from', () => {
    const lines = chat('rewind');
    const from = lines.findIndex((l) => l.type === 'user' && JSON.stringify(l).includes('Say two.'));
    const m = newModel();
    lines.slice(from).forEach((l, i) => m.push(l, from + i));
    const three = lines.findIndex((l) => l.type === 'user' && JSON.stringify(l).includes('Say three.'));
    expect(m.takeBacks()).toEqual([{ at: from, parent: lines[from]!.parentUuid }, { at: three, parent: lines[three]!.parentUuid }]);
    expect(m.takeBacks()).toEqual([]);
    // Whoever reads the file finds that line and tells it: the turns between the two are out of the conversation.
    const parent = lines.findIndex((l) => l.uuid === lines[three]!.parentUuid);
    m.takeChanged();
    m.leave(parent, three);
    expect(tell(m.turns).filter((l) => l.includes('>'))).toEqual(['(left) > Say two.', '> Say three.']);
    expect(m.takeChanged().map((p) => [p.turn.id, p.turn.left, p.items])).toEqual([[m.turns[0]!.id, true, []]]);
  });

  test('what ends a call of an older page is kept for it, and changes its row there', () => {
    const lines = chat('agent');
    const over = lines.findIndex((l) => l.type === 'user' && JSON.stringify(l).includes('<task-notification>'));
    const [older, newer] = [newModel(), newModel()];
    lines.forEach((l, i) => (i < over ? older : newer).push(l, i));
    older.takeChanged();
    expect(tell(newer.turns)[1]).toContain('ended Look for the discounts');
    const loose = newer.takeLoose();
    expect(loose).toEqual([{ line: lines[over], pos: over }]);
    expect(older.settle(loose[0]!.line, loose[0]!.pos)).toBe(true);
    expect(older.takeChanged()[0]!.items).toMatchObject([{ k: 'agent', status: 'ok', steps: 1 }]);
    expect(older.turns).toHaveLength(1);
    // Nobody else's: it is told so, and nothing is added.
    expect(older.settle(lines[over], over)).toBe(false);
  });

  test('a command Claude stops later, with the call that stops it on another page', () => {
    const [older, newer] = [newModel(), newModel()];
    [prompt('Watch', 0), use('toolu_1', 'Bash', { command: 'npm run dev', run_in_background: true }, 1), result('toolu_1', 'Command running in background with ID: b1', { stdout: '', stderr: '', backgroundTaskId: 'b1' }, 2)].forEach((l, i) => older.push(l, i));
    [prompt('Stop it', 10), use('toolu_2', 'TaskStop', { task_id: 'b1' }, 11), result('toolu_2', '{}', { message: 'Stopped', task_id: 'b1', task_type: 'local_bash', command: 'npm run dev' }, 12)].forEach((l, i) => newer.push(l, i + 10));
    const loose = newer.takeLoose();
    expect(loose.map((l) => l.pos)).toEqual([12]);
    expect(older.settle(loose[0]!.line, 12)).toBe(true);
    expect(tell(older.turns)).toEqual(['> Watch', '  Bash stopped', '  = going on']);
    expect(older.settle(loose[0]!.line, 12)).toBe(false);
    expect(newer.turns[0]!.items).toMatchObject([{ what: { t: 'stop', what: 'npm run dev' }, status: 'ok' }]);
  });

  test('a list of tasks begun before it: named by the lines that made them', () => {
    const lines = chat('tasks');
    const [started, listed] = ['"in_progress"', '"name":"TaskList"'].map((words) => lines.findIndex((l) => l.type === 'assistant' && JSON.stringify(l).includes(words))) as [number, number];
    const m = newModel();
    lines.slice(started, listed).forEach((l, i) => m.push(l, started + i));
    expect(tell(m.turns)[1]).toBe('  ☑ Task #1');
    expect(m.nameless).toBe(true);
    // No line says what it is: not asked for again.
    const lost = newModel();
    lines.slice(started, listed).forEach((l, i) => lost.push(l, started + i));
    lost.recall([]);
    expect([lost.nameless, tell(lost.turns)[1]]).toEqual([false, '  ☑ Task #1']);
    m.takeChanged();
    m.recall(lines.slice(0, started));
    expect(m.nameless).toBe(false);
    expect(tell(m.turns)[1]).toBe('  ☑ Read the notes, ☐ Write the code, ☐ Test it');
    expect(m.takeChanged()[0]!.items).toMatchObject([{ k: 'todos' }]);
    // The whole list, where Claude asked for it, says as much.
    const whole = newModel();
    lines.slice(started).forEach((l, i) => whole.push(l, started + i));
    expect(whole.nameless).toBe(false);
    expect(tell(whole.turns)[1]).toBe('  ☑ Read the notes, ☐ Write the code, ☐ Test it');
  });

  test('the list of a turn is what it had to do: what was done before it is not there', () => {
    const task = (i: number, name: string, input: Line, r: unknown, s: number) => [use(`toolu_t${i}`, name, input, s), result(`toolu_t${i}`, 'ok', r, s)];
    const m = read([
      prompt('One', 0), ...task(1, 'TaskCreate', { subject: 'A' }, { task: { id: '1', subject: 'A' } }, 1), ...task(2, 'TaskCreate', { subject: 'B' }, { task: { id: '2', subject: 'B' } }, 1), ...task(3, 'TaskUpdate', { taskId: '1', status: 'completed' }, { success: true }, 2),
      prompt('Two', 9), ...task(4, 'TaskCreate', { subject: 'C' }, { task: { id: '3', subject: 'C' } }, 10), ...task(5, 'TaskUpdate', { taskId: '2', status: 'completed' }, { success: true }, 11), ...task(6, 'TaskUpdate', { taskId: '3', status: 'deleted' }, { success: true }, 11)
    ]);
    expect(tell(m.turns)).toEqual(['> One', '  ☑ A, ☐ B', '  = done, timed', '> Two', '  ☑ B', '  = going on']);
    // Taken up again, it is; looked at, the list is no row.
    [prompt('Three', 20), ...task(7, 'TaskUpdate', { taskId: '1', status: 'in_progress' }, { success: true }, 21), prompt('Four', 30), ...task(8, 'TaskList', {}, { tasks: [{ id: '1', subject: 'A', status: 'in_progress' }] }, 31)].forEach((l, i) => m.push(l, 100 + i));
    expect(tell(m.turns).slice(6)).toEqual(['> Three', '  ▸ A', '  = done, timed', '> Four', '  = going on']);
    const old = read([prompt('One', 0), use('toolu_w', 'TodoWrite', { todos: [{ content: 'A', status: 'in_progress', activeForm: 'x' }, { content: 'B', status: 'pending' }] }, 1), result('toolu_w', 'ok', {}, 1)]);
    expect(tell(old.turns)[1]).toBe('  ▸ A, ☐ B');
  });

  test('tasks are in the order of their numbers; older versions tell a number in words alone', () => {
    const made = (n: number) => [use(`toolu_n${n}`, 'TaskCreate', { subject: `Task ${n}` }, 1), result(`toolu_n${n}`, `Task #${n} created successfully: Task ${n}`, undefined, 1)];
    expect(tell(read([prompt('Go'), ...made(10), ...made(9)]).turns)[1]).toBe('  ☐ Task 9, ☐ Task 10');
  });

  test('a plan kept in a folder of the project, and changed by the person before the yes', () => {
    const file = '/Users/me/shop/docs/plans/build.md';
    const m = read([
      prompt('Plan it'), use('toolu_1', 'Write', { file_path: file, content: '# Build' }, 1), result('toolu_1', 'ok', { type: 'create', content: '# Build', structuredPatch: [] }, 1),
      use('toolu_2', 'ExitPlanMode', { plan: '# Build', planFilePath: file }, 2), result('toolu_2', 'User has approved your plan.', { plan: '# Build, then test', isAgent: false, filePath: file }, 9)
    ]);
    expect(m.turns[0]!.items).toMatchObject([{ what: { plan: true } }, { k: 'plan', md: '# Build, then test', status: 'ok' }]);
  });
});

describe('a conversation read in pieces', () => {
  test('a line that begins a turn whatever comes before it: a prompt, a command Claude takes up, what comes by itself; not what joins the turn going on', () => {
    const opens = (name: string, words: string) => opensTurn(chat(name).find((l) => (l.type === 'user' || l.type === 'attachment' || l.type === 'system') && JSON.stringify(l).includes(words)));
    expect([opens('watch', 'Watch the build.'), opens('tasks', '<command-message>tidy</command-message>'), opens('watch', '<event>step 1 of 2'), opens('peer', 'Another Claude session'), opens('scheduled', '"turnOrigin":"scheduled"'), opens('pictures', 'What is this?')]).toEqual([true, true, true, true, true, true]);
    expect([opens('stops', 'and then say hello'), opens('commands', '<bash-input>'), opens('commands', '<command-name>/effort'), opens('commands', 'compact_boundary'), opens('stops', '[Request interrupted by user]'), opens('watch', 'tool_result')]).toEqual([false, false, false, false, false, false]);
    expect([opensTurn(null), opensTurn('x'), opensTurn({ type: 'mode' }), opensTurn({ ...prompt('Go'), isSidechain: true })]).toEqual([false, false, false, false]);
  });

  test('a turn read in parts: each has what it answers and when that was said, and is told apart from a whole one', () => {
    const lines = [prompt('Go'), use('toolu_1', 'Bash', { command: 'x' }, 1), result('toolu_1', 'ok', { stdout: 'ok', stderr: '' }, 2), says([text('Half way.')], 3), says([text('Nearly.')], 4), says([text('Done.')], 6), ended(9, 9000)];
    const of = turnOf(lines[0])!;
    expect(of).toMatchObject({ prompt: { text: 'Go' }, at: Date.parse('2026-11-25T10:00:00.000Z'), queued: false });
    const parts = [[0, 3], [3, 4], [4, 5], [5, 7]].map(([from, to], i) => {
      const m = newModel();
      if (i > 0) m.inside(of);
      lines.slice(from, to).forEach((l, j) => m.push(l, from! + j));
      if (i < 3) m.goesOn();
      return m.turns;
    });
    expect(parts.map((turns) => turns.map((t) => [t.part, t.prompt?.text, t.at === of.at, t.items.length, t.end]))).toEqual([
      [['first', 'Go', true, 1, null]], [['middle', 'Go', true, 1, null]], [['middle', 'Go', true, 1, null]], [['last', 'Go', true, 1, { at: of.at! + 9000, ms: 9000, how: 'done' }]]
    ]);
    expect(new Set(parts.flat().map((t) => t.id)).size).toBe(4);
    // It had come to an end, and went on all the same: a hook had Claude do more.
    const m = read([lines[0], lines[3], ended(5, 100)]);
    m.goesOn();
    expect(m.turns[0]).toMatchObject({ part: 'first', end: null });
    newModel().goesOn();
  });

  test('a part of a turn that a prompt typed meanwhile began: its time is from when Claude took it up', () => {
    const queued = chat('stops').find((l) => l.type === 'attachment' && JSON.stringify(l).includes('and then say hello'))!;
    const of = turnOf(queued)!;
    expect(of).toMatchObject({ prompt: { text: 'and then say hello' }, queued: true });
    const m = newModel();
    m.inside({ ...of, taken: Date.parse('2026-11-25T10:00:02.000Z') });
    m.push(says([text('Hello.')], 5), 0);
    m.push(ended(9, 60_000), 1);
    expect(m.turns[0]).toMatchObject({ at: of.at, part: 'last', end: { ms: 7000 } });
    expect([turnOf(says([text('x')])), turnOf(ended(1, 9)), turnOf(null), turnOf(result('toolu_1', 'ok', undefined, 1))]).toEqual([null, null, null, null]);
  });

  test('what comes after the lines read is another turn: the last one is over', () => {
    const m = read([prompt('Go'), use('toolu_1', 'Bash', { command: 'x' }, 1), says([text('Hm.')], 5)]);
    m.over();
    expect(tell(m.turns)).toEqual(['> Go', '  Bash stopped', '  Hm.', '  = done, timed']);
    const was = m.turns[0]!.end;
    m.over();
    expect(m.turns[0]!.end).toEqual(was);
    newModel().over();
  });

  test('the lines a row was made of, to read it again whole: nothing of it cut', () => {
    const long = Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n');
    const lines = [prompt('Go', 0, { uuid: 'p1' }), use('toolu_1', 'Bash', { command: 'x', run_in_background: true }, 1), result('toolu_1', long, { stdout: long, stderr: '' }, 2), use('toolu_2', 'mcp__docs__search', { words: 'y'.repeat(5000) }, 3), result('toolu_2', [text('ok')], undefined, 4)];
    const m = newModel();
    lines.forEach((l, i) => m.push(l, i * 10));
    expect([m.placesOf('toolu_1'), m.placesOf('toolu_2'), m.placesOf('nobody')]).toEqual([[10, 20], [30, 40], []]);
    expect([m.placeOf('p1'), m.placeOf('nobody')]).toEqual([0, null]);
    expect(m.turns[0]!.items[0]).toMatchObject({ what: { out: { cut: true, lines: 300 } } });
    const whole = new ChatModel({ root: '/Users/me/shop', home: '/Users/me', whole: true });
    [1, 2, 3, 4].forEach((i) => whole.push(lines[i], i));
    const many = Array.from({ length: 900 }, (_, i) => `line ${i}`).join('\n');
    const answer = (o: object) => { const c = new ChatModel({ root: '', home: null, ...o }); [prompt('<command-name>/context</command-name>\n<command-message>context</command-message>\n<command-args></command-args>'), prompt(`<local-command-stdout>${many}</local-command-stdout>`)].forEach((l, i) => c.push(l, i)); return c.turns[0]!.items; };
    expect([answer({}), answer({ whole: true })]).toMatchObject([[{ note: { out: { lines: 900, cut: true } } }], [{ note: { out: { text: many, cut: false } } }]]);
    expect(whole.turns[0]!.items).toMatchObject([{ id: 'toolu_1', what: { out: { text: long, cut: false } } }, { id: 'toolu_2', what: { input: `words: ${'y'.repeat(5000)}` } }]);
  });

  test('an agent sent before the lines read is known by the name its reports give it', () => {
    const over = (o: string, s: number) => prompt(`<task-notification>\n<task-id>a1</task-id>${o}\n<status>completed</status>\n<summary>Agent "Build it" finished</summary>\n<result>Fine.</result>\n</task-notification>`, s);
    const write = (id: string, s: number) => [use(id, 'SendMessage', { to: 'a1', message: 'And?' }, s), result(id, '{}', { success: true, resumedAgentId: 'a1' }, s)];
    const to = (m: ChatModel) => m.turns.flatMap((t) => t.items).flatMap((i) => (i.k === 'tool' && i.what.t === 'message' ? [i.what.to] : []));
    // Not seen among them: the lines before say it.
    const far = newModel(), agent = 'a146f79db008a2653';
    [prompt('Go'), use('toolu_1', 'SendMessage', { to: agent, message: 'And?' }, 1), use('toolu_2', 'SendMessage', { to: 'reviewer', message: 'And?' }, 2)].forEach((l, i) => far.push(l, i + 100));
    expect([far.nameless, to(far)]).toEqual([true, [agent, 'reviewer']]);
    far.takeChanged();
    far.recall([use('toolu_0', 'Agent', { description: 'Build it', prompt: 'x' }, 1), result('toolu_0', 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: agent }, 2)]);
    expect([far.nameless, to(far)]).toEqual([false, ['Build it', 'reviewer']]);
    expect(far.takeChanged()).toMatchObject([{ items: [{ id: 'toolu_1' }] }]);
    // Nobody knows it: not asked for again.
    const lost = read([prompt('Go'), use('toolu_1', 'SendMessage', { to: agent, message: 'And?' }, 1)]);
    lost.recall([]);
    expect([lost.nameless, to(lost)]).toEqual([false, [agent]]);
    // Before its message, or in the answer to it.
    expect(to(read([over('', 1), ...write('toolu_1', 2)]))).toEqual(['Build it']);
    expect(to(read([prompt('Go'), ...write('toolu_1', 2)]))).toEqual(['a1']);
    expect(to(read([prompt('Go'), ...write('toolu_1', 2), over('\n<tool-use-id>toolu_1</tool-use-id>', 9)]))).toEqual(['Build it']);
  });
});

describe('what comes another way', () => {
  const queued = (a: Line, s = 0) => line({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', ...a } }, s);
  test('a message of another session, or a task that ended, while Claude works: in the turn that is going on', () => {
    const m = read([
      prompt('Go', 0), says([text('I go.')], 1), queued({ prompt: 'Another Claude session sent a message:\n<cross-session-message from="x" from-name="docs">\nReady.\n</cross-session-message>\n\nThis came from another Claude session.', isMeta: true, origin: { kind: 'peer', name: 'docs', body: 'Ready.' } }, 2),
      queued({ prompt: '<task-notification>\n<tool-use-id>toolu_x</tool-use-id>\n<status>failed</status>\n<summary>Background command "Build" failed with exit code 1</summary>\n</task-notification>', commandMode: 'task-notification' }, 3), says([text('Fine.')], 4)
    ]);
    expect(tell(m.turns)).toEqual(['> Go', '  I go.', '  * message from docs: Ready.', '  * ended Build failed 1 of toolu_x', '  Fine.', '  = going on']);
  });

  test('what is queued and is no prompt: a line for Claude alone, a command of bash mode', () => {
    const m = read([prompt('Go'), says([text('I go.')], 1), queued({ prompt: 'Stop hook feedback:\nGo on.', isMeta: true }, 2), queued({ prompt: 'ls -a', commandMode: 'bash' }, 2), says([text('Fine.')], 3)]);
    expect(tell(m.turns)).toEqual(['> Go', '  I go.', '  Fine.', '  = going on']);
  });

  test('a prompt taken up while a call still runs: the call goes on, and ends in its own place', () => {
    const m = read([prompt('Go'), use('toolu_1', 'Read', { file_path: '/a' }, 1), use('toolu_2', 'Bash', { command: 'x' }, 1), result('toolu_1', 'x', {}, 2), queued({ prompt: 'and this', origin: { kind: 'human' } }, 2), result('toolu_2', 'y', { stdout: 'y', stderr: '' }, 9), says([text('Both.')], 10)]);
    expect(tell(m.turns)).toEqual(['> Go', '  Read ok', '  Bash ok', '  = next, timed', '> and this', '  Both.', '  = going on']);
  });

  test('an agent written to while it waits for work of its own: over in both places, its answer where it was asked', () => {
    const told = (o: string, summary: string, report: string, s: number) => prompt(`<task-notification>\n<task-id>a1</task-id>${o}\n<status>completed</status>\n<summary>Agent "Build" ${summary}</summary>\n<result>${report}</result>\n</task-notification>`, s);
    const m = read([
      prompt('Go'), use('toolu_a', 'Agent', { description: 'Build' }, 1), result('toolu_a', 'Async agent launched successfully.', { isAsync: true, status: 'async_launched', agentId: 'a1' }, 1), told('\n<tool-use-id>toolu_a</tool-use-id>', 'is waiting on its own background work', 'I wait.', 5),
      use('toolu_s', 'SendMessage', { to: 'a1', message: 'And the log?' }, 6), result('toolu_s', '{}', { success: true, message: 'Resuming agent a1', resumedAgentId: 'a1' }, 6), told('\n<tool-use-id>toolu_s</tool-use-id>', 'finished', 'In build.log.', 9)
    ]);
    expect(m.turns.flatMap((t) => t.items).filter((i) => i.k === 'agent' || i.k === 'tool')).toMatchObject([{ status: 'ok', report: 'I wait.' }, { status: 'ok', what: { to: 'Build', report: 'In build.log.' } }]);
  });

  test('an answer is of the command just before it, or of none', () => {
    const local = (name: string, s: number) => prompt(`<command-name>${name}</command-name>\n<command-message>${name.slice(1)}</command-message>\n<command-args></command-args>`, s);
    const out = (words: string, s: number) => prompt(`<local-command-stdout>${words}</local-command-stdout>`, s);
    const compacted = line({ type: 'system', subtype: 'compact_boundary', parentUuid: null, compactMetadata: { trigger: 'manual', preTokens: 5, postTokens: 1 } }, 3);
    expect(tell(read([local('/vim', 1), local('/clear', 2), out('Cleared', 2)]).turns)).toEqual(['> -', '  * /vim = -', '  * clear', '  = going on']);
    expect(tell(read([local('/vim', 1), compacted, local('/compact', 4), out('Compacted', 4)]).turns)).toEqual(['> -', '  * /vim = -', '  * compact asked 5 > 1', '  = going on']);
  });

  test('back to a prompt with nothing after it: that one stays, what came after it is left', () => {
    const m = read([prompt('One', 0, { uuid: 'p1', parentUuid: null }), prompt('Two', 5, { uuid: 'p2', parentUuid: 'p1' }), prompt('Three', 9, { uuid: 'p3', parentUuid: 'p1' })]);
    expect(tell(m.turns).filter((l) => l.includes('>'))).toEqual(['> One', '(left) > Two', '> Three']);
  });

  test('a message whose text is only in what Claude reads; one of a channel', () => {
    const m = read([
      prompt('Another Claude session sent a message:\n<agent-message from="api">\nReady <b>now</b>.\n</agent-message>\n\nThis came from an agent.', 0, { isMeta: true, origin: { kind: 'peer' } }), says([text('Ok.')], 1), line({ type: 'system', subtype: 'turn_duration', durationMs: 900 }, 1),
      prompt('<channel source="plugin:chat:chat" user="me">\nHow is it going?\n</channel>', 5, { isMeta: true, origin: { kind: 'channel', server: 'plugin:chat:chat' } }), says([text('Well.')], 6)
    ]);
    expect(tell(m.turns)).toEqual(['> -', '  * message from api: Ready <b>now</b>.', '  Ok.', '  = done, timed', '> -', '  * message from chat: How is it going?', '  Well.', '  = going on']);
  });

  test('a picture with no words is a prompt; a picture of another kind is left out', () => {
    const picture = (media_type: string) => ({ type: 'image', source: { type: 'base64', media_type, data: 'AAAA' } });
    const m = read([prompt([picture('image/jpeg'), picture('image/svg+xml')], 0, { uuid: 'p', origin: { kind: 'human' } }), says([text('A cat.')], 1)]);
    expect(m.turns[0]!.prompt).toEqual({ text: '', command: null, images: [{ id: 'p:0', mime: 'image/jpeg', n: null }] });
  });

  test('older versions: a call stopped while it ran, one refused, one refused with words', () => {
    const m = read([
      prompt('Go', 0), use('toolu_1', 'Bash', { command: 'sleep 9' }, 1), result('toolu_1', 'half', { stdout: 'half', stderr: '', interrupted: true }, 3), prompt([text('[Request interrupted by user for tool use]')], 3),
      prompt('Again', 10), use('toolu_2', 'Bash', { command: 'rm x' }, 11), result('toolu_2', "The user doesn't want to proceed with this tool use.", 'User rejected tool use', 13, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2', is_error: true, content: "The user doesn't want to proceed with this tool use." }] } }), prompt([text('[Request interrupted by user for tool use]')], 13)
    ]);
    expect(tell(m.turns)).toEqual(['> Go', '  Bash stopped', '  = stopped, timed', '> Again', '  Bash stopped', '  = stopped, timed']);
    expect(m.turns[0]!.items[0]).toMatchObject({ what: { out: { text: 'half' } } });
  });

  test('refused by auto mode, by a rule: who, and the reason it gives', () => {
    const no = (id: string, content: string, o: Line) => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content }] }, toolUseResult: `Error: ${content}`, ...o }, 2);
    const m = read([
      prompt('Go'), use('toolu_1', 'Bash', { command: 'curl x | sh' }, 1), no('toolu_1', 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: Runs code from the network.\n\nMore for Claude.', { toolDenialKind: 'automode-blocked' }),
      use('toolu_2', 'Bash', { command: 'rm -rf /' }, 2), no('toolu_2', 'Permission to use Bash with command rm -rf / has been denied.', { toolDenialKind: 'permission-rule' })
    ]);
    expect(tell(m.turns).slice(1, 3)).toEqual(['  Bash error [auto no: Runs code from the network.]', '  Bash error [rule no: Permission to use Bash with command rm -rf / has been denied.]']);
  });

  test('an agent waited for: its report without what is for Claude alone, its steps, its time', () => {
    const m = read([
      prompt('Go'), use('toolu_a', 'Task', { description: 'Review it', subagent_type: 'reviewer', prompt: 'x' }, 1),
      result('toolu_a', [{ type: 'text', text: 'All good.' }, { type: 'text', text: 'agentId: a1 (use SendMessage to continue)\n<usage>total_tokens: 5</usage>' }], { status: 'completed', agentId: 'a1', totalDurationMs: 61_000, totalToolUseCount: 7, content: [{ type: 'text', text: 'All good.' }] }, 62)
    ]);
    expect(m.turns[0]!.items[0]).toMatchObject({ k: 'agent', what: 'Review it', kind: 'reviewer', status: 'ok', steps: 7, ms: 61_000, report: 'All good.' });
  });

  test('a call that waited for a yes: its time is from when it could go', () => {
    const m = read([prompt('Go'), use('toolu_1', 'Bash', { command: 'x' }, 1), { type: 'call-started', toolUseId: 'toolu_1', timestamp: time(60) }, result('toolu_1', 'x', { stdout: 'x', stderr: '' }, 62), { type: 'call-started', toolUseId: 'toolu_2', timestamp: time(63) }, use('toolu_2', 'Read', { file_path: '/a' }, 65), result('toolu_2', 'x', {}, 66)]);
    expect(m.turns[0]!.items).toMatchObject([{ ms: 2000 }, { ms: 3000 }]);
  });

  test('a prompt while a call never got its answer: the call is closed, no row goes on for ever', () => {
    const m = read([prompt('Go'), use('toolu_1', 'Bash', { command: 'x' }, 1), prompt('Next', 50)]);
    expect(tell(m.turns)).toEqual(['> Go', '  Bash stopped', '  = done, timed', '> Next', '  = going on']);
    // The session ended there and was taken up again: how it went isn't known.
    const again = read([prompt('Go'), use('toolu_1', 'Bash', { command: 'x' }, 1), says([text('No response requested.')], 90, { message: { role: 'assistant', model: '<synthetic>', content: [text('No response requested.')] } })]);
    expect(tell(again.turns)).toEqual(['> Go', '  Bash lost', '  = lost, timed']);
  });

  test('Claude going on after an end opens the turn again; the end after it is the one that counts', () => {
    const m = read([prompt('Go', 0), says([text('API Error: too long')], 1, { isApiErrorMessage: true, error: 'max_output_tokens' }), prompt('Output token limit hit. Resume directly.', 1, { isMeta: true }), says([text('And so on.')], 5), line({ type: 'system', subtype: 'turn_duration', durationMs: 5100 }, 5)]);
    expect(tell(m.turns)).toEqual(['> Go', '  * other: API Error: too long', '  And so on.', '  = done, timed']);
  });

  test('a compaction by itself, in the middle of the work', () => {
    const m = read([prompt('Go', 0), says([text('One.')], 1), line({ type: 'system', subtype: 'compact_boundary', parentUuid: null, compactMetadata: { trigger: 'auto', preTokens: 180_000, postTokens: 9000, durationMs: 21_000 } }, 30), prompt('This session is being continued…', 30, { isCompactSummary: true }), says([text('Two.')], 40)]);
    expect(tell(m.turns)).toEqual(['> Go', '  One.', '  * compact by itself 180000 > 9000, timed', '  Two.', '  = going on']);
  });
});

test('lines of another shape than the ones known never break the reading: at most they add nothing', () => {
  let x = 11;
  const random = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return Math.floor((x / 0x7fffffff) * n) % n; };
  const ODD = [null, 7, -1, 'x', '', true, [], {}, [null], [7], ['x'], [[]], { type: 'x' }, { text: 7 }, [{ type: 'text' }], [{ type: 'tool_result' }], [{ type: 'tool_use' }], [{ type: 'image' }]];
  /** A copy with one thing in it changed, dropped or of another type. */
  const changed = (v: unknown): unknown => {
    if (typeof v !== 'object' || v === null || (Object.keys(v).length === 0)) return ODD[random(ODD.length)];
    const keys = Object.keys(v), key = keys[random(keys.length)]!, out: Record<string, unknown> = Array.isArray(v) ? [...v] as never : { ...v };
    if (random(3) > 0) out[key] = changed(out[key]); else if (random(2) > 0) out[key] = ODD[random(ODD.length)]; else delete out[key];
    return out;
  };
  for (const name of FIXTURES) {
    const lines = chat(name);
    for (let round = 0; round < 60; round++) {
      const odd = lines.map((l) => (random(4) === 0 ? changed(l) : l));
      const m = newModel();
      const read = () => { odd.forEach((l, i) => { m.push(l, i); if (random(9) === 0) m.settle(l, i); }); m.recall(odd.slice(0, random(odd.length))); m.takeBacks(); m.takeLoose(); m.over(); return m.takeChanged(); };
      expect(read, `${name}, round ${round}`).not.toThrow();
      expect(new Set(m.turns.map((t) => t.id)).size).toBe(m.turns.length);
    }
  }
});
