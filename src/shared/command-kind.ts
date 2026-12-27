import { codeWrites } from './command-code';
import { commandParts, type CommandPart } from './command-parts';

/**
 * What a command is for, by its program and its options: whether it is of a kind that leaves the sources alone, or a
 * git command that moves the whole working tree. For weighing who changed a file (change-evidence.ts), never a proof.
 */

export const program = (word: string) => word.split(/[\\/]/).at(-1)!.replace(/\.(?:exe|cmd)$/i, '');
/** The arguments that are no options: after `--`, all of them. */
export function operands(args: string[]): string[] {
  const end = args.indexOf('--');
  return args.filter((a, i) => (end >= 0 && i > end) || !a.startsWith('-'));
}

/** Programs that run the command written after one of these words… */
const RUNNERS = new Map<string, readonly string[]>([
  ['uv', ['run']], ['poetry', ['run']], ['pipenv', ['run']], ['pdm', ['run']], ['hatch', ['run']], ['rye', ['run']], ['conda', ['run']], ['doppler', ['run']], ['op', ['run']], ['dotenvx', ['run']],
  ['coverage', ['run']], ['bundle', ['exec']], ['mise', ['exec', 'x']], ['npm', ['exec', 'x']], ['pnpm', ['exec', 'dlx']], ['yarn', ['exec', 'dlx']], ['bun', ['x']]
]);
/** …and those that run the one right after their own options. */
const PREFIXES = new Set(['npx', 'pnpx', 'bunx', 'uvx', 'timeout', 'gtimeout', 'stdbuf', 'caffeinate', 'arch', 'xvfb-run', 'cross-env', 'dotenv', 'xargs', 'gxargs', 'setsid', 'unbuffer', 'c8', 'nyc', 'xcrun']);
/** Their options with a value after them. */
const RUNNER_VALUE = /^(?:-[kspnPILCEGe]|--(?:signal|kill-after|package|python|with|directory|env-file|project|name|max-args|max-procs|replace|sdk|toolchain|reporter))$/;

/** Test runners, type checkers, linters, compilers and servers: what they write, if anything, is their own output. */
export const TEST_RUNNERS: ReadonlySet<string> = new Set(['vitest', 'jest', 'mocha', 'ava', 'playwright', 'cypress', 'karma', 'wdio', 'pytest', 'unittest', 'nose2', 'tox', 'nox', 'rspec', 'phpunit', 'pest', 'ctest', 'gotestsum', 'ginkgo', 'bats', 'behave', 'cucumber', 'cucumber-js', 'testcafe', 'uvu', 'web-test-runner', 'wtr']);
const CHECKS = new Set([
  ...TEST_RUNNERS, 'tsc', 'vue-tsc', 'svelte-check', 'eslint', 'oxlint', 'stylelint', 'markdownlint', 'mypy', 'pyright', 'flake8', 'pylint', 'pyflakes', 'bandit', 'rubocop', 'golangci-lint',
  'shellcheck', 'hadolint', 'swiftlint', 'knip', 'depcheck', 'madge', 'depcruise', 'py_compile', 'compileall', 'xcodebuild', 'vite', 'webpack', 'rollup', 'esbuild', 'next', 'astro', 'nodemon', 'electron', 'electron-vite', 'uvicorn', 'gunicorn', 'http.server',
  'http-server', 'serve', 'lighthouse', 'doctest', 'json.tool'
]);
/** Formatters that print unless told to write, with the option that tells them. */
const PRINTERS = new Map<string, RegExp>([['prettier', /^(?:-w|--write)$/], ['biome', /^--write$/], ['gofmt', /^-w$/], ['goimports', /^-w$/], ['shfmt', /^-w$/], ['clang-format', /^-i$/], ['yq', /^(?:-i|--inplace)$/]]);
/** Formatters that rewrite the files they are given without being told to. */
const FORMATTERS = new Set(['black', 'isort', 'autoflake', 'pyupgrade', 'rustfmt', 'dos2unix', 'unix2dos']);
/** Programs that read, wait or talk to a service. */
const READS = new Set([
  'cat', 'head', 'tail', 'less', 'wc', 'nl', 'cut', 'tr', 'grep', 'egrep', 'fgrep', 'rg', 'ls', 'stat', 'du', 'df', 'pwd', 'echo', 'printf', 'true', 'false', ':', 'which', 'type',
  'basename', 'dirname', 'realpath', 'readlink', 'date', 'seq', 'sleep', 'wait', 'diff', 'cmp', 'comm', 'column', 'uniq', 'jq', 'file', 'cd', 'pushd', 'popd', 'export', 'local', 'readonly', 'declare',
  'typeset', 'set', 'setopt', 'unset', 'test', '[', '[[', 'for', 'case', 'break', 'continue', 'exit', 'return', 'read', 'trap', 'shift', 'ps', 'pgrep', 'kill', 'pkill', 'lsof', 'uptime', 'uname',
  'sysctl', 'top', 'id', 'whoami', 'open', 'ping', 'dig', 'nc', 'kubectl', 'psql', 'redis-cli', 'md5', 'shasum', 'md5sum', 'sha1sum', 'sha256sum', 'sha512sum', 'cksum', 'b3sum', 'otool', 'nm', 'strings',
  'xxd', 'hexdump', 'bat', 'more', 'tac', 'rev', 'fold', 'paste', 'join', 'zcat', 'zgrep', 'eza', 'tokei', 'cloc', 'scc', 'delta', 'difft', 'man', 'brew'
]);
/** `go test`, `cargo check`…: the subcommands of a toolchain that do the same. What `run` starts may do anything. */
const TOOLCHAINS = new Set(['go', 'cargo', 'swift', 'dotnet', 'mvn', 'mvnw', 'gradle', 'gradlew', 'deno', 'ruff']);
const QUIET_SUBCOMMAND = /^(?:test|check|build|vet|clippy|bench|lint|verify|list|version|tree|metadata)$/;
/** Programs whose words are the scripts to run. */
const TASK_RUNNERS = new Set(['make', 'gmake', 'just', 'task', 'rake', 'turbo', 'nx']);
/** Docker's words that leave this computer's files alone; what `run`, `exec` and `up` start may write in a shared folder. */
const DOCKER_READS = new Set(['ps', 'logs', 'images', 'inspect', 'stats', 'version', 'info', 'top', 'events', 'port', 'ls', 'history', 'build', 'pull', 'push', 'tag', 'login', 'stop', 'kill', 'pause', 'unpause', 'down', 'rm', 'rmi', 'prune', 'config']);
const PIP_READS = new Set(['install', 'uninstall', 'list', 'show', 'freeze', 'check', 'config', 'cache', 'index', 'inspect']);
const PACKAGE_READS = new Set(['ls', 'list', 'view', 'info', 'outdated', 'audit', 'why', 'root', 'bin', 'whoami']);
const MANAGE_READS = new Set(['test', 'check', 'runserver', 'shell', 'showmigrations', 'diffsettings']);
/** A script's name that says it checks or serves (`test:unit`, `typecheck`, `e2e`)… */
const QUIET_SCRIPT = /^(?:pre|post)?(?:test|tests|e2e|spec|typecheck|type-check|check|lint|dev|start|serve|preview|watch|bench|coverage|perf)(?:$|[:._-])/;
/** …or builds the app; `build:icons` or `types:sync` may well write sources. */
const BUILD_SCRIPT = /^(?:build|types|tsc)(?:[:._-](?:prod|production|dev|debug|release|staging|watch|app|web))?$/;
/** A script's file that says so: `test-data.mjs` or `build.mjs` may well write sources. */
const QUIET_FILE = /^(?:tests?|e2e|spec|type-?check|check|lint|dev|start|serve|server|preview|watch|bench|coverage|perf|(?:check|lint|verify|validate)[-_][\w-]+)\.\w+$|^test_\w+\.py$/;
/** …and one that says it writes, wherever the word is (`lint:fix`, `test:update`). */
const WRITING_SCRIPT = /(?:^|[:._-])(?:fix|write|format|fmt|update|gen|generate|codegen|sync)(?:$|[:._-])/;
/** The options that make a check rewrite the sources it looks at, and those of a test runner that rewrite its snapshots. */
const REWRITES = /^--(?:fix(?:[-=](?!dry).*)?|write(?:=.*)?|in-place(?:=.*)?|apply(?:-.*)?|unsafe-fixes|autocorrect(?:-.*)?)$/;
/** RuboCop's, which are letters. */
const CORRECTS = /^-[aAx]$/;
const UPDATES = /^(?:-u|--update(?:[-=S].*)?|--snapshot-update|--ci=false)$/;
/** The options that make a formatter or a generator only look. */
const ONLY_LOOKS = /^--(?:check|check-only|dry-run|list-different|diff|lint|verify-no-changes|fix-dry-run)$/;
/** Settings files a shell reads into itself. */
const SHELL_SETTINGS = /(?:^|[\\/])(?:activate(?:\.\w+)?|nvm\.sh|\.env[\w.]*|\.?(?:zshrc|bashrc|bash_profile|profile|zprofile|zshenv|cargo[\\/]env))$/;

const INTERPRETER = /^(?:node|tsx|ts-node|python[\d.]*|ruby|perl|php|deno|bun|osascript)$/;
const SHELL = /^(?:bash|sh|zsh|dash|ksh)$/;

/** `git -C ../x --no-pager log` → `log` and what follows it. */
export function gitWords(args: string[]): string[] {
  let at = 0;
  while (args[at]?.startsWith('-')) at += args[at] === '-C' || args[at] === '-c' ? 2 : 1;
  return args.slice(at);
}
export const gitSubcommand = (args: string[]): string | undefined => gitWords(args)[0];

/**
 * The command itself, out of what only starts it: `uv run pytest -q` → `pytest -q`, `timeout 300 npx vitest run` →
 * `vitest run`, `python3 -m unittest` → `unittest`.
 */
export function bare(words: string[]): string[] {
  let now = words;
  for (let n = 0; n < 8; n++) {
    const next = unwrapped(now);
    if (next === null || next.length === 0) return now;
    now = next;
  }
  return now;
}

function unwrapped([first, ...args]: string[]): string[] | null {
  if (first === undefined) return null;
  const name = program(first);
  let rest: string[] | null = PREFIXES.has(name) ? args : null;
  const by = RUNNERS.get(name);
  if (by) {
    const at = args.findIndex((a) => !a.startsWith('-'));
    if (at >= 0 && by.includes(args[at]!)) rest = args.slice(at + 1);
  }
  if (rest) {
    let at = 0;
    while (at < rest.length && (rest[at]!.startsWith('-') || /^[A-Za-z_]\w*=/.test(rest[at]!))) {
      if (rest[at] === '--') { at++; break; }
      at += RUNNER_VALUE.test(rest[at]!) ? 2 : 1;
    }
    if (name.endsWith('timeout')) at++;
    // `coverage run -m pytest`.
    const module = name === 'coverage' ? rest.indexOf('-m') : -1;
    return module >= 0 ? rest.slice(module + 1) : rest.slice(at);
  }
  if (name === 'yarn' || name === 'pnpm' || name === 'bun') {
    // `yarn jest`, `pnpm --filter app vitest`: a tool of the project's, by its name.
    const at = args.findIndex((a) => CHECKS.has(a) || PRINTERS.has(a));
    return at >= 0 && !args.slice(0, at).some((a) => /^(?:run|add|install|i|remove|why|up|update)$/.test(a)) ? args.slice(at) : null;
  }
  if (/^python[\d.]*$/.test(name)) {
    const at = args.findIndex((a) => !a.startsWith('-') || a === '-m' || a === '-c');
    if (args[at] === '-m') return args.slice(at + 1);
    return at >= 0 && program(args[at]!) === 'manage.py' ? args.slice(at) : null;
  }
  return null;
}

/** The code a command is given on the spot, in an option or on its standard input; null for a script in a file. */
export function givenCode(p: CommandPart): { code: string; shell: boolean } | null {
  const [first, ...args] = bare(p.words);
  const name = program(first ?? '');
  if (name === 'eval') return { code: args.join(' '), shell: true };
  const shell = SHELL.test(name);
  if (!shell && !INTERPRETER.test(name)) return null;
  const option = shell ? /^-[a-z]*c$/ : /^python/.test(name) ? /^-c$/ : name === 'php' ? /^-r$/ : name === 'deno' ? /^eval$/ : /^(?:-[a-zA-Z0-9]*[ep]|--eval|--print)$/;
  const at = args.findIndex((a) => option.test(a));
  if (at >= 0 && args[at + 1] !== undefined) return { code: args[at + 1]!, shell };
  if (p.text === '') return null;
  const file = args.find((a) => !a.startsWith('-'));
  return file === undefined || args.indexOf('-') >= 0 && args.indexOf('-') < args.indexOf(file) || args.includes('-s') ? { code: p.text, shell } : null;
}

/** The script in a file that an interpreter or a shell is given to run; undefined when there is none. */
export function scriptFile([first, ...args]: string[]): string | undefined {
  const name = program(first ?? '');
  if (!INTERPRETER.test(name) && !SHELL.test(name) && name !== 'source' && name !== '.') return undefined;
  return args.find((a) => !a.startsWith('-') && !(a === 'run' && (name === 'deno' || name === 'bun')));
}

/** Whether this is a command of a kind that leaves the sources alone: it reads, waits, tests, checks, builds or serves. */
export function quietCommand(p: CommandPart): boolean {
  const [first, ...args] = bare(p.words);
  if (first === undefined) return p.writes.length === 0;
  const name = program(first);
  if (args.length === 1 && /^(?:--version|-V|-v|--help|-h)$/.test(args[0]!)) return true;
  const given = givenCode(p);
  if (given?.shell) return commandParts(given.code).every(quietCommand);
  if (given) return !rewritesInPlace(name, args) && codeWrites(given.code) === 'no';
  if (name === 'git') return quietGit(args);
  if (name === 'gh') return !ghMoves(args) && !args.includes('clone') && !args.includes('download');
  // Prettier's list of those it writes, when it does.
  if (args.some((a) => ONLY_LOOKS.test(a) && !(a === '--list-different' && args.some((w) => tellsToWrite(name, w))))) return true;
  if (rewritesGiven(name, args)) return false;
  if (name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun') {
    // The script's name comes after `run`, or is the first word.
    const words = packageWords(name, args);
    const run = words[0] === 'run' ? 0 : -1;
    const script = words[run + 1];
    if (script === 'audit' && args.includes('fix')) return false;
    return script !== undefined && !args.some((a) => UPDATES.test(a)) && (script === 't' || quietScript(script) || (run < 0 && PACKAGE_READS.has(script)));
  }
  if (TEST_RUNNERS.has(name)) return !args.some((a) => UPDATES.test(a));
  if (TASK_RUNNERS.has(name)) { const names = operands(args).filter((a) => a !== 'run' && !a.includes('=')); return names.length > 0 && names.every(quietScript); }
  if ((name === 'node' || name === 'tsx') && args.some((a) => a === '--test' || a === '--check' || a === '-c')) return true;
  if (SHELL.test(name) && args.includes('-n')) return true;
  if (name === 'manage.py') return MANAGE_READS.has(operands(args)[0] ?? '');
  if (name === 'docker' || name === 'podman') { const sub = operands(args).find((a) => a !== 'compose' && a !== 'container' && a !== 'image' && a !== 'volume' && a !== 'network'); return sub !== undefined && DOCKER_READS.has(sub); }
  if (name === 'pip' || name === 'pip3') return PIP_READS.has(operands(args)[0] ?? '');
  if (name === 'ast-grep' || name === 'sg') return !args.some((a) => /^(?:-U|--update-all|-i|--interactive)$/.test(a));
  // Making an archive, or listing one: all it writes is the archive.
  if (name === 'tar') return /^-?[a-zA-Z]*[ct]/.test(args[0] ?? '') || args.some((a) => a === '--create' || a === '--list');
  if (name === 'source' || name === '.') return SHELL_SETTINGS.test(args[0] ?? '');
  if (name === 'sed') return !rewritesInPlace(name, args);
  if (name === 'awk' || name === 'gawk') return !rewritesInPlace(name, args);
  if (name === 'sort' || name === 'tree') return !args.some((a) => /^-[a-zA-Z]*o/.test(a) || a.startsWith('--output'));
  if (name === 'curl') return !args.some((a) => /^-[a-zA-Z]*[oO]$/.test(a) || a.startsWith('--output') || a === '--remote-name');
  if (name === 'find' || name === 'fd') {
    if (args.some((a) => a === '-delete' || a.startsWith('-fprint') || a === '-fls')) return false;
    const each = forEach(name, args);
    return each === null || quietCommand({ words: each, writes: [], text: '' });
  }
  const script = scriptFile([first, ...args]);
  if (script !== undefined) return QUIET_FILE.test(program(script)) && !WRITING_SCRIPT.test(program(script));
  if (name === 'astro') return !/^(?:sync|add)$/.test(operands(args)[0] ?? '');
  if (TOOLCHAINS.has(name)) return QUIET_SUBCOMMAND.test(operands(args)[0] ?? '');
  return READS.has(name) || CHECKS.has(name) || PRINTERS.has(name);
}

/** The command `find` or `fd` runs on each file it finds; null when it only lists them. */
export function forEach(name: string, args: string[]): string[] | null {
  const at = args.findIndex((a) => (name === 'fd' ? /^(?:-x|-X|--exec|--exec-batch)$/ : /^-(?:exec|ok)(?:dir)?$/).test(a));
  return at < 0 ? null : args.slice(at + 1);
}

/** Whether a program rewrites the files it is given: a formatter told to write, a linter told to fix. */
export const rewritesGiven = (name: string, args: string[]): boolean => FORMATTERS.has(name) || args.some((a) => tellsToWrite(name, a));
/** The option that tells it. */
export const tellsToWrite = (name: string, option: string): boolean => REWRITES.test(option) || (name === 'rubocop' && CORRECTS.test(option)) || PRINTERS.get(name)?.test(option) === true;

/** The options that say where the output goes. */
const OUTPUT_OPTION = /^(?:-o|--(?:out|output|outfile|out-file|out[dD]ir|out-dir|output-file|output-dir|dest|destination))$/;
/** `-o` is something else for those that print, but for these. */
const OUTPUTS = new Set(['psql', 'sort', 'tree', 'curl']);

/** The files a command says its output goes to, by its options. */
export function outputFiles([first, ...args]: string[]): string[] {
  const name = program(first ?? '');
  if (name === 'sed') return args.flatMap((a) => /(?:^|[;{}$\d]|[/#|,][gpIi\d]*)w\s+([^\s;}]+)/.exec(a)?.[1] ?? []);
  if (name === 'json.tool') return operands(args).slice(1, 2);
  if (name === 'tar') { const at = args.findIndex((a, i) => (i === 0 ? /^-?[a-zA-Z]*f$/ : /^-[a-zA-Z]*f$/).test(a)); return at >= 0 && quietCommand({ words: [name, ...args], writes: [], text: '' }) ? args.slice(at + 1, at + 2) : []; }
  if (name === 'git' || name === 'find' || (READS.has(name) && !OUTPUTS.has(name))) return [];
  return args.flatMap((a, i) => {
    const value = a.indexOf('=');
    if (value > 0 && OUTPUT_OPTION.test(a.slice(0, value))) return [a.slice(value + 1)];
    return i > 0 && OUTPUT_OPTION.test(args[i - 1]!) && !a.startsWith('-') ? [a] : [];
  });
}

/**
 * The files a package manager keeps where it runs: its list of the packages, and what it settled on. `adds` are the words
 * that write the list, for the packages after them; `settles` those that write only the other, or the list as well for
 * some (`both`).
 */
const PACKAGE_FILES: { programs: RegExp; adds: RegExp; settles: RegExp; both?: RegExp; list: string; settled: string[] }[] = [
  {
    programs: /^(?:npm|pnpm|yarn|bun)$/, adds: /^(?:install|i|add|remove|rm|uninstall|un|version|pkg)$/, settles: /^(?:install|i|update|up|upgrade|dedupe|audit)$/, both: /^(?:update|up|upgrade)$/,
    list: 'package.json', settled: ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb']
  },
  { programs: /^cargo$/, adds: /^(?:add|remove|rm)$/, settles: /^(?:update|generate-lockfile)$/, list: 'Cargo.toml', settled: ['Cargo.lock'] },
  { programs: /^poetry$/, adds: /^(?:add|remove)$/, settles: /^(?:update|lock)$/, list: 'pyproject.toml', settled: ['poetry.lock'] },
  { programs: /^uv$/, adds: /^(?:add|remove)$/, settles: /^(?:lock|sync)$/, list: 'pyproject.toml', settled: ['uv.lock'] },
  { programs: /^composer$/, adds: /^(?:require|remove)$/, settles: /^(?:update|install)$/, list: 'composer.json', settled: ['composer.lock'] },
  { programs: /^bundle$/, adds: /^(?:add|remove)$/, settles: /^(?:install|update|lock)$/, list: 'Gemfile', settled: ['Gemfile.lock'] },
  { programs: /^go$/, adds: /^(?:get|tidy|edit|init)$/, settles: /^$/, list: 'go.mod', settled: ['go.sum'] }
];
/** Packages for the whole computer, or that no list has. */
const NO_LIST = /^(?:-g|--global|--no-save|--location=global)$/;
/** One of the packages of a workspace, in a folder of its own. */
const ONE_PACKAGE = /^(?:-w|-F|--workspace|--filter|--package|-p)(?:=|$)/;
/** (pnpm's `-w` is the workspace's own folder.) */
const namesPackage = (name: string, option: string): boolean => ONE_PACKAGE.test(option) && !(name === 'pnpm' && option === '-w');
const FOLDER_OPTION = /^(?:-C|--(?:prefix|cwd|dir|directory))$/;

/** What a package manager is told: its words, without where (`--prefix site`) and for which package (`--filter web`, `workspace web`). */
function packageWords(name: string, args: string[]): string[] {
  const words = operands(args.filter((_, i) => i === 0 || !(FOLDER_OPTION.test(args[i - 1]!) || (namesPackage(name, args[i - 1]!) && !args[i - 1]!.includes('=')))));
  return words[0] === 'workspace' ? words.slice(2) : words;
}

/**
 * The files a package manager's command writes by name, besides what its scripts may; null when it is no such command.
 * `somewhere`: in a folder it doesn't say.
 */
export function packageFiles(name: string, args: string[]): { sure: string[]; maybe: string[]; somewhere: string[] } | null {
  const by = PACKAGE_FILES.find((p) => p.programs.test(name));
  if (!by || args.some((a) => NO_LIST.test(a))) return null;
  const one = args.some((a) => a === 'workspace' || namesPackage(name, a));
  const words = packageWords(name, args);
  const [word, ...rest] = name === 'go' && words[0] === 'mod' ? words.slice(1) : words;
  if (word === undefined) return name === 'yarn' ? { sure: by.settled, maybe: [], somewhere: [] } : null;
  if (word === 'pkg' && rest[0] === 'get') return null;
  const adds = by.adds.test(word) && (rest.length > 0 || name === 'go');
  if (!adds && !by.settles.test(word)) return null;
  if (word === 'audit' && rest[0] !== 'fix') return null;
  const list = adds || by.both?.test(word) === true ? [by.list] : [];
  return { sure: one ? [] : adds ? [...list, ...by.settled] : by.settled, maybe: one || adds ? [] : list, somewhere: one ? [...list, ...by.settled] : [] };
}

const quietScript = (script: string) => (QUIET_SCRIPT.test(script) || BUILD_SCRIPT.test(script)) && !WRITING_SCRIPT.test(script);

/** `sed -i`, `perl -pi -e`, `awk -i inplace`. */
export function rewritesInPlace(name: string, args: string[]): boolean {
  if (name === 'awk' || name === 'gawk') return args.some((a, i) => a === '-i' && args[i + 1] === 'inplace');
  if (name === 'sed') return args.some((a) => /^-[a-zA-Z]*[iI]/.test(a) || a.startsWith('--in-place'));
  return (name === 'perl' || name === 'ruby') && args.some((a) => /^-[a-zA-Z0-9]*i/.test(a));
}

const GIT_READS = new Set(['status', 'log', 'diff', 'show', 'blame', 'branch', 'rev-parse', 'ls-files', 'ls-tree', 'ls-remote', 'grep', 'shortlog', 'describe', 'fetch', 'push', 'add', 'commit', 'remote', 'config', 'for-each-ref', 'merge-base', 'merge-tree', 'cat-file', 'worktree', 'reflog', 'rev-list', 'tag', 'notes', 'check-ignore']);
/** The git commands that write the working tree, dozens of files at a time and none by name. */
const GIT_MOVES = new Set(['merge', 'pull', 'checkout', 'switch', 'rebase', 'reset', 'stash', 'cherry-pick', 'revert', 'apply', 'am', 'restore', 'clean', 'bisect', 'submodule']);

/** Whether that git command does move it: some only touch the index, a ref or the stash itself. */
function gitMoves(args: string[]): boolean {
  const [sub, ...rest] = gitWords(args);
  if (sub === undefined || !GIT_MOVES.has(sub)) return false;
  const has = (...options: string[]) => rest.some((a) => options.includes(a));
  switch (sub) {
    case 'reset': return has('--hard', '--keep', '--merge');
    case 'restore': return !has('--staged', '-S') || has('--worktree', '-W');
    case 'stash': return !['list', 'show', 'drop', 'clear', 'create', 'store'].includes(operands(rest)[0] ?? '');
    case 'clean': return !has('-n', '--dry-run');
    case 'apply': return !has('--check', '--stat', '--numstat', '--summary', '--cached');
    // A new branch from where it is.
    case 'checkout': return !has('-b', '-B') || operands(rest).length > 1;
    case 'switch': return !has('-c', '-C', '--create') || operands(rest).length > 1;
    case 'submodule': return operands(rest)[0] === 'update';
    default: return true;
  }
}

const quietGit = (args: string[]) => { const [sub, how] = gitWords(args); return sub !== undefined && ((GIT_READS.has(sub) && !(sub === 'worktree' && how === 'add')) || (GIT_MOVES.has(sub) && !gitMoves(args))); };
const ghMoves = (args: string[]) => { const [what, how] = operands(args); return (what === 'pr' && (how === 'checkout' || how === 'merge')) || (what === 'repo' && how === 'sync'); };

/** Whether this is a command that moves the working tree to another state. */
export function movesTree(p: CommandPart): boolean {
  const [first, ...args] = bare(p.words);
  const name = program(first ?? '');
  return name === 'git' ? gitMoves(args) : name === 'gh' && ghMoves(args);
}
