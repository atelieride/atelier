import type { ClaudeModel, ClaudePermissionMode } from './settings';
import type { LaunchFlag } from './claude-flags';
import { SESSION_ID } from './history';
import { isCleanAbsPath } from './clean-path';
import { powerShellQuote, sessionShellKind, type ShellKind } from './shell-kind';

export { profileShellKind, sessionShellKind, type ShellKind } from './shell-kind';

/**
 * Quotes so the content is never interpreted. sh/zsh: single quotes. PowerShell: single quotes, every single-quote
 * character doubled (it ends a string on ‘ ’ ‚ ‛ too). cmd: double quotes, refusing what cmd still expands inside them.
 */
export function shellQuote(s: string, kind: ShellKind = 'posix'): string {
  if (kind === 'powershell') return powerShellQuote(s);
  if (kind === 'cmd') {
    if (/["%!\x00-\x1f\x7f]/.test(s)) throw new Error('cannot be quoted for cmd');
    return `"${s}"`;
  }
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** A hand-typed name: tabs and line breaks become a space, other control characters (C0, DEL, C1) go away. */
export function cleanName(name: string): string {
  return name.replace(/[\t\r\n]+/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim();
}

/**
 * The command that the "New session" button writes into the terminal. No control characters (in the terminal they
 * would be a keystroke) and the --name=<value> form as a single argument: a name like "-p" never becomes an option.
 */
export function claudeCommand(name?: string, opts?: ClaudeOpts): string {
  const kind = sessionShellKind();
  // Windows PowerShell 5.1 passes an argument's double quotes to claude.exe mangled, and a trailing backslash escapes
  // the quote it adds (the next flags would join the name); % would reach npm's claude.cmd as a variable, and & | < > ^
  // as cmd's own in a word with no space (PowerShell quotes only those with one): they go.
  const n = kind === 'powershell' ? cleanName((name ?? '').replace(/["\\%&|<>^]/g, '')) : cleanName(name ?? '');
  const parts = ['claude'];
  if (n) parts.push(`--name=${shellQuote(n, kind)}`);
  // Only values from the settings' closed list: nothing else enters the command.
  if (opts && MODELS.has(opts.model)) parts.push(`--model ${opts.model}`);
  // The skip flag is the explicit choice: two contradicting modes never share a command line.
  // Checked here, not with claude-flags.ts: atelierd bundles this module and nothing more of the launch flags.
  const skips = !!opts?.flags?.some((f) => f[0]!.split('=', 1)[0] === '--dangerously-skip-permissions');
  if (opts && MODES.has(opts.permissionMode) && !skips) parts.push(`--permission-mode ${opts.permissionMode}`);
  // Launch flags, already validated and expanded by main: every token quoted on its own, so each is one argument.
  for (const token of opts?.flags?.flat() ?? []) parts.push(shellQuote(token, kind));
  return withConfigDir(parts.join(' '), opts?.configDir);
}

/** `claude --resume <id>` for a conversation from Claude's history, with the same settings flags as a new session. */
export function claudeResumeCommand(sessionId: string, opts?: ClaudeOpts): string {
  if (!SESSION_ID.test(sessionId)) throw new Error('invalid session id');
  const flags = claudeCommand(undefined, opts && { model: opts.model, permissionMode: opts.permissionMode, ...(opts.flags ? { flags: opts.flags } : {}) }).slice('claude'.length);
  return withConfigDir(`claude --resume ${shellQuote(sessionId, sessionShellKind())}${flags}`, opts?.configDir);
}

/**
 * `configDir`: another Claude account's config dir, absent for the default account, which
 * starts exactly as before (an explicit default dir could read as another, signed-out account).
 */
type ClaudeOpts = { model: ClaudeModel; permissionMode: ClaudePermissionMode; configDir?: string; flags?: readonly LaunchFlag[] };

/**
 * The command for another account: `CLAUDE_CONFIG_DIR='<dir>' claude …`. An assignment, not `env …`: the command still
 * goes through Atelier's zsh `claude` function, so the hooks come along. Anything but a clean absolute dir is refused.
 */
export function withConfigDir(command: string, configDir: string | undefined): string {
  if (configDir === undefined) return command;
  if (!isCleanAbsPath(configDir)) throw new Error('invalid Claude config dir');
  // PowerShell: an assignment would stay in the shell; set for this command only, then given back.
  if (sessionShellKind() === 'powershell') {
    return `& { $p = $env:CLAUDE_CONFIG_DIR; $env:CLAUDE_CONFIG_DIR = ${shellQuote(configDir, 'powershell')}; try { ${command} } finally { $env:CLAUDE_CONFIG_DIR = $p } }`;
  }
  return `CLAUDE_CONFIG_DIR=${shellQuote(configDir)} ${command}`;
}

/**
 * What New Session and Resume launch: Claude itself, with or without options, maybe for another Claude account
 * (`CLAUDE_CONFIG_DIR='<dir>' claude …`, always single-quoted by withConfigDir; its own form in PowerShell).
 */
export const CLAUDE_COMMAND = {
  posix: /^(?:CLAUDE_CONFIG_DIR='(?:[^']|'\\'')*' )?claude(?:\s|$)/,
  powershell: /^(?:& \{ \$p = \$env:CLAUDE_CONFIG_DIR; \$env:CLAUDE_CONFIG_DIR = '(?:[^'‘’‚‛]|['‘’‚‛]{2})*'; try \{ )?claude(?:\s|$)/
};

/** A line up to the comment that ends it: what comes after the line would be part of it. */
function withoutComment(line: string, escape: string): string {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === escape && quote !== "'") i++;
    else if (quote) { if (c === quote.at(-1)) quote = ''; }
    // $'it\'s': the one kind of single quotes with escapes in it.
    else if (c === "'" && line[i - 1] === '$' && escape === '\\') quote = "$'";
    else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && /^$|[\s;&|(]/.test(line.charAt(i - 1))) return line.slice(0, i);
  }
  return line;
}

// `npm ci || exit 1`: it would end the terminal's own shell. Not `find … -exec`.
const ENDS_SHELL = /(?<![-\w./])(?:exit|exec|logout|errexit|err_exit)\b|\bset\s+-\w*e/i;
/** The end of a line, but for what the shell reads as text there: `find … -exec chmod +x {} \;`. */
const ENDS = { posix: /(?:(?<!(?<!\\)(?:\\\\)*\\)[;\s])+$/, powershell: /(?:(?<!(?<!`)(?:``)*`)[;\s])+$/ };
const IN_BACKGROUND = /(?<!(?<!\\)(?:\\\\)*\\)&$/;
const CD = "cd '(?:[^']|'\\\\'')*' && ";
/** What stands before a set-up, and between it and what comes after it. */
const BEFORE = new RegExp(`^(?:${CD})?[{(]`);
const BETWEEN = { posix: new RegExp(`(?:[})] && |\\); \\[ \\$\\? -eq 0 \\] && )(?:${CD})?`, 'g'), powershell: /; if \(\$\?\) \{ (?:Set-Location -LiteralPath '(?:[^'‘’‚‛]|['‘’‚‛]{2})*'; )?/g };

/**
 * `command`, in `cwd`, once a worktree's `setUp` went well at its `root`: when it fails, its words stay on screen and the
 * prompt is there. The set-up runs in the terminal's own shell, so what it exports is Claude's too; one that would end
 * that shell runs in one of its own. Such a one never stands before `&&`: shells don't stop at an error (`set -e`) there.
 */
export function afterSetUp(setUp: string, command: string, root: string, cwd: string): string {
  const kind = sessionShellKind() === 'powershell' ? 'powershell' : 'posix';
  const first = withoutComment(setUp, kind === 'posix' ? '\\' : '`').replace(ENDS[kind], '');
  if (!first) return command;
  // Always back, whatever it ran: a script of its own may have moved (`. ./setup.sh`).
  const to = (dir: string): string => (!isCleanAbsPath(dir) ? '' : kind === 'posix' ? `cd ${shellQuote(dir)} && ` : `Set-Location -LiteralPath ${shellQuote(dir, 'powershell')}; `);
  const there = root === cwd ? '' : to(root);
  if (kind === 'powershell') return `${there}${first}; if ($?) { ${to(cwd)}${command} }`;
  if (ENDS_SHELL.test(first)) return `${there}(${first}); [ $? -eq 0 ] && ${to(cwd)}${command}`;
  return `${there}{ ${first}${IN_BACKGROUND.test(first) ? '' : ';'} } && ${to(cwd)}${command}`;
}

/** The Claude command that waits for a set-up (afterSetUp), null when there is none. */
export function commandAfterSetUp(line: string): string | null {
  const kind = sessionShellKind() === 'powershell' ? 'powershell' : 'posix';
  if (kind === 'posix' && !BEFORE.test(line)) return null;
  for (const m of line.matchAll(BETWEEN[kind])) {
    const rest = line.slice(m.index + m[0].length);
    if (CLAUDE_COMMAND[kind].test(rest)) return kind === 'powershell' ? rest.replace(/ \}$/, '') : rest;
  }
  return null;
}

const MODELS = new Set<string>(['opus', 'sonnet', 'haiku']);
// 'inherit' passes nothing (the user's setting in Claude applies); 'default' is "Ask" and must really be passed.
const MODES = new Set<string>(['default', 'auto', 'acceptEdits', 'plan']);
