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

  /** The conversation can't be read, or not any more. */
  unreadable: 'This conversation can’t be read',
  noMore: 'No more of this conversation can be read here',
  inTerminal: 'The terminal has it all',
  toTerminal: 'Show Terminal',
  loading: 'Reading the conversation…',
  older: 'Reading earlier messages…',
  latest: 'Latest',
  latestTip: 'Back to the end of the conversation',
  toMessage: 'Back to this message',
  picture: (n: number | null) => (n === null ? 'Picture' : `Picture ${n}`),
  noPicture: 'This picture can’t be read any more',
  close: 'Close',
  showAll: 'Show all',
  showLess: 'Show less',

  /** How much of Claude's work is shown. */
  density: {
    label: 'What to show',
    entry: (name: string) => `Show in the chat: ${name}`,
    calm: ['Calm', 'Answers, changed files, failures'],
    normal: ['Normal', 'One line for each group of steps'],
    all: ['Everything', 'Every step open, as in the terminal']
  },

  // Under a line, once it is open.
  body: {
    allLines: (c: number) => `Show all ${c.toLocaleString('en-US')} lines`,
    moreLines: (c: number) => `Show ${n(c, 'more line')}`,
    wholeChange: 'Show the whole change',
    gone: 'The rest can’t be read any more',
    silent: 'It printed nothing',
    atWork: 'Still at work',
    openFile: 'Open File',
    openDiff: 'Open Diff',
    openDiffTip: 'What this file has changed since the last commit',
    unified: 'Unified',
    split: 'Side by Side',
    diffAs: 'Show the change',
    asked: 'Asked',
    answer: 'Answer'
  },
  menu: { copy: 'Copy', copyMessage: 'Copy Message', copyAnswer: 'Copy Answer', copyCommand: 'Copy Command', copyOutput: 'Copy Output', copyPath: 'Copy Path', openLink: 'Open Link', copyLink: 'Copy Link', show: 'What to Show' },
  copied: 'Copied',

  // In what Claude writes.
  words: {
    done: 'Done',
    toDo: 'To do',
    copyCode: 'Copy Code',
    wrap: 'Wrap',
    wrapTip: 'Long lines go on under themselves',
    inBrowser: 'Open in Browser',
    note: (n: number) => `Note ${n}`,
    back: 'Back to the text'
  },
  fileGone: (name: string) => `${name} isn’t there any more`,
  edits: (c: number) => n(c, 'edit'),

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
  },

  // What is neither Claude's nor a prompt.
  note: {
    ran: 'You ran',
    task: 'A background task',
    done: 'is done',
    failed: 'failed',
    stopped: 'was stopped',
    waits: 'waits for work of its own',
    from: 'From',
    session: 'another session',
    scheduled: 'A scheduled prompt',
    hook: { said: 'A hook says', refused: 'A hook told Claude', prompt: 'A hook stopped your message', stopped: 'A hook stopped Claude', failed: 'A hook failed' },
    cleared: 'New conversation',
    compacted: (byItself: boolean, before: string | null, after: string | null) =>
      `Conversation compacted${byItself ? ' by itself' : ''}${before && after ? `, from ${before} tokens to ${after}` : ''}`
  },

  // What a turn came to.
  tests: {
    passed: (c: number) => `${c.toLocaleString('en-US')} passed`,
    failed: (c: number) => `${c.toLocaleString('en-US')} failed`,
    pass: 'tests passed',
    fail: 'tests failed',
    ran: 'tests ran'
  },
  strip: {
    files: (c: number) => `${n(c, 'file')} changed`,
    unsure: (c: number) => `${n(c, 'file')} another session may have changed, not counted`,
    moreFiles: (c: number) => `and ${c} more`,
    show: 'Show Changes',
    showTip: 'This session’s changes, in Changes',
    stale: 'Files changed after this run'
  },
  end: { stopped: 'You stopped Claude', lost: 'Claude Code closed before this was over' },
  asked: { waits: 'Waiting for your answer', none: 'You didn’t answer', added: (words: string) => `You added: “${words}”` },
  plan: { name: 'Plan', approved: 'You approved the plan', back: 'You sent the plan back', waits: 'Waiting for your answer', none: 'You didn’t answer' },
  left: (c: number) => `${n(c, 'message')} taken back. Files stayed as they were`,
  todos: (done: number, all: number) => `${done} of ${n(all, 'step')} done`
};
