/**
 * What the code a command gives to an interpreter (`python3 -c`, a script on its standard input) does to files, as far
 * as its text says: Python, JavaScript, Ruby, Perl or PHP. For weighing who changed a file (change-evidence.ts), never
 * a proof: what it can't tell counts as a write.
 */

/**
 * Code that writes a file. `x.write(…)` alone is no sign: what makes a file of it is how `x` was opened, and it may be a
 * text, a digest or a request.
 */
const WRITES = new RegExp([
  /write(?:File|_text|_bytes|Text|Sync|Stream)|\btoFile\(|appendFile|copyFile|createWriteStream|Bun\.write/, /ZipFile\((?:[^()]|\([^()]*\)){0,300},\s*(?:mode\s*=\s*)?['"][wax]/,
  /\b(?:unlink|rename|rmtree|copytree|mkdir\w*|symlink\w*|rmSync|cpSync|touch|urlretrieve|extractall|imwrite|imsave|savetxt)(?:Sync)?\s*\(|\bos\.(?:remove|replace)\(|\bfs\w*\.(?:rm|cp)\(/,
  /\.(?:screenshot|pdf)\(\s*[^)\s]|shutil\.|fileinput|\.(?:save|savefig|save_all)\(|\.to_(?:csv|json|excel|parquet|pickle|html|markdown|latex|feather|hdf)\(\s*[^)\s]/, /\.write\(\s*['"][\w./-]*\w\.\w{1,6}['"]|ElementTree[^]*\.write\(/,
  /File\.(?:write|open)|file_put_contents|\bopen\b[^;\n]{0,80},\s*['"]\+?>/
].map((r) => r.source).join('|'));
/** Code that runs other code, which may. */
const CALLS_OUT = /subprocess|child_process|os\.(?:system|popen)|\b(?:exec|execSync|execFile|spawn|spawnSync|system|import_module|runpy)\b|\bfrom\s+(?:scripts?|tools?|src|app|lib|bin)\b|(?:require|import)\s*\(?\s*['"`]\.{0,2}\/(?![^'"`]*\.json)|from\s+['"]?\.|sys\.path/;
/** Python's modules that write nothing they are not told to, its own and the usual ones; another may be the project's. */
const PYTHON_MODULES = new Set([
  'json', 're', 'os', 'sys', 'io', 'math', 'csv', 'time', 'datetime', 'random', 'string', 'textwrap', 'glob', 'hashlib', 'hmac', 'base64', 'binascii', 'pathlib', 'collections', 'itertools', 'functools', 'operator', 'statistics', 'typing', 'types', 'dataclasses',
  'enum', 'copy', 'urllib', 'http', 'html', 'xml', 'ast', 'inspect', 'difflib', 'fnmatch', 'uuid', 'struct', 'zlib', 'gzip', 'zipfile', 'tarfile', 'sqlite3', 'decimal', 'fractions', 'unicodedata', 'codecs', 'locale', 'argparse', 'tomllib', 'plistlib', 'configparser',
  'pprint', 'secrets', 'tempfile', 'shutil', 'platform', 'traceback', 'contextlib', 'heapq', 'bisect', 'calendar', 'zoneinfo', 'socket', 'ssl', 'select', 'signal', 'threading', 'asyncio', 'concurrent', 'queue', 'logging', 'warnings', 'timeit', 'pickle', 'email',
  'mimetypes', 'colorsys', 'wave', '__future__', 'numpy', 'pandas', 'matplotlib', 'seaborn', 'PIL', 'yaml', 'toml', 'requests', 'httpx', 'bs4', 'lxml', 'openpyxl', 'scipy', 'sklearn', 'cv2'
]);

/** Whether it imports a Python module that may be the project's. JavaScript's own files are in CALLS_OUT. */
const importsAnother = (code: string): boolean => code.split(/[;\n]/).some((line) => {
  const [, from, list] = /^\s*(?:from\s+([\w.]+)\s+import\b|import\s+([\w.][\w., \t]*)(?:#|$))/.exec(line) ?? [];
  return (from ?? list ?? 'os').split(',').some((m) => !PYTHON_MODULES.has(m.trim().split(/[.\s]/)[0]!));
});

/** A call's arguments end this soon. */
const MAX_CALL = 2000;
/** The arguments of a call, from right after its bracket; null when they don't end. */
function argumentsAt(code: string, start: number): string[] | null {
  const out: string[] = [];
  let from = start, depth = 0, quote = '';
  for (let i = start; i < code.length && i < start + MAX_CALL; i++) {
    const c = code[i]!;
    if (quote !== '') { if (c === '\\') i++; else if (c === quote) quote = ''; }
    else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if ((c === ')' || c === ',') && depth === 0) { out.push(code.slice(from, i).trim()); from = i + 1; if (c === ')') return out; }
    else if (c === ')' || c === ']' || c === '}') depth--;
  }
  return null;
}

const READ_MODE = /^(?:mode\s*=\s*)?(['"])r(?:[btU]|[:|]\w*)?\1$|^(?:encoding|errors|newline|buffering|closefd)\s*=|^-?\d+$/;
const WRITE_MODE = /^(?:mode\s*=\s*)?(['"])[rbtU]*[wax+][rbtU+]*\1$/;
/** Whether it opens a file to write it, or in a way it doesn't say. */
function opensToWrite(code: string): boolean {
  for (const m of code.matchAll(/\bopen(?:Sync)?\(/g)) {
    const args = argumentsAt(code, m.index + m[0].length);
    if (args === null) return true;
    // `p.open('w')`: a path's own takes the mode first. Perl's `open(F, '<', $p)` reads.
    if ((code[m.index - 1] === '.' && WRITE_MODE.test(args[0]!)) || (!/^['"]</.test(args[1] ?? '') && args.slice(1).some((a) => a !== '' && !READ_MODE.test(a)))) return true;
  }
  return false;
}

/** What given code does to files, as far as its text says. */
export const codeWrites = (code: string): 'yes' | 'maybe' | 'no' => (WRITES.test(code) || opensToWrite(code) ? 'yes' : CALLS_OUT.test(code) || importsAnother(code) ? 'maybe' : 'no');

/** Code that goes to another folder: what it names is there. */
export const MOVES_AWAY = /\bchdir\(/;

/** A write with its file spelled out: `open('a', 'w')`, `writeFileSync('a', …)`, `Path('a').write_text(…)`. */
const SPELLED_WRITES = [
  /\bopen\(\s*(['"])([^'"\n{}]+)\1\s*,\s*(?:mode\s*=\s*)?['"][rbt]*[wax+][rbt+]*['"]/g,
  /\b(?:writeFile|appendFile|writeTextFile|createWriteStream|toFile|Bun\.write)(?:Sync)?\(\s*(['"`])([^'"`\n$]+)\1(?=\s*[,)])/g,
  /\bPath\(\s*(['"])([^'"\n{}]+)\1\s*\)\.(?:write_text|write_bytes|touch|unlink)\(/g,
  /\.(?:to_csv|to_json|to_excel|savefig|save)\(\s*(['"])([^'"\n{}]+)\1(?=\s*[,)])/g
];

/**
 * The files given code writes, when each of its writes spells its own out in full; null when one doesn't, or when other
 * code may write too.
 */
export function codeOutputs(code: string): string[] | null {
  const files: string[] = [];
  let rest = code;
  for (const r of SPELLED_WRITES) rest = rest.replace(r, (_, _quote, path: string) => { files.push(path); return '('; });
  return files.length > 0 && codeWrites(rest) === 'no' && !MOVES_AWAY.test(rest) ? files : null;
}

/** A file spelled out where code can only read it: `require('a')`, `from 'a'`, `open('a')`, `Path('a').read_text()`. */
const SPELLED_READS = [
  /\b(?:require|import|readFile|readFileSync|readTextFile|createReadStream|existsSync|statSync|read_csv|read_json)\(\s*(['"`])[^'"`\n]*\1/g, /\b(?:from|import)\s+(['"])[^'"\n]*\1/g,
  /\bopen\(\s*(['"])[^'"\n]*\1\s*(?:,\s*(?:mode\s*=\s*)?['"]r[bt]?['"]\s*)?(?:,\s*encoding\s*=\s*['"][\w-]+['"]\s*)?(?=\))/g, /\bPath\(\s*(['"])[^'"\n]*\1\s*\)\.(?:read_text|read_bytes|exists|is_file)\(/g
];
const TEXT = `(?:'[^'\\n]*'|"[^"\\n]*"|\`[^\`\\n]*\`)`;
const LIST = `[[(]\\s*${TEXT}(?:\\s*,\\s*${TEXT})*\\s*(?:,\\s*)?[\\])]`;
/** A variable that gets a file, or some: `p = 'a'`, `const p = "a";`, `p = Path('a')`, `files = ['a', 'b']`… */
const NAMED_FILES = new RegExp(`(?:^|[;\\n])[ \\t]*(?:(?:const|let|var)\\s+)?([A-Za-z_]\\w*)\\s*=\\s*(?:(?:(?:pathlib\\.)?Path\\(\\s*)?${TEXT}(?:\\s*\\))?|${LIST})[ \\t]*(?=[;\\n]|$)`, 'g');
/** …two at once (`a, b = 'x', 'y'`), or one after the other. */
const TWO_AT_ONCE = new RegExp(`(^|[;\\n])[ \\t]*(\\w+(?:[ \\t]*,[ \\t]*\\w+)+)[ \\t]*=[ \\t]*(${TEXT}(?:[ \\t]*,[ \\t]*${TEXT})+)[ \\t]*(?=[;\\n]|$)`, 'g');
const EACH = '\\bfor\\s+(?:\\(\\s*(?:const|let|var)\\s+)?(\\w+)\\s+(?:in|of)\\s+';
const EACH_FILE = new RegExp(`${EACH}${LIST}`, 'g');
/** What only reads the file a variable names. */
const readsOf = (name: string) => new RegExp(`\\b(?:open|readFile|readFileSync|readTextFile|createReadStream|existsSync|statSync|read_csv|read_json|Path)\\(\\s*${name}\\s*(?:,\\s*(?:mode\\s*=\\s*)?['"](?:r[bt]?|utf-?8)['"]\\s*)?(?:,\\s*(?:encoding|errors)\\s*=\\s*['"][\\w-]+['"]\\s*)*\\)(?!\\s*\\.(?:write|open|unlink|touch|rename))|\\b${name}\\.(?:read_text|read_bytes|exists|is_file|stat)\\(`, 'g');
const MAX_NAMED = 40;

/** Whether a variable is used for nothing but reading the file it names, or each of them. */
function onlyRead(name: string, code: string, deep = 0): boolean {
  const each: string[] = [];
  const rest = code.replace(readsOf(name), '(').replace(new RegExp(`${EACH}${name}\\b`, 'g'), (_, one: string) => { each.push(one); return 'for'; });
  return !new RegExp(`\\b${name}\\b`).test(rest) && (each.length === 0 || deep < 2) && each.every((one) => onlyRead(one, rest, deep + 1));
}

/** Given code without the files it can only read, spelled out where it does or in a variable used for nothing else. */
export function withoutReads(code: string): string {
  let out = SPELLED_READS.reduce((c, r) => c.replace(r, (m) => (m.includes('(') ? '(' : ' ')), code);
  out = out.replace(TWO_AT_ONCE, (all, start: string, names: string, texts: string) => {
    const each = texts.match(new RegExp(TEXT, 'g'))!;
    const to = names.split(',');
    return each.length === to.length ? start + to.map((n, i) => `${n.trim()}=${each[i]}`).join(';') : all;
  });
  for (const named of [NAMED_FILES, EACH_FILE]) {
    for (const [text, name] of [...out.matchAll(named)].slice(0, MAX_NAMED)) {
      const rest = out.replace(text, '\n');
      if (onlyRead(name!, rest)) out = rest;
    }
  }
  return out;
}
