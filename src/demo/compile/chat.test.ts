import { describe, expect, test } from 'vitest';
import type { ChatCue } from '../engine/chat-types';
import { applied } from '../../shared/chat/patch';
import type { ChatTurn } from '../../shared/chat/types';
import { BEATS, type BeatName } from '../world/beats';
import { SCENARIOS, type ScenarioName } from '../world/scenarios';
import { compileChat } from './chat';
import { compileWorld } from './index';

// The sessions' conversations as their chat shows them, compiled from the same beats their terminals play: the same words,
// told at the same steps; each request a card that can be answered; a turn that ends where the terminal's does.

const world = compileWorld();
const chat = compileChat(world);
const idOf = (name: ScenarioName) => world.sessions.find((s) => s.scenario === name)!.terminal.id;
const names = Object.keys(BEATS) as BeatName[];
const segments = names.flatMap((beat) => Object.keys(BEATS[beat].segments).map((segment) => ({ beat, segment, steps: world.beats.beats[beat]!.segments[segment]!, cues: chat.beats[beat]![segment]! })));
const all = (cues: Record<number, ChatCue[]>) => Object.entries(cues).flatMap(([at, list]) => list.map((cue) => ({ at: Number(at), cue })));
const played = (beat: BeatName, route: string[], from: ChatTurn[] = []) => route.reduce((turns, segment) => all(chat.beats[beat]![segment]!).reduce((t, { cue }) => applied(t, cue.patches), turns), from);

/** What a terminal line says, with none of its styles nor Claude Code's own signs. */
const words = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '').replace(/[●`*]/g, '').replace(/\s+/g, ' ').trim();

describe('the conversations so far', () => {
  test.each(Object.keys(SCENARIOS) as ScenarioName[])('%s: its last turn is what its terminal shows', (name) => {
    const turn = chat.sessions[idOf(name)]!.at(-1)!, sc = SCENARIOS[name], screen = words(sc.transcript.join(' '));
    expect(turn.prompt?.text).toBe(sc.prompt);
    for (const i of turn.items) if (i.k === 'text') expect(screen).toContain(words(i.md.split('\n\n')[0]!));
    for (const e of sc.edits) expect(turn.items).toContainEqual(expect.objectContaining({ k: 'tool', what: expect.objectContaining({ t: 'edit', path: `${world.project.root}/${e.file}`, added: sc.added, removed: sc.removed }) }));
    expect(turn.end === null).toBe(sc.state !== 'done');
  });

  test('auth-refactor waits to run its tests, db-migration for an answer', () => {
    expect(chat.sessions[idOf('auth-refactor')]!.at(-1)!.items.at(-1)).toMatchObject({ k: 'tool', tool: 'Bash', status: 'running', title: 'Run the auth tests', what: { t: 'run', command: 'npm test -- auth' } });
    expect(chat.sessions[idOf('db-migration')]!.at(-1)!.items.at(-1)).toMatchObject({ k: 'question', status: 'running' });
  });
});

describe('the beats', () => {
  test.each(segments)('$beat › $segment: says what its terminal says, step by step', ({ steps, cues }) => {
    const said = all(cues).filter(({ cue }) => cue.says);
    for (const { at, cue } of said) {
      const s = steps[at]!;
      if (s.k !== 'say') throw new Error(`step ${at} says nothing in the terminal`);
      expect(words(cue.says!.md)).toBe(words(s.lines.join(' ')));
    }
    // And no words of Claude's are in the terminal alone (a tool's own line has its name and what it is about).
    const alone = steps.flatMap((s, at) => (s.k === 'say' && !/^● \w+\(/.test(s.lines[1]!.replace(/\u001b\[[0-9;]*m/g, '')) && !said.some((x) => x.at === at) ? [s.lines] : []));
    expect(alone).toEqual([]);
  });

  test.each(segments)('$beat › $segment: each thing is told at a step that does it', ({ steps, cues }) => {
    for (const { at, cue } of all(cues)) {
      const kind = steps[at]?.k;
      if (cue.says) expect(kind).toBe('say');
      if (cue.asks) expect(kind).toBe('ask');
      if (cue.calls) expect(kind).toBe('session');
    }
    // Where the terminal asks, the chat does.
    expect(steps.some((s) => s.k === 'ask')).toBe(all(cues).some(({ cue }) => cue.asks));
    // Where it is at its prompt again, the turn is over, and nothing of it still runs.
    const over = all(cues).some(({ cue }) => cue.over);
    expect(over).toBe(steps.some((s) => s.k === 'prompt'));
  });

  test('a command that is asked for, with what Claude Code would allow from then on', () => {
    expect(all(chat.beats['auth-refactor']!.ask!)[0]!.cue.asks).toEqual({ k: 'permission', tool: 'Bash', why: 'Run the auth tests', what: expect.objectContaining({ t: 'run', command: 'npm test -- auth' }), offers: [{ words: 'npm test *', kept: 'local' }] });
  });

  test('a change that is asked for shows its lines', () => {
    const { asks } = all(chat.beats['generic-tokens']!.look!).at(-1)!.cue;
    expect(asks).toMatchObject({ k: 'permission', tool: 'Edit', what: { t: 'edit', path: `${world.project.root}/src/auth/tokens.ts` }, offers: [{ kept: null, edits: true }] });
    expect(JSON.stringify(asks)).toContain('+  delete(token: string) {');
  });

  test("the migration's question: the terminal's options, but for the one the card has a field for", () => {
    const { asks } = all(chat.beats['db-migration']!.ask!)[0]!.cue;
    expect(asks).toMatchObject({ k: 'question', questions: [{ several: false, options: [{ label: 'paid' }, { label: 'pending' }] }] });
  });

  test('auth-refactor: tests that fail, a fix, tests that pass, and what it came to', () => {
    const turn = played('auth-refactor', ['ask', 'run'], chat.sessions[idOf('auth-refactor')]).at(-1)!;
    const runs = turn.items.flatMap((i) => (i.k === 'tool' && i.what.t === 'run' ? [[i.status, i.what.tests?.passed, i.what.tests?.failed]] : []));
    expect(runs).toEqual([['error', 6, 1], ['ok', 7, undefined]]);
    expect(turn.items.at(-1)).toMatchObject({ k: 'text', md: expect.stringContaining('all 7 auth tests pass') });
    expect(turn.end).toMatchObject({ how: 'done' });
    expect(turn.did).toMatchObject({ files: [{ path: `${world.project.root}/src/auth/session.ts` }], tests: { ok: true, passed: 7 } });
  });

  test('a No is on the row that was refused, and Claude goes on', () => {
    const turn = played('auth-refactor', ['ask', 'reject'], chat.sessions[idOf('auth-refactor')]).at(-1)!;
    expect(turn.items.at(-2)).toMatchObject({ k: 'tool', tool: 'Bash', status: 'error', decision: { by: 'you', yes: null } });
    expect(turn.end).toMatchObject({ how: 'done' });
  });

  test("billing-tests: its agents report, and its test watcher goes on after the turn", () => {
    const turn = played('billing-tests', ['run'], chat.sessions[idOf('billing-tests')]).at(-1)!;
    expect(turn.items.filter((i) => i.k === 'agent').map((i) => i.k === 'agent' && [i.what, i.status])).toEqual([['rounding edge cases', 'ok'], ['currency formats', 'ok']]);
    expect(turn.items).toContainEqual(expect.objectContaining({ k: 'tool', tool: 'Monitor', status: 'running' }));
    expect(turn.end).toMatchObject({ how: 'done' });
  });

  test("a prompt of the visitor's begins a turn of its own, by names of its own in each play", () => {
    const [first] = all(chat.beats['generic-readme']!.look!);
    expect(first!.cue.patches).toMatchObject([{ begins: true, turn: { prompt: { text: '{prompt}' }, end: null } }]);
    const ids = segments.flatMap(({ cues }) => all(cues).flatMap(({ cue }) => cue.patches.flatMap((p) => [p.turn.id, ...p.items.map((i) => i.id)])));
    expect(ids.filter((id) => !id.startsWith('{play}'))).toEqual([]);
  });
});

test('nothing of the chat is in the world the first paint carries', () => {
  const shipped = JSON.stringify(world);
  expect(shipped).not.toContain('"chat"');
  expect(shipped).not.toContain('{play}');
});
