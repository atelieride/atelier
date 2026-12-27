import { describe, expect, test } from 'vitest';
import { weigh } from './change-evidence';
import type { ToolCallWindow } from './tool-calls';

const S = 1000;
let n = 0;
/** A call of a session's that ran `seconds` from `start` (in seconds); null: still running. */
const call = (terminalId: string, command: string | undefined, start: number, seconds: number | null, over: Partial<ToolCallWindow> = {}): ToolCallWindow =>
  ({ id: `c${++n}`, terminalId, sessionId: `s-${terminalId}`, agent: 'main', tool: 'Bash', ...(command === undefined ? {} : { command }), cwd: '/p/app', start: start * S, end: seconds === null ? null : (start + seconds) * S, ...over });
/** The repositories known: this one, one beside it and one inside it. */
const repoOf = (dir: string) => ['/p/app/vendor/lib', '/p/app', '/p/site'].find((r) => `${dir}/`.startsWith(`${r}/`)) ?? null;
const at = (calls: ToolCallWindow[], o: Partial<Parameters<typeof weigh>[2]> = {}) =>
  weigh('/p/app/src/main/index.ts', calls, { root: '/p/app', now: 100 * S, own: () => 0, repoOf, real: (d) => d, ...o });
const who = (r: ReturnType<typeof weigh>) => (r.one ? `${r.one.terminalId} (${r.by})` : r.calls.map((c) => c.terminalId).join(' or '));

describe('weigh', () => {
  test('the command that names the file, whatever else runs', () => {
    expect(who(at([call('a', 'sed -i "" s/x/y/ src/main/index.ts', 10, 0.1), call('b', 'npm test', 0, 60), call('c', 'node gen.mjs', 9, 3)]))).toBe('a (named)');
    // Written first, then its own tests for half a minute: the usual shape.
    expect(who(at([call('a', "python3 - <<'E'\nopen('src/main/index.ts','w')\nE\nnpx vitest run src/main", 0, 30), call('b', 'node x.mjs', 0, 1)]))).toBe('a (named)');
  });
  test('how long each one ran is not enough by itself', () => {
    expect(who(at([call('a', 'npm run generate', 0, 60), call('b', 'node scripts/report.mjs', 30, 2)]))).toBe('a or b');
  });
  test('a file of the same name written in a folder nobody knows, or a new one, against the command that writes this one', () => {
    for (const c of ['cat > "$T/package.json"', 'T=$(mktemp -d); echo "{}" > $T/package.json', 'cd "$(mktemp -d)" && npm init -y > package.json']) {
      const r = weigh('/p/app/package.json', [call('a', 'npm install left-pad', 10, 4), call('b', c, 11, 0.3)], { root: '/p/app', now: 100 * S, own: () => 0, repoOf, real: (d) => d });
      expect(who(r), c).toBe('a (named)');
    }
  });
  test('the whole tree put back, or formatted, against one that may write anything', () => {
    expect(who(at([call('a', 'git checkout .', 10, 1), call('b', 'node x.mjs', 10, 1)]))).toBe('a or b');
    expect(who(at([call('a', 'git checkout .', 10, 1), call('b', 'npm test', 10, 1)]))).toBe('a (git)');
    expect(who(at([call('a', 'npx prettier --write .', 10, 1), call('b', 'node x.mjs', 10, 1)]))).toBe('a or b');
  });
  /** One session's command against another's that says nothing of what it writes, both two seconds long. */
  const against = (command: string, path: string, other = 'python3 tools/gen.py') => who(weigh(path, [call('a', command, 10, 2), call('b', other, 10, 2)], { root: '/p/app', now: 100 * S, own: () => 0, repoOf, real: (d) => d }));
  test('a fixer whose words are not all files may have written any file', () => {
    for (const c of ['pnpm lint --fix', 'yarn lint --fix', 'pnpm run lint --fix', 'bun lint --fix', 'pnpm --filter web lint --fix', 'npx nx lint --fix', 'turbo lint --fix', 'ruff check --fix', 'uv run ruff check --fix', 'npx biome check --write',
      'cargo clippy --fix --allow-dirty', 'golangci-lint run --fix', 'swiftlint lint --fix', 'dart fix --apply', 'npm run lint -- --fix', 'npx eslint --fix', 'npx prettier --write src', 'black src']) expect(against(c, '/p/app/src/a.ts'), c).toBe('a or b');
    // A script told to write, and what an option takes.
    for (const c of ['npx tsx scripts/sync-i18n.ts --write', 'node scripts/codemod.mjs --fix', 'python3 scripts/migrate.py --apply', 'bash scripts/format.sh --fix', 'python3 tools/bump.py --in-place', 'node ./node_modules/.bin/eslint --fix',
      'npx eslint --fix --cache-location .cache/eslint', 'npx eslint --fix --output-file /tmp/r.json', 'npx oxlint --fix --tsconfig ./tsconfig.json', 'isort --settings-path ./pyproject.toml', 'npx jscodeshift -t ./codemod.ts --write']) expect(against(c, '/p/app/src/a.ts'), c).toBe('a or b');
    expect(against('npx oxlint --fix --tsconfig ./tsconfig.json', '/p/app/tsconfig.json')).toBe('a or b');
    expect(against('npx prettier --write src/a.ts', '/p/app/src/b.ts')).toBe('b (likely)');
    expect(against('npx prettier --write src/a.ts', '/p/app/src/a.ts')).toBe('a (named)');
  });
  test('a package manager may write more than its lists, and not always the one beside it', () => {
    const list = '/p/app/package.json';
    for (const c of ['npm install -g vercel', 'npm i -g x', 'npm install --no-save left-pad', 'pnpm --filter web add zod', 'yarn workspace web add zod', 'npm run update stats', 'npm run add user', 'pnpm update', 'npm pkg get version']) expect(against(c, list), c).toBe('a or b');
    for (const c of ['pnpm --filter web add zod', 'npm install -w packages/web zod', 'yarn workspace web add zod']) expect(against(c, '/p/app/packages/web/package.json'), c).toBe('a or b');
    for (const c of ['npm run update', 'bun run update', 'yarn run up', 'pnpm run version', 'npm run add user', 'npm install', 'npm version patch', 'go mod vendor']) expect(against(c, '/p/app/src/a.ts'), c).toBe('a or b');
    expect(against('go mod download', '/p/app/go.mod')).toBe('a or b');
    expect(against('bundle update rails', '/p/app/Gemfile')).toBe('a or b');
    for (const [c, file] of [['go mod tidy', 'go.mod'], ['go get x', 'go.sum'], ['bundle update rails', 'Gemfile.lock'], ['cargo add serde', 'Cargo.toml'], ['npm install zod', 'package.json'], ['pnpm update', 'pnpm-lock.yaml'], ['npm audit fix', 'package-lock.json']] as const) expect(against(c, `/p/app/${file}`), c).toBe('a (named)');
  });
  test('a git command that may have changed nothing', () => {
    for (const c of ['git pull', 'git pull --ff-only', 'git fetch && git merge origin/main', 'git checkout -b feat/y origin/main', 'git stash', 'git checkout feature/auth.v2', 'git checkout fix/node.js', 'git checkout docs/api.v2', 'git checkout mario/node.js', 'git clean -fd -e .env', 'git clean -fdx -e node_modules', 'git clean -fd src', 'git checkout -- src', 'git merge --squash -- feature/x', 'rsync -a assets/gen/ src/gen/ && npm test']) {
      expect(against(c, '/p/app/src/gen/api.ts', 'npm run generate'), c).toBe('a or b');
    }
    expect(against('git checkout -- src/a.ts', '/p/app/src/gen/api.ts')).toBe('b (likely)');
    expect(against('git checkout -- Makefile', '/p/app/Makefile')).toBe('a (named)');
    expect(against('git worktree add ../wt', '/p/app/src/a.ts')).toBe('b (likely)');
  });
  test('code read only in part may write anything', () => {
    for (const c of [`node -e "const fs=require('fs'); for (const n of ['a']) fs.writeFileSync('src/gen/' + n + '.ts', '')"`, `python3 -c "for n in ['a']: df.to_csv('src/gen/' + n)"`, `node -e "sharp('a.png').toFile('src/gen/' + w)"`]) expect(against(c, '/p/app/src/gen/a.ts'), c).toBe('a (named)');
    for (const c of [`python3 -c "import build_tools; build_tools.generate(); open('/tmp/log','w').write('done')"`, `python3 -c "f = open(os.path.join('src','b.ts'), mode); open('/tmp/log','w').write('done')"`]) expect(against(c, '/p/app/src/a.ts'), c).toBe('a or b');
    for (const c of [`python3 -c "import json, os; open('/tmp/log','w').write(json.dumps(1))"`, `node -e "const fs=require('fs'); fs.writeFileSync('/tmp/log', JSON.stringify(1))"`]) expect(against(c, '/p/app/src/a.ts'), c).toBe('b (likely)');
  });
  test('what a script is given is not what it writes for sure', () => {
    expect(against("python3 - package.json /tmp/v.json <<'E'\nimport json, sys\njson.dump(json.load(open(sys.argv[1])), open(sys.argv[2],'w'))\nE", '/p/app/package.json')).toBe('a or b');
  });
  test('a folder the output goes to may have what is in it', () => {
    for (const c of ['npx openapi-generator-cli generate -i api.yml -g ts -o src/gen', 'npx openapi-typescript-codegen --output src/gen', 'node scripts/gen.mjs --out src && npm test']) expect(against(c, '/p/app/src/gen/a.ts', 'git pull'), c).toBe('a or b');
    for (const c of ['npx esbuild src/m.ts --bundle --outdir=public', 'npx tsc --outDir public']) {
      expect(against(c, '/p/app/public/m.js'), c).toBe('a or b');
      expect(against(c, '/p/app/public/m.js', 'npm test'), c).toBe('a (likely)');
    }
  });
  test('code that opens its files in ways hard to read writes them all the same', () => {
    for (const c of ["with open(os.path.join(os.getcwd(), 'src/a.ts'), 'w') as f: f.write('x')", "with open(os.path.join('src', os.path.basename(f)), 'w') as o: o.write(s)", "open('/tmp/log','w').write('done'); open(str(Path('src').joinpath('a.ts')), 'w').write('x')", "cv2.imwrite('docs/a.png', i)", "Path(p).touch()"]) {
      expect(against(`python3 -c "${c}"`, '/p/app/src/a.ts'), c).not.toMatch(/^b /);
    }
    expect(against(`python3 -c "Path('src/__init__.py').touch()"`, '/p/app/src/__init__.py')).toBe('a (named)');
  });
  test('a script in a file is no check for its name alone', () => {
    for (const c of ['npx tsx scripts/types.ts', 'node scripts/build.mjs', 'python3 scripts/start_migration.py', 'node scripts/preview-render.mjs', 'bash scripts/dev-setup.sh', 'node scripts/test-data.mjs', 'bash scripts/coverage-badge.sh']) expect(against(c, '/p/app/src/a.ts'), c).toBe('a or b');
    for (const c of ['npx tsx scripts/typecheck.ts', 'bash scripts/test.sh', 'node scripts/check-links.mjs', 'python3 tests/test_api.py']) expect(against(c, '/p/app/src/a.ts'), c).toBe('b (likely)');
  });
  test('something put in a folder is not all the folder has', () => {
    for (const c of ['mv src/util.ts src/lib/ && npx tsc --noEmit', 'git mv src/util.ts src/lib/ && npm test', 'mv src/util.ts src/lib && npm test', 'cp -r assets/icons src/ && npm test']) expect(against(c, '/p/app/src/lib/x.ts'), c).toBe('b (likely)');
    // All of a folder's own files, or those of a pattern: which ones it doesn't say.
    for (const c of ['cp -R /tmp/new/ src', 'cp /tmp/gen/*.ts src/ && npm test', 'mv /tmp/new/* src/', 'cp -r /tmp/new/. src/', 'ditto /tmp/new src', 'cp -R ../tpl/ .']) expect(against(c, '/p/app/src/a.ts'), c).toBe('a or b');
    expect(against('mv src/util.ts src/lib/', '/p/app/src/lib/util.ts')).toBe('a (named)');
    expect(against('cp -r assets/icons src/', '/p/app/src/icons/a.svg')).toBe('a (named)');
    // Either a new name for the folder, or a folder it goes into.
    expect(against('mv src/old src/new', '/p/app/src/new/a.ts')).toBe('a or b');
    expect(against('mv src/old src/new', '/p/app/src/old/a.ts')).toBe('a (named)');
  });
  test('a search with conditions finds some of the files', () => {
    for (const c of ['find src -type d -empty -delete', 'find src -type f -size +1M -delete', "find src -type f -not -name '*.ts' -delete", "find src -path '*/__snapshots__/*' -delete", 'find src -maxdepth 1 -type f -delete', "fd '\\.snap$' src -x rm", 'git ls-files -o src | xargs rm']) expect(against(c, '/p/app/src/a.ts'), c).toBe('a or b');
    for (const c of ['find src -type f -delete', "find src -name '*.ts' -exec sed -i s/a/b/ {} +", 'git ls-files src | xargs sed -i s/a/b/']) expect(against(c, '/p/app/src/a.ts'), c).toBe('a (named)');
  });
  test('a change of permissions is not one of content; a download, or an archive opened, is', () => {
    expect(against('chmod +x scripts/x.sh && npm test', '/p/app/scripts/x.sh')).toBe('a or b');
    for (const c of ['npm audit fix', `python3 -c "import urllib.request; urllib.request.urlretrieve(url, 'assets/a.png')"`, `python3 -c "from zipfile import ZipFile; ZipFile('a.zip').extractall('src')"`, 'npx astro sync']) expect(against(c, '/p/app/src/a.ts'), c).toBe('a or b');
  });
  test('two that name it stay unsure', () => {
    expect(who(at([call('a', 'sed -i "" s/x/y/ src/main/index.ts', 10, 1), call('b', 'cp /tmp/i src/main/index.ts', 10, 1)]))).toBe('a or b');
  });
  test('a test that names it only reads it', () => {
    expect(who(at([call('a', 'npx eslint src/main/index.ts', 10, 1), call('b', 'node fix.mjs', 10, 1)]))).toBe('b (likely)');
  });
  test('a short command against tests, checks and builds running for minutes', () => {
    expect(who(at([call('a', 'node fix.mjs', 50, 2), call('b', 'npm test', 0, null), call('c', 'npm run build', 40, 40), call('d', 'npx tsc --noEmit', 49, 10)]))).toBe('a (likely)');
  });
  test('a call just started says nothing by being short', () => {
    expect(who(at([call('a', 'node x.mjs', 60, null), call('b', 'node y.mjs', 99, null)]))).toBe('a or b');
    expect(who(at([call('a', 'node x.mjs', 95, null), call('b', 'node y.mjs', 98, 1)]))).toBe('a or b');
  });
  test('two commands alike stay unsure, and those that count for nothing are left out', () => {
    expect(who(at([call('a', 'node fix.mjs', 10, 2), call('b', 'python3 y.py', 10, 3), call('c', 'npm test', 0, 60)]))).toBe('a or b');
  });
  test('nobody is sure among commands that only read or check: the shortest is no culprit', () => {
    expect(who(at([call('a', 'cat $F | head', 10, 0.1), call('b', 'npm test', 0, 60)]))).toBe('a or b');
  });
  test('a command that already wrote files nobody else could have goes on writing them', () => {
    const shots = call('b', 'npx playwright test shots.ts', 0, 60);
    expect(who(at([call('a', 'node x.mjs', 10, 1), shots]))).toBe('a (likely)');
    expect(who(at([call('a', 'node x.mjs', 10, 1), shots], { own: (c) => (c === shots ? 3 : 0) }))).toBe('a or b');
    expect(who(at([call('a', 'cat $F', 10, 1), shots], { own: (c) => (c === shots ? 3 : 0) }))).toBe('b (wrote)');
  });
  test('…but hundreds of files prove no more than a few: a command that names this one is still the one', () => {
    const gen = call('b', 'node gen.mjs', 0, 5);
    expect(who(at([call('a', 'sed -i "" s/x/y/ src/main/index.ts', 1, 1), gen], { own: (c) => (c === gen ? 5000 : 0) }))).toBe('a (named)');
  });
  test('git moving the working tree changes files it does not name', () => {
    expect(who(at([call('a', 'git merge --ff-only work', 10, 1), call('b', 'npx vitest run', 0, 60)]))).toBe('a (git)');
    expect(who(at([call('a', 'git pull', 10, 1), call('b', 'node x.mjs', 10, 20)]))).toBe('a or b');
    expect(who(at([call('a', 'git stash pop', 10, 1), call('b', 'sed -i "" s/x/y/ src/main/index.ts', 10, 30)]))).toBe('a or b');
  });
  test('a command run in another repository, unless it names this one', () => {
    const against = (command: string, cwd: string, o: Parameters<typeof at>[1] = {}) => who(at([call('a', 'node x.mjs', 10, 5), call('b', command, 10, 5, { cwd })], o));
    expect(against('node y.mjs', '/p/site')).toBe('a (likely)');
    expect(against('node y.mjs --in ../app', '/p/site')).toBe('a or b');
    // Its name inside another word is not its name.
    expect(against('node apply.mjs', '/p/site')).toBe('a (likely)');
    expect(against('node y.mjs', '/p/app/vendor/lib/src')).toBe('a (likely)');
    // A folder no repository is known for says nothing; nor does the repository this one is inside of.
    expect(against('node y.mjs', '/p')).toBe('a or b');
    expect(against('node y.mjs', '/p', { repoOf: (d) => (d === '/p' ? '/p' : '/p/app') })).toBe('a or b');
  });
  test('…or that went there before it ran', () => {
    const against = (command: string) => who(at([call('a', 'node x.mjs', 10, 5), call('b', command, 10, 5)]));
    expect(against('cd /tmp/r && node y.mjs')).toBe('a (likely)');
    expect(against('cd ../site && node y.mjs')).toBe('a (likely)');
    expect(against('(cd ../site && node y.mjs); node z.mjs')).toBe('a or b');
    expect(against('cd "$X" && node y.mjs')).toBe('a or b');
  });
  test('two worktrees: the same path in each is not the same file', () => {
    const mine = call('a', 'sed -i "" s/x/y/ src/main/index.ts', 10, 1);
    const theirs = call('b', 'sed -i "" s/x/y/ src/main/index.ts', 10, 1, { cwd: '/p/app-wt' });
    expect(who(at([mine, theirs]))).toBe('a (named)');
    expect(who(at([call('a', 'node x.mjs', 10, 1), theirs]))).toBe('a (likely)');
    expect(who(at([call('a', 'node x.mjs', 10, 1), call('b', 'cd /tmp/r && cat > src/main/index.ts', 10, 1)]))).toBe('a (likely)');
  });
  test('a folder nobody knows: the end of the path says something, not enough against another that writes', () => {
    const unknown = () => call('a', 'cat > "$T/src/main/index.ts"', 10, 1);
    expect(who(at([unknown(), call('b', 'npm test', 0, 60)]))).toBe('a (likely)');
    expect(who(at([unknown(), call('b', 'node x.mjs', 10, 1)]))).toBe('a or b');
    expect(who(at([unknown(), call('b', 'sed -i "" s/x/y/ src/main/index.ts', 10, 1)]))).toBe('b (named)');
  });
  test('a command that says all it writes, this file left out, did not write it', () => {
    expect(who(at([call('a', 'node x.mjs', 0, 5), call('b', 'sed -i "" s/x/y/ src/other.ts', 2, 0.1)]))).toBe('a or b');
    expect(who(at([call('a', 'node x.mjs', 0, 1), call('b', 'sed -i "" s/x/y/ src/other.ts', 0, 1)]))).toBe('a (likely)');
  });
  test('a command too long to be kept may name it: sure against tests, not against another', () => {
    expect(who(at([call('a', undefined, 10, 1), call('b', 'npm test', 0, 60)]))).toBe('a (likely)');
    expect(who(at([call('a', undefined, 10, 1), call('b', 'node x.mjs', 10, 1)]))).toBe('a or b');
  });
  test('another tool may write anything', () => {
    expect(who(at([call('a', undefined, 10, 1, { tool: 'mcp__fs__write' }), call('b', 'node x.mjs', 10, 1)]))).toBe('a or b');
  });
  test('of a session\'s own calls the likeliest speaks for it, the latest among equals', () => {
    const named = call('a', 'sed -i "" s/x/y/ src/main/index.ts', 10, 1);
    expect(at([named, call('a', 'npm test', 10.5, 30), call('b', 'npm test', 0, 60)]).one).toBe(named);
    const late = call('a', 'node b.mjs', 11, 1);
    expect(at([call('a', 'node a.mjs', 10, 1), late, call('b', 'node c.mjs', 10, 1)]).calls[0]).toBe(late);
  });
  test('one candidate alone is that one, with nothing to say about how', () => {
    const only = call('a', 'npm test', 0, 60);
    expect(at([only])).toEqual({ one: only, calls: [only] });
    // Unless it is no check: then it surely writes files, more of them maybe.
    const fix = call('a', 'node fix.mjs', 0, 1);
    expect(at([fix])).toEqual({ one: fix, calls: [fix], writes: true });
    expect(at([fix, call('b', 'npm test', 0, 60)]).writes).toBeUndefined();
  });
});
