// What the text of a transcript's user line is: a prompt somebody typed, a command, bash mode, or one of the messages
// Claude Code writes itself. The phones' conversation (parse.ts) and the chat's (chat/model.ts) both read lines with it,
// so that a line is a prompt for one when it is for the other. Pure.
import { commandParts } from '../companion/chat';
import { startsPasted, withPastedText, withoutReminders } from '../prompt-text';

export type Typed =
  /** As it was sent: pasted blocks are the text pasted. */
  | { k: 'prompt'; text: string }
  /** Bash mode: `!` and a command. */
  | { k: 'shell'; command: string }
  /** `local`: Claude Code answered it itself; else it became a turn of Claude's (a skill, /init, /review). */
  | { k: 'command'; name: string; args: string; local: boolean }
  /** What the command or the bash mode before it printed, colors kept. */
  | { k: 'output'; text: string; failed: boolean }
  /** A background task reported back (readNotice). */
  | { k: 'notice'; raw: string }
  /** The person stopped Claude. */
  | { k: 'stop' }
  | { k: 'none' };

const INTERRUPTED = '[Request interrupted by user';
const INTERRUPT_LINE = /^\[Request interrupted by user( for tool use)?\]$/;
const NOTIFICATION = '<task-notification>';
/** What an editor's extension adds before a prompt: the file open there, the text selected. */
const FROM_EDITOR = /^(?:<(ide_[a-z_]+)>[^]*?<\/\1>\s*)+/;

/** The text between the first `<tag>` and the first `</tag>` after it (the last one, `last`), or null. */
export function between(raw: string, tag: string, last = false): string | null {
  const a = raw.indexOf(`<${tag}>`);
  const b = a < 0 ? -1 : last ? raw.lastIndexOf(`</${tag}>`) : raw.indexOf(`</${tag}>`, a);
  return b < a || a < 0 ? null : raw.slice(a + tag.length + 2, b);
}

/** `human`: Claude Code says a person sent it, so a tag it opens with that isn't one of Claude Code's is theirs. */
export function typedLine(text: string, human = false): Typed {
  const raw = withoutReminders(text).trim().replace(FROM_EDITOR, '');
  if (!raw) return { k: 'none' };
  if (startsPasted(raw)) return prompt(raw);
  if (raw.startsWith(INTERRUPTED)) return INTERRUPT_LINE.test(raw) ? { k: 'stop' } : { k: 'none' };
  if (raw.startsWith(NOTIFICATION)) return { k: 'notice', raw };
  if (raw.startsWith('<command-')) {
    const c = commandParts(raw);
    return c ? { k: 'command', ...c, local: raw.startsWith('<command-name>') } : { k: 'none' };
  }
  const shell = /^<bash-input>([\s\S]*?)<\/bash-input>$/.exec(raw);
  if (shell) return { k: 'shell', command: shell[1]!.trim() };
  if (raw.startsWith('<bash-std')) {
    const parts = [between(raw, 'bash-stdout'), between(raw, 'bash-stderr')].filter((p): p is string => !!p);
    return { k: 'output', text: parts.reduce((all, p) => (all && !all.endsWith('\n') ? `${all}\n${p}` : all + p), ''), failed: false };
  }
  if (raw.startsWith('<local-command-std')) {
    const failed = raw.startsWith('<local-command-stderr>');
    return { k: 'output', text: between(raw, failed ? 'local-command-stderr' : 'local-command-stdout', true) ?? '', failed };
  }
  if (raw.startsWith('<') && (!human || raw.startsWith('<local-command-'))) return { k: 'none' };
  return prompt(raw);
}

function prompt(raw: string): Typed {
  const text = withPastedText(raw).trim();
  return text ? { k: 'prompt', text } : { k: 'none' };
}

/** What a background task has to say, most often that it is over. */
export interface Notice {
  /** The tool_use id of the call that started it. */
  call: string | null;
  /** The task's own id: a notice after its first may name nothing else. */
  task: string | null;
  /** null: it goes on (a line of a command that is watched, an agent waiting for work of its own). */
  status: string | null;
  exit: number | null;
  /** The description its call gave it. */
  what: string | null;
  /** An agent's report, or its last words so far. */
  report: string | null;
  /** What a command that is watched has just printed. */
  event: string | null;
  steps: number | null;
  ms: number | null;
}

const count = (s: string | null) => (s !== null && /^\s*\d+\s*$/.test(s) ? Number(s) : null);

/**
 * A report is escaped in the newer versions' notices and as it is in the older ones': one that holds a bare `<`, `>` or
 * `&` was not escaped, and stays as it is.
 */
function unescaped(s: string): string {
  if (/[<>]|&(?!(?:lt|gt|amp|quot|apos|#\d+);)/.test(s)) return s;
  return s.replace(/&(lt|gt|quot|apos|amp);/g, (_, e: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e]!);
}

export function readNotice(raw: string): Notice {
  const body = between(raw, 'result', true);
  // The report goes first: it may hold any of the notice's own tags.
  const at = raw.indexOf('<result>');
  const rest = body === null ? raw : raw.slice(0, at) + raw.slice(at + body.length + '<result></result>'.length);
  const summary = between(rest, 'summary') ?? '';
  // After the task's own description, which may say as much.
  const said = summary.slice(summary.lastIndexOf('"') + 1);
  const code = /exit code (\d+)/.exec(said)?.[1];
  const usage = between(rest, 'usage') ?? '';
  const event = between(rest, 'event', true);
  return {
    call: between(rest, 'tool-use-id')?.trim() || null, task: between(rest, 'task-id')?.trim() || null,
    status: said.includes('is waiting on its own background work') ? null : between(rest, 'status')?.trim() || null, exit: code === undefined ? null : Number(code),
    what: /"([^]*)"/.exec(summary)?.[1] || null, report: body === null ? null : unescaped(body).trim() || null,
    event: event === null ? null : unescaped(event).trim() || null,
    steps: count(between(usage, 'tool_uses')), ms: count(between(usage, 'duration_ms'))
  };
}

/** How a task that is over went; null: nothing says it. */
export const noticeFailed = (n: Notice): boolean | null => (n.exit !== null ? n.exit !== 0 : n.status === 'failed' ? true : n.status === 'completed' ? false : null);
