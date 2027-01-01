import type { IconName } from '../components/Icon.astro';
import type { DemoView } from '../../../src/demo/protocol';
import { REPO_URL } from '../lib/repo';

export interface FeatureRowData {
  id: string;
  eyebrow: string;
  title: string;
  text: string;
  bullets: string[];
  shot: 'sessions' | 'ask' | 'chat' | 'workspace' | 'folders' | 'background' | 'scheduled' | 'recap' | 'docker' | 'redis' | 'databases' | 'changes' | 'automations' | 'worktrees' | 'editor' | 'dictation' | 'accounts' | 'alive';
  /** The shot starts at the window's top-left corner (CLIPS in tests/e2e/site-shots.manual.ts): traffic lights drawn. */
  corner: boolean;
  /** Its phone crop (MOBILE in the same file) starts at the corner too. */
  phoneCorner?: boolean;
  alt: string;
  /** The shortcut shown beside the title on /features, in mono: the key, two
   *  spaces, what it does. Rows without one show nothing there. */
  shortcut?: string;
  /** The live demo can show this feature: the row gets "Try it", and the demo
   *  opens on `view`, the command the native menu sends for it, or a view of the demo itself (DEMO_VIEWS) when no
   *  command shows what the row promises (the editor: Files and a file open).
   *  A command, never a custom demo state: every command is already a state the app supports. Commands that
   *  show something rather than toggle it, so opening a second time never hides what the row promised (split-right,
   *  which adds a pane each time, is sent only from one pane: src/demo/shell/open-view.ts). */
  demo?: { view: DemoView };
}

export interface BentoItem { icon: IconName; title: string; text: string }

/** A tile of the home's "beside the session" grid: a link to its row on
 *  /features, a window onto the row's shot drawn 1:1, `focus` (CSS object-position) on the part that tells it. */
export interface Tile { id: FeatureRowData['id']; title: string; text: string; focus: string }
/** A cell of the home's "Your Claude. Your Mac." strip: a title, a mono word, a line. */
export interface MacCell { title: string; mono: string; text: string }
/** A piece of an answer: text, or a link as data (never an HTML string). */
export type FaqPart = string | { text: string; href: string };
export interface FaqItem { q: string; a: FaqPart[] }

export const rows: FeatureRowData[] = [
  {
    id: 'sessions', eyebrow: 'Sessions', title: 'Know who needs you.',
    text: 'Every session shows what it is doing. When one needs you, you know — and ⌘J takes you there.',
    bullets: ['Needs permission, has a question, working, done, failed', 'Notification center, Dock menu and banners', 'Context, cost and limits, for each of your Claude accounts'],
    shot: 'sessions', corner: true, alt: 'Sessions grouped by state: two need you, two are working, one is done',
    shortcut: '⌘J  next waiting',
    demo: { view: 'view-sessions' }
  },
  {
    id: 'ask', eyebrow: 'Ask', title: 'Catch up without interrupting.',
    text: 'Ask a session where it is, what\'s left or why it chose something. A read-only side chat answers from its conversation and your code, while the session keeps working, its context untouched.',
    bullets: ['Catch me up: your requests, done or not, where it is and the choices it made', 'File links that open the code, a verdict on how far it got; Help me decide when it asks you', 'Read-only: it never edits files, runs commands or interrupts the session', 'Runs on your Claude account, Sonnet by default; pick another model or account'],
    shot: 'ask', corner: false, alt: 'Ask docked beside a session waiting for permission: a Help me decide card, then Catch me up with its two requests, one done and one waiting for your OK, where it is and the choices it made',
    shortcut: '⌘I  Ask About This Session',
    demo: { view: 'demo:ask' }
  },
  {
    id: 'workspace', eyebrow: 'Workspace', title: 'Everything side by side.',
    text: 'Sessions, terminals and files are tabs. Split them into up to four panes, side by side or stacked, and keep separate lines of work in workspaces and the activities inside them.',
    bullets: ['Split view with up to four panes, side by side or stacked (⌘\\, ⌥⌘\\)', 'Command palette (⌘K) for files, sessions and commands', 'Drag a tab out into its own window (⇧⌘O)'],
    shot: 'workspace', corner: false, alt: 'Split view: a Claude Code session next to a file, with another session stacked under the file',
    shortcut: '⌘\\  split',
    demo: { view: 'split-right' }
  },
  {
    id: 'background', eyebrow: 'Background', title: 'See what runs in the background.',
    text: 'Click a session\'s chip to see its agents, shells and monitors. Open one beside the session and watch it live, or open the Artifacts it published.',
    bullets: ['Live output of background shells and monitors', 'Each subagent\'s steps as it takes them', 'Scheduled wake-ups with a countdown'],
    shot: 'background', corner: false, alt: 'The Background tab of a session: two agents and a test run listed, the test run\'s output arriving live',
    shortcut: '⌘⌥B  Background',
    demo: { view: 'show-background' }
  },
  {
    id: 'scheduled', eyebrow: 'Scheduled prompts', title: 'Send it later.',
    text: 'Write the next prompt now and pick when it goes: in an hour, tomorrow at nine, or right after your usage limit resets. At that time Atelier types it into the session, once Claude is free.',
    bullets: ['Several per session, never two at the same minute', 'It waits while Claude works or asks, or skips that turn: your call', 'Sent by the background service, even with the app closed'],
    shot: 'scheduled', corner: false, alt: 'The Schedule a prompt sheet over a session: the prompt, presets up to "When usage resets", the session\'s next 24 hours on a rail',
    shortcut: '⌘⌥⏎  Schedule Prompt',
  },
  {
    id: 'recap', eyebrow: 'Recap', title: 'Come back to what got done.',
    text: 'Your sessions kept going while you were away. Recap tells what each one did, request by request: the files it changed, its commits, how the tests ended and what it left open.',
    bullets: ['Back after ten minutes or more, the bottom bar says how many sessions finished', 'Any time from ⌘K: since you left, today or since yesterday', 'Facts from your conversations and repositories, read on your computer; Ask is one click away for the why'],
    shot: 'recap', corner: false, alt: 'Recap: the requests of five sessions, newest first, and what the gift card one came to: three files, two commits, 14 tests passed, one thing left open',
    shortcut: '⌘K  Recap',
  },
  {
    id: 'chat', eyebrow: 'Chat', title: 'The same session, as a conversation.',
    text: 'A beta: turn it on in Settings. Read what Claude writes with its tables and code in shape, open only the steps you care about, and answer from the chat. Claude Code keeps running in the terminal behind it, one click away.',
    bullets: ['Permissions, questions and plans on a card that shows the whole request', 'Write while Claude works: messages wait in line, and you can take them back', '/ for commands, @ for files, ! for the shell; paste or drop pictures and files', 'Find words in the whole conversation, or read a past one without resuming it'],
    shot: 'chat', corner: false, alt: 'The auth-refactor session as a chat: what was asked, the file Claude changed, its answer with a table, and a card that asks to run the auth tests, over the field to write in',
    shortcut: '⌥⌘J  Chat or terminal',
    demo: { view: 'demo:chat' }
  },
  {
    id: 'docker', eyebrow: 'Docker', title: 'Your containers, next to Claude.',
    text: 'Atelier finds Docker Desktop, OrbStack or Colima on its own. Read your stack\'s logs, see why a container stopped, and send the lines that matter to a session.',
    bullets: ['Logs of one container or the whole stack, errors and traces folded', 'Why it stopped: exit code, last lines, environment with secrets masked', 'Read-only: Atelier never starts, stops or runs anything in a container'],
    shot: 'docker', corner: false, alt: 'The logs of a Docker container in Atelier: two errors selected, ready to send to a Claude session',
    shortcut: '⌥↵  send to the session',
    demo: { view: 'view-docker' }
  },
  {
    id: 'redis', eyebrow: 'Redis', title: 'Your Redis, keys and queues.',
    text: 'Atelier finds the Redis your project uses — on your Mac, in Docker or from Homebrew. Browse keys, watch your queues, and ask Claude why a job failed.',
    bullets: ['Keys by namespace, values pretty-printed, secrets masked until you show them', 'Queues of BullMQ, Bull, Sidekiq, Laravel, Celery, RQ, Asynq and Resque, failed jobs with their stack', 'Local only: every change asks first and can be undone'],
    shot: 'redis', corner: false, alt: 'The failed jobs of a BullMQ queue in Atelier: the error and its stack, one click from asking Claude why it failed',
    shortcut: '⌃⇧R  Redis',
    demo: { view: 'view-redis' }
  },
  {
    id: 'databases', eyebrow: 'Databases', title: 'Your Postgres, read-only and readable.',
    text: 'Connect your Postgres — on your Mac, in Docker or remote through an SSH tunnel. Browse tables as you scroll, read JSON as a tree, follow foreign keys both ways, and hand rows to Claude. Every query runs in a read-only transaction.',
    bullets: ['Structure, indexes, relations and DDL, and an overview of what the server is running', 'Send rows or a table\'s schema to a session; mask emails and secrets first', 'Local, in Docker or remote through an SSH tunnel; passwords encrypted like the connectors\' tokens'],
    shot: 'databases', corner: false, alt: 'The orders table of a Postgres database in Atelier, newest first, the row inspector open on the newest order with its customer\'s card from the foreign key',
    shortcut: '⌃⇧B  Databases',
    demo: { view: 'view-databases' }
  },
  {
    id: 'changes', eyebrow: 'Changes', title: 'See who changed what.',
    text: 'Every changed file carries the colour of the session that touched it — down to the exact command. Commit it right there.',
    bullets: ['Changes by session or by repository, reviewed with line comments sent back to Claude', 'Commit and push from the panel, several repositories at once, messages written by Claude', 'Source Control: sync, branches and stashes, history graph, pull request and CI chips'],
    shot: 'changes', corner: false, alt: 'The changed files coloured by session, one staged, and the commit drawer with a message Claude wrote, next to the file\'s diff',
    shortcut: '⌥⌘M  message by Claude',
    demo: { view: 'review-all' }
  },
  {
    id: 'automations', eyebrow: 'Automations', title: 'Tasks that start themselves.',
    text: 'Turn them on in Settings, then pick a ClickUp list, a Notion database or a Jira project and what a task must match. When one does, Atelier starts a Claude session on it in a worktree of its own, and says why.',
    bullets: ['Its own branch and worktree for each task; it never merges or pushes', 'Limits per rule, per day and across projects, and a pause near your usage limit', 'It stops to ask you, or decides and lists every choice at the end'],
    shot: 'automations', corner: false, alt: 'The Automations tab: a rule that is on, what it watches and what Claude does, its guardrails, and its runs at work and for review',
    shortcut: '⌘⇧A  Automations',
    demo: { view: 'view-automations' }
  },
  {
    id: 'worktrees', eyebrow: 'Worktrees', title: 'A branch for each session. Then Land.',
    text: 'Turn it on in Settings and a new session can start in a git worktree of its own, on a new branch, apart from what the others are changing. When it is done, Land merges the branch into your main one.',
    bullets: ['A set-up command of yours runs in each new worktree before Claude starts', 'The merge is tried apart first: you see what would go in before anything moves, and nothing is pushed', 'Both sides changed the same lines? One click hands the merge to the session that knows the branch', 'Once landed, the worktree and its branch can go; work not merged is never thrown away'],
    shot: 'worktrees', corner: false, alt: 'Land open on the gift-cards branch: two commits and three files, nothing in the way of merging them into main',
  },
  {
    id: 'editor', eyebrow: 'Editor', title: 'A real editor next to Claude.',
    text: 'Open, edit and save files without leaving the session. When Claude edits the same file, nothing gets lost.',
    bullets: ['Find and replace, comments, Markdown preview, a JSON tree and CSV tables','Compare, keep yours or reload when Claude changes a file', '⌘L mentions the selected lines in the session'],
    shot: 'editor', corner: false, alt: 'A TypeScript file with its changes marked in the margin, next to the session that made them',
    shortcut: '⌘L  @session.ts#L11-17',
    demo: { view: 'demo:editor' }
  },
  {
    id: 'folders', eyebrow: 'Folders', title: 'One window for the whole change.',
    text: 'A change that spans your app and the library it uses? Add that folder to the window and work on both: its files, sessions and repositories show next to the project\'s own. When a line of work deserves a window of its own, drag it there, its sessions still running.',
    bullets: ['Add Folder to Window… in the File menu, or drop a folder from Finder on Files', 'Files, Find in Files, Quick Open, Source Control and Changes reach every folder', 'Drag a workspace, an activity or a Claude session to another window: nothing restarts'],
    shot: 'folders', corner: true, phoneCorner: true, alt: 'Files with two folders, acme-store and acme-ui, each in its own section, and acme-ui\'s Banner.tsx open beside them'
  },
  {
    id: 'dictation', eyebrow: 'Dictation', title: 'Talk to Claude.',
    text: 'Hold ⌥Space and speak. Transcription runs on your computer, so your voice never leaves it.',
    bullets: ['On-device: Apple\'s live recognizer on macOS 26, whisper.cpp on Metal elsewhere', 'Optional clean-up of whisper\'s text by Claude Haiku (the text, never the audio)', 'Off until you turn it on'],
    shot: 'dictation', corner: false, alt: 'The dictation pill listening while Claude waits for an answer',
    shortcut: '⌥Space  hold to talk',
  },
  {
    id: 'accounts', eyebrow: 'Claude accounts', title: 'All your Claude accounts, side by side.',
    text: 'More than one Claude subscription? Pick the account as you start a session, with its limits in view. Every session remembers which one it runs as.',
    bullets: ['Each account\'s 5-hour and weekly limits, right where you choose', 'The account under each session that runs as another one, or once on its workspace when they all do', 'Resume, the session panel and dictation clean-up follow each session\'s account', 'Your own claude flags on every new session, or on one account\'s only'],
    shot: 'accounts', corner: false, alt: 'New Session with two Claude accounts, Personal and Work, each with its limits; Work is picked',
    shortcut: '⇥  switch account',
    demo: { view: 'new-session-account:work' }
  },
  {
    id: 'alive', eyebrow: 'Always alive', title: 'Close the app. Your sessions keep going.',
    text: 'A background service owns your terminals. Quit Atelier, install an update or restart your Mac: pick up where you left off.',
    bullets: ['Busy sessions can keep running when their window closes', 'Idle ones go to sleep after a day: their memory is free, they stay in their place, and one click brings them back', 'Those you close to free memory can wait under Resume', 'Updates install on restart without closing sessions'],
    shot: 'alive', corner: true, phoneCorner: true, alt: 'Atelier reopened with the same sessions still running, and one asleep in its place'
  }
];

export const bento: BentoItem[] = [
  { icon: 'terminal', title: 'Atelier terminal', text: 'A fast zsh with command blocks and output triggers.' },
  { icon: 'plug', title: 'Ports, one click away', text: 'Servers started in a terminal show their port; click to open.' },
  { icon: 'services', title: 'Service logs', text: 'Your project\'s tmux panes, read-only, next to the sessions. Turn them on in Settings.' },
  { icon: 'inbox', title: 'Tasks become sessions', text: 'Your ClickUp, Notion and Jira tasks start sessions. Read-only.' },
  { icon: 'sliders', title: 'Session panel', text: 'Model, permission mode, MCP servers and skills at a glance.' },
  { icon: 'tag', title: 'Names in step', text: 'Rename a session in Atelier and Claude\'s /resume follows.' },
  { icon: 'search', title: 'Find what was said', text: 'Type resume: and a few words in ⌘K to find the conversation they were said in.' },
  { icon: 'folder', title: 'Settings per project', text: 'A project can have its own Claude account, model and theme.' },
  { icon: 'settings', title: 'Make it yours', text: 'Appearance, terminal, editor and notifications; every shortcut listed.' },
  { icon: 'swap', title: 'Calm by design', text: 'Reduce motion, swap the side panels, zoom the interface.' }
];

export const keys = [
  { keys: ['⌘', 'J'], label: 'Next session waiting' },
  { keys: ['⌘', 'K'], label: 'Command palette' },
  { keys: ['⌘', '\\'], label: 'Split view' },
  { keys: ['⌥', 'Space'], label: 'Dictate' },
  { keys: ['⌘', 'L'], label: 'Mention lines' },
  { keys: ['⌘', 'N'], label: 'New session' },
  { keys: ['⇧', '⌘', 'N'], label: 'Resume a session' },
  { keys: ['⌥', '⌘', 'K'], label: 'Commit' },
  { keys: ['⌥', '⌘', 'M'], label: 'Message with Claude' }
];

/** The home's eight tiles, in this order. */
export const tiles: Tile[] = [
  { id: 'editor', title: 'Editor', text: 'Edit a file while Claude does. Nothing gets lost.', focus: '0% 80%' },
  { id: 'changes', title: 'Changes and review', text: 'Each change in the colour of the session that made it. Commit from there.', focus: '96% 11%' },
  { id: 'workspace', title: 'Split view', text: 'Sessions, terminals and files in up to four panes, side by side or stacked.', focus: '53% 75%' },
  { id: 'docker', title: 'Docker', text: 'Logs and why a container stopped. Read-only.', focus: '20% 74%' },
  { id: 'redis', title: 'Redis', text: 'Keys and queues, failed jobs with their stack.', focus: '2% 71%' },
  { id: 'databases', title: 'Databases', text: 'Your Postgres, browsed in a read-only transaction.', focus: '50% 80%' },
  { id: 'automations', title: 'Automations', text: 'ClickUp, Notion or Jira tasks that start a session.', focus: '0% 12%' },
  { id: 'dictation', title: 'Dictation', text: 'Hold ⌥Space and talk. Transcribed on your computer.', focus: '39% 100%' }
];

/** "Your Claude. Your Mac.". Accounts are never counted: Atelier has no limit. The last cell matches the privacy
 *  page: update checks reach useatelier.dev with the version, never anything about the user's work. */
export const yourMac: MacCell[] = [
  { title: 'The real CLI', mono: 'claude', text: 'Its status line, its commands, its updates.' },
  { title: 'All your Claude accounts', mono: 'personal · work · …', text: 'Add as many as you have. Pick one for each session, its limits in view.' },
  { title: 'Sessions stay alive', mono: 'atelierd', text: 'Quit or update: busy sessions can keep going.' },
  { title: 'Nothing about your work', mono: 'no account', text: 'No account, no tracking. Update checks carry the app version, never your projects.' }
];

/** The home's questions, the first open. */
export const faq: FaqItem[] = [
  { q: 'Is it free?', a: ['Yes, and open source under the MIT license: the code is ', { text: 'on GitHub', href: REPO_URL }, '. You need Claude Code and your own Claude plan; Atelier adds nothing to pay. If it helps you, you can ', { text: 'support it', href: '/support' }, ' with what you like.'] },
  { q: 'Does it use my Claude subscription?', a: ['Every session is your own claude CLI, signed in as you, under your account and its terms. More than one subscription? Pick the account for each session.'] },
  { q: 'What happens when I quit or update?', a: ['A background service owns your terminals. If sessions are busy as you quit, Atelier asks whether to keep them running; idle ones wait under Resume. Updates install on restart without closing sessions.'] },
  { q: 'Does my code leave my computer?', a: ['Through your own Claude Code, as without Atelier: your sessions, and Ask, commit messages or voice mode when you use them. Atelier has no account and no tracking, and dictation and voice mode turn speech into text on your computer. With your own ElevenLabs key, the sentences voice mode says go to ElevenLabs. The ', { text: 'privacy page', href: '/privacy' }, ' lists everything the app sends.'] },
  { q: 'Which systems does it run on?', a: ['macOS 13 or later on Apple Silicon, notarized by Apple. Windows 10 and 11 through the Microsoft Store.'] }
];
