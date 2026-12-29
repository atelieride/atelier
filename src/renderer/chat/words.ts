// The words of the conversation's lines: what a step did, several at once, how it went, who let it go. Pure.
import { ansiLines } from '@shared/chat/ansi';
import type { ChatItem, Decision } from '@shared/chat/types';
import { onlyAsks, type ToolItem } from '@shared/chat/work';
import { tchat as tc } from '../i18n/chat';

type AgentItem = Extract<ChatItem, { k: 'agent' }>;
type Step = ToolItem | AgentItem | Extract<ChatItem, { k: 'thinking' }>;

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;

/** "0.4 s", "6 s", "1 min 12 s", "2 h 4 min". */
export function duration(ms: number): string {
  if (ms < 10 * SECOND) return `${Math.round(ms / 100) / 10} s`;
  const seconds = Math.round(ms / SECOND);
  if (seconds < 60) return `${seconds} s`;
  if (seconds < HOUR / SECOND) return [`${Math.floor(seconds / 60)} min`, ...(seconds % 60 ? [`${seconds % 60} s`] : [])].join(' ');
  const minutes = Math.round(ms / MINUTE);
  return [`${Math.floor(minutes / 60)} h`, ...(minutes % 60 ? [`${minutes % 60} min`] : [])].join(' ');
}
/** Thinking is told in whole seconds. */
const thoughtFor = (ms: number | null) => tc.thought(ms !== null && ms >= SECOND ? duration(Math.round(ms / SECOND) * SECOND) : null);

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const small = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const firstLine = (s: string, max = 120) => cut(s.trim().split('\n', 1)[0]!.trim(), max);

export const fileName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
/** An address as it is read: no protocol, no question, no slash at the end. */
function address(url: string): { host: string; all: string } {
  try {
    const u = new URL(url), host = u.host.replace(/^www\./, '');
    return { host, all: `${host}${u.pathname.replace(/\/$/, '')}` };
  } catch { return { host: url, all: url }; }
}
/** A skill of a plugin has the plugin's name before its own. */
const skillName = (name: string) => name.split(':').at(-1) || name;

/** What a tool was asked, by the parameter that says it best: its words, or the name of what it is about. */
const ASKED = ['query', 'q', 'search', 'keywords', 'pattern'], ABOUT = ['title', 'name', 'subject', 'summary', 'text', 'message', 'url', 'path'];
function mainOf(input: string): string | null {
  const given = new Map(input.split('\n').flatMap((l): [string, string][] => { const m = /^(\w+): (.+)$/.exec(l); return m && !/^[[{]/.test(m[2]!) ? [[m[1]!.toLowerCase(), m[2]!]] : []; }));
  const of = (keys: string[]) => keys.map((k) => given.get(k)).find((v) => v !== undefined);
  const asked = of(ASKED), about = of(ABOUT);
  return asked !== undefined ? tc.quoted(cut(asked, 80)) : about !== undefined ? cut(about, 80) : null;
}

/** A step's line. `name`: what it was about, `code` when it is code; `tip`: all of it. */
export interface StepWords { lead: string; name: string | null; code: boolean; tail: string | null; tip: string | null }

export function stepWords(i: Step): StepWords {
  const say = (lead: string, name: string | null = null, o: Partial<StepWords> = {}): StepWords => ({ lead, name, code: false, tail: null, tip: null, ...o });
  if (i.k === 'thinking') return say(thoughtFor(i.ms));
  if (i.k === 'agent') return say(i.kind ? `${skillName(i.kind)}: ${i.what}` : i.what);
  const { what, status } = i;
  const verb = ([did, does, failed]: readonly [string, string, string]) => (status === 'ok' ? did : status === 'error' ? failed : does);
  switch (what.t) {
    case 'read': return say(verb(what.media === 'image' ? tc.step.look : tc.step.read), fileName(what.path), { tail: what.from === null ? null : tc.lines(what.from, what.to), tip: what.path });
    case 'search':
      if (!what.words) return say(verb(tc.step.list), what.where === null ? null : fileName(what.where), { tip: what.where });
      return say(verb(tc.step.search), firstLine(what.words), { code: true, tail: what.where === null ? null : tc.within(fileName(what.where)), tip: what.words });
    case 'edit':
      if (what.plan) return say(verb(tc.step.plan));
      return say(status === 'ok' ? tc.step[what.made ? 'write' : 'edit'][0] : verb(tc.step[i.tool === 'Write' ? 'write' : 'edit']), fileName(what.path), { tip: what.path });
    case 'run': {
      const tail = what.background && !/\bbackground\b/i.test(i.title ?? '') ? tc.inBackground : null;
      if (i.title) return say(i.title, null, { tail, tip: what.command });
      return say(verb(what.background ? tc.step.start : tc.step.run), firstLine(what.command), { code: true, tail, tip: what.command });
    }
    case 'web':
      if (what.query !== null) return say(verb(tc.step.web), tc.quoted(what.query));
      return say(verb(tc.step.read), what.url === null ? null : address(what.url).all, { tip: what.url });
    case 'mcp': return say(`${what.service}: ${small(what.tool)}`, mainOf(what.input));
    case 'code': return say(verb(tc.step.code));
    case 'skill': return say(verb(tc.step.skill), skillName(what.name));
    case 'message': return say(verb(tc.step.message), what.to, { tail: what.about });
    case 'stop': return what.what === null ? say(`${verb(tc.step.stop)} ${tc.aTask}`) : say(verb(tc.step.stop), firstLine(what.what), { code: true, tip: what.what });
    case 'other': { const known = tc.tools[i.tool]; return known ? say(verb(known)) : say(i.tool, mainOf(what.input)); }
  }
}

/** The kind of step one is, for a line that several share, and what it was about. */
function kindOf(i: ChatItem): { kind: keyof typeof tc.work | 'thought' | 'own'; one: string; by?: string } | null {
  if (i.k === 'thinking') return { kind: 'thought', one: '' };
  if (i.k !== 'tool') return null;
  const w = i.what;
  switch (w.t) {
    case 'read': return { kind: w.media === 'image' ? 'pictures' : 'files', one: w.path };
    case 'search': return w.words ? { kind: 'searches', one: '' } : { kind: 'folders', one: w.where ?? '' };
    case 'web': return w.query === null ? { kind: 'pages', one: w.url ?? '' } : { kind: 'webs', one: '' };
    case 'skill': return { kind: 'skills', one: w.name };
    case 'mcp': return { kind: onlyAsks(w.tool) ? 'asked' : 'used', one: '', by: w.service };
    case 'run': return { kind: 'commands', one: '' };
    case 'code': return { kind: 'codes', one: '' };
    case 'message': return { kind: 'messages', one: w.to };
    case 'stop': return { kind: 'stops', one: '' };
    case 'edit': return { kind: 'own', one: '', by: tc.step.plan[i.status === 'running' ? 1 : 0] };
    case 'other': { const known = tc.tools[i.tool]; return known ? { kind: 'own', one: '', by: known[i.status === 'running' ? 1 : 0] } : { kind: 'used', one: '', by: i.tool }; }
  }
}

/** Several steps in a line, by kind: what is done, then what goes on. `more`: they are the others of a long list. */
export function workWords(items: readonly ChatItem[], more = false): string {
  const said = [false, true].flatMap((now) => {
    const kinds = new Map<string, { kind: NonNullable<ReturnType<typeof kindOf>>['kind']; by: string; ones: Set<string>; count: number; ms: number }>();
    for (const i of items) {
      const k = kindOf(i);
      if (!k || now !== ('status' in i && i.status === 'running')) continue;
      const key = `${k.kind} ${k.by ?? ''}`, was = kinds.get(key) ?? { kind: k.kind, by: k.by ?? '', ones: new Set(), count: 0, ms: 0 };
      was.ones.add(k.one);
      was.count++;
      if (i.k === 'thinking') was.ms += i.ms ?? 0;
      kinds.set(key, was);
    }
    const w = now ? tc.working : tc.work;
    return [...kinds.values()].map(({ kind, by, ones, count, ms }) => {
      const one = ones.size === 1 ? [...ones][0]! : null;
      switch (kind) {
        case 'thought': return small(thoughtFor(ms));
        case 'own': return small(by);
        case 'files': case 'pictures': case 'folders': return w[kind](ones.size, one && fileName(one));
        case 'pages': return w.pages(ones.size, one && address(one).host);
        case 'skills': return w.skills(ones.size, one && skillName(one));
        case 'messages': return w.messages(count, count === 1 ? one : null);
        case 'asked': case 'used': return w[kind](count, by);
        case 'commands': return w.commands(count, more);
        default: return w[kind](count);
      }
    });
  });
  return capital(said.join(', '));
}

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
    : w.t === 'mcp' || w.t === 'code' || (w.t === 'other' && !tc.tools[i.tool]) ? [tc.failed] : [];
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
      case 'web': return { name: w.query === null ? address(w.url ?? '').all : small([tc.step.web[1], tc.quoted(w.query)].join(' ')) };
      case 'mcp': return { name: `${w.service}: ${small(w.tool)}` };
      case 'skill': return { name: tc.answer.skill(skillName(w.name)) };
      case 'message': return { name: small(`${tc.working.messages(1, w.to)}`) };
      default: return { name: i.title ?? (tc.tools[i.tool] ? small(tc.tools[i.tool]![1]) : i.tool) };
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
