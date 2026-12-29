// The automation editor's strings and those of the sheet that turns one on, loaded with their lazy chunks rather than with
// en.ts: the live demo's first paint has no room for them. en.ts keeps the rest (`t.auto`). Same rules as en.ts: written
// for macOS, in Windows' words there.
import { currentPlatform } from '@shared/platform';
import { localize } from '@shared/windows-words';

const strings = {
  editor: {
    newTitle: 'New automation', editTitle: 'Edit automation', inProject: (name: string) => `in ${name} · only this project runs it`,
    name: 'Name', namePlaceholder: 'Bug fixes from ClickUp',
    s1: 'When a task appears', s2: 'Then start Claude', s3: 'Safety', s4: 'Instructions for Claude', s5: 'Limits',
    source: 'Source', where: 'In', addList: 'Add List…', addDatabase: 'Choose Databases…', pickList: 'Pick a list',
    matching: 'Matching all', addCondition: 'Add Condition', fields: { status: 'Status', assignee: 'Assigned to', createdBy: 'Created by', tag: 'Tag', priority: 'Priority', title: 'Title', due: 'Due' },
    ops: { status: 'is one of', assignee: 'is', createdBy: 'is', tag: 'has', priority: 'is at least', title: 'contains', due: 'within' },
    recommended: 'recommended', days: (n: number) => (n === 1 ? 'day' : 'days'),
    // Value chips and the folder picker.
    addPlaceholder: { status: 'Add status…', tag: 'Add tag…', assignee: 'Add person…', createdBy: 'Add person…' },
    addValue: (text: string) => `Add “${text}”`, removeValue: (name: string) => `Remove ${name}`, someone: 'Someone',
    inUse: (n: number) => (n === 0 ? 'unused' : `${n} open`), noOne: 'No one with that name in these tasks', noOneElse: 'No one else in these tasks',
    noValues: 'Type a value and press Enter', pickToSee: (noun: string) => `Pick a ${noun} to see who works on it`,
    maxValues: 'At most 20 values',
    chooseFolder: 'Choose folder', searchFolders: 'Search folders', foldersLoading: 'Reading the project’s folders…',
    searchScopes: (c: 'clickup' | 'notion' | 'jira') => (c === 'notion' ? 'Search databases' : c === 'jira' ? 'Search projects' : 'Search lists'),
    noScope: 'Nothing matches', scopesLoading: 'Reading where tasks live…',
    noFolder: 'No folder matches', useFolder: (path: string) => `Use “${path}/”`, folderGone: 'Not found among the project’s folders',
    startWith: 'Start with', newOnly: 'New tasks only', alsoNow: (n: number) => `Also the ${n} that match now`,
    folder: 'Folder', account: 'Account', model: 'Model', permissions: 'Permissions',
    modes: { plan: 'Plan first', auto: 'Auto', acceptEdits: 'Accept edits', default: 'Ask' },
    modeHint: 'Auto: Claude runs what is safe without asking; risky actions still stop for you. Atelier never skips permissions.',
    questions: 'Questions', decideAlone: 'Decide on its own, and report every choice at the end',
    decideHint: 'Off: when Claude has a question it stops and waits for you, like any session. On: it picks the safest reasonable option, keeps going, and lists its decisions when it finishes.',
    worktree: 'Work in its own worktree', base: 'from', baseDefault: 'the default branch', baseCurrent: 'the current branch',
    neverMerge: 'Never merge or push', neverMergeHint: '— Atelier blocks merge, rebase, push and tags in these sessions. You merge from Source Control.',
    useSource: (src: string) => `Let Claude use ${src} in the session`, useSourceHint: '(read comments, post a summary, change status) — needs it set up in Claude Code itself; off: Atelier blocks it',
    mcpFound: (name: string, account: string) => `${name} in Claude Code · ${account}`,
    mcpNotFound: (src: string) => `Claude Code has no ${src} for this account: add it from claude.ai › Settings › Connectors, or with claude mcp add. Runs still work.`,
    mcpUnknown: (src: string) => `Can't tell: if Claude has no ${src} tools, it skips that step and says so.`,
    instructionsHint: 'sent with every task of this automation · the project\'s CLAUDE.md still applies',
    instructionsPlaceholder: 'Write a failing test first, then fix it.\nRun the tests before you stop.\nWhen you\'re done, say what I should check by hand.',
    atMost: 'At most', atATime: 'at a time', perDay: 'runs a day', checkEvery: 'Check every', pauseAbove: 'Pause above', ofFiveHour: 'of the 5h limit',
    matchingNow: 'Matching now', liveFrom: (src: string) => `live from ${src}`, nothingMatches: 'Nothing matches now.',
    leftOut: (why: string) => `left out: ${why}`, notRunNote: 'These already match: with “New tasks only” they won\'t run. Only tasks that start matching after you turn it on will.',
    whatClaudeGets: 'What Claude gets', pickSource: 'Pick where to watch to see what matches.',
    cancel: 'Cancel', save: 'Save', saveOn: 'Save and Turn On…', needsScope: 'Pick at least one list to watch.',
    // Jira: only the chosen projects; a service project needs a named Created by.
    addProject: 'Add Project…', chooseProjects: 'Choose Jira Projects…', needsProject: 'Pick at least one project to watch.',
    serviceAlert: (keys: readonly string[]) => keys.length === 1
      ? `${keys[0]} is a service project. Customers outside your company create its requests, and a request is text Claude will read. Set Created by to people you trust, or remove ${keys[0]}, to turn this automation on.`
      : `${keys.slice(0, -1).join(', ')} and ${keys[keys.length - 1]} are service projects. Customers outside your company create their requests, and a request is text Claude will read. Set Created by to people you trust, or remove them, to turn this automation on.`,
    serviceBlocked: 'A service project needs Created by set to people you trust'
  },
  consent: {
    label: 'Turn on automation', title: (name: string) => `Let “${name}” start Claude by itself?`,
    p1: 'It sends Claude to work without asking you first',
    p1b: (every: number, where: string, project: string, model: string, mode: string) =>
      `Every ${every} minute${every === 1 ? '' : 's'} Atelier looks at ${where}. A new task that matches starts a session in ${project}, with ${model} in ${mode} mode — also while this window is closed, as long as Atelier is open.`,
    p2: 'Whoever writes the task steers Claude',
    p2b: (creators: string | null) => `The task's text reaches Claude, on your Mac, with your access. ${creators ? `Only tasks created by ${creators} will run — keep that list short.` : 'Anyone who can add tasks there can start Claude on your Mac: add a “Created by” condition to narrow it.'}`,
    p3: 'Each run gets its own worktree, and nothing is merged',
    p3b: 'Claude works on a new branch in .claude/worktrees/. Merge, push and tags are blocked in these sessions by git itself: what lands on your branches is your call, from Source Control.',
    p3off: 'No worktree: Claude works in the folder itself',
    p3offb: 'Merge, push and tags are still blocked by git, but Claude edits your working tree directly.',
    p4: (account: string) => `It uses your ${account} account's limits`,
    p4b: (concurrent: number, perDay: number, usage: number | null) => `At most ${concurrent} run${concurrent === 1 ? '' : 's'} at a time and ${perDay} a day.${usage !== null ? ` It pauses above ${usage}% of the 5h limit and resumes when it resets.` : ''}`,
    alsoNow: (n: number) => `Also start the ${n} task${n === 1 ? '' : 's'} that match right now`,
    foot: 'You can pause it, or all of them, at any time.', cancel: 'Cancel', turnOn: 'Turn On'
  }
} as const;

/** Windows names its own places and tools. macOS: as written. */
export const tauto = currentPlatform() === 'win32' ? localize(strings) : strings;
