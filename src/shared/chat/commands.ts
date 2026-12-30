// A session's commands, for the chat: what each goes by, which of them a name stands for, and which wait for Claude. Pure.

/** One of a session's commands, without its slash. */
export interface Command {
  name: string;
  about: string;
  /** The person's, the project's, a plugin's or a server's: not Claude Code's own. */
  own?: true;
  /** It can be written; it isn't offered. */
  hidden?: true;
  /** No picture goes with it: Claude Code answers it by itself, or hands Claude its words and nothing else. */
  alone?: true;
}

/** `whole`: all that it has, so a name that isn't there is no command. Else those Atelier knows of. */
export interface Commands { all: readonly Command[]; whole: boolean }

/** What Claude Code calls the commands that go by other names too: it lists them, and says which one ran, by this. */
const CALLED = new Map(Object.entries({
  'allowed-tools': 'permissions', android: 'mobile', app: 'desktop', bashes: 'tasks', bg: 'background', changelog: 'release-notes', checkpoint: 'rewind',
  checkup: 'doctor', continue: 'resume', cost: 'usage', h: 'help', ios: 'mobile', marketplace: 'plugin', name: 'rename', new: 'clear', plugins: 'plugin',
  proactive: 'loop', q: 'exit', quit: 'exit', rc: 'remote-control', reset: 'clear', review: 'code-review', routines: 'schedule', settings: 'config',
  share: 'bug', stats: 'usage', undo: 'rewind', update: 'restart'
}));

/** Those that run at once while Claude works, however Claude Code draws. All others wait in its line for the end of the turn. */
const AT_ONCE = new Set([
  'autocompact', 'btw', 'color', 'effort', 'fast', 'focus', 'goal', 'hooks', 'mcp', 'model', 'permissions', 'plugin', 'rename', 'sandbox',
  'skills', 'status', 'tasks', 'usage', 'workflows'
]);

/** Whether a command of this name is what `written` asks for: in any case, and by its other names too. */
export function isCalled(name: string, written: string): boolean {
  const its = name.toLowerCase(), asked = written.toLowerCase();
  return its === asked || its === CALLED.get(asked);
}

/** The one of a session that a name stands for; null: it is no command there. One of that very name goes before one that goes by it too. */
export function named(all: readonly Command[], written: string): Command | null {
  const asked = written.toLowerCase();
  return all.find((c) => c.name === written) ?? all.find((c) => c.name.toLowerCase() === asked) ?? all.find((c) => isCalled(c.name, asked)) ?? null;
}

/** What else a command goes by. */
export const alsoCalled = (name: string): string[] => [...CALLED].filter(([, its]) => its === name).map(([other]) => other);

/** Words that Claude Code, alone in a message, takes for `/exit`. */
export const leaves = (text: string): boolean => /^(?:exit|quit|:w?q!?)$/.test(text.trim());

export function waitsForTheEnd(name: string, args: string): boolean {
  const asked = name.toLowerCase(), its = CALLED.get(asked) ?? asked;
  return !(AT_ONCE.has(its) || (its === 'add-dir' && args.trim() !== ''));
}
