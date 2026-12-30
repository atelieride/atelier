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
  /** Over the chat, for what is open there; and in its place. */
  toTerminal: 'Show Terminal',
  openTerminal: 'Open Terminal',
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
  /** The terminal up over the chat, for something that is only there. */
  peek: { here: 'This one lives in the terminal', tip: 'Over the chat, for what is open there' },
  signIn: 'Sign In',
  signInTip: 'Claude Code’s own menu, in the terminal',
  /** After a turn that failed; `again` is what Claude is told. */
  tryAgain: { button: 'Try Again', tip: 'Sends Claude “Try again”', again: 'Try again' },

  // The field, and what is over it.
  field: {
    label: 'Message to Claude',
    ask: 'Ask for a change, / for commands, @ for files',
    step: 'Write now, it goes in at the next step',
    later: 'Write now, it goes when Claude is done',
    answer: 'Write now, it goes after your answer',
    asleep: 'Write to wake it up',
    shell: 'A command for the shell',
    shellTip: 'Runs in this project; Claude reads the output',
    send: 'Send',
    run: 'Run',
    /** It was sent, and is there still. */
    goes: { picture: 'It goes once its picture is there', mode: 'It goes once the mode has changed' },
    paste: (which: number) => `Pasted text #${which}`,
    pasted: (lines: number, chars: number) => (lines > 1 ? n(lines, 'line') : n(chars, 'character')),
    rest: (chars: number) => `${n(chars, 'more character')}, all of them in the message`,
    out: 'Take it out',
    /** One that had no name. */
    picture: 'Pasted picture',
    look: 'Click to see it large',
    noPicture: 'That picture can’t go with a message: Claude takes PNG, JPEG, GIF and WebP',
    tooLarge: 'That picture is larger than 30 MB: it can’t go with a message',
    tooMany: 'A message has 20 pictures at most: the first ones are there',
    add: 'Add pictures and files',
    addTip: 'Or paste them, or drop them on the chat',
    drop: 'Drop to add to your message'
  },
  stop: 'Stop',
  stopTip: 'As Esc in the terminal. What is in line waits for you',
  waits: {
    label: 'Messages in line',
    step: 'goes in at the next step',
    working: 'goes in when Claude is done',
    answer: 'goes after your answer',
    menu: 'goes once Claude Code’s menu is closed',
    schedule: 'goes after the scheduled prompt',
    busy: 'goes in a moment',
    waking: 'goes as soon as Claude is there',
    stopped: 'you stopped Claude',
    you: 'waits for you',
    not: 'not sent',
    unsure: 'may have been sent: look in the terminal first',
    /** In place of the words of one that only the terminal has. */
    command: 'A command written in the terminal',
    pictures: (c: number) => n(c, 'picture'),
    back: 'Take back',
    backTip: 'Back in the field, the others stay in line',
    again: 'Send again',
    againTip: 'As it is written here',
    all: 'Send',
    allTip: (c: number) => (c > 1 ? `All ${c}, in this order` : 'It goes in now'),
    now: 'Stop and send',
    nowTip: 'Claude stops, and reads what is in line at once'
  },
  /** Why something didn't come through, after "Not sent:" and the like. */
  why: {
    request: 'Claude asked something first',
    menu: 'Claude Code has a menu open',
    schedule: 'a scheduled prompt was going in',
    silent: 'Claude Code didn’t answer',
    gone: 'its session isn’t there any more',
    busy: 'something else was being typed there',
    draft: 'the terminal holds a text that can’t be put aside',
    changed: 'the terminal didn’t take it as it is written',
    command: 'Claude Code takes it for a command, a word before it makes it a message',
    unknown: 'its session has no such command',
    unlisted: 'Atelier doesn’t know this command',
    pictures: 'this command takes no pictures',
    image: 'a picture wasn’t taken',
    typed: 'it is typed in the terminal',
    unsure: 'Claude Code didn’t say whether it came',
    full: 'too much waits here already',
    idle: 'there was nothing to stop',
    went: 'it has gone in',
    long: 'a message has 400,000 characters at most',
    many: 'a message has 20 pictures at most',
    'not-offered': 'this session hasn’t got it',
    lost: 'try again'
  },
  suggest: { commands: 'Commands', files: 'Files and folders' },
  // How much Claude does without asking.
  mode: {
    label: 'Mode',
    is: (name: string) => `Mode: ${name}`,
    names: { default: 'Ask first', acceptEdits: 'Accept edits', plan: 'Plan', auto: 'Auto', bypassPermissions: 'Bypass' },
    does: {
      default: 'Claude asks before it changes a file or runs a command',
      acceptEdits: 'This project’s files change without a question; most commands still ask',
      plan: 'Claude looks into it and writes a plan. Nothing changes before you approve it',
      auto: 'No questions: Claude Code checks each step, and stops what looks unsafe',
      bypassPermissions: 'Nothing is asked, and nothing is checked'
    },
    changing: 'Changing…',
    /** `keys`: the terminal's own for it. */
    only: (keys: string) => `Change it in the terminal, with ${keys}`,
    /** Where that is another name than the one it has here. */
    own: (name: string) => `“${name}” in Claude Code`
  },
  // How hard Claude thinks.
  effort: {
    is: (level: string) => `${level[0]?.toUpperCase() ?? ''}${level.slice(1)} effort`,
    tip: (model: string | null, level: string) => `${model ? `${model}, ` : ''}${level} effort\n/effort and /model change them`
  },
  notice: {
    send: 'Not sent',
    stop: 'Claude goes on',
    back: 'Not taken back',
    mode: 'Mode not changed',
    command: (name: string) => `${name} didn’t go in`,
    restart: 'Not restarted',
    first: 'Answer Claude’s request first',
    noMode: (name: string) => `This session has no ${name} mode`,
    between: (is: string, not: string) => `The mode is ${is}, not ${not}`,
    unsure: 'It may have been sent: look in the terminal before you send it again',
    unknown: (name: string) => `There is no command ${name}`,
    pictures: (name: string) => `${name} takes no pictures`,
    shell: 'A shell line takes no pictures',
    /** What can be done about these two: how it is sent then. */
    how: { words: 'Send as a message', alone: 'Send without them' },
    stays: 'What was in line is typed in the terminal now: it can only be sent there',
    picture: 'one in line has a picture that only the terminal can send'
  },
  /** A text left in the terminal, where a prompt is written there. */
  offer: {
    in: 'Typed in the terminal',
    take: 'Take it here',
    takeTip: 'Out of the terminal, into this field',
    only: 'The terminal holds a text that can only be sent there'
  },

  // The window with what Claude is at.
  live: { atEnd: 'output comes when it ends' },
  // Words don't come letter by letter, why, and what brings them.
  blocks: {
    label: 'Words arrive in blocks here',
    tip: 'Click to see why',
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
