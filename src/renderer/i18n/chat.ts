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
  /** A new session whose Claude never began. */
  notStarted: { said: (title: string | null) => `${title === null ? 'Claude' : `“${title}”`} didn’t start: what you wrote didn’t go in`, copy: 'Copy' },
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
  newer: 'Reading later messages…',
  latest: 'Latest',
  latestTip: 'Back to the end of the conversation',
  toMessage: 'Back to this message',
  picture: (n: number | null) => (n === null ? 'Picture' : `Picture ${n}`),
  noPicture: 'This picture can’t be read any more',
  close: 'Close',
  showAll: 'Show all',
  showLess: 'Show less',

  /** The marks at the side of the page, one for each message of the person's; one for several where they are too many. */
  rail: {
    label: 'Your messages',
    at: (which: number, of: number) => `${which.toLocaleString('en-US')} of ${of.toLocaleString('en-US')}`,
    first: (of: number) => `First of ${n(of, 'message')}`,
    changed: 'Files changed',
    some: 'Files changed in some',
    failed: 'It ended with an error',
    waits: 'Claude waits for your answer'
  },
  /** What ended while nobody looked. `at`: after "Recap". */
  since: { label: 'New since you looked', at: (when: string) => `since ${when}` },

  /** How much of Claude's work is shown. */
  density: {
    label: 'What to show',
    entry: (name: string) => `Show in the chat: ${name}`,
    calm: ['Calm', 'Answers, changed files, failures'],
    normal: ['Normal', 'One line for each group of steps'],
    all: ['Everything', 'Every step open, as in the terminal']
  },

  // Settings › Chat.
  settings: {
    on: { label: 'Chat view', hint: 'See your Claude sessions as conversations, and write to Claude there. Each gets a Chat | Terminal switch, and its terminal keeps running behind the chat.' },
    news: { label: 'New sessions open in', hint: (keys: string) => `For those you start from Atelier. ${keys} switches any of them.`, in: { terminal: 'Terminal', chat: 'Chat' } },
    mentioned: { label: 'Mentioned', hint: 'The files, links and pages a chat names, in a view of their own beside Changes.' },
    width: { label: 'Chat width', hint: 'Fixed keeps lines easy to read; wide takes the whole pane.', is: { fixed: 'Fixed', wide: 'Wide' }, entry: 'Wide chat' }
  },

  // What the chat names, ready to open again: a view among the side ones, a popover in a window of its own.
  mentioned: {
    title: 'Mentioned',
    here: 'Mentioned in this chat',
    of: (session: string) => `Mentioned in ${session}`,
    filter: 'Filter',
    clear: 'Clear the filter',
    fresh: (c: number) => `${c.toLocaleString('en-US')} new`,
    freshTip: 'Put them in the list',
    in: { files: 'Files', artifacts: 'Artifacts', code: 'Pull requests and issues', tasks: 'Tasks', web: 'Web', steps: 'Only in the steps' },
    stepsTip: 'Files Claude worked with and nobody named',
    who: { you: 'You', claude: 'Claude' },
    times: (c: number) => (c === 1 ? 'Mentioned once' : `Mentioned ${c.toLocaleString('en-US')} times`),
    away: 'outside the project',
    gone: 'Not there any more',
    local: (pc: boolean) => (pc ? 'On this PC' : 'On this Mac'),
    none: 'Nothing mentioned yet',
    noneHint: 'Files, links and pages named in this chat stay here, ready to open again.',
    noSession: 'Nothing here yet',
    noSessionHint: 'Open a Claude session to see what its chat mentions.',
    noMatch: 'No match',
    older: 'Older ones aren’t listed',
    show: 'Show in Chat',
    notThere: 'That part of the chat isn’t there any more'
  },

  // Looking for words in the conversation.
  find: {
    label: 'Find in this conversation',
    /** In the palette, and in the conversation's own menu. */
    entry: 'Find in conversation',
    item: 'Find…',
    /** The one button of a narrow bar. */
    both: 'Find, and what to show',
    previous: 'Previous',
    next: 'Next',
    where: 'Where',
    among: { all: 'All', mine: 'My prompts', claude: 'Claude', work: 'Files and commands' },
    none: 'No results',
    at: (which: number, of: number) => `${which.toLocaleString('en-US')} of ${of.toLocaleString('en-US')}`,
    many: (count: string) => `${count} results`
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
    showTip: 'In Review, where you can comment on a line',
    none: (c: number) => `Git has no changes left in ${c === 1 ? 'this file' : 'these files'}: committed, put back, or never tracked`,
    stale: 'Files changed after this run'
  },
  end: { stopped: 'You stopped Claude', lost: 'Claude Code closed before this was over' },
  asked: { waits: 'Waiting for your answer', none: 'You didn’t answer', decide: 'You let Claude decide', added: (words: string) => `You added: “${words}”` },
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
    /** Before there is a session: whether the folder is trusted, a sign-in. */
    first: 'Claude Code asks something first',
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
  // A session that is over: its conversation stays, to be read.
  over: {
    label: 'A session that is over',
    ended: 'Claude has ended',
    resume: 'Resume',
    resumeTip: 'Start Claude again, with this conversation',
    entry: 'Resume this conversation'
  },
  // A past conversation, in its sheet.
  past: {
    resumeTip: 'Go on with it, in a session of its own',
    none: 'Nothing to read here',
    noneHint: 'No transcript of it was found in this project',
    broke: 'This conversation couldn’t be shown'
  },
  // The field, and what is over it.
  field: {
    label: 'Message to Claude',
    ask: 'Ask for a change, / for commands, @ for files',
    step: 'Write now, it goes in at the next step',
    later: 'Write now, it goes when Claude is done',
    answer: 'Write now, it goes after your answer',
    asleep: 'Write to wake it up',
    waking: 'Write now, it goes as soon as Claude is there',
    over: 'Write to resume it',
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
    over: 'goes as soon as Claude is there',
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
    mended: 'it changed before it could go',
    'not-offered': 'this session hasn’t got it',
    code: 'in Code Mode it changes only while Claude is at rest',
    other: 'Claude Code went on in that one',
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
  // The usage limit that stopped Claude: over the field, and in the line above it.
  limit: {
    of: { fiveHour: '5-hour', sevenDay: 'weekly' },
    /** Which one isn't known. */
    any: 'usage',
    title: (name: string) => `You’ve reached the ${name} limit`,
    /** `when`: "at 18:40", "tomorrow at 09:00". */
    resets: (when: string) => `resets ${when}`,
    reset: (when: string) => `reset ${when}`,
    goesOn: (when: string) => `Claude goes on by itself ${when}, from where it stopped.`,
    goesOnSoon: 'Claude goes on by itself in a moment, from where it stopped.',
    resume: 'Resume at reset',
    resumeTip: 'Turned off, Claude stays where it stopped',
    stillOn: 'Still on',
    unseen: 'The terminal doesn’t show that Claude waits: have a look there',
    over: 'The limit has reset',
    /** It did while nothing here was awake: Claude Code asks whether to go on. */
    enterTitle: 'Claude waits for an Enter',
    enter: 'Press it in the terminal, and Claude goes on from where it stopped.',
    paused: (name: string) => `Paused by the ${name} limit`,
    resumes: (when: string) => `resumes ${when}`,
    resumesSoon: 'resumes in a moment',
    stopped: (name: string) => `Stopped by the ${name} limit`,
    waitAgain: '/rate-limit-options in the terminal waits for the reset again',
    inTerminalTip: 'What Claude Code says of it, and its own keys'
  },
  // What Claude asks before it goes on, over the field.
  cards: {
    /** Its place among those that are open. */
    which: (n: number, of: number) => `${n} of ${of}`,
    agent: (name: string) => (/\bagent$/i.test(name) ? `The ${name} asks` : `The ${name} agent asks`),
    anAgent: 'An agent asks',
    something: 'something',
    asks: { question: 'Claude has a question', questions: (c: number) => `Claude has ${n(c, 'question')}`, plan: 'The plan is ready for you' },
    /** `keys`: the digits of its choices. */
    keys: (keys: string) => `${keys} when this card is focused`,
    /** Before the words it asks with: they are its own. */
    says: 'Claude:',
    agentSays: 'The agent:',
    // What a step would do, with the name of what it is about.
    ask: {
      run: 'Run a command?',
      start: 'Start a command in the background?',
      edit: (name: string) => `Edit ${name}?`,
      write: (name: string) => `Write ${name}?`,
      read: (name: string) => `Read ${name}?`,
      look: (name: string) => `Look at ${name}?`,
      search: 'Search the files?',
      list: 'List a folder?',
      page: 'Read a web page?',
      web: 'Search the web?',
      code: 'Run code?',
      skill: (name: string) => `Use the skill ${name}?`,
      message: (to: string) => `Write to ${to}?`,
      stop: 'Stop a background task?',
      use: (tool: string) => `Use ${tool}?`
    },
    wholeFile: 'The whole file, as it will be',
    emptyFile: 'An empty file',
    lines: (from: number, to: number | null) => (to === null ? `from line ${from}` : from === to ? `line ${from}` : `lines ${from}–${to}`),
    what: 'What is allowed',
    more: 'Also given',
    below: (c: number) => `${n(c, 'more line')} below`,
    /** Of a text whose lines aren't all as tall. */
    belowAbout: (c: number) => `About ${n(c, 'more line')} below`,
    end: 'That’s all of it',
    /** What a mark in a text stands for. */
    mark: 'A character that can’t be seen, or that turns the text around it',
    once: 'Allow once',
    onceTip: 'Only this time',
    always: (what: string, where: string) => `Always allow ${what} ${where}`,
    session: (what: string) => `Allow ${what} for this session`,
    edits: (what: string) => `Allow ${what ? `${what} ` : ''}and switch to Accept edits`,
    where: { local: 'in this project', project: 'in this project, for everyone', user: 'in every project' },
    kept: {
      local: 'Only for you: it is kept in the project’s .claude/settings.local.json',
      project: 'It is kept in the project’s .claude/settings.json, which others have too',
      user: 'It is kept in your own Claude Code settings',
      session: 'Until this session ends',
      edits: 'File edits and common file commands go ahead without asking, until this session ends'
    },
    denies: 'Deny…',
    deny: 'Deny',
    /** What comes of it, with words and with none; and where those are written. */
    denial: {
      claude: { tip: 'With words Claude goes on by them, without it stops', none: 'Claude stops here', label: 'What Claude should do instead', hint: 'Tell Claude what to do instead, or it stops here' },
      agent: { tip: 'The agent goes on without this, and by your words if there are any', none: 'The agent goes on without this', label: 'What the agent should do instead', hint: 'Tell the agent what to do instead' }
    },
    inTerminal: 'In Terminal',
    inTerminalTip: 'The same request, with every choice Claude Code has for it',
    /** Not all of it is here to be seen, or nothing can be answered from here. */
    notWhole: 'Not all of it can be shown here: look at it in the terminal before you allow it',
    onlyThere: 'This one is answered in the terminal',
    not: 'Not answered',
    changed: 'the terminal shows another request by now',
    first: (where: string) => `${where} first: yours did nothing`,
    noMore: 'It isn’t asked any more: your answer did nothing',
    gone: 'It isn’t asked any more',
    answered: { terminal: 'Answered in the terminal', phone: 'Answered on the phone', voice: 'Answered by voice' },
    stays: 'What you wrote is still here',
    /** The request is still there. */
    staysAlone: 'This denial takes no words: what you wrote is still here',
    toField: 'Put in the field',
    toFieldTip: 'To send it as a message',
    yours: 'What you wrote',
    question: {
      page: (n: number, of: number) => `${n} of ${of}`,
      /** Where other requests are counted too. */
      pageOf: (n: number, of: number) => `Question ${n} of ${of}`,
      any: 'pick any',
      keys: (n: number) => `The keys 1 to ${n} answer when this card is focused`,
      other: 'Something else',
      otherHint: 'Something else…',
      first: 'Pick an answer, or write your own',
      next: 'Next',
      back: 'Back',
      send: 'Send answers',
      sendOne: 'Send answer',
      decide: 'Let Claude decide',
      decideTip: 'Claude answers in your place and goes on',
      look: (option: string) => `Preview: ${option}`,
      noLook: 'This one has no preview'
    },
    plan: {
      title: 'Plan',
      what: 'The plan',
      /** Something in it is only there for who reads its source. */
      raw: 'As Claude wrote it: formatted, part of it would be out of sight',
      also: 'Approving it also allows',
      into: { acceptEdits: 'Approve and accept edits', default: 'Approve, ask for each edit', auto: 'Approve, go on in Auto' },
      change: 'Say what to change…',
      changeTip: 'Claude goes over the plan again, and asks again',
      changes: 'What to change in the plan',
      changesHint: 'Say what to change in the plan',
      send: 'Send'
    }
  },
  /** A text left in the terminal, where a prompt is written there. */
  offer: {
    in: 'Typed in the terminal',
    take: 'Take it here',
    takeTip: 'Out of the terminal, into this field',
    only: 'The terminal holds a text that can only be sent there'
  },

  // The window with what Claude is at.
  live: { atEnd: 'output comes when it ends', line: (n: number) => `line ${n}` },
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
