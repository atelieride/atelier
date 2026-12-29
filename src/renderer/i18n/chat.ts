// The chat's strings, loaded with its lazy chunks rather than with en.ts: the live demo's first paint has no room for
// them. Same rules as en.ts: written for macOS, short, sentence case.
const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
const times = (count: number) => (count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`);
/** What a step is called when it is done, while it goes on, and when it went wrong. */
type Verb = readonly [did: string, does: string, failed: string];

export const tchat = {
  chat: 'Chat',
  terminal: 'Terminal',
  /** The switch in the session bar, and its two sides' tips. */
  faces: 'Show this session as',
  chatTip: (keys: string) => `The conversation, formatted  ${keys}`,
  terminalTip: (keys: string) => `Claude Code itself  ${keys}`,
  region: 'Conversation',
  showChat: 'Show chat',
  showTerminal: 'Show terminal',
  /** The chat's view crashed: the terminal took its place. */
  broke: 'The chat stopped working. The terminal has the whole session.',
  empty: 'No messages yet',
  emptyHint: 'What you and Claude write appears here',

  // Claude's steps, each before what it was about.
  step: {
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
  } satisfies Record<string, Verb>,
  /** Claude Code's own tools whose name says little. */
  tools: {
    ToolSearch: ['Looked up its tools', 'Looking up its tools', 'Couldn’t look up its tools'],
    LSP: ['Looked through the code', 'Looking through the code', 'Couldn’t look through the code'],
    TaskOutput: ['Checked on its background work', 'Checking on its background work', 'Couldn’t check on its background work'],
    BashOutput: ['Checked on its background work', 'Checking on its background work', 'Couldn’t check on its background work'],
    AgentOutputTool: ['Checked on its background work', 'Checking on its background work', 'Couldn’t check on its background work'],
    ListAgents: ['Looked for other agents', 'Looking for other agents', 'Couldn’t look for other agents'],
    ReadNotifications: ['Read its notifications', 'Reading its notifications', 'Couldn’t read its notifications'],
    PushNotification: ['Sent you a notification', 'Sending you a notification', 'Couldn’t send you a notification'],
    CronList: ['Looked at what is scheduled', 'Looking at what is scheduled', 'Couldn’t look at what is scheduled'],
    CronCreate: ['Scheduled a prompt', 'Scheduling a prompt', 'Couldn’t schedule a prompt'],
    CronDelete: ['Cancelled a scheduled prompt', 'Cancelling a scheduled prompt', 'Couldn’t cancel a scheduled prompt'],
    ScheduleWakeup: ['Set when to go on', 'Setting when to go on', 'Couldn’t set when to go on'],
    EnterPlanMode: ['Started planning', 'Starting to plan', 'Couldn’t start planning'],
    EnterWorktree: ['Moved to a worktree', 'Moving to a worktree', 'Couldn’t move to a worktree'],
    ExitWorktree: ['Left its worktree', 'Leaving its worktree', 'Couldn’t leave its worktree'],
    ListMcpResourcesTool: ['Read from a service', 'Reading from a service', 'Couldn’t read from a service'],
    ReadMcpResourceTool: ['Read from a service', 'Reading from a service', 'Couldn’t read from a service'],
    ReadMcpResourceDirTool: ['Read from a service', 'Reading from a service', 'Couldn’t read from a service']
  } as Partial<Record<string, Verb>>,
  thought: (d: string | null) => (d ? `Thought for ${d}` : 'Thought'),
  lines: (from: number, to: number | null) => (to === null ? `from line ${from}` : from === to ? `line ${from}` : `lines ${from}–${to}`),
  within: (folder: string) => `in ${folder}`,
  quoted: (words: string) => `“${words}”`,
  aTask: 'a background task',
  inBackground: 'in the background',
  found: (count: number, unit: 'file' | 'line' | 'match') => (count === 0 ? 'nothing found' : n(count, unit, unit === 'match' ? 'matches' : `${unit}s`)),
  results: (count: number) => n(count, 'result'),
  steps: (count: number) => n(count, 'step'),
  exit: (code: number) => `exit ${code}`,
  failed: 'failed',
  stopped: 'stopped',
  unfinished: 'unfinished',

  /** Steps that share a line. `one`: what it was, when it was one alone. */
  work: {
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
  },
  /** The same, going on now. */
  working: {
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
  },

  // What the person answered about a step, and what stopped it.
  answer: {
    allowed: 'You allowed',
    denied: 'You denied',
    auto: 'Auto mode blocked',
    rule: 'A rule blocks',
    hook: 'A hook blocked',
    once: 'once',
    session: 'for this session',
    always: 'from now on',
    change: (file: string) => `the change to ${file}`,
    skill: (name: string) => `the skill ${name}`
  }
};
