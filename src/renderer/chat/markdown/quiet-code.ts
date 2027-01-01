// What a piece of code is: by the language it says or, when it says none, by what it holds: folders, JSON, a change, what
// a command printed. In doubt, only text.
import type { LanguageId } from '@shared/languages';
import { fenceLanguage } from '../../markdown/text';

export type QuietKind = 'tree' | 'json' | 'diff' | 'output' | 'text';

/** Longer than this it is only text: looking into it would cost more than it is worth. */
const MOST = 200_000;
/** Lines there before the rest is asked for: as many while it is being written, so that nothing folds by itself. */
export const FIRST = 30;

/** A tree's branches: `├── `, `│   `, `|-- `, `` `-- ``. */
const BRANCH = /^[\s│|]*(?:[├└]─+|[|`+]--)[\s─]/;
/** What a drawing has and a tree doesn't: the other corners of a box, the points of arrows. */
const DRAWN = /[┌┐┘┤┬┴┼╭╮╯╰╔╗╚╝▶►▷◀◄▲▼]/;
/** A name alone on its line, maybe with a few words on it set apart. */
const NAME = /^\s*[\w.@()[\]{}*+-]+\/?(?:(?:\s{2,}|\s+(?=#|\/\/|←|<-|[—–]))\S.*)?$/;
const FOLDER = /^\s*[\w.@()[\]{}*+-]+\/(?:\s|$)/;
const HUNK = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m;
/** `$ npm test`, `~/shop ❯ git status`. */
const PROMPT = /^((?:[~/][\w./~-]*\s)?[$❯]\s)(\S.*)$/;

export function quietKind(text: string): QuietKind {
  if (text.length > MOST) return 'text';
  const lines = text.split('\n').filter((l) => l.trim()), first = lines[0]?.trimStart() ?? '';
  if (promptOf(first)) return 'output';
  if (HUNK.test(text) || first.startsWith('diff --git ') || (first.startsWith('--- ') && lines[1]?.startsWith('+++ '))) return 'diff';
  if ((!DRAWN.test(text) && lines.some((l) => BRANCH.test(l))) || (lines.every((l) => NAME.test(l)) && lines.some((l, i) => FOLDER.test(l) && indent(lines[i + 1] ?? '') > indent(l)))) return 'tree';
  if (/^[[{]/.test(first)) try { JSON.parse(text); return 'json'; } catch { /* only looks like it */ }
  return 'text';
}

const indent = (l: string) => /^\s*/.exec(l)![0].length;

export function promptOf(line: string): [sign: string, command: string] | null {
  const m = PROMPT.exec(line);
  return m && [m[1]!, m[2]!];
}

export interface TreeLine {
  /** The branches before the name, or the blanks. */
  lead: string;
  name: string;
  folder: boolean;
  /** What is said of it, with the blanks before. */
  note: string;
}

export function treeLines(text: string): TreeLine[] {
  const lines = text.split('\n').map((l) => {
    const lead = /^(?:[\s│|]*(?:[├└]─+|[|`+]--)[\s─]*|\s*)/.exec(l)![0], rest = l.slice(lead.length), note = /(?:\s{2,}|\s(?=#|\/\/|←|<-|[—–]))[^]*$/.exec(rest)?.[0] ?? '';
    return { lead, name: rest.slice(0, rest.length - note.length), note };
  });
  return lines.map((l, i) => ({ ...l, folder: l.name.endsWith('/') || (lines[i + 1]?.lead.length ?? 0) > l.lead.length }));
}

export interface ChangeLine { sign: ' ' | '+' | '-' | '@' | '#'; text: string }

/** The lines of a change. `@`: where it is, `#`: which file, or a word on the file: these two as they are written. */
export function changeLines(text: string): ChangeLine[] {
  const lines = text.split('\n');
  return lines.map((l, i) => {
    if (/^(?:diff --git |index [\da-f]+\.\.[\da-f]+|\\ No newline)/.test(l)) return { sign: '#', text: l };
    if ((l.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) || (l.startsWith('+++ ') && lines[i - 1]?.startsWith('--- '))) return { sign: '#', text: l };
    if (l.startsWith('@@')) return { sign: '@', text: l };
    const sign = l[0] ?? '';
    return sign === '+' || sign === '-' ? { sign, text: l.slice(1) } : { sign: ' ', text: sign === ' ' ? l.slice(1) : l };
  });
}

export interface CodeKind {
  as: 'code' | 'tree' | 'diff' | 'output';
  /** Whose colours it has; null for none. */
  language: LanguageId | null;
  /** What it is called on its top line. */
  name: string;
}

const DIFF = new Set(['diff', 'patch']), PLAIN = new Set(['', 'text', 'txt', 'plain', 'plaintext']), CONSOLE = new Set(['console', 'terminal', 'shell-session', 'shellsession', 'sh-session', 'output', 'log']);

/** How a piece of code is drawn. `open`: more of it is to come, so that only what it says it is counts. */
export function codeKind(lang: string, text: string, open: boolean): CodeKind {
  const said = lang.toLowerCase();
  if (DIFF.has(said)) return { as: 'diff', language: null, name: lang };
  if (said === 'ansi') return { as: 'output', language: null, name: lang };
  if (CONSOLE.has(said)) return { as: !open && quietKind(text) === 'output' ? 'output' : 'code', language: null, name: lang };
  if (!PLAIN.has(said)) return { as: 'code', language: fenceLanguage(lang), name: lang };
  switch (open ? 'text' : quietKind(text)) {
    case 'tree': return { as: 'tree', language: null, name: 'folders' };
    case 'json': return { as: 'code', language: 'json', name: 'json' };
    case 'diff': return { as: 'diff', language: null, name: 'diff' };
    case 'output': return { as: 'output', language: null, name: 'output' };
    case 'text': return { as: 'code', language: null, name: 'text' };
  }
}
