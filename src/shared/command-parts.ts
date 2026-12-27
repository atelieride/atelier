/**
 * The simple commands a shell command is made of. A reader of intentions, not a judge: it never fails on what it
 * doesn't understand, and nothing here proves that a command writes nothing (readonly-command.ts does). What each
 * command is for: command-kind.ts; the files it names: command-files.ts.
 */

export interface CommandPart {
  /** The program and its arguments, unquoted; no assignments, shell keywords or wrappers (`env`, `time`…) in front. */
  words: string[];
  /** The files its output is sent to, whatever kind of command it is. */
  writes: string[];
  /** What it is given to read on the spot: its heredoc, its here-string. */
  text: string;
}

export type CommandStep =
  /** `then`: what stands after it: `&&`, `||`, `|`, `;`, `&`, a new line, the bracket that closes it, '' at the end. */
  | { kind: 'run'; part: CommandPart; then: string }
  /** `NAME=value`, `NAME=(a b)`, and the words a `for` goes through. */
  | { kind: 'set'; name: string; values: string[] }
  /** `( … )`, `$( … )`: a folder changed inside is the old one again after it. */
  | { kind: 'open' } | { kind: 'close' };

/** What may stand before the program itself; the second ones take options of their own. */
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'fi', 'while', 'until', 'do', 'done', 'esac', '!', '{', '}']);
const WRAPPERS = new Set(['time', 'command', 'builtin', 'exec', 'env', 'nohup', 'nice', 'sudo']);
/** Their options followed by a value. */
const WRAPPER_VALUE = /^-[nugCS]$/;
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/;
const DECLARES = new Set(['export', 'local', 'readonly', 'declare', 'typeset']);
/** Brackets inside brackets are followed this deep. */
const MAX_DEPTH = 24;
/** What a command's output stands for in the word it is part of. */
const OUTPUT = '$()';
/** `$(mktemp -d)`: a new name in the temporary folder, nobody's file yet. */
const NEW_TEMP = /\$\(\s{0,9}mktemp(?:\s{1,9}-[dqu]{1,3}){0,3}(?:\s{1,9}-t)?(?:\s{1,9}"?(?:\/tmp\/|\$\{?TMPDIR(?::-\/tmp)?\}?\/?)?[\w.-]*"?)?\s{0,9}\)/y;

export const commandParts = (command: string): CommandPart[] => commandSteps(command).flatMap((s) => (s.kind === 'run' ? [s.part] : []));

export function commandSteps(command: string): CommandStep[] {
  const steps: CommandStep[] = [];
  /** Heredocs opened on this line: their texts follow it, wherever they were opened. */
  let pending: { part: CommandPart; end: string; tabs: boolean }[] = [];
  let i = 0;

  const heredocs = () => {
    for (const doc of pending) {
      const start = i;
      let end = command.length;
      while (i < command.length) {
        const eol = command.indexOf('\n', i);
        const line = command.slice(i, eol < 0 ? command.length : eol);
        const at = i;
        i = eol < 0 ? command.length : eol + 1;
        if ((doc.tabs ? line.replace(/^\t+/, '') : line) === doc.end) { end = at; break; }
      }
      doc.part.text += command.slice(start, end);
    }
    pending = [];
  };

  /** Reads from `i` to the `close` it was called for, or to the end. */
  const read = (close: '' | ')' | '`', depth: number): void => {
    let part: CommandPart = { words: [], writes: [], text: '' };
    let word: string | null = null;
    /** The next word is a redirection's: a file written, one read (which says nothing), or the text itself. */
    let target: 'write' | 'read' | 'text' | null = null;
    /** The wrapper in front, while its own options come. */
    let wrapper: string | null = null;
    let value = false;
    /** Brackets that are part of the word (`*(.)`). */
    let glued = 0;

    const add = (w: string) => {
      if (part.words.length > 0) { part.words.push(w); return; }
      if (value) { value = false; return; }
      if (KEYWORDS.has(w)) return;
      if (WRAPPERS.has(w)) { wrapper = w; return; }
      const set = ASSIGNMENT.exec(w);
      if (set) { steps.push({ kind: 'set', name: set[1]!, values: [w.slice(set[0].length)] }); return; }
      if (wrapper === 'command' && /^-[vV]$/.test(w)) { part.words.push('which'); return; }
      if (wrapper !== null && w.startsWith('-')) { value = WRAPPER_VALUE.test(w); return; }
      part.words.push(w);
    };
    const endWord = () => {
      if (word === null) return;
      if (target === 'write') { if (word !== '/dev/null') part.writes.push(word); }
      else if (target === 'text') part.text += word;
      else if (target === null) add(word);
      target = null;
      word = null;
      glued = 0;
    };
    const endPart = (by: string) => {
      endWord();
      target = null;
      wrapper = null;
      value = false;
      const [first, name, link, ...rest] = part.words;
      if (first === 'for' && link === 'in') steps.push({ kind: 'set', name: name!, values: rest });
      else if (first !== undefined && DECLARES.has(first)) {
        for (const w of part.words.slice(1)) { const set = ASSIGNMENT.exec(w); if (set) steps.push({ kind: 'set', name: set[1]!, values: [w.slice(set[0].length)] }); }
      }
      if (part.words.length > 0 || part.writes.length > 0) steps.push({ kind: 'run', part, then: by });
      part = { words: [], writes: [], text: '' };
    };
    /** `$( … )`, `<( … )`, backquotes, from their opening of `length` characters: commands of their own. */
    const output = (length: number, closer: ')' | '`') => {
      i += length;
      steps.push({ kind: 'open' });
      read(closer, depth + 1);
      steps.push({ kind: 'close' });
      word = (word ?? '') + OUTPUT;
    };
    /** `$(( … ))`, `(( … ))`: numbers. */
    const skipArithmetic = () => {
      const end = command.indexOf('))', i);
      i = end < 0 ? command.length : end + 2;
    };
    /** An expansion at `i`, inside double quotes or out of them; false when there is none. */
    const expansion = (): boolean => {
      if (command.startsWith('$((', i)) { skipArithmetic(); word = (word ?? '') + OUTPUT; return true; }
      if (depth >= MAX_DEPTH) return false;
      NEW_TEMP.lastIndex = i;
      const temp = NEW_TEMP.exec(command);
      if (temp) { i += temp[0].length; word = (word ?? '') + '/tmp/mktemp'; return true; }
      if (command.startsWith('$(', i)) { output(2, ')'); return true; }
      if (command[i] === '`' && close !== '`') { output(1, '`'); return true; }
      return false;
    };

    while (i < command.length) {
      const c = command[i]!;
      if (c === close) {
        i++;
        endPart(close);
        return;
      }
      if (c === "'") {
        const end = command.indexOf("'", i + 1);
        word = (word ?? '') + command.slice(i + 1, end < 0 ? command.length : end);
        i = end < 0 ? command.length : end + 1;
      } else if (c === '"') {
        word ??= '';
        i++;
        while (i < command.length && command[i] !== '"') {
          if (expansion()) continue;
          if (command[i] === '\\' && i + 1 < command.length) i++;
          word += command[i++];
        }
        i++;
      } else if (c === '\\') {
        if (command[i + 1] !== '\n') word = (word ?? '') + (command[i + 1] ?? '');
        i += 2;
      } else if ((c === '$' || c === '`') && expansion()) {
        // Read as commands of their own.
      } else if (c === ' ' || c === '\t') {
        endWord();
        i++;
      } else if (c === '\n') {
        endPart(c);
        i++;
        heredocs();
      } else if (c === '#' && word === null) {
        const eol = command.indexOf('\n', i);
        i = eol < 0 ? command.length : eol;
      } else if (c === '<') {
        const heredoc = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s'"<>|&;()]+))/.exec(command.slice(i, i + 200));
        if (command[i + 1] === '(' && depth < MAX_DEPTH) {
          output(2, ')');
        } else if (heredoc && command[i + 2] !== '<') {
          endWord();
          pending.push({ part, end: (heredoc[2] ?? heredoc[3] ?? heredoc[4])!, tabs: heredoc[1] === '-' });
          i += heredoc[0].length;
        } else {
          endWord();
          target = command.startsWith('<<<', i) ? 'text' : 'read';
          while (command[i] === '<' || command[i] === '&') i++;
        }
      } else if (c === '>' || (c === '&' && command[i + 1] === '>')) {
        // A lone digit in front is the descriptor, not a word.
        if (word !== null && /^\d$/.test(word)) word = null;
        endWord();
        while (command[i] === '&' || command[i] === '>' || command[i] === '|') i++;
        const copied = /^\d(?![^\s;|&)])|^-/.exec(command.slice(i, i + 2));
        if (command[i - 1] === '&' && copied) i += 1;
        else if (command[i] === '(' && depth < MAX_DEPTH) { output(1, ')'); word = null; }
        else target = 'write';
      } else if (c === '(') {
        const array: RegExpExecArray | null = word === null || part.words.length > 0 ? null : ASSIGNMENT.exec(word);
        if (command.startsWith('((', i) && word === null) skipArithmetic();
        else if (word !== null && command[i + 1] === ')') { word = null; i += 2; } // `name() {`
        else if (depth >= MAX_DEPTH) { endPart(c); i++; }
        else if (array && array[0] === word) {
          i++;
          const at = steps.length;
          read(')', depth + 1);
          steps.push({ kind: 'set', name: array[1]!, values: steps.splice(at).flatMap((s) => (s.kind === 'run' ? s.part.words : [])) });
          word = null;
        } else if (word !== null) { word += c; glued++; i++; }
        else {
          endPart(c);
          i++;
          steps.push({ kind: 'open' });
          read(')', depth + 1);
          steps.push({ kind: 'close' });
        }
      } else if (c === ')' && glued > 0 && word !== null) {
        word += c;
        glued--;
        i++;
      } else if (c === ';' || c === '|' || c === '&' || c === ')' || c === '`') {
        const op = (c === '|' || c === '&') && command[i + 1] === c ? c + c : c;
        endPart(op);
        i += op.length;
      } else {
        word = (word ?? '') + c;
        i++;
      }
    }
    endPart('');
  };

  read('', 0);
  return steps;
}
