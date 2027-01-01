// The sessions' chats, compiled: their conversations so far and each step of their beats, written down as Claude Code
// writes its transcripts and read by the app's own model of them. What ships is the rows it makes of them, for the chat's
// player (engine/chat.ts), never the model. Node, build time only.
import { structuredPatch } from 'diff';
import { ChatModel } from '../../shared/chat/model';
import { REFUSED } from '../../shared/chat/tool';
import type { ChatTurn } from '../../shared/chat/types';
import { requestOf } from '../../main/chat/request';
import { Story } from '../../../tests/support/chat-story';
import { applyWrite } from '../engine/beats';
import type { Asked, ChatCue, ChatWorld } from '../engine/chat-types';
import type { DemoWorld } from '../types';
import { DEMO_HOME } from '../world/accounts';
import { BEATS, SESSION_BEATS, type BeatName, type SourceStep } from '../world/beats';
import { SESSION_CHATS, type ChatLine, type Gives } from '../world/chat';
import type { ScenarioName } from '../world/scenarios';
import { duration, placesOf } from './beats';
import { stableUuid } from './sessions';

type Obj = Record<string, unknown>;
type Files = Readonly<Record<string, string>>;
/** A line, and how long after the one before it comes. */
interface Said { line: ChatLine; after: number }

/** What the player puts in the place of it: ids are the play's own. */
const PLAY = '{play}';

/** A conversation told line by line, and what each does to it as the app's chat has it. */
class Telling {
  private readonly story: Story;
  private readonly model: ChatModel;
  private read = 0;
  private readonly files: Record<string, string>;
  private call: { name: string; input: Obj; end: (g: Gives) => [content: unknown, result: unknown] } | null = null;
  /** The calls that left something running, by its name. */
  private readonly behind = new Map<string, { call: string; what: string; agent: boolean }>();

  constructor(private readonly root: string, files: Files, from: number, name: string) {
    this.story = new Story({ cwd: root, session: stableUuid(`chat:${name}`), from, name: PLAY });
    this.model = new ChatModel({ root, home: DEMO_HOME });
    this.files = { ...files };
  }

  get turns(): readonly ChatTurn[] { return this.model.turns; }
  get at(): number { return Date.parse(String(this.story.lines.at(-1)?.timestamp)); }

  private abs(rel: unknown): string { return `${this.root}/${String(rel)}`; }

  /** What Claude Code is given for a call, and what it answers when it is done. */
  private opens(line: Extract<ChatLine, { calls: string }>): NonNullable<Telling['call']> {
    const { calls: name, write } = line, raw = line.input, path = this.abs(raw.file_path);
    const input: Obj = { ...raw, ...('file_path' in raw ? { file_path: path } : {}), ...('path' in raw ? { path: this.abs(raw.path) } : {}) };
    if (!write) return { name, input, end: (g) => this.ends(name, input, g) };
    const before = this.files[write.file], after = applyWrite(before, write, {});
    if (after === null) throw new Error(`chat: ${name} of ${write.file} changes nothing`);
    this.files[write.file] = after;
    if (before === undefined) return { name, input: { ...input, content: after }, end: () => ['', { type: 'create', filePath: path, content: after, structuredPatch: [], originalFile: null }] };
    const hunks = structuredPatch('', '', before, after, '', '', { context: 3 }).hunks;
    const side = (sign: '-' | '+') => hunks.map((h) => h.lines.filter((l) => l[0] === ' ' || l[0] === sign).map((l) => l.slice(1)).join('\n')).join('\n');
    const [old_string, new_string] = [side('-'), side('+')];
    return { name, input: { ...input, old_string, new_string }, end: () => ['', { filePath: path, oldString: old_string, newString: new_string, structuredPatch: hunks }] };
  }

  private ends(name: string, input: Obj, g: Gives): [unknown, unknown] {
    const behind = (agent: boolean, result: Obj): [unknown, unknown] => {
      this.behind.set(g.task!, { call: this.story.call, what: String(input.description), agent });
      return ['', result];
    };
    switch (name) {
      case 'Read': return ['', { type: 'text', file: { filePath: input.file_path, content: '', startLine: 1, numLines: 1, totalLines: 1 } }];
      case 'Grep': return ['', { mode: 'files_with_matches', numFiles: g.files, filenames: [] }];
      case 'Agent': return behind(true, { isAsync: true, status: 'async_launched', agentId: g.task });
      case 'Monitor': return behind(false, { taskId: g.task, persistent: true });
      case 'AskUserQuestion': {
        const [q] = input.questions as { question: string }[];
        return ['', { questions: input.questions, answers: { [q!.question]: g.answer } }];
      }
      case 'Bash': return g.task ? behind(false, { stdout: '', stderr: '', interrupted: false, backgroundTaskId: g.task }) : [g.out, { stdout: g.out, stderr: '', interrupted: false, isImage: false }];
      default: throw new Error(`chat: ${name} has no result here`);
    }
  }

  say({ line, after }: Said): ChatCue {
    const s = this.story.wait(after / 1000), cue: Omit<ChatCue, 'patches'> = {};
    if ('prompt' in line) s.line({ type: 'user', message: { role: 'user', content: line.prompt }, origin: { kind: 'human' }, promptSource: 'typed', turnOrigin: 'human' });
    else if ('says' in line) { s.says(line.says); cue.says = { id: s.last, md: line.says }; }
    else if ('calls' in line) {
      this.call = this.opens(line);
      s.begins(this.call.name, this.call.input);
    } else if ('gives' in line) {
      const [content, result] = this.call!.end(line.gives), { exit, out } = line.gives;
      if (exit) s.ends(`Exit code ${exit}\n${out}`, `Error: Exit code ${exit}\n${out}`, 0, { is_error: true }); else s.ends(content, result, 0);
      cue.done = s.call;
    } else if ('refused' in line) {
      s.ends(REFUSED.slice(0, REFUSED.indexOf(' To tell you')), 'Error: refused', 0, { is_error: true, toolDenialKind: 'user-rejected', permissionDecision: { decision: 'reject', source: 'user_reject', reasonCode: 'unknown' } });
      cue.done = s.call;
    } else if ('ended' in line) s.line(this.notice(line));
    else if ('asks' in line) cue.asks = this.asked(line.asks);
    else if (line.seconds !== undefined) { s.over(line.seconds); cue.over = true; } else {
      // As long as it is since its prompt: the player says how long it took then.
      s.over(Math.max(0, (this.at + after - (this.turns.at(-1)?.at ?? this.at)) / 1000));
      cue.over = true;
    }
    while (this.read < s.lines.length) this.model.push(s.lines[this.read], this.read++);
    const patches = this.model.takeChanged();
    if ('calls' in line) {
      const item = patches.flatMap((p) => p.items).find((i) => i.id === s.call);
      if (!item) throw new Error(`chat: ${line.calls} has no row`);
      cue.calls = { id: s.call, line: s.last, tool: line.calls, item };
    }
    return { ...cue, patches };
  }

  private notice(line: Extract<ChatLine, { ended: string }>): Obj {
    const { ended } = line, it = this.behind.get(ended), exit = 'exit' in line ? line.exit : 0;
    if (!it) throw new Error(`chat: nothing by the name ${ended} runs behind`);
    const how = it.agent ? `Agent "${it.what}" finished` : `Background command "${it.what}" ${exit ? `failed with exit code ${exit}` : 'completed (exit code 0)'}`;
    const prompt = `<task-notification>\n<task-id>${ended}</task-id>\n<tool-use-id>${it.call}</tool-use-id>\n<status>${exit ? 'failed' : 'completed'}</status>\n<summary>${how}</summary>${'report' in line ? `\n<result>${line.report}</result>\n<usage><tool_uses>${line.steps}</tool_uses><duration_ms>${line.seconds * 1000}</duration_ms></usage>` : ''}\n</task-notification>`;
    return { type: 'attachment', attachment: { type: 'queued_command', prompt, commandMode: 'task-notification' } };
  }

  /** The last call's request, as the app reads the one Claude Code's hook gives. */
  private asked(permission_suggestions: readonly Obj[]): Asked {
    const { name: tool_name, input: tool_input } = this.call!;
    const r = requestOf(JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'demo', cwd: this.root, tool_name, tool_input, permission_suggestions }));
    if (r?.shown.k !== 'permission' && r?.shown.k !== 'question') throw new Error(`chat: ${tool_name} can't be asked for`);
    return r.shown;
  }
}

/** Ids of calls are the play's own too. */
const own = <T>(v: T): T => JSON.parse(JSON.stringify(v).replaceAll('"toolu_', `"${PLAY}-toolu_`)) as T;

/** What each step of a beat is in the chat, by its place among the steps as they ship. `so`: what was said before it. */
function compileBeat(root: string, files: Files, name: BeatName, so: readonly Said[]): ChatWorld['beats'][string] {
  const { start, segments } = BEATS[name], out: ChatWorld['beats'][string] = {};
  const walk = (segment: string, before: readonly Said[]): void => {
    if (out[segment]) return;
    const steps = segments[segment] as readonly SourceStep[], places = placesOf(steps), cues: Record<number, ChatCue[]> = out[segment] = {};
    const t = new Telling(root, files, 0, name), said = [...before];
    for (const s of before) t.say(s);
    let elapsed = 0, last = 0;
    steps.forEach((step, i) => {
      if (step.chat) {
        const line = { line: step.chat, after: elapsed - last };
        last = elapsed;
        said.push(line);
        (cues[places[i]!] ??= []).push(own(t.say(line)));
      }
      if ('k' in step && step.k === 'ask') for (const r of new Set([...step.ask.routes, step.ask.cancel])) walk(r, said);
      elapsed += duration(step, elapsed);
    });
  };
  walk(start, so);
  return out;
}

/** Lines some moments apart, where nothing plays them. */
const LINE_GAP_MS = 900;
/** None of them is later than this, before the demo starts. */
const LAST_MS = 500;

/** The chats of the demo's sessions: theirs so far, and what each beat adds. */
export function compileChat(world: DemoWorld): ChatWorld {
  const { root } = world.project, sessions: ChatWorld['sessions'] = {}, beats: ChatWorld['beats'] = {};
  const so = (name: ScenarioName): Said[] => SESSION_CHATS[name].map((line) => ({ line, after: LINE_GAP_MS }));
  for (const { scenario, terminal } of world.sessions) {
    const tell = (from: number) => { const t = new Telling(root, world.head, from, scenario); for (const s of so(scenario)) t.say(s); return t; };
    // One that goes on began when its terminal says so; one that is over was so a moment ago.
    const first = tell(0), last = first.turns.at(-1)!, before = (at: number | null) => (at === null ? null : Math.min(at, world.t0 - LAST_MS));
    const turns = tell(last.end ? world.t0 - LAST_MS - first.at : (terminal.session?.lastMessageAt ?? world.t0) - last.at!).turns;
    sessions[terminal.id] = own(turns.map((t) => ({ ...t, items: t.items.map((i) => ({ ...i, at: before(i.at) })), end: t.end && { ...t.end, at: before(t.end.at) } })));
  }
  const played = new Map(Object.entries(SESSION_BEATS).map(([name, p]) => [p!.beat, name as ScenarioName]));
  for (const name of Object.keys(BEATS) as BeatName[]) {
    const its = played.get(name);
    // A session's own beat goes on from its conversation; a prompt's finds the files as the sessions left them.
    beats[name] = compileBeat(root, its ? world.head : world.files, name, its ? so(its) : []);
  }
  return { t0: world.t0, sessions, beats };
}
