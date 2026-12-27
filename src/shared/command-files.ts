import { codeOutputs, codeWrites, MOVES_AWAY, withoutReads } from './command-code';
import { bare, forEach, givenCode, gitWords, movesTree, operands, outputFiles, packageFiles, program, quietCommand, rewritesGiven, rewritesInPlace, scriptFile, tellsToWrite } from './command-kind';
import { commandSteps, type CommandPart, type CommandStep } from './command-parts';

/**
 * The files a command names as those it writes, each where the command stood when it named it: `src/a.ts` is another
 * file in every worktree, so the folder is followed through `cd`, `git -C`, variables and subshells. For weighing who
 * changed a file (change-evidence.ts), never a proof.
 */

interface NamedPath {
  /** The segments of a path, patterns included: all of them (`~` first for the home folder), or the last ones. */
  path: string[];
  /** Whether the folder it is in is known; without it, only the end of a file's path can be compared. */
  whole: boolean;
  /** Naming a folder names what is in it: all of it, or only some ('maybe'). */
  within: boolean | 'maybe';
  /** It may be a file the command only reads. */
  maybe?: true;
}

/** One simple command of a command, or several that say the same of themselves (alike). */
export interface PartReading {
  /** It reads, tests, builds or serves: it leaves alone every file but those it names. */
  quiet: boolean;
  /** It writes, and names all it writes. */
  only: boolean;
  /** It moves the working tree to another state. */
  moves: boolean;
  /** The folder it ran in, null when unknown. */
  dir: string | null;
  names: Names;
  /** Code that may name a file whose name has spaces in it. */
  texts: { text: string; maybe: boolean }[];
}

/** The paths a command names, ready to be looked up for any number of files. */
interface Names {
  /** Those known in full, by their segments joined, with what each one stands for (`ITSELF`…). */
  whole: Map<string, number>;
  /** The ends of paths, by their segments joined. */
  ends: Set<string>;
  /** Patterns, and paths from the home folder. */
  others: NamedPath[];
}
const ITSELF = 1, INSIDE = 2, MAYBE_ITSELF = 4, MAYBE_INSIDE = 8;

function namesOf(paths: NamedPath[]): Names {
  const names: Names = { whole: new Map(), ends: new Set(), others: [] };
  for (const n of paths) {
    const key = n.path.join('/');
    if (n.path[0] === '~' || GLOB.test(key)) names.others.push(n);
    else if (!n.whole) names.ends.add(key);
    else names.whole.set(key, (names.whole.get(key) ?? 0) | (n.maybe ? MAYBE_ITSELF : ITSELF) | (n.within ? (n.maybe || n.within === 'maybe' ? MAYBE_INSIDE : INSIDE) : 0));
  }
  return names;
}

/** Where a command stands, and folders as the file system knows them (links followed). */
interface Where { dir: string | null; real: (dir: string) => string }

/** What variables and braces expand to: the values of one word, the characters of one, and those of a whole command (a few times over while one word grows). */
const MAX_VALUES = 64;
const MAX_WORD = 32 * 1024;
const MAX_ROOM = 256 * 1024;
/** Shells started by shells are followed this deep. */
const MAX_SHELLS = 4;
/** Characters a path in a script's text is made of, patterns and variables included. */
const PATH_TEXT = /[^\s'"`=:;,()<>|&{}\\]+/g;
/** A script that finds its files from somewhere else than the folder it runs in. */
const FINDS_ITS_WAY = /chdir|__dirname|__file__|import\.meta|\bjoin\(|\bresolve\(|\bPath\(|\bcwd\b|\+\s*['"`]/;
/** The files a patch changes. */
const PATCH_FILE = /^(?:---|\+\+\+) (?:[ab]\/)?([^\t\n]+)/gm;
const GLOB = /[*?]/;

const isWindows = (path: string) => /^[A-Za-z]:/.test(path);
const isAbsolute = (path: string) => path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path);
const lastSegment = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? '';

/** A path's parts, `.` and `..` followed. */
function parts(path: string): string[] {
  const out: string[] = [];
  for (const s of path.split(isWindows(path) ? /[\\/]/ : '/')) if (s === '..') out.pop(); else if (s !== '' && s !== '.') out.push(s);
  return out;
}

/** A path as it is compared, whichever way it is written: lower case on Windows, `/private/tmp` as `/tmp`. */
function segments(path: string): string[] {
  const out = parts(isWindows(path) ? path.toLowerCase() : path);
  return out[0] === 'private' && /^(?:tmp|var|etc)$/.test(out[1] ?? '') ? out.slice(1) : out;
}

/** `path` as written in the folder `dir`: absolute, `~/…`, or null when where it is is not known. */
function placed(path: string, dir: string | null): string | null {
  // Git Bash's way to write a drive.
  if (dir !== null && isWindows(dir) && /^\/[A-Za-z](?:\/|$)/.test(path)) return `${path[1]}:${path.slice(2) || '/'}`;
  if (isAbsolute(path) || path === '~' || path.startsWith('~/')) return path;
  return dir === null || path.startsWith('~') ? null : `${dir}/${path}`;
}

/** The folder a `cd` or an option goes to. */
function folder(path: string, at: Where): string | null {
  const to = /[$*?]/.test(path) || path === '-' ? null : placed(path, at.dir);
  return to === null || to.startsWith('~') ? to : at.real(`${isWindows(to) ? '' : '/'}${parts(to).join('/')}`);
}

type Vars = Map<string, string[]>;

/** `src/{a,b}.ts` as the two of them. A quoted text with braces in it (JSON, code) is no list of names. */
function braces(word: string): string[] {
  let out = [word];
  if (/[\s"'`;()]/.test(word) || word.length > 1024) return out;
  while (out.length <= MAX_VALUES) {
    const at = /^(.*?)\{([^{}]*,[^{}]*)\}/s.exec(out[0]!);
    if (!at) return out;
    // Every one of them has the same braces left.
    out = out.flatMap((w) => { const m = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(w); return m ? m[2]!.split(',').map((v) => `${m[1]}${v}${m[3]}`) : [w]; });
  }
  return [word];
}

/** The word with the variables the command itself gave a value to. */
function expand(word: string, vars: Vars): string[] {
  let out = [word];
  if (word.includes('$') && vars.size > 0) {
    let room = 4 * MAX_ROOM;
    for (const [written, braced, plain] of word.matchAll(/\$(?:\{([A-Za-z_]\w*)(?:\[[@*]\])?\}|([A-Za-z_]\w*))/g)) {
      const values = vars.get((braced ?? plain)!);
      if (!values) continue;
      room -= out.length * values.length * out[0]!.length;
      if (room < 0) break;
      out = out.flatMap((w) => values.map((v) => (w.length + v.length > MAX_WORD ? w : w.replace(written, () => v)))).slice(0, MAX_VALUES);
    }
  }
  return word.includes('{') ? out.flatMap(braces) : out;
}

/** What a variable without a known value stands for inside a name. */
const anything = (path: string) => path.replace(/\$(?:\{[^}]*\}|\(\)|\w+)/g, '*');

/** A path as a command writes it; null when the word is none. */
function named(word: string, at: Where, within: NamedPath['within']): NamedPath | null {
  if (word === '' || word.startsWith('-')) return null;
  const end = (rest: string): NamedPath | null => {
    const path = segments(anything(rest.replace(/^(?:\.{0,2}\/)+/, '')));
    return path.length > 0 ? { path, whole: false, within } : null;
  };
  const cut = word.search(/[\\/]/);
  if (word.startsWith('$')) return cut < 0 ? null : end(word.slice(cut));
  const full = placed(anything(word), at.dir);
  if (full === null) return word.startsWith('~') ? null : end(word);
  if (full.startsWith('~') || GLOB.test(full)) return { path: segments(full), whole: true, within };
  // The folder's own links are followed, not the file's.
  const path = segments(full);
  const name = path.at(-1);
  if (name === undefined) return null;
  const dir = full.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '');
  return { path: /(?:^|[\\/])\.{1,2}[\\/]*$/.test(full) || dir === '' ? path : [...segments(at.real(dir)), name], whole: true, within };
}

/** The paths a script's text spells out. */
function codePaths(code: string, at: Where, maybe: boolean): NamedPath[] {
  const seen = new Map<string, NamedPath>();
  // Only the folder it runs in is looked up: a text has many words that look like paths.
  const nowhere = { dir: null, real: (d: string) => d };
  const here = MOVES_AWAY.test(code) ? nowhere : { ...nowhere, dir: at.dir };
  const elsewhere = FINDS_ITS_WAY.test(code);
  const add = (p: NamedPath | null) => { if (p) seen.set(`${p.whole}/${p.path.join('/')}`, maybe ? { ...p, maybe } : p); };
  for (const m of code.matchAll(PATH_TEXT)) {
    const text = m[0].replace(/[.]+$/, '');
    if (!/[./]/.test(text)) continue;
    // `${root}/src/a.ts`, `root + '/src/a.ts'`: from a folder only the script knows.
    if (text.startsWith('/') && /(?:\}|\+\s*['"`])$/.test(code.slice(Math.max(0, m.index - 6), m.index))) { add(named(text.slice(1), nowhere, true)); continue; }
    add(named(text, here, true));
    if (elsewhere && text.includes('/') && !isAbsolute(text)) add(named(text, nowhere, true));
  }
  return [...seen.values()];
}

/** Programs that write where they put a file, not where they take it from. */
const PLACES = new Set(['cp', 'mv', 'ln', 'install', 'rsync', 'scp', 'ditto']);
/** Programs that write the files given to them and no other. */
const TOUCHES = new Set(['rm', 'touch', 'mkdir', 'rmdir', 'truncate', 'tee', 'unlink', 'trash']);
/** Programs that change what a file may do or whose it is, not what it says. */
const MARKS = new Set(['chmod', 'chown', 'chgrp']);
/** The options that make them, or a copy, go into folders. */
const RECURSIVE = /^(?:-[a-zA-Z]*[rRa][a-zA-Z]*|--recursive)$/;
/** An option of a formatter or a linter with a file to read after it. */
const READ_OPTION = /^(?:-c|--(?:config|config-path|ignore-path|ext|parser|plugin|rulesdir|stdin-filepath|log-level))$/;

type Written = { paths: (NamedPath | null)[]; texts?: PartReading['texts']; all?: boolean };

const asMaybe = (n: NamedPath | null): NamedPath | null => n && { ...n, maybe: true };

/** A word that is a file or a folder rather than a branch, a package or another word of the command: `.`, `./a`, `a.ts`; `release/1.x`, `v1.2.3` and `feature/a` are none. */
const LOOKS_LIKE_A_FILE = /^\.{0,2}\/|^\.{1,2}$|[^\d./]\.[A-Za-z]\w{0,7}$|(?:^|\/)\.[A-Za-z]|\/$/;

function placedFiles(name: string, args: string[], at: Where): Written {
  const files = operands(args);
  const t = args.findIndex((a) => a === '-t' || a === '--target-directory');
  const to = t >= 0 ? args[t + 1] : files.at(-1);
  const sources = files.filter((f) => f !== to);
  if (to === undefined || sources.length === 0) return { paths: [] };
  const folders = name === 'mv' || name === 'rsync' || name === 'ditto' || args.some((a) => RECURSIVE.test(a));
  // `mv a b`: the folder's new name, or the folder it goes into, which has more than that.
  const renames = folders && t < 0 && sources.length === 1 && !to.endsWith('/') && !LOOKS_LIKE_A_FILE.test(sources[0]!);
  // `cp -r a/. b`, `rsync a/ b`: what is in the folder, whatever it is; `cp -R a/ b` the same on a Mac, the folder elsewhere.
  const spills = (s: string) => name === 'ditto' || s.endsWith('/.') || (s.endsWith('/') && folders && name !== 'mv');
  // One for each, but for those a pattern stands for; rsync leaves alone those already the same.
  const put = sources.filter((s) => !spills(s) || (name === 'cp' && s.endsWith('/'))).map((s) => {
    const n = named(`${to}/${lastSegment(s)}`, at, name === 'rsync' ? 'maybe' : folders);
    return GLOB.test(s) ? asMaybe(n) : n;
  });
  return { all: true, paths: [named(to, at, (renames || sources.some(spills)) && 'maybe'), ...put, ...(name === 'mv' ? sources.map((s) => named(s, at, true)) : [])] };
}

/** Whether a command writes every file handed to it, rather than reading them, or fixing those that need it. */
function writesGiven(words: string[]): boolean {
  const [first, ...args] = bare(words);
  const name = program(first ?? '');
  return TOUCHES.has(name) || name === 'mv' || rewritesInPlace(name, args);
}

/** The files a search hands to a command: a doubt when only some of them are (those with a text in them), or when it may just read them. */
function handed(search: string[], to: string[], at: Where): (NamedPath | null)[] {
  const files = found(search, at);
  return writesGiven(to) && !/^(?:[efz]?grep|rg|ag)$/.test(program(search[0] ?? '')) && !search.includes('grep') && !search.includes('diff') ? files : files.map(asMaybe);
}

/** The conditions of a `find` that leave its files what its folders and its names say. */
const PLAIN_SEARCH = /^-(?:i?name|type|o|or|depth|print0?|delete)$/;

function found(words: string[], at: Where): (NamedPath | null)[] {
  const [first, ...args] = words;
  const name = program(first ?? '');
  if (!/^(?:find|fd|git|ls|echo|printf|[efz]?grep|rg|ag)$/.test(name)) return [];
  if (name === 'find') {
    const options = args.findIndex((a) => a.startsWith('-') || a === '(' || a === '!');
    const folders = args.slice(0, options < 0 ? args.length : options);
    const names = args.filter((_, i) => /^-i?name$/.test(args[i - 1] ?? '') && args[i - 2] !== '!' && args[i - 2] !== '-not');
    const files = folders.flatMap((f) => (names.length === 0 ? [named(f, at, true)] : names.map((n) => named(`${f}/**/${n}`, at, false))));
    const conditions = args.slice(folders.length, args.length - (forEach(name, args)?.length ?? -1) - 1);
    return conditions.some((a) => a === '!' || (a.startsWith('-') && !PLAIN_SEARCH.test(a))) ? files.map(asMaybe) : files;
  }
  const each = forEach(name, args);
  const files = operands(name === 'git' ? gitWords(args).slice(1) : each ? args.slice(0, args.length - each.length - 1) : args);
  const pattern = (/^(?:[efz]?grep|rg|ag|fd)$/.test(name) || gitWords(args)[0] === 'grep') && !args.includes('-e') && !args.includes('--files');
  const some = name === 'fd' || (name === 'git' && gitWords(args).some((a) => a.startsWith('-') && a !== '-z' && a !== '--'));
  return (pattern ? files.slice(1) : files).map((f) => { const n = named(f, at, true); return some ? asMaybe(n) : n; });
}

/** The files a git command names. Its own words may be a branch: a path is what comes after `--`, or looks like one. */
function gitFiles(args: string[], text: string, at: Where): Written {
  const [sub, ...rest] = gitWords(args);
  if (sub === 'apply' || sub === 'am') return patched(text, [], at);
  if (sub === 'mv') return placedFiles('mv', rest, at);
  if (sub === 'worktree') return { paths: [named(operands(rest.filter((_, i) => !/^-[bB]$/.test(rest[i - 1] ?? '')))[1] ?? '', at, true)], all: true };
  // Of a folder, only what was changed in it is put back.
  const paths = (files: string[]): Written => ({ paths: files.map((w) => named(w, at, sub === 'rm' || 'maybe')), all: files.length > 0 });
  const from = rest.indexOf('--');
  if (from >= 0 && /^(?:checkout|restore|rm|clean|stash)$/.test(sub ?? '')) return paths(rest.slice(from + 1));
  if (sub === 'clean') return paths(operands(rest.filter((_, i) => !/^(?:-e|--exclude)$/.test(rest[i - 1] ?? ''))));
  if (sub === 'restore' || sub === 'rm') return paths(operands(rest));
  if (sub !== 'checkout' || rest.some((a) => /^(?:-b|-B|-t|--track|--orphan|--detach)$/.test(a))) return { paths: [] };
  const words = operands(rest);
  if (words.length > 1) return paths(words.filter((w, i) => i > 0 || LOOKS_LIKE_A_FILE.test(w)));
  // `fix/node.js` may be a branch all the same: named, but not as all it writes.
  if (words.every((w) => LOOKS_LIKE_A_FILE.test(w))) { const by = paths(words); return { ...by, all: by.all && !/^[^./][^/]*\/.*[^/]$/.test(words[0] ?? '') }; }
  return { paths: words.filter((w) => w.includes('/')).map((w) => asMaybe(named(w, at, true))) };
}

function patched(text: string, files: string[], at: Where): Written {
  const paths = [...[...text.matchAll(PATCH_FILE)].map((m) => m[1]!), ...files].map((w) => named(w, at, true));
  return { paths, all: text !== '' && paths.length > 0 };
}

/**
 * What a formatter or a linter is given to fix. Of a folder or a pattern it writes those that needed it. A word that
 * looks like no file may be one of the command's own (`ruff check`), one after an option may be the option's.
 */
function fixed(name: string, args: string[], at: Where): Written {
  const end = args.indexOf('--');
  const given = args.flatMap((word, i) => {
    const before = args[i - 1] ?? '';
    if ((word.startsWith('-') && !(end >= 0 && i > end)) || READ_OPTION.test(before)) return [];
    return [{ word, known: LOOKS_LIKE_A_FILE.test(word) && (!before.startsWith('-') || before === '--' || tellsToWrite(name, before)) }];
  });
  return { paths: given.map(({ word, known }) => (known && !GLOB.test(word) ? named(word, at, 'maybe') : asMaybe(named(word, at, true)))), all: given.length > 0 && given.every((g) => g.known) };
}

/** The files a command that may write names as those it writes. */
function writtenBy([first, ...args]: string[], p: CommandPart, given: string | null, at: Where): Written {
  const name = program(first ?? '');
  const files = (list: string[]) => list.map((w) => named(w, at, true));
  if (PLACES.has(name)) return placedFiles(name, args, at);
  if (TOUCHES.has(name)) { const folders = name === 'trash' || args.some((a) => RECURSIVE.test(a)); return { paths: operands(args).map((w) => named(w, at, folders)), all: true }; }
  // The mode, or the owner, is the first word.
  if (MARKS.has(name)) return { paths: files(operands(args).slice(1)).map(asMaybe), all: true };
  if (name === 'git') return gitFiles(args, p.text, at);
  if (name === 'patch') return patched(p.text, operands(args), at);
  if (name === 'find' || name === 'fd') return { paths: handed([first!, ...args], args.includes('-delete') ? ['rm'] : forEach(name, args) ?? [], at) };
  if (rewritesInPlace(name, args)) {
    // The script itself is no file: the first operand, unless an option gives it.
    const script = /^(?:-[a-zA-Z0-9]*[ef]|--expression|--file)$/;
    const list = args.filter((a, i) => a !== '' && !a.startsWith('-') && !script.test(args[i - 1] ?? ''));
    return { paths: files(args.some((a) => script.test(a) || /^--(?:expression|file)=/.test(a)) ? list : list.slice(1)), all: true };
  }
  if (given !== null) {
    const outputs = codeOutputs(given);
    if (outputs) return { paths: outputs.map((w) => named(w, at, false)), texts: outputs.map((text) => ({ text, maybe: false })), all: true };
    // Code that only calls other code may name what it reads.
    const maybe = codeWrites(given) !== 'yes';
    const code = withoutReads(given);
    const own = files(operands(args).filter((a) => a !== given && a !== '-'));
    return { paths: [...codePaths(code, at, maybe), ...own.map(asMaybe)], texts: [{ text: code, maybe }] };
  }
  const packages = packageFiles(name, args);
  if (packages) return { paths: [...packages.sure.map((w) => named(w, at, false)), ...packages.maybe.map((w) => asMaybe(named(w, at, false))), ...packages.somewhere.map((w) => named(`$x/${w}`, at, false))] };
  const script = scriptFile([first!, ...args]);
  if (rewritesGiven(name, args) && script === undefined) return fixed(name, args, at);
  // One that says where its output goes only reads the rest.
  if (outputFiles([first!, ...args]).length > 0) return { paths: [] };
  // Any other may write what it is given, or read it. `--in=src/a.ts`: an option's value is a path too; one with spaces
  // may be a sentence that names some. The script it runs is neither.
  const values = args.filter((w) => w !== script).map((w) => (/^-[^=]*=/.test(w) ? w.slice(w.indexOf('=') + 1) : w));
  const long = values.filter((w) => /[\s'"(]/.test(w));
  return { paths: [...files(values).map(asMaybe), ...long.flatMap((w) => codePaths(w, at, true))], texts: long.map((text) => ({ text, maybe: true })) };
}

/** `git -C x`, `npm --prefix x`: the folder an option sends the command to. */
function sentTo(name: string, args: string[], at: Where): Where {
  const i = args.findIndex((a) => /^--(?:prefix|cwd|dir|directory)$/.test(a) || (a === '-C' && /^(?:git|g?make|pnpm|ninja|go|tar|turbo)$/.test(name)));
  return i >= 0 && args[i + 1] !== undefined ? { ...at, dir: folder(args[i + 1]!, at) } : at;
}

/** What a command says of itself, one reading for each simple command in it. */
export function readCommand(command: string, cwd: string | null, real: (dir: string) => string = (d) => d): PartReading[] {
  const out: PartReading[] = [];
  const vars: Vars = new Map();
  /** Scripts this very command writes, which it may run next. */
  const scripts = new Map<string, string>();
  let room = MAX_ROOM;
  const words = (list: string[]) => list.flatMap((w) => {
    const all = room > 0 ? expand(w, vars) : [w];
    for (const one of all) room -= one.length + 16;
    return all;
  });

  const walk = (steps: CommandStep[], start: string | null, shells: number) => {
    const at: Where = { dir: start, real };
    const outer: (string | null)[] = [];
    /** What the command before this one pipes into it. */
    let piped: CommandPart | null = null;
    for (const step of steps) {
      if (step.kind === 'open') { outer.push(at.dir); continue; }
      if (step.kind === 'close') { at.dir = outer.pop() ?? null; continue; }
      if (step.kind === 'set') { vars.set(step.name, words(step.values)); continue; }
      const part: CommandPart = { words: words(step.part.words), writes: words(step.part.writes), text: step.part.text };
      // `RUN="npx vitest"; $RUN run`.
      if (step.part.words[0]?.startsWith('$') && /\s/.test(part.words[0] ?? '')) part.words.splice(0, 1, ...part.words[0]!.trim().split(/\s+/));
      const before = piped;
      piped = step.then === '|' ? part : null;
      const fed = /^g?xargs$/.test(program(part.words[0] ?? ''));
      part.words = bare(part.words);
      const taken = fed && before ? handed(bare(before.words), part.words, at) : [];
      const [first, ...args] = part.words;
      const name = program(first ?? '');
      if (name === 'cd' || name === 'pushd' || name === 'popd') {
        at.dir = name === 'popd' ? null : folder(operands(args)[0] ?? (args[0] === '-' ? '-' : '~'), at);
        continue;
      }
      if (before && part.text === '') part.text = before.text;
      const file = args.find((a) => !a.startsWith('-'));
      const script = file === undefined ? undefined : scripts.get(file);
      if (script !== undefined) { part.words = part.words.map((w) => (w === file ? '-' : w)); part.text = script; }
      if (part.text !== '') for (const w of part.writes) scripts.set(w, part.text);

      const given = givenCode(part);
      if (given?.shell && shells < MAX_SHELLS) {
        out.push({ quiet: true, only: false, moves: false, dir: at.dir, names: namesOf(part.writes.flatMap((w) => named(w, at, false) ?? [])), texts: [] });
        walk(commandSteps(given.code), at.dir, shells + 1);
        continue;
      }
      const there = sentTo(name, args, at);
      const quiet = quietCommand(part);
      const written: Written = quiet ? { paths: [] } : writtenBy(part.words, part, given?.code ?? null, there);
      const paths = [...part.writes.map((w) => named(w, at, false)), ...outputFiles(part.words).map((w) => named(w, there, (!LOOKS_LIKE_A_FILE.test(w) || w.endsWith('/')) && 'maybe')), ...written.paths, ...(quiet ? [] : taken)].flatMap((n) => n ?? []);
      const only = written.all === true && !fed && written.paths.every((n) => n !== null && n.whole);
      out.push({ quiet, only, moves: movesTree(part), dir: there.dir, names: namesOf(paths), texts: written.texts ?? [] });
    }
  };
  walk(commandSteps(command), cwd, 0);
  return out;
}

/** The same readings with those alike as one, all their names together: a long script is then compared in a few steps. */
export function alike(parts: PartReading[]): PartReading[] {
  const groups = new Map<string, PartReading>();
  for (const p of parts) {
    const key = `${p.quiet}/${p.only}/${p.moves}/${p.dir}`;
    const g = groups.get(key);
    if (!g) { groups.set(key, { ...p, names: { whole: new Map(p.names.whole), ends: new Set(p.names.ends), others: [...p.names.others] }, texts: [...p.texts] }); continue; }
    for (const [path, as] of p.names.whole) g.names.whole.set(path, (g.names.whole.get(path) ?? 0) | as);
    for (const end of p.names.ends) g.names.ends.add(end);
    g.names.others.push(...p.names.others);
    g.texts.push(...p.texts);
  }
  return [...groups.values()];
}

/**
 * Whether `what` fits `pattern`, in which `many` stands for any run of items: it goes back to the last `many` only, so
 * a pattern full of them costs no more than its length times the other's.
 */
function fits<T>(pattern: readonly T[], what: readonly T[], many: T, one: (p: T, w: T) => boolean): boolean {
  let p = 0, w = 0, last = -1, mark = 0;
  while (w < what.length) {
    if (p < pattern.length && pattern[p] === many) { last = p++; mark = w; }
    else if (p < pattern.length && one(pattern[p]!, what[w]!)) { p++; w++; }
    else if (last >= 0) { p = last + 1; w = ++mark; }
    else return false;
  }
  while (pattern[p] === many) p++;
  return p === pattern.length;
}
const nameFits = (pattern: string, name: string) => (GLOB.test(pattern) ? fits([...pattern], [...name], '*', (p, c) => p === '?' || p === c) : pattern === name);

/** A pattern names a file when it says more than a kind of file: a folder or part of the name is spelled out. */
const telling = (pattern: string[]) => pattern.slice(0, -1).some((s) => !GLOB.test(s)) || /[A-Za-z0-9_-]{3,}/.test(pattern.at(-1)!.replace(/\.[^.]*$/, ''));

/** A changed file, ready to be compared with what commands name. */
export interface ChangedFile { file: string[]; root: string[]; home: string[] | null; name: string }

export function changedFile(file: string, root: string): ChangedFile {
  const home = /^(?:[A-Za-z]:)?[\\/](?:Users|home)[\\/][^\\/]+/i.exec(file);
  return { file: segments(file), root: segments(root), home: home && segments(home[0]), name: lastSegment(file) };
}

const startsWith = (long: string[], short: string[]) => short.length <= long.length && short.every((s, i) => s === long[i]);

/** Whether a pattern, or a path from the home folder, names the file, or a folder it is in; 'around' when it names it with all the others. */
function otherNames({ path, whole, within }: NamedPath, f: ChangedFile): 'itself' | 'inside' | 'around' | null {
  const file = f.file.slice(f.root.length);
  if (!whole) return telling(path) && fits(['**', ...path], file, '**', nameFits) ? 'itself' : null;
  const full = path[0] === '~' ? (f.home ? [...f.home, ...path.slice(1)] : null) : path;
  if (full === null) return null;
  if (!full.some((s) => GLOB.test(s))) {
    if (!startsWith(f.file, full) || (full.length < f.file.length && !within)) return null;
    return full.length === f.file.length ? 'itself' : full.length > f.root.length ? 'inside' : 'around';
  }
  if (!startsWith(full, f.root)) return null;
  const rest = full.slice(f.root.length);
  const itself = fits(rest, file, '**', nameFits);
  if (!itself && !(within && fits([...rest, '**'], file, '**', nameFits))) return null;
  return !telling(rest) ? 'around' : itself ? 'itself' : 'inside';
}

/** Whether a folder has nothing to do with the file's repository: neither inside it nor around it. */
export function apart(dir: string, f: ChangedFile): boolean {
  if (dir.startsWith('~') && !f.home) return false;
  const at = dir.startsWith('~') ? [...f.home!, ...segments(dir).slice(1)] : segments(dir);
  return !startsWith(at, f.root) && !startsWith(f.root, at);
}

/**
 * Whether a command names `f` as a file it writes: 'sure'; 'maybe' when only the end of the path is known, or when the
 * command may just read it; 'around' when it writes the whole repository, or every file of a kind, which says nothing
 * about this one.
 */
export function namesFile(p: PartReading, f: ChangedFile): 'sure' | 'maybe' | 'around' | null {
  let maybe = false;
  let around = false;
  // Itself, then the folders it is in.
  for (let n = f.file.length; n > 0 && p.names.whole.size > 0; n--) {
    const as = p.names.whole.get(f.file.slice(0, n).join('/')) ?? 0;
    const itself = n === f.file.length;
    if (n <= f.root.length) { if (as & (INSIDE | MAYBE_INSIDE)) around = true; continue; }
    if (as & (itself ? ITSELF : INSIDE)) return 'sure';
    if (as & (itself ? MAYBE_ITSELF : MAYBE_INSIDE)) maybe = true;
  }
  for (const n of p.names.others) {
    const it = otherNames(n, f);
    if (it === 'around') around = true;
    else if (it !== null) { if (n.whole && !n.maybe && (it === 'itself' || n.within === true)) return 'sure'; maybe = true; }
  }
  for (let n = f.root.length; n < f.file.length && !maybe && p.names.ends.size > 0; n++) maybe = p.names.ends.has(f.file.slice(n).join('/'));
  // A name with spaces is no word of a script's text.
  if (/[\s'"(]/.test(f.name)) {
    for (const t of p.texts) {
      if (!t.text.includes(f.name)) continue;
      if (!t.maybe) return 'sure';
      maybe = true;
    }
  }
  return maybe ? 'maybe' : around ? 'around' : null;
}
