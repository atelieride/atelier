// What the voice hears from a Claude Code session: short plain lines built from the transcript's entries and the
// session's hook state. Each line is one line of text, never JSON, with no absolute path in it.

import type { Entry } from '../conversation/types';
import type { SessionInfo } from '../session';

export interface VoiceEvent {
  at: number;
  urgent: boolean;
  kind: 'turn-start' | 'prompt' | 'turn-end' | 'reply' | 'tool' | 'agent' | 'todos' | 'question' | 'compact' | 'interrupt' | 'error' | 'permission' | 'outcome';
  line: string;
}

const REPLY_CHARS = 400;
const INPUT_CHARS = 300;
const PATTERN_CHARS = 40;

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n).trimEnd() : s);

/** Every path-like word (one with a slash in it) reduced to its last segment; `cwd` goes away as a prefix first. */
function plain(text: string, cwd: string): string {
  const root = cwd.replace(/[\\/]+$/, '');
  const base = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  // A quoted string with a slash is a path that may hold spaces: it goes whole, as its basename.
  text = text.replace(/(["'`])([^"'`]*[\\/][^"'`]*)\1/g, (_m, _q: string, path: string) => base(path));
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

/** A command's first two words once leading `VAR=value` words are skipped; a word that may hold a secret becomes "…". */
function commandWords(command: string): string[] {
  const words = command.split(' ');
  while (words.length > 1 && /^[A-Za-z_]\w*=/.test(words[0]!)) words.shift();
  return words.slice(0, 2).map((w) => (w.includes('=') || SECRET_WORD.test(w) ? '…' : w));
}

/** The part of a tool's target worth saying: a command's first words, a pattern cut short, a path as its basename. */
function toolTarget(tool: string, target: string | undefined, cwd: string): string {
  if (!target) return '';
  const t = collapse(target);
  if (FILE_TOOLS.has(tool)) return t.split(/[\\/]/).filter(Boolean).pop() ?? t;
  if (tool === 'Bash') return plain(commandWords(t).join(' '), cwd);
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
        push(en, 'reply', false, cut(plain(en.text, o.cwd), REPLY_CHARS));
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
 * The events a change of hook state makes: a turn starting or ending, a failure. Never a permission request: its line
 * needs the dialog's text read from the screen, which the state does not carry, so the caller builds it with
 * `permissionLine` and emits it itself.
 */
export function stateEvents(prev: SessionInfo | null, next: SessionInfo | null, at: number): VoiceEvent[] {
  if (!next) return [];
  const before = prev?.state;
  if (next.state === before) return [];
  const ev = (kind: VoiceEvent['kind'], line: string): VoiceEvent => ({ at, urgent: true, kind, line });
  if (next.state === 'running') return [ev('turn-start', 'Turn started')];
  if (next.state === 'done') return [ev('turn-end', 'Turn ended')];
  if (next.state === 'error') return [ev('error', next.errorReason ? `Error: ${plain(next.errorReason, '')}` : 'Error')];
  return [];
}

/** One line for a permission request: the tool and target, the input it runs with (cut), and the dialog's own text. */
export function permissionLine(o: { tool: string; target: string | null; input: string | null; screen: string[] }): string {
  const head = [o.tool, o.target ? plain(collapse(o.target), '') : ''].filter(Boolean).join(' ');
  const input = o.input ? plain(cut(collapse(o.input), INPUT_CHARS), '') : '';
  const screen = plain(cut(collapse(o.screen.join(' ')), INPUT_CHARS), '');
  return [head, input && input !== o.target ? input : '', screen].filter(Boolean).join(' — ');
}
