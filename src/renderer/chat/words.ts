// The words of the conversation's lines beside what its steps are called: how one went, who let it go, what came to pass. Pure.
import { ansiLines } from '@shared/chat/ansi';
import { DECIDE } from '@shared/chat/asks';
import type { Asked, ChatItem, ChatNote, ChatTurn, Decision, Output, Todo, TurnDid } from '@shared/chat/types';
import { address, duration, fileName, firstLine, quoted, SECOND, skillName, small, STEP, stepWords, TOOLS, workWords, type AgentItem } from '@shared/chat/step-words';
import type { ToolItem } from '@shared/chat/work';
import { tchat as tc } from '../i18n/chat';

/** From where the first began to where the last ended; null while one goes on, or when it isn't known. */
export function spanOf(items: readonly ChatItem[]): number | null {
  let [from, to] = [Infinity, -Infinity];
  for (const i of items) {
    if (i.at === null || ('status' in i && i.status === 'running')) return null;
    const ms = 'ms' in i ? i.ms ?? 0 : 0;
    // Thinking is written down when it is over, a step when it begins.
    from = Math.min(from, i.k === 'thinking' ? i.at - ms : i.at);
    to = Math.max(to, i.k === 'thinking' ? i.at : i.at + ms);
  }
  return to > from ? to - from : null;
}

/** What was chosen on a question; null: Claude was left to decide. */
export function chosenOn({ options }: Asked, answers: readonly string[]): readonly string[] | null {
  return answers.length === 1 && answers[0] === DECIDE && !options.some((o) => o.label === DECIDE) ? null : answers;
}

/** Its time, when it took one. */
const took = (ms: number | null) => (ms !== null && ms >= SECOND ? [duration(ms)] : []);

/** What a step's line ends with: how it went, how much it found, how long it took. */
export function metaOf(i: ChatItem): string | null {
  const say = (...parts: string[]) => parts.join(', ') || null;
  if (i.k === 'thinking' || !('status' in i)) return null;
  const ended = i.status === 'stopped' ? [tc.stopped] : i.status === 'lost' ? [tc.unfinished] : [];
  if (i.k === 'agent') return say(...(i.status === 'error' ? [tc.failed] : ended), ...(i.steps ? [tc.steps(i.steps)] : []), ...took(i.ms));
  if (i.k !== 'tool') return say(...ended);
  const w = i.what;
  const how = i.status !== 'error' ? ended
    : w.t === 'run' ? [w.exit === null ? tc.failed : tc.exit(w.exit)]
    // The others say so with their verb.
    : w.t === 'mcp' || w.t === 'code' || (w.t === 'other' && !TOOLS[i.tool]) ? [tc.failed] : [];
  const found = w.t === 'search' && w.found !== null ? [tc.found(w.found, w.unit)] : i.status === 'ok' && w.t === 'web' && w.query !== null ? [tc.results(w.links.length)] : [];
  return say(...how, ...found, ...took(i.ms));
}

/** Who let a step go, or stopped it: a line of its own. `yes`: it went on. */
export interface DecisionWords { by: Decision['by']; yes: boolean; lead: string; name: string; code: boolean; tail: string | null; words: string | null }

export function decisionWords(i: ToolItem | AgentItem): DecisionWords | null {
  const d = i.decision;
  if (!d || (d.by !== 'you' && d.yes !== null)) return null;
  const about = (): { name: string; code?: true } => {
    if (i.k === 'agent') return { name: stepWords(i).lead };
    const w = i.what;
    switch (w.t) {
      case 'run': return { name: firstLine(w.command, 80), code: true };
      case 'edit': return { name: tc.answer.change(fileName(w.path)) };
      case 'read': case 'search': { const s = stepWords({ ...i, status: 'running' }); return { name: [small(s.lead), s.name].filter(Boolean).join(' ') }; }
      case 'web': return { name: w.query === null ? address(w.url ?? '').all : small([STEP.web[1], quoted(w.query)].join(' ')) };
      case 'mcp': return { name: `${w.service}: ${small(w.tool)}` };
      case 'skill': return { name: tc.answer.skill(skillName(w.name)) };
      case 'message': return { name: small(workWords([{ ...i, status: 'running' }])) };
      default: return { name: i.title ?? (TOOLS[i.tool] ? small(TOOLS[i.tool]![1]) : i.tool) };
    }
  };
  const lead = d.by === 'you' ? tc.answer[d.yes === null ? 'denied' : 'allowed'] : tc.answer[d.by];
  return { by: d.by, yes: d.yes !== null, lead, code: false, tail: d.yes === null ? null : tc.answer[d.yes], words: d.words, ...about() };
}

const ERROR = /\b(?:error|errors|fail|fails|failed|failure|failures|exception|cannot|can't|unable|fatal|panic|denied|refused|not found|no such|unexpected|invalid)\b|[✗✘✖]|^\s*×/i;
const NONE = /\b(?:0|no) (?:errors?|fail\w*)\b/i;

/** Of a step that went wrong, the line to read first; null: nothing says more than its end. */
export function errorLine(i: ToolItem): string | null {
  if (i.status !== 'error') return null;
  if (i.what.t !== 'run' || i.what.exit === null) return i.why;
  const lines = ansiLines(i.what.out?.text ?? '').map((l) => l.map((s) => s.text).join('').trim()).filter(Boolean);
  return lines.find((l) => ERROR.test(l) && !NONE.test(l)) ?? lines.at(-1) ?? null;
}

type Divides = Extract<ChatNote, { t: 'clear' | 'compact' }>;
/** A note that has a line; the others divide the conversation. */
export type LineNote = Exclude<ChatNote, Divides>;

/** `body`: what opens under the line. */
export interface NoteWords { tone: 'plain' | 'good' | 'warns' | 'bad'; lead: string | null; name: string | null; code: boolean; tail: string | null; meta: string | null; body: Output | string | null; tip: string | null }

/** Words beside a line, when they are few; the rest opens under it. */
const BESIDE = 100;
const isShort = (s: string) => s.length <= BESIDE && !s.includes('\n');

export function noteWords(n: LineNote): NoteWords {
  const say = (o: Partial<NoteWords>): NoteWords => ({ tone: 'plain', lead: null, name: null, code: false, tail: null, meta: null, body: null, tip: null, ...o });
  /** Somebody's words: a glance at them beside, and all of them under when that isn't all. */
  const quote = (text: string) => (isShort(text) ? { tail: quoted(text) } : { tail: quoted(firstLine(text, BESIDE)), body: text });
  switch (n.t) {
    case 'command': {
      const out = n.out && ansiLines(n.out.text), plain = out?.length === 1 && out[0]!.every((s) => Object.keys(s).length === 1) ? out[0]!.map((s) => s.text).join('') : null;
      const beside = plain !== null && isShort(plain);
      return say({ tone: n.failed ? 'bad' : 'plain', lead: tc.note.ran, name: [n.name, n.args].filter(Boolean).join(' '), code: true, tail: beside ? plain : null, body: beside ? null : n.out });
    }
    case 'shell': return say({ lead: tc.note.ran, name: firstLine(n.command), code: true, body: n.out, tip: n.command });
    case 'background': {
      const how = n.how === 'ok' ? tc.note.done : n.how === 'failed' ? tc.note.failed : n.how === 'stopped' ? tc.note.stopped : n.text === null ? tc.note.waits : null;
      const beside = !n.agent && n.text !== null ? quoted(firstLine(n.text, BESIDE)) : null;
      return say({
        tone: n.how === 'ok' ? 'good' : n.how === 'failed' ? 'bad' : 'plain', name: n.what ?? tc.note.task, meta: n.how === 'failed' && n.exit !== null ? tc.exit(n.exit) : null,
        tail: how === null ? beside : beside === null ? how : `${how}: ${beside}`, body: n.agent ? n.text : null
      });
    }
    case 'message': return say({ lead: tc.note.from, name: n.from ?? tc.note.session, ...quote(n.text) });
    case 'scheduled': return say({ lead: tc.note.scheduled, ...quote(n.text) });
    case 'hook': {
      const lead = n.prompt !== null ? tc.note.hook.prompt : tc.note.hook[n.did];
      return say({ tone: n.prompt !== null || n.did === 'stopped' ? 'bad' : n.did === 'said' ? 'plain' : 'warns', lead: `${lead}: ${n.text}`, body: n.prompt, tip: n.hook });
    }
    case 'info': return say({ tone: n.warns ? 'warns' : 'plain', lead: n.text });
    case 'error': return say({ tone: 'bad', lead: n.text });
  }
}

const tokens = (count: number) => (count < 1000 ? String(count) : `${Math.round(count / 1000)}K`);

/** Where the conversation begins again, or was made shorter. */
export function dividerWords(n: Divides): string {
  if (n.t === 'clear') return tc.note.cleared;
  const known = n.before !== null && n.after !== null;
  return `${tc.note.compacted(n.auto, known ? tokens(n.before!) : null, known ? tokens(n.after!) : null)}${n.words ? `: ${quoted(n.words)}` : ''}`;
}

/** How tests went: a color, and their count when it is known. */
export function testWords({ ok, passed, failed }: Omit<NonNullable<TurnDid['tests']>, 'stale'>): ['good' | 'bad' | 'quiet', string] {
  if (ok === null) return ['quiet', tc.tests.ran];
  if (ok) return ['good', passed === undefined ? tc.tests.pass : tc.tests.passed(passed)];
  return ['bad', failed ? [tc.tests.failed(failed), ...(passed ? [tc.tests.passed(passed)] : [])].join(', ') : tc.tests.fail];
}

const refused = (i: ChatItem | undefined) => !!i && ((i.k === 'question' || i.k === 'plan') ? i.status === 'error' : (i.k === 'tool' || i.k === 'agent') && i.decision?.by === 'you' && i.decision.yes === null);

/** How a turn ended, when nothing in it says so. */
export function endWords({ end, items }: Pick<ChatTurn, 'end' | 'items'>): string | null {
  if (end?.how === 'lost') return tc.end.lost;
  return end?.how === 'stopped' && !refused(items.at(-1)) ? tc.end.stopped : null;
}

/** How far along a list is, and what Claude is at. */
export function todoWords(items: readonly Todo[]): [string, string | null] {
  return [tc.todos(items.filter((i) => i.status === 'completed').length, items.length), items.find((i) => i.status === 'in_progress')?.text ?? null];
}
