// What a command said of the tests it ran: whether they passed, by its exit code where the command line lets it through
// and by the counts its runner prints otherwise. Never guessed: a run that says neither has no outcome.
import { bare, operands, program, TEST_RUNNERS } from '../command-kind';
import { commandSteps, type CommandPart } from '../command-parts';

export interface TestRun {
  /** The command that ran them, without what stands around it. */
  command: string;
  /** null: it doesn't say. */
  ok: boolean | null;
  passed?: number;
  failed?: number;
}

/** Toolchains whose first word says it: `go test`, `cargo +nightly test`… */
const TOOLCHAINS = new Set(['go', 'cargo', 'dotnet', 'swift', 'deno', 'mix', 'flutter', 'dart', 'playwright', 'rails', 'bazel', 'bazelisk', 'ng', 'react-scripts', 'craco', 'stack', 'cabal', 'lein', 'manage.py', 'artisan']);
/** …and those given targets, one of which may: `mvn clean test`, `make lint test`. */
const BUILDERS = new Set(['mvn', 'mvnw', 'gradle', 'gradlew', 'xcodebuild', 'make', 'gmake', 'just', 'task', 'rake', 'zig', 'sbt']);
const TEST_WORD = /^(?:test|tests|nextest|spec|e2e)$/;
/** A script or a target that runs tests: `test:unit`, `e2e`, `unit-tests`, `app:test`, `testDebugUnitTest`… */
const TEST_SCRIPT = /(?:^|[:._-])(?:test|tests|e2e|spec|specs)(?:$|[:._-])|^:?(?:[\w-]+:)*(?:test[A-Z]\w*|\w+Test)$/;
/** …and one that only gets them ready, or shows them: `e2e:install`, `test:report`. */
const NO_TEST_SCRIPT = /(?:^|[:._-])(?:install|setup|clean|report|list|build|serve|server|codegen|open|init|lint|types|typecheck|format|update-deps)(?:$|[:._-])/;
/** `make check`, `gradle check`: their word for the tests. */
const CHECKS_ARE_TESTS = new Set(['make', 'gmake', 'gradle', 'gradlew']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'composer']);
/** What only lists the tests, or gets their runner ready. */
const LISTS = /^(?:--version|--help|-h|-V|--list|--list-tests|--listTests|--collect-only|--co|--no-run|--showConfig|--init)$/;
const LIST_WORD = /^(?:list|install|install-deps|init|show-report|merge-reports|codegen|open|bench)$/;
/** A script's file that says it runs them: `scripts/test.sh`, `./run_tests.sh`. */
const TEST_FILE = /^(?:run[-_])?(?:all[-_]|unit[-_]|integration[-_])?(?:tests?|e2e|specs?)(?:[-_](?:all|unit|integration|e2e))?(?:\.(?:sh|bash|zsh))?$/;
const SHELLS = new Set(['sh', 'bash', 'zsh']);
/** Docker's options with a value after them. */
const DOCKER_VALUE = /^(?:-[euwvpf]|--(?:env|user|workdir|volume|publish|name|network|entrypoint|env-file|platform|mount|file|project-name|profile))$/;

/** What `docker compose exec app …`, `docker run image …` run inside. */
function inContainer(args: readonly string[]): string[] {
  let i = args.findIndex((a) => a === 'exec' || a === 'run') + 1;
  if (i === 0) return [];
  while (i < args.length && args[i]!.startsWith('-')) i += DOCKER_VALUE.test(args[i]!) ? 2 : 1;
  return args.slice(i + 1);
}

/** The tasks turbo and nx are told to run: `turbo run test lint`, `nx test app`, `nx run app:test`, `nx run-many -t test`. */
function tasksOf(args: readonly string[]): string[] {
  const given = operands([...args]);
  const told = args.flatMap((a, i) => { const m = /^(?:-t|--targets?)(?:=(.+))?$/.exec(a); return m ? (m[1] ?? args[i + 1] ?? '').split(',') : []; });
  if (told.length > 0) return told;
  return given[0] === 'run' ? given.slice(1).map((t) => t.split(':')[1] ?? t) : given.slice(0, 1);
}

const isTestScript = (name: string) => TEST_SCRIPT.test(name) && !NO_TEST_SCRIPT.test(name);

/** Whether these words run a test suite. */
export function runsTests(words: readonly string[]): boolean {
  const [first, ...args] = bare([...words]);
  if (first === undefined) return false;
  const name = program(first);
  if (name === 'docker' || name === 'podman' || name === 'docker-compose') { const inside = inContainer(args); return inside.length > 0 && runsTests(inside); }
  // `-v` is a runner's version, or pytest's and go's way to say more.
  if (args.some((a) => LISTS.test(a)) || (args[0] === '-v' && args.length === 1 && (name === 'vitest' || name === 'jest'))) return false;
  const given = operands(args).filter((a) => !a.startsWith('+'));
  if (name === 'php') return program(given[0] ?? '') === 'artisan' && given[1] === 'test';
  if (PACKAGE_MANAGERS.has(name)) {
    const run = args.findIndex((a) => a === 'run' || a === 'run-script');
    if (run >= 0) return isTestScript(args[run + 1] ?? '');
    return args.some((a) => a === 'test' || (a === 't' && name === 'npm')) || (name !== 'npm' && isTestScript(given[0] ?? ''));
  }
  if (name === 'node') return args.includes('--test');
  if (SHELLS.has(name)) return TEST_FILE.test(program(given[0] ?? ''));
  if (TOOLCHAINS.has(name)) return (TEST_WORD.test(given[0] ?? '') || (name === 'cargo' && given[0] === 't')) && !LIST_WORD.test(given[1] ?? '');
  if (name === 'turbo' || name === 'nx') return tasksOf(args).some(isTestScript);
  if (BUILDERS.has(name)) return args.some((a) => isTestScript(a) || (a === 'check' && CHECKS_ARE_TESTS.has(name)));
  if (TEST_RUNNERS.has(name)) return !LIST_WORD.test(given[0] ?? '');
  return first.includes('/') && TEST_FILE.test(name);
}

/** Commands before the tests that fail only when nothing would have run anyway. */
const SETUP = new Set(['cd', 'pushd', 'export', 'set', 'source', '.', 'unset']);

/** Whether the command's exit code is the tests' own: `at` runs them, `failed` is how it ended. */
function exitTells(parts: readonly CommandPart[], then: readonly string[], at: number, failed: boolean): boolean {
  const last = at === parts.length - 1;
  if (failed) return last && (at === 0 || then[at - 1] === ';' || then[at - 1] === '\n' || then[at - 1] === '|' || parts.slice(0, at).every((p) => SETUP.has(p.words[0] ?? '')));
  // It went well to its end, and the tests were in the way: nothing that skips them, nothing that hides how they went.
  return then.slice(at, -1).every((op) => op === '&&') && !then.slice(0, at).some((op) => op === '||' || op === '(' || op === '&');
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
/** A runner's own summary starts with its label or with the count. */
const SUMMARY = /^[\s=✔✓✘✗×•·|:-]*(?:Tests?:?\s|Test Files\s|Test Suites:|Executed\s|Summary \[|\d)/;
/** One that says it all in its line; the others give the passed and the failed a line each. */
const WHOLE = /^[\s=]*(?:Tests?:?\s|Test Files\s|Test Suites:|Executed\s|Summary \[)|\bexamples?, |=\s*$|\d+ \w+(?:,| \|) *\d+ /;
const TALLY = /(\d+)\s+(?:tests?\s+)?(passed|passing|failed|failing|failures?|errors?)\b/g;
/** How far from its end an output's summary is looked for; one with its label, further: other commands may have printed after. */
const SUMMARY_LINES = 40;
const LABELLED = /^[\s=]*(?:Tests:?\s+\d|Test Files\s+\d|Test Suites:\s+\d)/;
/** Playwright: where a run starts, and what stands between its failed and its passed ones. */
const RUN_STARTS = /^\s*Running \d+ tests? using/;
const BESIDE_FAILED = /^\s{4,}\S.*›|^\s+\d+ (?:flaky|skipped|did not run|interrupted)\b|^\s*$/;
/** Failures told with no count: cargo's and go's. */
const BROKE = /^error: (?:test failed|\d+ targets? failed)|^FAIL(?:\t|$)|^\s*--- FAIL: /;

export interface TestCounts { passed?: number; failed?: number }

function tally(line: string): TestCounts {
  const tap = /^(?:#|ℹ) (pass|fail) (\d+)\s*$/.exec(line);
  if (tap) return { [tap[1] === 'pass' ? 'passed' : 'failed']: Number(tap[2]) };
  if (!SUMMARY.test(line)) return {};
  const examples = /(\d+) (?:examples?|tests?), (?:with )?(\d+) failures?/.exec(line);
  if (examples) return { passed: Number(examples[1]) - Number(examples[2]), failed: Number(examples[2]) };
  const out: TestCounts = {};
  for (const m of line.matchAll(TALLY)) out[m[2]!.startsWith('pass') ? 'passed' : 'failed'] ??= Number(m[1]);
  return out;
}

/**
 * The counts of the last run an output shows: vitest, jest, pytest, playwright, mocha, cargo, TAP, rspec, XCTest.
 * `whole`: they stand in one line, or a line each that can't be there without the other. `broke`: it says tests failed,
 * whatever it counts.
 */
function readCounts(output: string): TestCounts & { whole: 'yes' | 'unfiltered' | 'no'; broke: boolean } {
  const lines = output.slice(-16_384).replace(ANSI, '').split('\n').map((l) => l.slice(0, 300));
  const broke = lines.some((l) => BROKE.test(l));
  // Cargo says how each of its programs went, one after the other.
  const cargo = lines.flatMap((l) => { const m = /^test result: \w+\. (\d+) passed; (\d+) failed/.exec(l); return m ? [[Number(m[1]), Number(m[2])] as const] : []; });
  if (cargo.length > 0) return { passed: cargo.reduce((n, c) => n + c[0], 0), failed: cargo.reduce((n, c) => n + c[1], 0), whole: 'yes', broke };
  const out: TestCounts = {};
  let whole: 'yes' | 'unfiltered' | 'no' = 'unfiltered';
  const near = lines.length - SUMMARY_LINES;
  for (let i = lines.length - 1; i >= 0 && !RUN_STARTS.test(lines[i]!); i--) {
    const line = lines[i]!;
    if (i < near && !LABELLED.test(line)) continue;
    const said = tally(line);
    if (said.passed === undefined && said.failed === undefined) continue;
    // A count it gave already: another run's.
    if ((said.passed !== undefined && out.passed !== undefined) || (said.failed !== undefined && out.failed !== undefined)) break;
    Object.assign(out, said);
    if (WHOLE.test(line) || (out.passed !== undefined && out.failed !== undefined)) { whole = 'yes'; break; }
    if (line.includes('passing')) break;
    if (/\d+ passed \(/.test(line)) {
      // Playwright says them before: nothing above tells that they are there.
      let up = i - 1;
      while (up >= 0 && BESIDE_FAILED.test(lines[up]!)) up--;
      if (up < 0) whole = 'no';
    }
  }
  return { ...out, whole, broke };
}

/** The counts of the last run an output shows. */
export function testCounts(output: string): TestCounts {
  const { passed, failed } = readCounts(output);
  return { ...(passed !== undefined ? { passed } : {}), ...(failed !== undefined ? { failed } : {}) };
}

const FILTERS = new Set(['grep', 'egrep', 'rg', 'ag', 'awk', 'sed']);
/** Whether what the tests print goes through a filter that would drop the count of those that failed. */
function dropsFailures(parts: readonly CommandPart[], then: readonly string[], at: number): boolean {
  for (let i = at; then[i] === '|' && i + 1 < parts.length; i++) {
    const words = parts[i + 1]!.words;
    if (FILTERS.has(program(words[0] ?? '')) && !/fail|✘|×/i.test(words.slice(1).join(' '))) return true;
  }
  return false;
}

/**
 * The last tests a command ran, or null when it runs none. `failed`: it ended with an error; null: how it ended isn't
 * known. `hidden`: Claude Code saw tests fail behind an exit code that says nothing.
 */
export function testRun(command: string, failed: boolean | null, output: string, hidden = false): TestRun | null {
  const runs = commandSteps(command).flatMap((s) => (s.kind === 'run' ? [s] : []));
  const parts = runs.map((r) => r.part);
  // Whatever closes the command ends its last part.
  const then = runs.map((r, i) => (i === runs.length - 1 ? '' : r.then));
  const tests = parts.flatMap((p, i) => (runsTests(p.words) ? [i] : []));
  const at = tests.at(-1);
  if (at === undefined) return null;
  const { whole, broke, ...counts } = readCounts(output);
  const told = failed !== null && exitTells(parts, then, at, failed) ? !failed : null;
  // Mocha tells its failures after the passed, Playwright before: what cut or filtered the output may have left them out.
  const all = whole === 'yes' || (whole === 'unfiltered' && !dropsFailures(parts, then, at));
  const counted = counts.failed || broke ? false : counts.passed && all ? true : null;
  // A runner that counts failures and exits well is told to go on: they failed all the same.
  const ok = told === null || counted === false ? counted ?? (hidden ? false : null) : told;
  // `a && b` that failed: either may be the one.
  const which = failed && told === null ? tests : [at];
  return { command: which.map((i) => parts[i]!.words.join(' ')).join(' && '), ok, ...counts };
}
