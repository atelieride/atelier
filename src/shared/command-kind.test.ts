import { describe, expect, test } from 'vitest';
import { codeWrites } from './command-code';
import { bare, movesTree, quietCommand } from './command-kind';
import { commandParts } from './command-parts';

test('bare: the command itself, out of what only starts it', () => {
  const out = (c: string) => bare(commandParts(c)[0]!.words).join(' ');
  for (const [c, b] of [
    ['npx vitest run', 'vitest run'], ['npx -y -p typescript tsc --noEmit', 'tsc --noEmit'], ['uv run pytest -q', 'pytest -q'], ['uv run --python 3.12 -- pytest', 'pytest'],
    ['poetry run python -m unittest a', 'unittest a'], ['timeout -k 5 300 npx vitest run', 'vitest run'], ['pnpm vitest', 'vitest'], ['pnpm --filter app exec vitest', 'vitest'], ['yarn jest a', 'jest a'],
    ['npm exec -- vitest', 'vitest'], ['bundle exec rspec', 'rspec'], ['coverage run -m pytest', 'pytest'], ['python3 manage.py test', 'manage.py test'], ['cross-env A=1 npm test', 'npm test'],
    ['npm run x', 'npm run x'], ['python3 fix.py', 'python3 fix.py'], ['xargs -0 -I {} sed -i x {}', 'sed -i x {}']
  ] as const) expect(out(c), c).toBe(b);
});

describe('quietCommand', () => {
  const quiet = (c: string) => commandParts(c).every(quietCommand);
  test('tests, checks, builds and servers leave the sources alone', () => {
    for (const c of ['npm test', 'npm run test:unit -- --run', 'pnpm run typecheck', 'yarn build', 'bun run dev', 'npx vitest run src/a.test.ts', 'npx tsc --noEmit -p .',
      'npx playwright test x.spec.ts', 'npx eslint src', './node_modules/.bin/jest', 'pytest -q', 'python3 -m pytest', 'go test ./...', 'cargo check', 'swift build', 'xcodebuild -scheme A', 'npm run e2e:affected',
      'uv run pytest', 'poetry run pytest', 'pnpm vitest', 'yarn jest', 'pnpm exec vitest', 'npm exec vitest', 'timeout 300 npx vitest', 'node --test', 'python manage.py test', 'python -m unittest', 'make test lint',
      'ruff check .', 'npm ls', 'npm run build:prod', 'npx c8 vitest run', 'npx nyc --reporter=text mocha', 'xcrun --sdk macosx xcodebuild test', 'gotestsum ./...', 'npm --prefix site test', 'npm --prefix site run build', 'pnpm --filter web test', 'yarn workspace web test', 'npm -w packages/web test', 'npm t']) {
      expect(quiet(c), c).toBe(true);
    }
  });
  test('reading and waiting, also where the read-only check gives up', () => {
    for (const c of ['cat $F | grep -n x', 'ls $(pwd)', 'sleep 5', 'gh pr checks 3', 'git log --oneline', 'git -C ../x diff', 'sed -n 1,5p a.ts', 'cd site', 'ps aux', 'curl -s localhost', 'rg foo src',
      'docker compose logs api', 'docker ps', 'source .venv/bin/activate', 'find src -name x -exec grep -l y {} +', 'git stash list', 'git reset', 'git checkout -b x', 'node --version', 'OUT=1']) {
      expect(quiet(c), c).toBe(true);
    }
  });
  test('a formatter asked only to look, or that only prints', () => {
    for (const c of ['npx prettier --check .', 'black --check .', 'ruff format --check', 'cargo fmt --check', 'npx prettier a.ts', 'gofmt -l .', 'swiftformat --lint .']) expect(quiet(c), c).toBe(true);
    for (const c of ['black .', 'ruff format', 'gofmt -w .', 'npx prettier -w .', 'npx prettier --write --list-different .', 'swiftformat .', 'npx biome check --write']) expect(quiet(c), c).toBe(false);
  });
  test('code given on the spot, by what it does', () => {
    for (const c of [`node -e "console.log(require('./package.json').version)"`, `python3 -c 'import json; print(json.load(open("a.json")))'`, "python3 - <<'E'\nprint(open('src/a.ts').read())\nE", `bash -c "npm test && ls"`]) {
      expect(quiet(c), c).toBe(true);
    }
    for (const c of [`node -e "require('fs').writeFileSync('a', '')"`, "python3 - <<'E'\nopen('src/a.ts', 'w').write(s)\nE", `node -e "require('./gen')()"`, `bash -c "npm test; node gen.mjs"`, `perl -pi -e 's/a/b/' a.ts`]) {
      expect(quiet(c), c).toBe(false);
    }
  });
  test('the same programs asked to write do not', () => {
    for (const c of ['npx eslint --fix src', 'npx vitest run -u', 'npx jest --updateSnapshot', 'npx playwright test --update-snapshots', 'npm run lint:fix', 'npm run format', 'cargo clippy --fix', 'cargo fmt', 'npm test -- -u',
      'sed -i "" s/a/b/ a.ts', 'git checkout .', 'git stash pop', 'git reset --hard', 'npx prettier --write .', 'curl -o a.ts http://x', 'python3 fix.py', 'node gen.mjs', 'npm install', 'npm i -D test', 'npm install t', 'make', 'npm run gen',
      'gh pr checkout 3', 'gh pr merge', 'gh repo clone a/b', 'go run ./gen', 'cargo run', 'swift run', 'deno run x.ts', 'docker run x', 'docker compose exec api x', 'source setup.sh', 'ssh h x', 'sort -o a a',
      `gawk -i inplace '{print}' a`, 'find . -fprint a', 'find . -name x -delete', 'find . -exec sed -i s/a/b/ {} +', 'npm run build:icons', 'npm run types:sync', 'grep -rl a src | xargs sed -i s/a/b/']) {
      expect(quiet(c), c).toBe(false);
    }
  });
  test('-u is a test runner\'s word, nobody else\'s', () => {
    for (const c of ['git push -u origin x', 'sort -u a', 'date -u']) expect(quiet(c), c).toBe(true);
  });
  test('one writing part is enough, inside brackets and quotes too', () => {
    expect(quiet('npx tsc --noEmit && python3 fix.py')).toBe(false);
    expect(quiet('echo "$(python3 fix.py)"')).toBe(false);
  });
});

test('codeWrites: yes, no, or whoever it calls may', () => {
  for (const c of [`open('a', 'w')`, `open(p, "a+")`, `Path(p).write_text(s)`, `fs.writeFileSync(f, s)`, `await fs.rename(a, b)`, `os.remove(path)`, `json.dump(d, open(f, 'w'))`, `f = open(p, mode)`, `with open(os.path.join(os.getcwd(), 'a'), 'w') as f: f.write('x')`, `open(os.path.join('src', os.path.splitext('a.md')[0] + '.ts'), 'w')`, `open(str(Path('src').joinpath('a')), "w")`, `p.open(mode='w')`, `p.open('r+')`,
    `p.open("wt")`, `t = ET.parse('a.xml'); t.write('a.xml')`, `import xml.etree.ElementTree as ET; ET.parse(a).write(b)`, `IO.write('src/a.rb', 'x')`, `cv2.imwrite('a.png', i)`, `df.to_excel('a.xlsx')`, `np.savetxt('a.txt', x)`, `Path('a').touch()`, `open(${'('.repeat(3000)}`, `ZipFile('a.zip', 'w').write('b')`, `File.write(a, b)`, `with p.open('w') as f:`]) expect(codeWrites(c), c).toBe('yes');
  for (const c of [`subprocess.run(['x'])`, `require('./gen')`, `import('./gen.mjs')`, `execSync('x')`, `import build_tools; build_tools.generate()`, `import build_tools  # ours\nbuild_tools.generate()`, `import json, build_tools as b`, `from app.gen import main`]) expect(codeWrites(c), c).toBe('maybe');
  for (const c of [`print(open('a').read())`, `open('a', 'r')`, `JSON.parse(fs.readFileSync('a'))`, `s.replace('a', 'b')`, `buf.write(open(p).read())`, `process.stdout.write(x)`, `h.write(t)`, `import json, os.path as p; print(json.dumps(1))`, `print(open(p, encoding='utf8').read())`, `Image.open(os.path.join(a, b(c)))`, `open(p, 'rb', buffering=0)`, `import a from 'a'; console.log(a)`, `print(open(")").read())`]) expect(codeWrites(c), c).toBe('no');
});

test('movesTree: git writing the working tree', () => {
  const moves = (c: string) => commandParts(c).some(movesTree);
  for (const c of ['git merge --ff-only x', 'git -C ../y pull', 'cd a && git stash pop', '/usr/bin/git checkout .', 'git reset --hard', 'git stash', 'gh pr checkout 3', 'git switch main', 'git checkout -b x origin/x']) expect(moves(c), c).toBe(true);
  for (const c of ['git log', 'git push', 'git', 'echo git merge', 'git stash list', 'git reset HEAD~1', 'git restore --staged a', 'git checkout -b x', 'git apply --check a', 'gh pr view']) expect(moves(c), c).toBe(false);
});
