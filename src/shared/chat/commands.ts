// Claude Code's own commands, as far as the chat has to know them: what else each is called, and which wait for Claude. Pure.

/** What Claude Code calls the commands that go by other names too: it lists them, and says which one ran, by this. */
const CALLED = new Map(Object.entries({
  'allowed-tools': 'permissions', android: 'mobile', app: 'desktop', bashes: 'tasks', bg: 'background', checkpoint: 'rewind', checkup: 'doctor',
  continue: 'resume', cost: 'usage', h: 'help', ios: 'mobile', marketplace: 'plugin', name: 'rename', new: 'clear', plugins: 'plugin', proactive: 'loop',
  q: 'exit', quit: 'exit', rc: 'remote-control', reset: 'clear', review: 'code-review', routines: 'schedule', settings: 'config', share: 'bug',
  stats: 'usage', undo: 'rewind', update: 'restart'
}));

/** Those that run at once while Claude works, however Claude Code draws. All others wait in its line for the end of the turn. */
const AT_ONCE = new Set([
  'autocompact', 'btw', 'color', 'effort', 'fast', 'focus', 'goal', 'hooks', 'mcp', 'model', 'permissions', 'plugin', 'rename', 'sandbox',
  'skills', 'status', 'tasks', 'usage', 'workflows'
]);

/** What a command written this way may be: a project's own of that name, or Claude Code's. */
export function namesOf(name: string): string[] {
  const its = CALLED.get(name);
  return its === undefined ? [name] : [name, its];
}

export const waitsForTheEnd = (name: string, args: string): boolean => {
  const its = CALLED.get(name) ?? name;
  return !(AT_ONCE.has(its) || (its === 'add-dir' && args.trim() !== ''));
};
