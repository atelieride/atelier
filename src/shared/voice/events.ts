// What the voice hears from a Claude Code session: short plain lines built from the transcript's entries and the
// session's hook state. Each line is one line of text, never JSON, with no absolute path in it.

import type { Entry } from '../conversation/types';
import { redactSecrets, type SessionInfo } from '../session';
import { permissionLead } from './phrases';

export interface VoiceEvent {
  at: number;
  urgent: boolean;
  kind: 'turn-start' | 'prompt' | 'turn-end' | 'reply' | 'tool' | 'agent' | 'todos' | 'question' | 'compact' | 'interrupt' | 'error' | 'permission' | 'outcome';
  line: string;
}

const REPLY_CHARS = 400;
/** A reply of Claude's is told this far: the voice sums up the answer, and the answer may come late in it. */
const ANSWER_CHARS = 1500;
const INPUT_CHARS = 300;
const PATTERN_CHARS = 40;

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n).trimEnd() : s);

/** Every path-like word (one with a slash in it) reduced to its last segment; `cwd` goes away as a prefix first. */
function plain(text: string, cwd: string): string {
  const root = cwd.replace(/[\\/]+$/, '');
  const base = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  // A quoted string with a slash is a path that may hold spaces: it goes whole, as its basename. A quote right after or
  // before a letter is an apostrophe inside a word ("dell'app", "l'altro"), not a quote.
  text = text.replace(/(?<![\p{L}\p{N}])(["'`])([^"'`]*[\\/][^"'`]*)\1(?![\p{L}\p{N}])/gu, (_m, _q: string, path: string) => base(path));
  let s = root ? text.split(`${root}/`).join('').split(`${root}\\`).join('') : text;
  s = s.replace(/\S*[\\/]\S*/g, (word) => {
    const lead = /^[("'`]+/.exec(word)?.[0] ?? '';
    const bare = word.slice(lead.length).replace(/[)"'`,;:]+$/, '');
    const last = bare.split(/[\\/]/).filter(Boolean).pop();
    return lead + (last ?? bare);
  });
  return collapse(s);
}

const FILE_TOOLS: ReadonlySet<string> = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const SECRET_WORD = /^(?:sk-|ghp_|xox|AKIA)|^[A-Za-z0-9+/_-]{20,}$/;

/** A permission request's command is said this far: enough to tell `npm run build` from `npm run lint`. */
const LEAD_WORDS = 6;

/** A command's first `count` words once leading `VAR=value` words are skipped; a word that may hold a secret becomes "…". */
function commandWords(command: string, count = 2): string[] {
  const words = command.split(' ');
  while (words.length > 1 && /^[A-Za-z_]\w*=/.test(words[0]!)) words.shift();
  return words.slice(0, count).map((w) => (w.includes('=') || SECRET_WORD.test(w) ? '…' : w));
}

/**
 * The part of a tool's target worth saying: a command's first words (`words` of them), a pattern cut short, a path as
 * its basename.
 */
function toolTarget(tool: string, target: string | undefined, cwd: string, words = 2): string {
  if (!target) return '';
  const t = collapse(target);
  if (FILE_TOOLS.has(tool)) return t.split(/[\\/]/).filter(Boolean).pop() ?? t;
  if (tool === 'Bash') return plain(commandWords(t, words).join(' '), cwd);
  if (tool === 'Grep' || tool === 'Glob') return plain(cut(t, PATTERN_CHARS), cwd);
  return plain(t, cwd);
}

function todoLine(items: { text: string; status: string }[]): string {
  const done = items.filter((i) => i.status === 'completed').length;
  const now = items.find((i) => i.status === 'in_progress');
  return `Todos ${done} of ${items.length} done${now ? `, now: ${plain(cut(collapse(now.text), 80), '')}` : ''}`;
}

/**
 * The events for the entries given, in order. It keeps no state: the caller passes only entries it has not sent
 * yet. A prompt entry is the person's own message (typed while Claude worked, it reaches the transcript when Claude
 * takes it): its line starts with "You said:" and it is routine context, never urgent and never a Claude `reply`.
 * A tool entry yields its line only once finished and a question only while it is open, so passing an updated entry
 * again does not repeat them. `now` stands in for an entry with no time.
 */
export function entryEvents(entries: readonly Entry[], o: { cwd: string; now?: number }): VoiceEvent[] {
  const out: VoiceEvent[] = [];
  const push = (en: Entry, kind: VoiceEvent['kind'], urgent: boolean, line: string): void => {
    out.push({ at: en.at ?? o.now ?? 0, urgent, kind, line });
  };
  for (const en of entries) {
    switch (en.k) {
      case 'prompt':
        push(en, 'prompt', false, `You said: ${cut(plain(en.text, o.cwd), REPLY_CHARS)}`);
        break;
      case 'reply':
        push(en, 'reply', false, cut(plain(en.text, o.cwd), ANSWER_CHARS));
        break;
      case 'tool':
        if (en.status !== 'running') push(en, 'tool', false, [en.tool, toolTarget(en.tool, en.target, o.cwd), en.status].filter(Boolean).join(' '));
        break;
      case 'agent':
        push(en, 'agent', false, `Agent ${plain(en.description, o.cwd)} ${en.status}`);
        break;
      case 'question': {
        if (en.status !== 'running') break;
        const text = en.questions.map((q) => {
          const labels = q.options.map((x) => x.label).join(', ');
          return labels ? `${q.question} (${labels})` : q.question;
        }).join(' ');
        push(en, 'question', true, `Question: ${cut(plain(text, o.cwd), REPLY_CHARS)}`);
        break;
      }
      case 'todos':
        push(en, 'todos', false, todoLine(en.items));
        break;
      case 'compact':
        push(en, 'compact', false, 'Compacted');
        break;
      case 'answer':
        break;
    }
    if (en.interrupted) push(en, 'interrupt', true, 'Interrupted');
  }
  return out;
}

/**
 * The events a change of hook state makes: a turn starting (running after idle, done, error or no session: running
 * again after a request was answered is the same turn going on) or ending, a failure. Never a permission request: its
 * line needs the dialog's text read from the screen, which the state does not carry, so the caller builds it with
 * `permissionLine` and emits it itself.
 */
export function stateEvents(prev: SessionInfo | null, next: SessionInfo | null, at: number): VoiceEvent[] {
  if (!next) return [];
  const before = prev?.state;
  if (next.state === before) return [];
  const ev = (kind: VoiceEvent['kind'], line: string): VoiceEvent => ({ at, urgent: true, kind, line });
  if (next.state === 'running') {
    return before === undefined || before === 'idle' || before === 'done' || before === 'error' ? [ev('turn-start', 'Turn started')] : [];
  }
  if (next.state === 'done') return [ev('turn-end', 'Turn ended')];
  if (next.state === 'error') return [ev('error', next.errorReason ? `Error: ${plain(next.errorReason, '')}` : 'Error')];
  return [];
}

/**
 * One line for a permission request: the tool and target, the input it runs with (cut), and the dialog's own text,
 * token-like runs as "…".
 */
export function permissionLine(o: { tool: string; target: string | null; input: string | null; screen: string[] }): string {
  const head = [o.tool, o.target ? plain(collapse(o.target), '') : ''].filter(Boolean).join(' ');
  const input = o.input ? plain(cut(collapse(o.input), INPUT_CHARS), '') : '';
  const screen = plain(cut(collapse(o.screen.join(' ')), INPUT_CHARS), '');
  return redactSecrets([head, input && input !== o.target ? input : '', screen].filter(Boolean).join(' — '));
}

/**
 * Screen text as the voice may read it aloud: paths as their basenames, and a request lead's per-word rule (a word with
 * "=" in it, or shaped like a token, as "…"), token-like runs redacted.
 */
export function sayable(text: string, cwd = ''): string {
  return redactSecrets(plain(collapse(text), cwd).split(' ').map((w) => (w.includes('=') || SECRET_WORD.test(w) ? '…' : w)).join(' '));
}

/** An MCP tool's name, `mcp__<server>__<tool>`. */
const MCP_TOOL = /^mcp__(.+?)__(.+)$/;
/** A name as it is said: its underscores and dashes are the spaces between its words. */
const asWords = (name: string): string => name.replace(/[_-]+/g, ' ').trim();

/**
 * How a permission request opens when read aloud, from the tool and the rest of the hooks' wait target: the tool and
 * what it acts on, said as the tool lines say them (a word that may hold a secret as "…", a path as its basename),
 * token-like runs as "…"; a command by its first few words, so two requests read apart; an MCP tool by its server
 * and name, said as words ("acme, add credits" for `mcp__acme__add_credits`).
 */
export function requestLead(tool: string, rest: string | null, cwd: string): string {
  const mcp = MCP_TOOL.exec(tool);
  if (mcp) {
    const what = rest ? toolTarget('Bash', rest, cwd) : '';
    return redactSecrets(permissionLead(asWords(mcp[1]!), [asWords(mcp[2]!), what].filter(Boolean).join(' ')));
  }
  return redactSecrets(permissionLead(tool, toolTarget(tool, rest ?? undefined, cwd, LEAD_WORDS) || null));
}
