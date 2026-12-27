import { expect, test } from 'vitest';
import { runsTests, testCounts, testRun } from './test-run';

const words = (c: string) => c.split(' ');

test('the commands that run tests', () => {
  for (const c of [
    'npm test', 'npm t', 'npm run test:unit -- auth', 'npm --prefix site run e2e', 'pnpm test', 'yarn test', 'yarn unit-tests', 'bun test', 'npx vitest run src/a.test.ts', 'npx --yes jest',
    './node_modules/.bin/vitest', 'pnpm exec playwright test', 'npx playwright test x.spec.ts', 'node --test', 'pytest -q', 'python3 -m pytest', 'uv run pytest', 'go test ./...', 'cargo test',
    'cargo nextest run', 'dotnet test', './gradlew test', 'mvn -q test', 'swift test', 'bundle exec rspec', 'make test', 'make check', 'xcodebuild test -scheme App', 'deno test',
    'pytest -v', 'go test -v ./...', 'cargo +nightly test', 'mvn clean test', './gradlew :app:testDebugUnitTest', './gradlew check', 'python manage.py test', 'php artisan test', 'composer test', 'npx turbo run test',
    'npx nx test app', 'npx nx run app:test', 'npx nx run-many --target=test', 'docker compose exec app pytest', 'docker compose exec -T -e CI=1 app npm test', 'docker run --rm -v .:/app node npm test', 'bash scripts/test.sh',
    './run_tests.sh', './scripts/test', 'bazel test //...', 'npx ng test', 'npx react-scripts test', 'npx c8 vitest run', 'gotestsum ./...', 'xcrun swift test'
  ]) expect(runsTests(words(c)), c).toBe(true);
  for (const c of ['npm run build', 'npm ci', 'npm run typecheck', 'npx tsc --noEmit', 'npx vitest --version', 'playwright install', 'go build', 'cat test.ts', 'git commit -m test', 'node test.js', 'ls test', 'cargo build',
    'cargo check', 'deno check main.ts', 'cargo run --bin test', 'cargo test --no-run', 'cargo nextest list', 'npm run e2e:affected -- --list', 'npm --prefix site run e2e:install', 'npx jest --listTests', 'npm run test:setup',
    'npx vitest -v', 'npx vitest list', 'npx playwright show-report', 'docker compose up app', 'docker build -t test .', 'bash scripts/deploy.sh test', './scripts/make-test-data.sh', 'composer install', 'nx build test-app'])
    expect(runsTests(words(c)), c).toBe(false);
});

test('how they went, by the exit code where the command lets it through', () => {
  const ok = (c: string, failed: boolean | null, out = '') => testRun(c, failed, out)?.ok;
  expect(testRun('cd site && npm test -- auth', false, '')).toEqual({ command: 'npm test -- auth', ok: true });
  expect(ok('npm test', true)).toBe(false);
  expect(ok('cd site && npm test', true)).toBe(false);
  expect(ok('npx tsc --noEmit; npm test', true)).toBe(false);
  expect(ok('npm test && git add -A && git commit -qm x', false)).toBe(true);
  // Hidden behind a pipe, a list, an "or"; or something else may have failed: it doesn't say.
  for (const [c, failed] of [['npm test | tail -5', false], ['npm test; echo done', false], ['npm test || true', false], ['npx tsc && npm test', true], ['npm test && npm run build', true], ['npm run lint || npm test', false], ['npm test', null]] as const)
    expect(ok(c, failed), c).toBeNull();
  expect(testRun('npm run build', false, '3 passed')).toBeNull();
});

test('…and by the counts its runner prints otherwise', () => {
  expect(testRun('npm test 2>&1 | tail -4', false, ' Test Files  1 failed | 6 passed (7)\n      Tests  2 failed | 125 passed (127)\n   Duration  3s\n')).toEqual({ command: 'npm test', ok: false, passed: 125, failed: 2 });
  expect(testRun('npx vitest run | grep Tests', false, '      Tests  131 passed (131)')).toEqual({ command: 'npx vitest run', ok: true, passed: 131 });
  expect(testRun('npx vitest run', true, '\x1b[31m      Tests  1 failed\x1b[39m | 3 passed (4)')).toMatchObject({ ok: false, passed: 3, failed: 1 });
  // Broken on purpose and put right in one command: the last run is the one.
  expect(testRun('npx vitest run | grep Tests; git checkout a.ts; npx vitest run | grep Tests', false, '      Tests  1 failed | 9 passed (10)\n      Tests  10 passed (10)')).toEqual({ command: 'npx vitest run', ok: true, passed: 10 });
  // Behind a pipe, Claude Code's own word that tests failed counts where the output tells nothing.
  expect(testRun('npm test | tail -1', false, 'Duration 3s', true)).toMatchObject({ ok: false });
  expect(testRun('npx vitest run | tail -4', false, '      Tests  10 passed (10)', true)).toMatchObject({ ok: true });
  // Failures its exit code was told to ignore.
  expect(testRun('npm test', false, 'Tests:       1 failed, 3 passed, 4 total')).toMatchObject({ ok: false });
});

test('an output cut before its failures says nothing of how they went', () => {
  const ok = (c: string, out: string) => testRun(c, false, out)!.ok;
  const titles = '    [chromium] › a.spec.ts:3:1 › opens\n    [chromium] › b.spec.ts:9:1 › closes\n  12 passed (31.0s)\n';
  expect(ok('npx playwright test 2>&1 | tail -3', titles)).toBeNull();
  expect(ok('npx playwright test 2>&1 | tail -1', '  12 passed (31.0s)\n')).toBeNull();
  expect(ok('npx playwright test 2>&1 | tail -4', `  2 failed\n${titles}`)).toBe(false);
  expect(ok('npx playwright test 2>&1 | tail -9', `  ✓  12 a.spec.ts:3:1 › opens (1.2s)\n\n  1 skipped\n  12 passed (31.0s)\n`)).toBe(true);
  expect(ok('npx playwright test | grep passed', 'x\n  12 passed (31.0s)')).toBeNull();
  expect(ok('npx playwright test | grep -E "passed|failed"', 'x\n  12 passed (31.0s)')).toBe(true);
  expect(ok('npx mocha | grep passing', '  14 passing (20ms)')).toBeNull();
  expect(ok('npx mocha | tail -3', '\n  14 passing (20ms)\n')).toBe(true);
  expect(ok('npx vitest run | grep passed', '      Tests  10 passed (10)')).toBe(true);
});

test('cargo\'s programs count together', () => {
  const unit = 'test result: FAILED. 54 passed; 3 failed; 0 ignored; finished in 0.10s\n';
  const docs = 'test result: ok. 2 passed; 0 failed; 0 ignored; finished in 0.01s\n';
  expect(testRun('cargo test --no-fail-fast 2>&1 | tail -30', false, unit + docs)).toMatchObject({ ok: false, passed: 56, failed: 3 });
  expect(testRun('cargo test', false, 'test result: ok. 57 passed; 0 failed; 0 ignored\n\ntest result: ok. 0 passed; 0 failed; 0 ignored\n')).toMatchObject({ ok: true, passed: 57, failed: 0 });
  // The program that failed is above what is left of the output.
  expect(testRun('cargo test --no-fail-fast 2>&1 | tail -4', false, `${docs}\nerror: 1 target failed:\n    \`--lib\`\n`)).toMatchObject({ ok: false });
});

test('two suites in one command: the one that failed isn\'t known', () => {
  expect(testRun('npm test && npm run e2e', true, '      Tests  1 failed | 9 passed (10)')).toEqual({ command: 'npm test && npm run e2e', ok: false, passed: 9, failed: 1 });
  expect(testRun('npm test && npm run e2e', false, '  7 passed (11.0s)')).toMatchObject({ command: 'npm run e2e', ok: true });
});

test('the counts of each runner', () => {
  expect(testCounts('Test Suites: 1 failed, 2 passed, 3 total\nTests:       1 failed, 20 passed, 21 total\nTime: 2 s')).toEqual({ passed: 20, failed: 1 });
  expect(testCounts('===== 3 failed, 41 passed, 2 warnings in 1.20s =====')).toEqual({ passed: 41, failed: 3 });
  expect(testCounts('  1 failed\n    [chromium] › a.spec.ts:3:1 › opens\n  12 passed (31.0s)\n')).toEqual({ passed: 12, failed: 1 });
  expect(testCounts('  14 passing (20ms)\n  2 failing\n')).toEqual({ passed: 14, failed: 2 });
  expect(testCounts('test result: ok. 12 passed; 0 failed; 0 ignored; finished in 0.01s')).toEqual({ passed: 12, failed: 0 });
  expect(testCounts('# tests 5\n# pass 4\n# fail 1\n')).toEqual({ passed: 4, failed: 1 });
  expect(testCounts('Finished in 0.4 seconds\n12 examples, 1 failure\n')).toEqual({ passed: 11, failed: 1 });
  expect(testCounts('Executed 8 tests, with 0 failures (0 unexpected) in 0.1 seconds')).toEqual({ passed: 8, failed: 0 });
  expect(testCounts('  1 failed\n    a.spec.ts:3:1 › opens\n  12 passed (31.0s)\nRunning 13 tests using 2 workers\n\n  13 passed (30.0s)')).toEqual({ passed: 13 });
  expect(testCounts('     Summary [   0.5s] 10 tests run: 9 passed, 1 failed, 0 skipped')).toEqual({ passed: 9, failed: 1 });
  expect(testCounts(' Test Files  1 failed (1)\n      Tests  no tests')).toEqual({ failed: 1 });
  // Another command printed after them.
  expect(testCounts(`      Tests  4 passed (4)\n${'src/a.ts\n'.repeat(60)}`)).toEqual({ passed: 4 });
  expect(testCounts(`  4 passed\n${'src/a.ts\n'.repeat(60)}`)).toEqual({});
  // Words in passing are no summary.
  expect(testCounts('I saw that 3 failed yesterday\nok, retry 2 passed it')).toEqual({});
});
