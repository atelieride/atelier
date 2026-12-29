// What Claude's steps are called, one by one and several at once: in the conversation, above the field, in a session's bar
// and in the sidebar, always the same words. Pure.
import { goingOn } from './going-on';
import type { ChatItem } from './types';
import { onlyAsks, type ToolItem } from './work';

const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
const times = (count: number) => (count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`);
/** What a step is called when it is done, while it goes on, and when it went wrong. */
type Verb = readonly [did: string, does: string, failed: string];

/** Claude's steps, each before what it was about. */
export const STEP = {
  read: ['Read', 'Reading', 'Couldn’t read'],
  look: ['Looked at', 'Looking at', 'Couldn’t look at'],
  list: ['Listed', 'Listing', 'Couldn’t list'],
  search: ['Searched for', 'Searching for', 'Couldn’t search for'],
  web: ['Searched the web for', 'Searching the web for', 'Couldn’t search the web for'],
  edit: ['Edited', 'Editing', 'Couldn’t edit'],
  write: ['Created', 'Writing', 'Couldn’t write'],
  plan: ['Wrote its plan', 'Writing its plan', 'Couldn’t write its plan'],
  run: ['Ran', 'Running', 'Ran'],
  start: ['Started', 'Started', 'Couldn’t start'],
  code: ['Ran code', 'Running code', 'Ran code'],
  skill: ['Used the skill', 'Reading the skill', 'Couldn’t use the skill'],
  // An agent written to works on, long after the words went out.
  message: ['Wrote to', 'Wrote to', 'Couldn’t write to'],
  stop: ['Stopped', 'Stopping', 'Couldn’t stop']
} satisfies Record<string, Verb>;
const LOOKED_UP: Verb = ['Looked up its tools', 'Looking up its tools', 'Couldn’t look up its tools'];
const CHECKED: Verb = ['Checked on its background work', 'Checking on its background work', 'Couldn’t check on its background work'];
const FROM_SERVICE: Verb = ['Read from a service', 'Reading from a service', 'Couldn’t read from a service'];
const lookedFor = (what: string): Verb => [`Looked for ${what}`, `Looking for ${what}`, `Couldn’t look for ${what}`];
const workedOn = (what: string): Verb => [`Worked on ${what}`, `Working on ${what}`, `Couldn’t work on ${what}`];
/** Claude Code's own tools whose name says little: all of them, a few of which older versions had. */
export const TOOLS = {
  ToolSearch: LOOKED_UP,
  RefreshMcpTools: LOOKED_UP,
  LSP: ['Looked through the code', 'Looking through the code', 'Couldn’t look through the code'],
  TaskOutput: CHECKED,
  BashOutput: CHECKED,
  AgentOutputTool: CHECKED,
  Workflow: ['Started a workflow', 'Starting a workflow', 'Couldn’t start a workflow'],
  ReportFindings: ['Reported what it found', 'Reporting what it found', 'Couldn’t report what it found'],
  Artifact: workedOn('an artifact'),
  CodeHost: workedOn('the merge request'),
  RemoteTrigger: workedOn('your cloud schedules'),
  Projects: lookedFor('your projects'),
  SendUserFile: ['Sent you a file', 'Sending you a file', 'Couldn’t send you a file'],
  SendFeedback: ['Drafted a feedback report', 'Drafting a feedback report', 'Couldn’t draft a feedback report'],
  ShareOnboardingGuide: ['Shared the onboarding guide', 'Sharing the onboarding guide', 'Couldn’t share the onboarding guide'],
  EndConversation: ['Ended the conversation', 'Ending the conversation', 'Couldn’t end the conversation'],
  TeamCreate: ['Set up a team of agents', 'Setting up a team of agents', 'Couldn’t set up a team of agents'],
  TeamDelete: ['Closed its team of agents', 'Closing its team of agents', 'Couldn’t close its team of agents'],
  ListAgents: lookedFor('other agents'),
  ListConnectors: lookedFor('connectors'),
  SearchMcpRegistry: lookedFor('connectors'),
  SuggestConnectors: lookedFor('connectors'),
  ListPlugins: lookedFor('plugins'),
  SearchPlugins: lookedFor('plugins'),
  SuggestPluginInstall: lookedFor('plugins'),
  ListSkills: lookedFor('skills'),
  SearchSkills: lookedFor('skills'),
  SuggestSkills: lookedFor('skills'),
  propose_skills: lookedFor('skills'),
  ReadNotifications: ['Read its notifications', 'Reading its notifications', 'Couldn’t read its notifications'],
  PushNotification: ['Sent you a notification', 'Sending you a notification', 'Couldn’t send you a notification'],
  CronList: ['Looked at what is scheduled', 'Looking at what is scheduled', 'Couldn’t look at what is scheduled'],
  CronCreate: ['Scheduled a prompt', 'Scheduling a prompt', 'Couldn’t schedule a prompt'],
  CronDelete: ['Cancelled a scheduled prompt', 'Cancelling a scheduled prompt', 'Couldn’t cancel a scheduled prompt'],
  ScheduleWakeup: ['Set when to go on', 'Setting when to go on', 'Couldn’t set when to go on'],
  EnterPlanMode: ['Started planning', 'Starting to plan', 'Couldn’t start planning'],
  EnterWorktree: ['Moved to a worktree', 'Moving to a worktree', 'Couldn’t move to a worktree'],
  ExitWorktree: ['Left its worktree', 'Leaving its worktree', 'Couldn’t leave its worktree'],
  ListMcpResourcesTool: FROM_SERVICE,
  ReadMcpResourceTool: FROM_SERVICE,
  ReadMcpResourceDirTool: FROM_SERVICE,
  McpEvents: FROM_SERVICE,
  WaitForMcpServers: ['Waited for its services', 'Waiting for its services', 'Couldn’t reach its services']
} as Partial<Record<string, Verb>>;

const thought = (d: string | null) => (d ? `Thought for ${d}` : 'Thought');
const lines = (from: number, to: number | null) => (to === null ? `from line ${from}` : from === to ? `line ${from}` : `lines ${from}–${to}`);
const within = (folder: string) => `in ${folder}`;
export const quoted = (words: string) => `“${words}”`;
const A_TASK = 'a background task', IN_BACKGROUND = 'in the background';

/** Steps that share a line. `one`: what it was, when it was one alone. */
const DONE = {
  edits: (c: number, one: string | null) => `edited ${one ?? n(c, 'file')}`,
  files: (c: number, one: string | null) => `read ${one ?? n(c, 'file')}`,
  pictures: (c: number, one: string | null) => `looked at ${one ?? n(c, 'picture')}`,
  folders: (c: number, one: string | null) => `listed ${one ?? n(c, 'folder')}`,
  searches: (c: number) => `searched ${times(c)}`,
  pages: (c: number, one: string | null) => `read ${one ?? n(c, 'web page')}`,
  webs: (c: number) => `searched the web ${times(c)}`,
  skills: (c: number, one: string | null) => (one ? `used the skill ${one}` : `used ${n(c, 'skill')}`),
  asked: (c: number, service: string) => `asked ${service} ${times(c)}`,
  used: (c: number, tool: string) => `used ${tool} ${times(c)}`,
  commands: (c: number, more: boolean) => `ran ${n(c, more ? 'more command' : 'command')}`,
  codes: (c: number) => `ran code ${times(c)}`,
  messages: (c: number, one: string | null) => (one ? `wrote to ${one}` : `wrote ${n(c, 'message')}`),
  stops: (c: number) => `stopped ${n(c, 'command')}`
};
/** The same, going on now. */
const GOING = {
  edits: (c: number, one: string | null) => `editing ${one ?? n(c, 'file')}`,
  files: (c: number, one: string | null) => `reading ${one ?? n(c, 'file')}`,
  pictures: (c: number, one: string | null) => `looking at ${one ?? n(c, 'picture')}`,
  folders: (c: number, one: string | null) => `listing ${one ?? n(c, 'folder')}`,
  searches: () => 'searching',
  pages: (c: number, one: string | null) => `reading ${one ?? n(c, 'web page')}`,
  webs: () => 'searching the web',
  skills: (c: number, one: string | null) => (one ? `reading the skill ${one}` : `reading ${n(c, 'skill')}`),
  asked: (_c: number, service: string) => `asking ${service}`,
  used: (_c: number, tool: string) => `using ${tool}`,
  commands: (c: number, more: boolean) => (more ? (c === 1 ? 'running another' : `running ${c} more`) : `running ${n(c, 'command')}`),
  codes: () => 'running code',
  messages: (c: number, one: string | null) => (one ? `writing to ${one}` : `writing ${n(c, 'message')}`),
  stops: (c: number) => `stopping ${n(c, 'command')}`
};

export type AgentItem = Extract<ChatItem, { k: 'agent' }>;
type Step = ToolItem | AgentItem | Extract<ChatItem, { k: 'thinking' }>;

export const SECOND = 1000;
const MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;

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
const thoughtFor = (ms: number | null) => thought(ms !== null && ms >= SECOND ? duration(Math.round(ms / SECOND) * SECOND) : null);

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const small = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
export const firstLine = (s: string, max = 120) => cut(s.trim().split('\n', 1)[0]!.trim(), max);

export const fileName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
/** An address as it is read: no protocol, no question, no slash at the end. */
export function address(url: string): { host: string; all: string } {
  try {
    const u = new URL(url), host = u.host.replace(/^www\./, '');
    return { host, all: `${host}${u.pathname.replace(/\/$/, '')}` };
  } catch { return { host: url, all: url }; }
}
/** A skill of a plugin has the plugin's name before its own. */
export const skillName = (name: string) => name.split(':').at(-1) || name;

/** What a tool was asked, by the parameter that says it best: its words, or the name of what it is about. */
const ASKED = ['query', 'q', 'search', 'keywords', 'pattern'], ABOUT = ['title', 'name', 'subject', 'summary', 'text', 'message', 'url', 'path'];
function mainOf(input: string): string | null {
  const given = new Map(input.split('\n').flatMap((l): [string, string][] => { const m = /^(\w+): (.+)$/.exec(l); return m && !/^[[{]/.test(m[2]!) ? [[m[1]!.toLowerCase(), m[2]!]] : []; }));
  const of = (keys: string[]) => keys.map((k) => given.get(k)).find((v) => v !== undefined);
  const asked = of(ASKED), about = of(ABOUT);
  return asked !== undefined ? quoted(cut(asked, 80)) : about !== undefined ? cut(about, 80) : null;
}

/** A step's line. `name`: what it was about, `code` when it is code; `tip`: all of it. */
export interface StepWords { lead: string; name: string | null; code: boolean; tail: string | null; tip: string | null }
export const say = (lead: string, name: string | null = null, o: Partial<StepWords> = {}): StepWords => ({ lead, name, code: false, tail: null, tip: null, ...o });
/** All of it, where a name looks like the rest. */
export const plainly = ({ lead, name, tail }: StepWords): string => [lead, name, tail].filter(Boolean).join(' ');

export function stepWords(i: Step): StepWords {
  if (i.k === 'thinking') return say(thoughtFor(i.ms));
  if (i.k === 'agent') return say(i.kind ? `${skillName(i.kind)}: ${i.what}` : i.what);
  const { what, status } = i;
  const verb = ([did, does, failed]: readonly [string, string, string]) => (status === 'ok' ? did : status === 'error' ? failed : does);
  switch (what.t) {
    case 'read': return say(verb(what.media === 'image' ? STEP.look : STEP.read), fileName(what.path), { tail: what.from === null ? null : lines(what.from, what.to), tip: what.path });
    case 'search':
      if (!what.words) return say(verb(STEP.list), what.where === null ? null : fileName(what.where), { tip: what.where });
      return say(verb(STEP.search), firstLine(what.words), { code: true, tail: what.where === null ? null : within(fileName(what.where)), tip: what.words });
    case 'edit':
      if (what.plan) return say(verb(STEP.plan));
      return say(status === 'ok' ? STEP[what.made ? 'write' : 'edit'][0] : verb(STEP[i.tool === 'Write' ? 'write' : 'edit']), fileName(what.path), { tip: what.path });
    case 'run': {
      const tail = what.background && !/\bbackground\b/i.test(i.title ?? '') ? IN_BACKGROUND : null;
      if (i.title) return say(status === 'running' && !what.background ? goingOn(i.title) : i.title, null, { tail, tip: what.command });
      return say(verb(what.background ? STEP.start : STEP.run), firstLine(what.command), { code: true, tail, tip: what.command });
    }
    case 'web':
      if (what.query !== null) return say(verb(STEP.web), quoted(what.query));
      return say(verb(STEP.read), what.url === null ? null : address(what.url).all, { tip: what.url });
    case 'mcp': return say(`${what.service}: ${small(what.tool)}`, mainOf(what.input));
    case 'code': return say(verb(STEP.code));
    case 'skill': return say(verb(STEP.skill), skillName(what.name));
    case 'message': return say(verb(STEP.message), what.to, { tail: what.about });
    case 'stop': return what.what === null ? say(`${verb(STEP.stop)} ${A_TASK}`) : say(verb(STEP.stop), firstLine(what.what), { code: true, tip: what.what });
    case 'other': { const known = TOOLS[i.tool]; return known ? say(verb(known)) : say(i.tool, mainOf(what.input)); }
  }
}

/** The kind of step one is, for a line that several share, and what it was about. */
function kindOf(i: ChatItem): { kind: keyof typeof DONE | 'thought' | 'own'; one: string; by?: string } | null {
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
    case 'edit': return w.plan ? { kind: 'own', one: '', by: STEP.plan[i.status === 'running' ? 1 : 0] } : { kind: 'edits', one: w.path };
    case 'other': { const known = TOOLS[i.tool]; return known ? { kind: 'own', one: '', by: known[i.status === 'running' ? 1 : 0] } : { kind: 'used', one: '', by: i.tool }; }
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
    const w = now ? GOING : DONE;
    return [...kinds.values()].map(({ kind, by, ones, count, ms }) => {
      const one = ones.size === 1 ? [...ones][0]! : null;
      switch (kind) {
        case 'thought': return small(thoughtFor(ms));
        case 'own': return small(by);
        case 'edits': case 'files': case 'pictures': case 'folders': return w[kind](ones.size, one && fileName(one));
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
