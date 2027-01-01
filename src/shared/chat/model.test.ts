import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { took } from '../../../tests/support/in-time';
import { clean } from '../companion/chat';
import { ConversationParser } from '../conversation/parse';
import type { Given } from './asks';
import { ChatModel, opensTurn, turnOf } from './model';
import { applied } from './patch';
import type { ChatItem, ChatNote, ChatTurn } from './types';

type Line = Record<string, unknown>;
const linesOf = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Line);
/** Recorded from Claude Code 2.1.358 with a scripted model (tests/fixtures/chat/README.md). */
const chat = (name: string) => linesOf(`tests/fixtures/chat/${name}.jsonl`);
const FIXTURES = ['agent', 'answered', 'background', 'cleared', 'commands', 'crash', 'errors', 'hooks', 'hookwords', 'peer', 'permissions', 'pictures', 'plan', 'questions', 'rewind', 'scheduled', 'stops', 'tasks', 'team', 'watch', 'work'];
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

  test('what was pasted in a prompt is told apart, also in one that went in while Claude worked', () => {
    const log = 'one\ntwo\nthree\nfour', told = `Look at this: \n\n<pasted_content id="3c1f">\n${log}\n</pasted_content id="3c1f">\n\n and tell me\n`;
    const m = read([prompt(told), line({ type: 'attachment', attachment: { type: 'queued_command', prompt: `<system-reminder>x</system-reminder>${told}`, commandMode: 'prompt', origin: { kind: 'human' } } }, 2), prompt('Go on', 3)]);
    const its = { text: `Look at this: ${log} and tell me`, pasted: [{ from: 14, to: 14 + log.length }], command: null, images: [] };
    expect(m.turns.map((t) => t.prompt)).toEqual([its, its, { text: 'Go on', command: null, images: [] }]);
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

  test('the pictures of a command come with what it has to say to Claude, in a line of its own behind it', () => {
    const image = (data: string) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }), asked = (args: string) => prompt(`<command-message>tidy</command-message>\n<command-name>/tidy</command-name>\n<command-args>${args}</command-args>`);
    const its = (o: Line = {}) => prompt([image('A'), image('B'), text('Tidy the cart [Image #3] [Image #4] and say so.')], 0, { uuid: 'its', isMeta: true, ...o });
    const m = read([asked('the cart [Image #3] [Image #4]')]);
    m.takeChanged();
    m.push(its(), 1);
    const images = [{ id: 'its:0', mime: 'image/png', n: 3 }, { id: 'its:1', mime: 'image/png', n: 4 }];
    expect(m.takeChanged()).toMatchObject([{ turn: { prompt: { text: '/tidy the cart [Image #3] [Image #4]', command: { name: '/tidy' }, images } }, items: [] }]);
    // Not those of a line that says where they came from, nor of one that comes later or behind words.
    m.push(prompt([image('C')], 1, { isMeta: true }), 2);
    expect(m.turns[0]!.prompt!.images).toEqual(images);
    for (const lines of [[asked('it'), says([text('Done.')], 1), its()], [prompt('Look'), its()], [asked('it'), ended(1, 10), its()], [asked('it'), its({ isMeta: false })]]) expect(read(lines).turns[0]!.prompt!.images).toEqual([]);
    expect(read([its()]).turns).toEqual([]);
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

  test('answered from the chat, on a hook’s line: its rows say who let it go, and what was said with a No', () => {
    const lines = chat('answered'), calls = lines.flatMap((l) => ((l.message as { content?: unknown })?.content as { type?: string; id?: string; name?: string }[] | undefined ?? []).flatMap?.((b) => (b.type === 'tool_use' && b.name !== 'Write' ? [b.id!] : [])) ?? []);
    const given: Given[] = ['once', 'always', 'no', 'no', 'decide', 'change', 'acceptEdits'], outline = (answers?: Map<string, Given>) => tell(read(lines, new ChatModel({ root: '/Users/me/shop', home: '/Users/me', answers })).turns);
    expect(outline(new Map(calls.map((id, i) => [id, given[i]!])))).toEqual([
      '> Fill the shop with sample orders.', '  Bash ok [you once]', '  Filled.', '  = done, timed', '> Once more.', '  Bash ok [you always]', '  Filled again.', '  = done, timed',
      '> Now start over.', '  Bash error [you no: I need them, use another shop.]', '  I keep them.', '  = done, timed', '> Start over, really.', '  Bash error [you no]', '  = stopped, timed',
      '> Which tests do I write?', '  asks Which tests first? / How many? ok: Decide yourself / Decide yourself', '  The totals, a few.', '  = done, timed',
      '> Plan two discount tiers. Keep it short.', '  I write it down.', '  Write ok', '  plan # Discount tiers error: Two tiers are enough.', '  plan # Discount tiers ok', '  I begin.', '  = done, timed'
    ]);
    // With nobody to say it, a Yes has no line; a No with words tells by itself whose it is.
    expect(outline().filter((l) => l.startsWith('  Bash') || l.startsWith('  plan'))).toEqual([
      '  Bash ok', '  Bash ok', '  Bash error [you no: I need them, use another shop.]', expect.stringMatching(/^ {2}Bash error because The user doesn't want to proceed/), '  plan # Discount tiers error: Two tiers are enough.', '  plan # Discount tiers ok'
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
      '> Keep this text: Line one of a text.\nLine two of it.\nLine three of it.\nLine four.', '> Look at @hello.txt'
    ]);
    expect(turns[3]!.prompt!.pasted).toEqual([{ from: 16, to: 80 }]);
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

describe('what a turn changed, once it is over', () => {
  const patch = (...lines: string[]) => ({ structuredPatch: [{ oldStart: 1, newStart: 1, lines }] });
  const edit = (id: string, path: string, lines: string[], s: number) => [use(id, 'Edit', { file_path: path, old_string: 'x', new_string: 'y' }, s), result(id, 'ok', patch(...lines), s)];
  const bash = (id: string, command: string, r: Line, s: number, o: Line = {}) => [use(id, 'Bash', { command }, s), result(id, String(r.stdout ?? ''), { stdout: '', stderr: '', interrupted: false, ...r }, s, { cwd: '/Users/me/shop', ...o })];
  const tests = (id: string, stdout: string, s: number) => bash(id, 'npm test', { stdout }, s);
  const did = (lines: readonly unknown[], m = newModel()) => read(lines, m).turns.map((t) => t.did);
  const files = (m: ChatModel) => m.turns.map((t) => t.did?.files.map((f) => `${f.path.replace('/Users/me/shop/', '')} +${f.added} -${f.removed}${f.unsure ? ' ?' : ''}`) ?? null);

  test('each file once, with all its lines, whether Claude edited it, made it, or a command of its own changed it', () => {
    const lines = [
      prompt('Go'), ...edit('t1', '/Users/me/shop/a.ts', [' a', '-b', '+c', '+d'], 1), ...edit('t2', '/Users/me/shop/a.ts', ['+e'], 2),
      use('t3', 'Write', { file_path: '/Users/me/shop/new.ts', content: 'x\ny\n' }, 3), result('t3', 'ok', { type: 'create', content: 'x\ny\n', structuredPatch: [] }, 3),
      ...bash('t4', "sed -i '' s/a/b/ b.ts", { bashEditDiff: { files: [{ filePath: '/Users/me/shop/b.ts', hunks: [{ lines: ['-a', '+b'] }] }], changedFiles: ['/Users/me/shop/b.ts', '/Users/me/shop/c.ts'] } }, 4),
      use('t5', 'Edit', { file_path: '/Users/me/shop/no.ts' }, 5), line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't5', content: 'no match', is_error: true }] } }, 5)
    ];
    const m = read(lines);
    // Nothing is said before its end: it changes at every step.
    expect(m.turns[0]).not.toHaveProperty('did');
    read([ended(9, 9000)], m);
    // Another may have changed the one its command doesn't name.
    expect(files(m)).toEqual([['a.ts +3 -1', 'new.ts +2 -0', 'b.ts +1 -1', 'c.ts +null -null ?']]);
    expect(m.turns[0]!.did!.tests).toBeNull();
  });

  test('its last tests, and whether a file changed after them', () => {
    const go = [prompt('Go'), ...tests('t1', 'Tests  1 failed | 3 passed (4)', 1), ...edit('e1', '/Users/me/shop/a.ts', ['+x'], 2)];
    expect(did([...go, ended(3, 3000)])).toMatchObject([{ tests: { ok: false, passed: 3, failed: 1, stale: true } }]);
    expect(did([...go, ...tests('t2', 'Tests  4 passed (4)', 3), ended(4, 4000)])[0]!.tests).toEqual({ ok: true, passed: 4 });
    // The command that changes it and tests it, all in one.
    const both = { stdout: 'Tests  4 passed (4)', bashEditDiff: { files: [{ filePath: '/Users/me/shop/a.ts', hunks: [{ lines: ['+a'] }] }] } };
    expect(did([prompt('Go'), ...bash('t1', "sed -i '' s/a/b/ a.ts && npm test", both, 1), ended(3, 3000)])[0]).toEqual({ files: [{ path: '/Users/me/shop/a.ts', added: 1, removed: 0 }], tests: { ok: true, passed: 4 } });
    // Only tests: still something to say.
    expect(did([prompt('Go'), ...tests('t1', 'Tests  4 passed (4)', 1), ended(3, 3000)])).toEqual([{ files: [], tests: { ok: true, passed: 4 } }]);
  });

  test('a turn that changed nothing, and tested nothing, has nothing to say', () => {
    expect(did([prompt('Go'), ...bash('t1', 'ls', { stdout: 'a.ts' }, 1), says([text('Two files.')], 2), ended(3, 3000)])).toEqual([undefined]);
  });

  test("tests stopped halfway went neither well nor badly: not for their row, nor for the turn", () => {
    const stopped = [use('t1', 'Bash', { command: 'npm test' }, 1), result('t1', 'x', { stdout: 'x', stderr: '', interrupted: true }, 2)];
    const m = read([prompt('Go'), ...stopped, ended(3, 3000)]);
    expect(m.turns[0]).toMatchObject({ items: [{ status: 'stopped', what: { t: 'run', tests: null, exit: null } }] });
    expect(m.turns[0]).not.toHaveProperty('did');
    // The ones before them do.
    expect(did([prompt('Go'), ...tests('t0', 'Tests  4 passed (4)', 0), ...stopped, ended(3, 3000)])[0]!.tests).toEqual({ ok: true, passed: 4 });
  });

  test('tests left in the background: how they went once it is told, also after the turn', () => {
    const over = (status: string, words: string) => prompt(`<task-notification>\n<task-id>x1</task-id>\n<tool-use-id>t1</tool-use-id>\n<status>${status}</status>\n<summary>Background command "e2e" ${words}</summary>\n</task-notification>`, 60);
    const go = [prompt('Go'), use('t1', 'Bash', { command: 'npm run e2e', run_in_background: true }, 1), result('t1', '', { stdout: '', backgroundTaskId: 'x1' }, 1), ended(3, 3000)];
    expect(did(go)[0]!.tests).toEqual({ ok: null });
    expect(did([...go, over('completed', 'completed (exit code 0)')])[0]!.tests).toEqual({ ok: true });
    expect(did([...go, over('failed', 'failed with exit code 1')])[0]!.tests).toEqual({ ok: false });
    expect(did([...go, over('killed', 'was stopped')])[0]!.tests).toEqual({ ok: null });
    // Others ran after them.
    const more = [...go.slice(0, 3), ...tests('t2', 'Tests  4 passed (4)', 2), ended(3, 3000)];
    expect(did([...more, over('failed', 'failed with exit code 1')])[0]!.tests).toEqual({ ok: true, passed: 4 });
    // Said on another page.
    const m = read(go), late = newModel();
    late.push(over('failed', 'failed with exit code 1'), 100);
    m.takeChanged();
    for (const l of late.takeLoose()) m.settle(l.line, l.pos);
    expect(m.takeChanged()).toMatchObject([{ turn: { did: { tests: { ok: false } } } }]);
  });

  test("its plans, its notes and what it keeps in the temporary folder are Claude's own; a project in there is the person's", () => {
    const paths = ['/Users/me/shop/a.ts', '/Users/me/other/b.ts', '/Users/me/.claude/plans/quiet-river.md', '/Users/me/.claude_work/projects/-Users-me-shop/memory/x.md', '/private/tmp/claude-501/x/scratchpad/try.mjs', '/tmp/x.py', '/var/folders/a/b/T/x.txt', '/Users/me/.claude/CLAUDE.md'];
    const lines = [prompt('Go'), ...paths.flatMap((p, i) => edit(`t${i}`, p, ['+x'], 1)), ended(3, 3000)];
    expect(did(lines)[0]!.files.map((f) => f.path)).toEqual(['/Users/me/shop/a.ts', '/Users/me/other/b.ts', '/Users/me/.claude/CLAUDE.md']);
    expect(did(lines, new ChatModel({ root: '/private/tmp/claude-501/x/scratchpad', home: '/Users/me' }))[0]!.files.map((f) => f.path)).toContain('/private/tmp/claude-501/x/scratchpad/try.mjs');
    expect(did([prompt('Go'), ...edit('t1', '/tmp/x.py', ['+x'], 1), ended(3, 3000)])).toEqual([undefined]);
  });

  test('a turn taken up again after its end says it anew at the next one', () => {
    const m = read([prompt('Go'), ...edit('t1', '/Users/me/shop/a.ts', ['+x'], 1), ended(2, 2000)]);
    expect(files(m)).toEqual([['a.ts +1 -0']]);
    read([says([text('One more.')], 3)], m);
    expect(files(m)).toEqual([null]);
    read(edit('t2', '/Users/me/shop/b.ts', ['+x'], 3), m);
    expect(files(m)).toEqual([null]);
    read([ended(4, 4000)], m);
    expect(files(m)).toEqual([['a.ts +1 -0', 'b.ts +1 -0']]);
  });

  test('a call that ends once the next prompt was taken up is of the turn that made it', () => {
    const [made, over] = edit('t1', '/Users/me/shop/a.ts', ['+x'], 1);
    const m = read([prompt('One'), made, line({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'Two', commandMode: 'prompt', origin: { kind: 'human' } } }, 2)]);
    expect([m.turns[0]!.end!.how, ...files(m)]).toEqual(['next', null, null]);
    read([over], m);
    expect(files(m)).toEqual([['a.ts +1 -0'], null]);
  });

  describe('told by who watches the files', () => {
    const go = [prompt('One', 0), ...edit('t1', '/Users/me/shop/a.ts', ['+x'], 1), ended(10, 10_000), prompt('Two', 20), ...bash('t2', 'make gen', { bashEditDiff: { files: [{ filePath: '/Users/me/shop/gen.ts', hunks: [{ lines: ['+a', '+b'] }] }] } }, 21), ended(30, 10_000)];
    const told = (path: string, s: number, unsure?: true) => ({ path: `/Users/me/shop/${path}`, at: T + s * 1000, ...(unsure ? { unsure } : {}) });

    test('a file is of the turn at work as it changed; one Claude edited is said already; a doubt is over once they know', () => {
      const m = read(go);
      expect(files(m)).toEqual([['a.ts +1 -0'], ['gen.ts +2 -0 ?']]);
      m.takeChanged();
      expect([told('a.ts', 1), told('view.ts', 2), told('gen.ts', 21), told('dev.log', 25, true)].map((t) => m.changedBy(t))).toEqual([true, true, true, true]);
      expect(files(m)).toEqual([['a.ts +1 -0', 'view.ts +null -null'], ['gen.ts +2 -0', 'dev.log +null -null ?']]);
      expect(m.takeChanged().map((p) => [p.turn.prompt?.text, p.items])).toEqual([['One', []], ['Two', []]]);
      // Said again it is no news; nor is a doubt about what Claude itself edited, or was surely changed before.
      m.changedBy(told('view.ts', 2));
      m.changedBy(told('a.ts', 3, true));
      m.changedBy(told('view.ts', 4, true));
      expect(m.takeChanged()).toEqual([]);
    });

    test('one changed before the first turn read is of none of them', () => {
      const m = newModel();
      expect(m.changedBy(told('x.ts', 5))).toBe(false);
      read(go.slice(4), m);
      expect([m.changedBy(told('x.ts', 5)), files(m)]).toEqual([false, [['gen.ts +2 -0 ?']]]);
    });

    test('after the tests, one that surely changed makes them old; a doubt does not', () => {
      const m = read([prompt('One', 0), ...tests('t1', 'Tests  4 passed (4)', 5), ended(10, 10_000)]);
      m.changedBy(told('b.ts', 8, true)); m.changedBy(told('a.ts', 2));
      expect(m.turns[0]!.did!.tests).toEqual({ ok: true, passed: 4 });
      m.changedBy(told('a.ts', 9));
      expect(m.turns[0]!.did!.tests).toEqual({ ok: true, passed: 4, stale: true });
    });

    test('a turn typed while Claude worked begins when it is taken up', () => {
      const queued = line({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'And then', commandMode: 'prompt', origin: { kind: 'human' } } }, 2);
      const m = read([prompt('One', 0), ...bash('t1', 'make', {}, 8), queued, says([text('Done.')], 12), ended(13, 13_000)]);
      m.changedBy(told('a.ts', 5)); m.changedBy(told('b.ts', 10));
      expect(files(m)).toEqual([['a.ts +null -null'], ['b.ts +null -null']]);
    });
  });

  describe('done somewhere else', () => {
    const agents = { tests: 'agent-a89bd400aeba1cec2', notes: 'agent-ab26865eddd1c258b' };
    const transcript = (id: string) => linesOf(`tests/fixtures/chat/work/subagents/${id}.jsonl`);
    const at = (l: Line) => Date.parse(String(l.timestamp));

    test("an agent's transcript counts for the turn that sent it, one its agent sent too; what it does once written to again, for the turn that wrote", () => {
      const m = read(chat('work'));
      expect(files(m)).toEqual([['src/cart.ts +2 -1'], null, null, null]);
      const [first, again, ...none] = m.takeElsewhere();
      expect([none, first!.agent, first!.from, again!.agent]).toEqual([[], agents.tests.slice(6), null, agents.tests.slice(6)]);
      m.takeChanged();
      const lines = transcript(agents.tests);
      for (const l of lines) (at(l) < again!.from! ? first : again)!.tally.push(l);
      first!.read(); again!.read();
      expect(files(m)).toEqual([['src/cart.ts +2 -1', 'src/cart.test.ts +3 -0'], null, ['src/cart.test.ts +1 -0'], null]);
      expect(m.turns.map((t) => t.did?.tests)).toEqual([{ ok: true, passed: 3 }, undefined, { ok: true, passed: 4 }, undefined]);
      expect(m.takeChanged().map((p) => p.turn.prompt?.text)).toEqual(['Rename the tiers.', 'One more test, please.']);
      // The agent of the agent.
      const [notes, ...rest] = m.takeElsewhere();
      expect([rest, notes!.agent]).toEqual([[], agents.notes.slice(6)]);
      for (const l of transcript(agents.notes)) notes!.tally.push(l);
      notes!.read();
      expect(files(m)[0]).toEqual(['src/cart.ts +2 -1', 'src/cart.test.ts +3 -0', 'NOTES.md +3 -0']);
      expect(m.takeElsewhere()).toEqual([]);
    });

    test('an agent at work says how many steps it made; one stopped, how long it took', () => {
      const sent = [prompt('Go'), use('t1', 'Agent', { description: 'Look' }, 1), result('t1', 'Async agent launched successfully.', { isAsync: true, status: 'async_launched', agentId: 'a1' }, 1)];
      const row = (m: ChatModel) => m.turns[0]!.items.find((i) => i.id === 't1');
      const m = read(sent), [agent] = m.takeElsewhere();
      m.takeChanged();
      for (const l of [prompt('SUBWORK', 1, { isSidechain: true, agentId: 'a1' }), ...bash('x1', 'ls', {}, 3), ...bash('x2', 'ls', {}, 5)]) agent!.tally.push(l);
      agent!.read();
      expect(row(m)).toMatchObject({ status: 'running', steps: 2, ms: null });
      expect(m.takeChanged()).toMatchObject([{ items: [{ id: 't1' }] }]);
      agent!.read();
      expect(m.takeChanged()).toEqual([]);
      for (const l of bash('x3', 'ls', {}, 6)) agent!.tally.push(l);
      agent!.read();
      expect(row(m)).toMatchObject({ status: 'running', steps: 3, ms: null });
      read([use('t2', 'TaskStop', { task_id: 'a1' }, 7), result('t2', '{}', { message: 'Stopped', task_id: 'a1', task_type: 'local_agent' }, 7)], m);
      agent!.read();
      expect(row(m)).toMatchObject({ status: 'stopped', steps: 3, ms: 5000 });
      // Its last lines may come a moment later.
      for (const l of bash('x4', 'ls', {}, 7)) agent!.tally.push(l);
      agent!.read();
      expect(row(m)).toMatchObject({ steps: 4, ms: 6000 });
      // It waits for work of its own, and goes on: Claude Code's count is of that moment.
      const waits = read([...sent, prompt('<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>t1</tool-use-id>\n<summary>Agent "Look" is waiting on its own background work</summary>\n<usage><tool_uses>1</tool_uses><duration_ms>900</duration_ms></usage>\n</task-notification>', 9)]);
      const [going] = waits.takeElsewhere();
      for (const l of [...bash('x1', 'ls', {}, 3), ...bash('x2', 'ls', {}, 12)]) going!.tally.push(l);
      going!.read();
      expect(row(waits)).toMatchObject({ status: 'running', steps: 2, ms: null });
      // Its own word about it counts more.
      const told = read([...sent, prompt('<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>t1</tool-use-id>\n<status>completed</status>\n<summary>Agent "Look" finished</summary>\n<result>Found.</result>\n<usage><tool_uses>7</tool_uses><duration_ms>900</duration_ms></usage>\n</task-notification>', 9)]);
      const [late] = told.takeElsewhere();
      for (const l of bash('x1', 'ls', {}, 3)) late!.tally.push(l);
      late!.read();
      expect(row(told)).toMatchObject({ status: 'ok', steps: 7, ms: 900 });
    });

    test("its own tests in the background, told among its own lines", () => {
      const m = read([prompt('Go'), use('t1', 'Agent', { description: 'Test it' }, 1), result('t1', 'Done.', { status: 'completed', agentId: 'a1', totalToolUseCount: 1, totalDurationMs: 9 }, 9), ended(10, 9000)]);
      const [agent] = m.takeElsewhere();
      const notice = '<task-notification>\n<tool-use-id>x1</tool-use-id>\n<status>failed</status>\n<summary>Background command "e2e" failed with exit code 1</summary>\n</task-notification>';
      for (const l of [use('x1', 'Bash', { command: 'npm run e2e', run_in_background: true }, 2), result('x1', '', { stdout: '', backgroundTaskId: 'x' }, 2)]) agent!.tally.push(l);
      agent!.read();
      expect(m.turns[0]!.did!.tests).toEqual({ ok: null });
      // Its own words about one are no notice.
      agent!.tally.push(says([text(`I wait for this:\n${notice}`)], 7));
      agent!.read();
      expect(m.turns[0]!.did!.tests).toEqual({ ok: null });
      agent!.tally.push(prompt(`[SYSTEM NOTIFICATION - NOT USER INPUT]\nIt is no message of the user.\n\n${notice}`, 8, { isMeta: true }));
      agent!.read();
      expect(m.turns[0]!.did!.tests).toEqual({ ok: false });
    });

    test('a turn read in parts says it once, on the last: what it did on the ones before counts there', () => {
      const lines = [prompt('Go'), ...edit('t1', '/Users/me/shop/a.ts', ['+x'], 1), use('t2', 'Agent', { description: 'Look' }, 2), result('t2', 'Done.', { status: 'completed', agentId: 'a1' }, 2), use('t3', 'Edit', { file_path: '/Users/me/shop/b.ts' }, 3), ...edit('t4', '/Users/me/shop/c.ts', ['+x'], 4), result('t3', 'ok', patch('+y', '+z'), 5), ended(6, 6000)];
      const cut = 6, last = newModel();
      last.inside(turnOf(lines[0])!);
      lines.slice(cut).forEach((l, i) => last.push(l, cut + i));
      expect(files(last)).toEqual([['c.ts +1 -0']]);
      const [before, ...none] = last.takeElsewhere();
      expect([none, before!.agent, before!.from]).toEqual([[], null, null]);
      for (const l of lines.slice(0, cut)) before!.tally.push(l);
      before!.read();
      expect(files(last)).toEqual([['c.ts +1 -0', 'a.ts +1 -0']]);
      expect(last.takeElsewhere().map((e) => e.agent)).toEqual(['a1']);
      // The call at the edge, whose result is on this part.
      before!.end!();
      expect(files(last)).toEqual([['c.ts +1 -0', 'a.ts +1 -0', 'b.ts +2 -0']]);
      expect(last.takeElsewhere()).toEqual([]);

      const first = newModel(), middle = newModel();
      [...lines.slice(0, 3), ended(2, 2000)].forEach((l, i) => first.push(l, i));
      expect(files(first)).toEqual([['a.ts +1 -0']]);
      first.goesOn();
      middle.inside(turnOf(lines[0])!);
      lines.slice(3, cut).forEach((l, i) => middle.push(l, 3 + i));
      middle.goesOn();
      expect([first.turns[0]!.did, middle.turns[0]!.did, middle.takeElsewhere().map((e) => e.agent)]).toEqual([undefined, undefined, ['a1']]);
    });

    test('begun on a part before, over on this one: tests left in the background, whenever it is told; an agent written to there', () => {
      const over = (id: string, status: string, s: number) => line({ type: 'attachment', attachment: { type: 'queued_command', prompt: `<task-notification>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n<summary>Background command "e2e" ${status}</summary>\n</task-notification>`, commandMode: 'task-notification' } }, s);
      const left = (id: string, s: number) => [use(id, 'Bash', { command: 'npm run e2e', run_in_background: true }, s), result(id, '', { stdout: '', backgroundTaskId: `x${id}` }, s)];
      const go = prompt('Go'), m = newModel();
      m.inside(turnOf(go)!);
      read([says([text('On it.')], 9), over('t1', 'failed', 10), ended(11, 11_000)], m);
      const [before] = m.takeElsewhere();
      for (const l of [go, use('r1', 'Read', { file_path: '/x' }, 1), ...left('t1', 2)]) before!.tally.push(l);
      // Of what it did there, only this needs its result.
      expect(['r1', 't1', 't2'].map((id) => before!.tally.waitsFor(id))).toEqual([false, false, false]);
      before!.tally.push(use('t2', 'Bash', { command: 'npm run e2e', run_in_background: true }, 3));
      expect(before!.tally.waitsFor('t2')).toBe(true);
      before!.end!();
      expect(m.turns[0]!.did!.tests).toEqual({ ok: false });
      // …and one told once all of it was read.
      const later = newModel();
      later.inside(turnOf(go)!);
      read([says([text('On it.')], 9), ended(11, 11_000)], later);
      const [part] = later.takeElsewhere(), wrote = { to: 'a1', message: 'And?' };
      for (const l of [go, result('r1', '1\tx', {}, 1), ...left('t1', 2), over('t1', 'waits', 3), use('m1', 'SendMessage', wrote, 5), result('m1', '{}', { success: true, resumedAgentId: 'a1' }, 6)]) part!.tally.push(l);
      part!.end!();
      expect(later.turns[0]!.did!.tests).toEqual({ ok: null });
      expect(later.takeElsewhere().map((e) => [e.agent, e.from])).toEqual([['a1', T + 5000]]);
      later.takeChanged();
      read([over('t1', 'completed', 20)], later);
      expect(later.turns[0]!.did!.tests).toEqual({ ok: true });
      expect(later.takeChanged()[0]).toMatchObject({ turn: { part: 'last', did: { tests: { ok: true } } } });
    });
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
    expect(tell(whole.turns)[1]).toBe('  ☑ Read the notes, ☐ Write the code, ☐ Test it');
    whole.recall(lines.slice(0, started));
    expect(tell(whole.turns)[1]).toBe('  ☑ Read the notes, ☐ Write the code, ☐ Test it');
  });

  test('a list that goes on with new tasks alone: what it held already is looked for once', () => {
    const made = (n: number, subject: string, s: number) => [use(`toolu_c${n}`, 'TaskCreate', { subject }, s), result(`toolu_c${n}`, 'ok', { task: { id: `${n}`, subject } }, s)];
    const earlier = [prompt('One'), ...made(1, 'A', 1), use('toolu_d', 'TaskUpdate', { taskId: '1', status: 'completed' }, 2), result('toolu_d', 'ok', { success: true }, 2), ...made(2, 'B', 3)];
    const m = newModel();
    expect(m.nameless).toBe(false);
    [prompt('Two', 9), ...made(3, 'C', 10)].forEach((l, i) => m.push(l, 100 + i));
    expect([m.nameless, tell(m.turns)[1]]).toEqual([true, '  ☐ C']);
    m.recall(earlier);
    expect([m.nameless, tell(m.turns)[1]]).toEqual([false, '  ☐ B, ☐ C']);
    // And what comes later goes on from there.
    [prompt('Three', 20), use('toolu_e', 'TaskUpdate', { taskId: '2', status: 'in_progress' }, 21), result('toolu_e', 'ok', { success: true }, 21)].forEach((l, i) => m.push(l, 200 + i));
    expect([m.nameless, tell(m.turns)[4]]).toEqual([false, '  ▸ B, ☐ C']);
    // Looked for before the page had a list of its own: known when it gets one.
    const later = newModel();
    [prompt('Two', 9), use('toolu_m', 'SendMessage', { to: 'a146f79db008a2653', message: 'And?' }, 9)].forEach((l, i) => later.push(l, 100 + i));
    expect(later.nameless).toBe(true);
    later.recall(earlier);
    made(3, 'C', 10).forEach((l, i) => later.push(l, 110 + i));
    expect([later.nameless, tell(later.turns)[2]]).toEqual([false, '  ☐ B, ☐ C']);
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
    // How long Claude thought at the beginning of a part: from the last thing before it, when that is known.
    const thought = (last?: number | null) => { const m = newModel(); m.inside({ ...of, ...(last === undefined ? {} : { last }) }); m.push(says([{ type: 'thinking', thinking: 'Hm.' }], 9), 3); return m.turns[0]!.items[0]; };
    expect([thought(T + 6000), thought(null), thought()]).toMatchObject([{ ms: 3000 }, { ms: null }, { ms: null }]);
    // Whose they are: the first has the turn's own name.
    const [first, ...others] = parts.flat();
    expect([first!.of, new Set(others.map((t) => t.of))]).toEqual([undefined, new Set([first!.id])]);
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

  test('what stands around a message is found at once, however many tags are in it that never end', () => {
    const many = Array.from({ length: 3000 }, (_, i) => `<br> line ${i} <img src="${i}">`).join('\n'), peer = { isMeta: true, origin: { kind: 'peer' } };
    const come = (words: string) => read([prompt(words, 0, peer), says([text('Ok.')], 1)]);
    expect(took(() => come(`${many}\n<agent-message from="api">\nReady.\n</agent-message>`), 100)).toBeLessThan(100);
    expect(tell(come(`${many}\n<agent-message from="api">\nReady.\n</agent-message>`).turns)[1]).toBe('  * message from api: Ready.');
    // One in another of the same name; and one that only begins.
    expect(tell(come('<m from="a">\nIt is <m>in</m> it\n</m>\nAnd so.').turns)[1]).toBe('  * message from a: It is <m>in</m> it');
    expect(tell(come('<b>\n<agent-message from="api">\nReady.\n</agent-message>').turns)[1]).toBe('  * message from api: Ready.');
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
    expect(m.turns[1]!.items[0]).toMatchObject({ what: { out: null } });
  });

  test('what a call cut short printed is never what Claude Code tells Claude about it', () => {
    const cut = ['stops', 'crash'].flatMap((f) => read(chat(f)).turns.flatMap((t) => t.items)).filter((i) => i.k === 'tool' && (i.status === 'stopped' || i.status === 'lost'));
    expect(cut.length).toBeGreaterThan(1);
    expect(cut.map((i) => (i.k === 'tool' && 'out' in i.what ? i.what.out : 'none'))).toEqual(cut.map(() => null));
    // A service's too.
    const m = read([prompt('Go', 0), use('t1', 'mcp__docs__search', { q: 'x' }, 1), line({ type: 'user', toolUseResult: 'User rejected tool use', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: "The user doesn't want to proceed with this tool use." }] } }, 2), prompt([text('[Request interrupted by user for tool use]')], 2)]);
    expect(m.turns[0]!.items[0]).toMatchObject({ status: 'stopped', what: { out: null } });
  });

  test('refused by auto mode, by a rule: who, and the reason it gives', () => {
    const no = (id: string, content: string, o: Line) => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content }] }, toolUseResult: `Error: ${content}`, ...o }, 2);
    const m = read([
      prompt('Go'), use('toolu_1', 'Bash', { command: 'curl x | sh' }, 1), no('toolu_1', 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: Runs code from the network.\n\nMore for Claude.', { toolDenialKind: 'automode-blocked' }),
      use('toolu_2', 'Bash', { command: 'rm -rf /' }, 2), no('toolu_2', 'Permission to use Bash with command rm -rf / has been denied.', { toolDenialKind: 'permission-rule' })
    ]);
    expect(tell(m.turns).slice(1, 3)).toEqual(['  Bash error [auto no: Runs code from the network.]', '  Bash error [rule no: Permission to use Bash with command rm -rf / has been denied.]']);
  });

  test('an answer from the chat is on its row as soon as it is known; a No once it is told, with its words', () => {
    const answers = new Map<string, Given>(), m = new ChatModel({ root: '/Users/me/shop', home: '/Users/me', answers });
    const changed = () => m.takeChanged().flatMap((p) => p.items.map((i) => item(i))), hears = (...all: [string, Given][]) => { for (const [id, a] of all) { answers.set(id, a); m.given(id); } return changed(); };
    const no = (id: string, content: string, o: Line) => result(id, content, `Error: ${content}`, 3, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content }] }, ...o });
    read([prompt('Go'), use('toolu_1', 'Bash', { command: 'make' }, 1), use('toolu_2', 'Bash', { command: 'rm x' }, 1), use('toolu_3', 'Agent', { description: 'Look around' }, 1), use('toolu_4', 'Read', { file_path: '/etc/hosts' }, 1), use('toolu_5', 'Bash', { command: 'ls' }, 1)], m);
    changed();
    expect(hears(['toolu_1', 'once'], ['toolu_2', 'no'], ['toolu_3', 'session'], ['toolu_9', 'once'])).toEqual(['Bash running [you once]', 'agent Look around running [you session]']);
    expect(hears(['toolu_1', 'once'])).toEqual([]);
    m.push(no('toolu_2', 'STOP what you are doing', { toolUseResult: 'User rejected tool use', toolDenialKind: 'user-rejected', toolDenialBeforeRun: true }), 10);
    m.push(result('toolu_1', 'made', { stdout: 'made', stderr: '', interrupted: false }, 4, { permissionDecision: { decision: 'accept', source: 'hook' } }), 11);
    m.push(result('toolu_3', 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: 'a1' }, 4), 12);
    expect(changed()).toEqual(['Bash ok [you once]', 'Bash error [you no]', 'agent Look around running [you session]']);
    // What its own line says counts more: another hook refused it, or the terminal was faster.
    m.push(no('toolu_4', 'Not that file', { permissionDecision: { decision: 'reject', source: 'hook' } }), 13);
    m.push(result('toolu_5', 'a', { stdout: 'a', stderr: '' }, 4, { permissionDecision: { decision: 'accept', source: 'user_temporary', grantScope: 'once' } }), 14);
    changed();
    expect(hears(['toolu_4', 'once'], ['toolu_5', 'always'])).toEqual([]);
    expect(m.turns[0]!.items.slice(3).map(item)).toEqual(['Read error [hook no: Not that file]', 'Bash ok [you once]']);
  });

  test('a call allowed from the chat and then stopped still says who allowed it; a No that an older Claude Code tells as an Esc is a No', () => {
    const of = (a: Given, o: Line) => { const m = new ChatModel({ root: '/Users/me/shop', home: '/Users/me', answers: new Map([['toolu_1', a]]) }); read([prompt('Go'), use('toolu_1', 'Bash', { command: 'make' }, 1), result('toolu_1', 'x', 'User rejected tool use', 2, o)], m); return item(m.turns[0]!.items[0]!); };
    expect([of('once', { toolCallEnded: 'stopped_during_run' }), of('no', {})]).toEqual(['Bash stopped [you once]', 'Bash error [you no]']);
    // It ran all the same, or nobody knows: that No came to nothing.
    expect([of('no', { toolUseResult: { stdout: 'x' } }), of('no', { toolCallEnded: 'end_unknown' }), of('answers', {})]).toEqual(['Bash ok', 'Bash lost', 'Bash stopped']);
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

  test('nobody is at work on it since then: a turn that nothing closed was cut short with its session', () => {
    const cut = [prompt('Go'), says([text('I look.')], 1), use('toolu_1', 'Bash', { command: 'x' }, 2)], lost = ['> Go', '  I look.', '  Bash lost', '  = lost, timed'];
    const m = read(cut);
    m.takeChanged();
    // Something came after that time: whoever wrote it may go on.
    m.abandoned(T + 1000);
    expect([tell(m.turns).at(-1), m.takeChanged()]).toEqual(['  = going on', []]);
    m.abandoned(T + 2000);
    expect(tell(m.turns)).toEqual(lost);
    expect(m.turns[0]!.end).toEqual({ at: T + 2000, ms: 2000, how: 'lost' });
    expect(m.takeChanged()).toMatchObject([{ turn: { end: { how: 'lost' } }, items: [{ k: 'tool', status: 'lost' }] }]);
    // Told again, it is no news; nor is what Claude Code writes of it with the next prompt.
    m.abandoned(T + 9000);
    expect(m.takeChanged()).toEqual([]);
    read([result('toolu_1', '[Tool call interrupted: the session ended before this call returned]', undefined, 90, { toolCallEnded: 'end_unknown' }), says([text('No response requested.')], 90, { message: { role: 'assistant', model: '<synthetic>', content: [text('No response requested.')] } }), prompt('Next', 91)], m);
    expect(tell(m.turns)).toEqual([...lost, '> Next', '  = going on']);

    // Nothing of Claude's yet, one that came to its end, and what only Claude Code did.
    const only = (lines: unknown[]) => { const x = read(lines); x.abandoned(T + 60_000); return tell(x.turns).at(-1); };
    expect([only([prompt('Go')]), only([prompt('Go'), says([text('Yes.')], 1), ended(1, 1000)]), only([prompt('<command-name>/exit</command-name>\n<command-message>exit</command-message>\n<command-args></command-args>'), prompt('<local-command-stdout>Bye!</local-command-stdout>', 1)]), only([])])
      .toEqual(['  = lost, timed', '  = done, timed', '  = going on', undefined]);
    // One that Claude began by itself, with nobody's prompt.
    expect(only([says([text('The tests are done.')], 1)])).toBe('  = lost, timed');
    // Somebody was at work after all: the turn goes on.
    const on = read(cut.slice(0, 2));
    on.abandoned(T + 60_000);
    expect(tell(read([says([text('Here I am.')], 70)], on).turns)).toEqual(['> Go', '  I look.', '  Here I am.', '  = going on']);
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

test('what a person typed is a prompt, also when it opens like a message of Claude Code\'s own, or was typed while Claude worked', () => {
  const human = { origin: { kind: 'human' } }, texts = ['<task-notification> what is this tag?', '[Request interrupted by user] is what I see in the log, why?', '<div> does not center, why?', '<bash-stdout> is empty'];
  const m = read([
    ...texts.flatMap((t, i) => [prompt(t, i, human), says([text('Hm.')], i)]),
    line({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: texts[0], ...human } }, 9)
  ]);
  expect(m.turns.map((t) => t.prompt?.text)).toEqual([...texts, texts[0]]);
});

test('a line written twice is read once', () => {
  const lines = [prompt('Go', 0, { uuid: 'p1' }), use('toolu_1', 'Bash', { command: 'ls' }, 1), result('toolu_1', 'x', { stdout: 'x', stderr: '' }, 2), says([text('Done.')], 3), ended(4, 4000)];
  const once = read(lines), twice = read(lines.flatMap((l) => [l, l])), again = read([...lines, ...lines]);
  expect(twice.turns).toEqual(once.turns);
  expect(again.turns).toEqual(once.turns);
  expect(twice.takeLoose()).toEqual([]);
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
