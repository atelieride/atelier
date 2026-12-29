// The chat's strings, loaded with its lazy chunks rather than with en.ts: the live demo's first paint has no room for
// them. Same rules as en.ts: written for macOS, short, sentence case.
const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

export const tchat = {
  chat: 'Chat',
  terminal: 'Terminal',
  /** The switch in the session bar, and its two sides' tips. */
  faces: 'Show this session as',
  chatTip: 'The conversation, formatted',
  terminalTip: 'Claude Code itself',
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
    further: (c: number) => n(c, 'more line'),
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
    /** Where an address that looks like another one leads. */
    opens: (host: string) => `Opens ${host}`,
    /** A picture that isn't in a file. */
    written: 'It is written in the text itself: Atelier doesn’t draw those',
    note: (n: number) => `Note ${n}`,
    back: 'Back to the text'
  },
  fileGone: (name: string) => `${name} isn’t there any more`,
  edits: (c: number) => n(c, 'edit'),

  found: (count: number, unit: 'file' | 'line' | 'match') => (count === 0 ? 'nothing found' : n(count, unit, unit === 'match' ? 'matches' : `${unit}s`)),
  results: (count: number) => n(count, 'result'),
  steps: (count: number) => n(count, 'step'),
  exit: (code: number) => `exit ${code}`,
  failed: 'failed',
  stopped: 'stopped',
  unfinished: 'unfinished',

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

  // The line above the field.
  state: {
    ready: 'Ready',
    done: 'Done',
    doneIn: (time: string) => `Done in ${time}`,
    filesIn: (files: string, time: string) => `${files} in ${time}`,
    stopped: 'Stopped',
    failed: 'It ended with an error',
    menu: 'Claude Code opened a menu',
    again: (time: string) => `in ${time}`,
    tries: (n: number, of: number) => `(${n} of ${of})`,
    /** What opens under the line's words. */
    agents: 'Agents at work'
  },
  // The window with what Claude is at.
  live: { atEnd: 'output comes when it ends' },
  // Words don't come letter by letter, why, and what brings them.
  blocks: {
    label: 'Words arrive in blocks here',
    old: 'Letter by letter takes Claude Code 2.1.339 or later. Update it, then restart this session.',
    managed: 'Your organization’s settings don’t let Claude Code send them letter by letter.',
    failed: 'Claude Code didn’t start with what sends them letter by letter. It is tried again when Atelier restarts.',
    restart: 'This session started without what sends them letter by letter. Restart it: the conversation goes on.',
    away: 'Claude Code isn’t sending them letter by letter. Restart the session to have them: the conversation goes on.'
  },
  // What is read out of what isn't words.
  aloud: {
    code: (language: string | null, lines: number) => `Code${language === null ? '' : ` in ${language}`}, ${n(lines, 'line')}`,
    table: (rows: number, columns: string[]) => `Table with ${n(rows, 'row')}${columns.length > 0 ? `: ${columns.join(', ')}` : ''}`
  },
  todos: (done: number, all: number) => `${done} of ${n(all, 'step')} done`
};
