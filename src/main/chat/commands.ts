// The commands of a session, for the menu of the chat's field and to know which of them can be sent. Its bridge tells them
// all; where there is none, they are those Claude Code has had for long and those written in the person's and the
// project's own files, only read here.
import { open, readdir, stat } from 'node:fs/promises';
import type { BridgeCommand } from '@shared/chat/bridge';
import type { Command, Commands } from '@shared/chat/commands';
import { isBelow, samePath } from '@shared/paths';
import { readClaudeConfig, type ConfigRoots } from '../claude-config';
import { basename, dirname, join } from '../cpath';

/** Claude Code's own commands. */
const KNOWN: Readonly<Record<string, string>> = {
  'add-dir': 'Add a working directory', 'auto-mode-setup': 'Teach auto mode about your environment', autocompact: 'Set how full the context gets before it is summarized',
  background: 'Send this session to the background', branch: 'Branch the conversation from here', btw: 'Ask a side question without interrupting Claude', bug: 'Report a bug or share your session',
  cd: 'Move this session to another folder', clear: 'Start fresh in this session', color: 'Set the color of the prompt bar', compact: 'Free up context, keep a summary', config: 'Open the settings',
  context: 'See what fills the context', copy: 'Copy the last answer', diff: 'Show the uncommitted changes', effort: 'Set the effort of the model', exit: 'Leave Claude Code',
  export: 'Export this session to a file or the clipboard', fast: 'Turn fast mode on or off', feedback: 'Send feedback to Anthropic', focus: 'Turn the focus view on or off',
  fork: 'Go on with a copy of this conversation in the background', goal: 'Set a goal Claude checks before it stops', help: 'Show help and the commands there are', hooks: 'See the hooks that are set up',
  ide: 'Manage IDE integrations', init: 'Write a CLAUDE.md for this project', insights: 'Report on how you use Claude Code', keybindings: 'Open the file of your keyboard shortcuts',
  'list-agents': 'List the agents and the sessions you can write to', login: 'Switch Anthropic account', logout: 'Sign out of your Anthropic account', mcp: 'Manage MCP servers',
  memory: 'Edit the CLAUDE.md files and the memory', mobile: 'Get the Claude app for your phone', model: 'Change the model for this session', 'output-style': 'Choose an output style',
  permissions: 'Manage what Claude may do without asking', plan: 'Turn on plan mode, or see the plan', plugin: 'Manage plugins', powerup: 'Learn Claude Code in short lessons', radio: 'Listen to Claude FM',
  recap: 'Sum up this session in a line', 'release-notes': 'See what is new in Claude Code', 'reload-plugins': 'Load the plugins again', 'reload-skills': 'Load the skills again',
  'remote-control': 'Go on with this session on your phone', rename: 'Rename this conversation', resume: 'Resume another session', rewind: 'Go back to an earlier prompt', sandbox: 'Set up the sandbox', 'scroll-speed': 'Set the speed of the mouse wheel',
  'security-review': 'Review the changes of this branch for security', skills: 'List the skills there are', status: 'See the version, the account, the model and the servers', statusline: 'Set up the status line',
  stickers: 'Get Claude Code stickers', subtask: 'Send off an agent that knows this conversation', tasks: 'See the work in the background', 'team-onboarding': 'Write a guide to Claude Code for your team',
  'terminal-setup': 'Set up Shift+Enter in the terminal', theme: 'Change the theme', tui: 'Choose how Claude Code draws', usage: 'See the cost, the limits of the plan and the activity', workflows: 'See the workflows, running and done'
};
/** Its own skills: what it tells of them is written for the model. */
const SKILLS: Readonly<Record<string, string>> = {
  batch: 'Plan a large change: agents in the background open a pull request each', 'claude-api': 'Build and debug apps that use the Claude API', 'code-review': 'Review the changes, or a pull request, for bugs',
  dataviz: 'Guidance for charts and dashboards', debug: 'Turn on debug logging and look into a problem', 'deep-research': 'Research a question on the web, with a cited report',
  doctor: 'Check the setup of Claude Code and fix it', 'fewer-permission-prompts': 'Allow the safe commands you use most', loop: 'Repeat a prompt or a command at an interval',
  'plugin-authoring': 'Write a mod: a pane, a view or a change to Claude Code', run: 'Start this project’s app to see a change working', 'run-skill-generator': 'Make a skill that knows how to run this project’s app',
  simplify: 'Clean up the changed code, with the same behavior', 'update-config': 'Change the settings: hooks, permissions, variables', verify: 'Try a change and report whether it works',
  'workflow-authoring': 'Load the reference for workflow scripts'
};
/** Its commands that are a prompt for Claude, as a skill is: a picture goes with it. */
const ASKS = new Set(['init', 'insights', 'security-review', 'statusline', 'team-onboarding']);
const alone = (name: string): { alone?: true } => (Object.hasOwn(KNOWN, name) && !ASKS.has(name) ? { alone: true } : {});
/** Claude Code has these, and doesn't show them. */
const UNSEEN = new Set(['heapdump', 'keybindings-help', 'pro-trial-expired', 'workflow-launch-exec']);

const ABOUT = 300;
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, ABOUT);

/** As the session's bridge tells them. Of several with one name the first is the one that runs. */
export function told(list: readonly BridgeCommand[]): Commands {
  const all = new Map<string, Command>();
  for (const { name, about, from } of list) {
    if (all.has(name)) continue;
    // Some of its own come as a plugin's.
    const own = from !== 'builtin' && !(from === 'plugin' && Object.hasOwn(KNOWN, name));
    all.set(name, {
      name, about: from === 'builtin' && Object.hasOwn(SKILLS, name) ? SKILLS[name]! : oneLine(about), ...(own ? { own } : alone(name)),
      ...(from === 'builtin' && (UNSEEN.has(name) || name.startsWith('__') || about.startsWith('(removed)')) ? { hidden: true } : {})
    });
  }
  return { whole: true, all: [...all.values()] };
}

/** Where a session finds its project's commands: its folder, and those above it up to the project's. */
export function foldersOf(cwd: string, root: string): string[] {
  const all = [cwd];
  if (isBelow(root, cwd)) for (let at = dirname(cwd); isBelow(root, at); at = dirname(at)) all.push(at);
  return isBelow(root, cwd) && !samePath(root, cwd) ? [...all, root] : all;
}

/** So much of a file is read, so many files at most, so many folders deep. */
const HEAD = 4096, MOST = 300, DEEPEST = 5;
/** One that can be written after a slash. */
const NAME = /^[^\s/]{1,100}$/;

/** What stands at the head of a file that is a command or a skill. `runs`: a person can run it. */
function headOf(text: string): { name: string | null; about: string; runs: boolean } {
  // One that is longer than what was read has no end here.
  const matter = /^---[ \t]*\r?\n([\s\S]*?)(?:\r?\n---[ \t]*(?:\r?\n|$)|$)/.exec(text), fields = new Map<string, string>();
  let last = '';
  for (const line of matter?.[1]!.split('\n') ?? []) {
    const field = /^([A-Za-z][\w-]*):\s*(.*?)\s*$/.exec(line);
    if (field) fields.set(last = field[1]!, /^[>|][+-]?$/.test(field[2]!) ? '' : field[2]!.replace(/^(["'])(.*)\1$/, '$2')); else if (/^\s+\S/.test(line)) fields.set(last, `${fields.get(last) ?? ''} ${line.trim()}`);
  }
  const first = text.slice(matter?.[0].length ?? 0).split('\n').map((l) => l.replace(/^#+\s+/, '').trim()).find((l) => l !== '');
  return { name: fields.get('name') || null, about: oneLine(fields.get('description') || (first ?? '')), runs: fields.get('user-invocable') !== 'false' };
}

async function head(path: string): Promise<ReturnType<typeof headOf> | null> {
  try {
    // Anything but a file (a pipe) would never end being read.
    if (!(await stat(path)).isFile()) return null;
    const fh = await open(path, 'r');
    try { const { buffer, bytesRead } = await fh.read(Buffer.alloc(HEAD), 0, HEAD, 0); return headOf(buffer.toString('utf8', 0, bytesRead)); } finally { await fh.close(); }
  } catch { return null; }
}

const list = (dir: string) => readdir(dir, { withFileTypes: true }).catch(() => []);

/** The commands in a folder of theirs, by name: one in a folder in it is called by that too (`front:part`). */
async function commandFiles(dir: string, under = '', deep = 0): Promise<[name: string, path: string][]> {
  const all: [string, string][] = [];
  for (const e of (await list(dir)).slice(0, MOST)) {
    if (e.isDirectory()) { if (deep < DEEPEST) all.push(...await commandFiles(join(dir, e.name), `${under}${e.name}:`, deep + 1)); }
    else if (e.name.endsWith('.md')) all.push([under + basename(e.name, '.md'), join(dir, e.name)]);
  }
  return all;
}

/** Those a session has as far as files tell. `folders`: where it finds its project's. Of several with one name it is the one that runs. */
export async function known(roots: ConfigRoots, folders: readonly string[]): Promise<Commands> {
  const own = new Map<string, Command>(), dirs = [roots.configDir, ...folders.map((f) => join(f, '.claude'))];
  const add = async (path: string, name: string | null, byFolder: string) => {
    const h = await head(path), called = name ?? h?.name ?? byFolder;
    if (h?.runs && NAME.test(called) && !own.has(called)) own.set(called, { name: called, about: h.about, own: true });
  };
  for (const dir of dirs) for (const e of (await list(join(dir, 'skills'))).slice(0, MOST)) await add(join(dir, 'skills', e.name, 'SKILL.md'), null, e.name);
  for (const dir of dirs) for (const [name, path] of (await commandFiles(join(dir, 'commands'))).slice(0, MOST)) await add(path, name, name);
  for (const s of (await readClaudeConfig(roots, folders[0] ?? null)).skills) {
    if (s.scope === 'plugin' && s.state === 'enabled' && NAME.test(s.name) && !own.has(s.name)) own.set(s.name, { name: s.name, about: `From the plugin ${s.name.split(':')[0]}`, own: true });
  }
  const theirs = Object.entries({ ...KNOWN, ...SKILLS }).filter(([name]) => !own.has(name)).map(([name, about]): Command => ({ name, about, ...alone(name) }));
  return { whole: false, all: [...[...own.values()].sort((a, b) => a.name.localeCompare(b.name, 'en')), ...theirs] };
}
