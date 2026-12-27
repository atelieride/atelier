import { describe, expect, test } from 'vitest';
import { changedFile, namesFile, readCommand } from './command-files';

const says = (command: string, file: string, o: { root?: string; cwd?: string | null; real?: (d: string) => string } = {}) => {
  const all = readCommand(command, o.cwd === undefined ? '/p/repo' : o.cwd, o.real).map((p) => namesFile(p, changedFile(file, o.root ?? '/p/repo')));
  return all.includes('sure') ? 'sure' : all.includes('maybe') ? 'maybe' : null;
};
const file = '/p/repo/src/main/index.ts';
const names = (command: string, cwd: string | null = '/p/repo') => says(command, file, { cwd });

describe('namesFile', () => {
  test('by its full path, from the folder it ran in, or in a script\'s text', () => {
    for (const c of ['sed -i "" s/a/b/ /p/repo/src/main/index.ts', 'sed -i "" s/a/b/ src/main/index.ts', 'cd src/main && sed -i "" s/a/b/ index.ts', "python3 - <<'E'\np='src/main/index.ts'; open(p,'w')\nE",
      'echo x > src/main/index.ts', '../x/gen --out=src/main/index.ts', 'tee src/main/index.ts < a', 'rm src/main/index.ts', 'git checkout -- src/main/index.ts', 'git restore src/main/index.ts']) {
      expect(names(c), c).toBe('sure');
    }
    expect(names('sed -i "" s/a/b/ ./main/index.ts', '/p/repo/src')).toBe('sure');
    expect(names('sed -i "" s/a/b/ ../src/main/index.ts', '/p/repo/site')).toBe('sure');
  });
  test('not another file with the same name, nor a longer name around it', () => {
    for (const c of ['sed -i "" s/a/b/ src/renderer/index.ts', 'sed -i "" s/a/b/ /p/other/src/main/index.ts', 'sed -i "" s/a/b/ src/main/index.tsx', 'sed -i "" s/a/b/ src/main/my-index.ts', 'sed -i "" s/a/b/ src/main/index.ts.bak']) {
      expect(names(c), c).toBeNull();
    }
  });
  test('the same path in another folder is another file: worktrees, packages, wherever it moved to', () => {
    const pkg = '/p/repo/package.json';
    expect(says('sed -i "" s/a/b/ src/main/index.ts', file, { cwd: '/p/repo-wt' })).toBeNull();
    for (const c of ['cd /tmp/r && cat > package.json', 'cd ../repo-wt && sed -i s/a/b/ package.json', '(cd site && npm pkg set a=b > package.json)', 'git -C ../repo-wt checkout -- package.json', 'T=$(mktemp -d); T=/tmp/x; cat > "$T/package.json"',
      'cat > packages/x/package.json', 'npm --prefix site pkg set a=package.json']) {
      expect(says(c, pkg), c).toBeNull();
    }
    expect(says('cat > package.json', pkg, { cwd: '/p/repo/packages/x' })).toBeNull();
    // Back from the subshell, or from the folder of the command alone.
    expect(says('(cd site && ls); cat > package.json', pkg)).toBe('sure');
    expect(says('git -C site add . && cat > package.json', pkg)).toBe('sure');
    expect(says('X="$(cd site && pwd)"; cat > package.json', pkg)).toBe('sure');
  });
  test('a folder nobody knows leaves a doubt', () => {
    for (const c of ['sed -i "" s/a/b/ "$ROOT/src/main/index.ts"', 'cd "$WT" && sed -i s/a/b/ src/main/index.ts', 'cd - && sed -i s/a/b/ src/main/index.ts', 'cat > "$(git rev-parse --show-toplevel)/src/main/index.ts"']) expect(names(c), c).toBe('maybe');
    expect(names('sed -i "" s/a/b/ src/main/index.ts', null)).toBe('maybe');
    expect(names("node - <<'E'\nfs.writeFileSync(`${root}/src/main/index.ts`, x)\nE")).toBe('maybe');
    expect(names("python3 - <<'E'\nopen(os.path.join(ROOT, 'src/main/index.ts'), 'w')\nE", '/p/repo/site')).toBe('maybe');
  });
  test('variables the command itself fills in, loops and braces', () => {
    for (const c of ['F=src/main/index.ts; sed -i s/a/b/ "$F"', 'D=/p/repo/src; sed -i s/a/b/ ${D}/main/index.ts', 'for f in src/a.ts src/main/index.ts; do sed -i s/a/b/ "$f"; done', 'FILES=(src/a.ts src/main/index.ts); sed -i s/a/b/ "${FILES[@]}"',
      'sed -i s/a/b/ src/{main,renderer}/index.ts', 'WT=/p/repo; cd "$WT" && sed -i s/a/b/ src/main/index.ts', 'sed -i s/a/b/ src/main/$NAME.ts']) {
      expect(names(c), c).toBe('sure');
    }
    expect(names('for f in src/a.ts src/b.ts; do sed -i s/a/b/ "$f"; done')).toBeNull();
  });
  test('a home folder, a temporary one and a linked one, however they are written', () => {
    expect(says('sed -i s/a/b/ ~/r/a.ts', '/Users/me/r/a.ts', { root: '/Users/me/r', cwd: '/tmp' })).toBe('sure');
    expect(says('cd ~/r && sed -i s/a/b/ a.ts', '/Users/me/r/a.ts', { root: '/Users/me/r', cwd: '/tmp' })).toBe('sure');
    expect(says('cd ~/other && sed -i s/a/b/ a.ts', '/Users/me/r/a.ts', { root: '/Users/me/r', cwd: '/tmp' })).toBeNull();
    expect(says('sed -i s/a/b/ /tmp/r/a.ts', '/private/tmp/r/a.ts', { root: '/private/tmp/r', cwd: '/p' })).toBe('sure');
    const real = (d: string) => d.replace('/p/repo/app', '/p/app');
    for (const c of ['cd app && sed -i s/a/b/ src/a.ts', 'sed -i s/a/b/ app/src/a.ts', 'sed -i s/a/b/ /p/repo/app/src/a.ts']) expect(says(c, '/p/app/src/a.ts', { root: '/p/app', real }), c).toBe('sure');
  });
  test('what a command only reads is not what it writes', () => {
    for (const c of ['npx eslint src/main/index.ts', 'cat src/main/index.ts > /tmp/x', `node -e "console.log(fs.readFileSync('src/main/index.ts'))"`, `python3 -c "print(open('src/main/index.ts').read())"`,
      'cp src/main/index.ts /tmp', 'cp src/main/index.ts src/main/other.ts', `sed -i 's#src/main/index.ts#x#' README.md`, 'git commit -m "fix src/main/index.ts"', 'npx prettier --check src/main/index.ts']) {
      expect(names(c), c).toBeNull();
    }
    expect(names(`node -e "require('./lint')('src/main/index.ts')"`)).toBe('maybe');
    expect(names('node notes.mjs "about src/main/index.ts, later"')).toBe('maybe');
  });
  test('copies and moves: where they put each file', () => {
    for (const c of ['cp /tmp/index.ts src/main', 'cp /tmp/index.ts src/main/', 'cp /tmp/x src/main/index.ts', 'mv src/main/index.ts src/old.ts', 'cp -r /tmp/main src', 'mv /tmp/main src/', 'cp -t src/main /tmp/a.ts /tmp/index.ts']) expect(names(c), c).toBe('sure');
    expect(names('cp /tmp/a.ts src/main')).toBeNull();
  });
  test('files handed over by a search', () => {
    // A search for a text hands over only the files that have it.
    expect(names('grep -rl foo src/main | xargs sed -i s/a/b/')).toBe('maybe');
    expect(names("git ls-files 'src/**/*.ts' | xargs sed -i s/a/b/")).toBe('sure');
    // A formatter writes those that needed it.
    expect(names("git ls-files 'src/**/*.ts' | xargs npx prettier --write")).toBe('maybe');
    expect(names("find src -name '*.ts' -exec sed -i s/a/b/ {} +")).toBe('sure');
    expect(names("find src -name '*.css' | xargs sed -i s/a/b/")).toBeNull();
    expect(names('grep -rl foo src/renderer | xargs sed -i s/a/b/')).toBeNull();
  });
  test('a script written, then run, by the same command; one piped in; a patch', () => {
    expect(names("cat > /tmp/fix.py <<'E'\nopen('src/main/index.ts','w')\nE\npython3 /tmp/fix.py")).toBe('sure');
    expect(names("cat <<'E' | python3 -\nopen('src/main/index.ts','w')\nE")).toBe('sure');
    expect(names("git apply <<'E'\n--- a/src/main/index.ts\n+++ b/src/main/index.ts\n@@ -1 +1 @@\nE")).toBe('sure');
    expect(names("bash -c 'cd src && sed -i s/a/b/ main/index.ts'")).toBe('sure');
    expect(names("cat > /tmp/notes.md <<'E'\nsrc/main/index.ts\nE")).toBeNull();
  });
  test('by a pattern that matches it', () => {
    expect(names('sed -i "" s/a/b/ src/main/*.ts')).toBe('sure');
    expect(names('npx prettier --write "src/**/*.ts"')).toBe('maybe');
    expect(names('sed -i "" s/a/b/ src/renderer/*.ts')).toBeNull();
    expect(names('sed -i "" s/a/b/ src/main/*.css')).toBeNull();
    // Everything of a kind names nothing in particular.
    expect(names('npx prettier --write "**/*.ts"')).toBeNull();
  });
  test('by the folder it is in, below the repository', () => {
    expect(names('rm -rf src/main')).toBe('sure');
    // Some of it, maybe none.
    for (const c of ['npx prettier --write src/main', 'git checkout -- src/main/', 'git restore src']) expect(names(c), c).toBe('maybe');
    expect(names('npx prettier --write .')).toBeNull();
    expect(names('python3 fix.py /p/repo')).toBeNull();
    expect(names('npx prettier --write src/renderer')).toBeNull();
  });
  test('what a program that may write anything is given is a doubt; the script it runs is none of it', () => {
    expect(names('python3 fix.py src/main/index.ts')).toBe('maybe');
    expect(names('docker compose exec api node gen.mjs src/main')).toBe('maybe');
    for (const c of ['node src/main/index.ts', 'pandoc src/main/index.ts -o /tmp/a.pdf', 'gcc -o /tmp/a src/main/index.ts', 'npx esbuild src/main/index.ts --outfile=out/a.js', 'npx prettier --config src/main/index.ts --write docs']) expect(names(c), c).toBeNull();
    expect(says('npx esbuild src/m.ts --bundle --outfile=out/m.js', '/p/repo/out/m.js')).toBe('sure');
    expect(says('python3 -m json.tool in.json data/out.json', '/p/repo/data/out.json')).toBe('sure');
    expect(says('psql db -c "select 1" -o data/out.csv', '/p/repo/data/out.csv')).toBe('sure');
  });
  test('what is given to one that reads, tests, counts or packs is not written', () => {
    for (const c of ["git ls-files 'src/**/*.ts' | xargs wc -l", "find src -name '*.ts' | xargs grep a", 'grep -rl a src | xargs grep b', "rg -l a src | xargs -I{} sed -n '1,20p' {}", 'npx knip src', 'npx tsx scripts/typecheck.ts src', 'tokei src', 'bat -p src/main/index.ts',
      "ast-grep run -p 'a' src", 'fd -e ts . src -x wc -l', 'sha256sum src/main/index.ts', 'tar czf /tmp/a.tgz src', 'docker build -f docker/Dockerfile -t api src', 'node scripts/check.mjs src/main/index.ts', 'npx tsx --test src/main/index.ts', 'bash scripts/test.sh src/main/index.ts',
      'python -m py_compile src/main/index.ts', 'bash -n src/main/index.ts', 'pip install -r src/main/index.ts', "sed 's/a/b/' src/main/index.ts", 'git worktree add ../wt']) expect(names(c), c).toBeNull();
    expect(names("sed -n 's/a/b/w src/main/index.ts' notes.txt")).toBe('sure');
    expect(names('rubocop -a src/main/index.ts')).toBe('sure');
  });
  test('code: the file in the call that writes, not the others it names', () => {
    for (const c of [`python3 -c "import json,sys; sys.stdout.write(json.load(open('src/main/index.ts'))['v'])"`, `node -e "process.stdout.write(require('fs').readFileSync('src/main/index.ts'))"`,
      `node -e "const p=require('src/main/index.ts'); require('fs').writeFileSync('/tmp/v.txt', p.version)"`, `python3 - <<'E'\ns=open('src/main/index.ts').read()\nopen('/tmp/a','w').write(s)\nE`]) expect(names(c), c).toBeNull();
    expect(names(`node -e "sharp('a.png').toFile('src/main/index.ts')"`)).toBe('sure');
    expect(names("python3 - <<'E'\nfor p in ['src/a.ts', 'src/main/index.ts']:\n  s=open(p).read(); open(p,'w').write(s)\nE")).toBe('sure');
  });
  test('code: a file it opens only to read, through a variable too', () => {
    for (const c of ["src='src/main/index.ts'; out='/tmp/v.json'; json.dump(json.load(open(src)), open(out,'w'))", "path='src/main/index.ts'; text=open(path).read(); open(sys.argv[1],'w').write(text)", "p='src/main/index.ts'; buf.write(open(p).read())",
      "p = 'src/main/index.ts'\nt = open(p, encoding='utf8').read()\nh.write(t)", "p = Path('src/main/index.ts')\nout.write_text(p.read_text())", "src, out = 'src/main/index.ts', '/tmp/v.json'\njson.dump(json.load(open(src)), open(out,'w'))",
      "FILES=['src/a.ts','src/main/index.ts']\nwith open(os.path.join('/tmp','o.txt'),'w') as o:\n  for p in FILES: o.write(open(p).read())", "for p in ['src/a.ts', 'src/main/index.ts']:\n  out.write_text(open(p).read())"]) expect(names(`python3 - <<'E'\n${c}\nE`), c).toBeNull();
    expect(names("node - <<'E'\nconst p = 'src/main/index.ts';\nfs.writeFileSync(out, fs.readFileSync(p, 'utf8'))\nE")).toBeNull();
    for (const c of ["p='src/main/index.ts'; s=open(p).read(); open(p,'w').write(s)", "p = Path('src/main/index.ts')\ns = p.read_text()\np.write_text(s)", "def edit(p, s): open(p, 'w').write(s)\nf = 'src/main/index.ts'\nedit(f, open(f).read())"]) expect(names(`python3 - <<'E'\n${c}\nE`), c).toBe('sure');
  });
  test('code that moves to another folder names its files there', () => {
    for (const c of [`python3 -c "import os; os.chdir('/tmp/r'); open('package.json','w').write('')"`, `node -e "process.chdir('/tmp/r'); require('fs').writeFileSync('package.json', '')"`]) expect(says(c, '/p/repo/package.json'), c).toBe('maybe');
  });
  test('a folder made or touched is that folder, not what is in it', () => {
    expect(names('mkdir -p src/main')).toBeNull();
    expect(names('touch src')).toBeNull();
    expect(names('rm -rf src/main')).toBe('sure');
  });
  test('the files a package manager keeps its list in', () => {
    for (const c of ['npm install left-pad', 'npm version patch', 'pnpm add -D x']) expect(says(c, '/p/repo/package.json'), c).toBe('sure');
    expect(says('npm install', '/p/repo/package.json')).toBeNull();
    expect(says('npm install', '/p/repo/package-lock.json')).toBe('sure');
    expect(says('npm --prefix site install x', '/p/repo/package.json')).toBeNull();
  });
  test('a new temporary folder is nobody\'s', () => {
    for (const c of ['T=$(mktemp -d); echo "{}" > $T/package.json', 'cd "$(mktemp -d)" && npm init -y > package.json', 'D="$(mktemp -d /tmp/x.XXXX)" && cat > "$D/package.json"']) expect(says(c, '/p/repo/package.json'), c).toBeNull();
  });
  test('a name with spaces and characters a pattern would read', () => {
    const odd = '/p/repo/docs/a (1) [x].md';
    expect(says('mv x "docs/a (1) [x].md"', odd)).toBe('sure');
    expect(says("python3 - <<'E'\nopen('docs/a (1) [x].md', 'w')\nE", odd)).toBe('sure');
    expect(says("python3 - <<'E'\nprint(open('docs/a (1) [x].md').read())\nE", odd)).toBeNull();
  });
  test('a Windows drive, in any of the ways a shell there writes it', () => {
    const o = { root: 'C:\\p\\repo', cwd: 'C:\\p\\repo' };
    for (const c of ["sed -i s/a/b/ 'C:\\p\\repo\\src\\a.ts'", 'sed -i s/a/b/ src/a.ts', 'sed -i s/a/b/ /c/p/repo/src/a.ts', 'sed -i s/a/b/ C:/P/Repo/src/A.ts']) expect(says(c, 'C:\\p\\repo\\src\\a.ts', o), c).toBe('sure');
    expect(says('sed -i s/a/b/ /c/p/other/src/a.ts', 'C:\\p\\repo\\src\\a.ts', o)).toBeNull();
  });
});

describe('readCommand', () => {
  const quiet = (c: string) => readCommand(c, '/p/repo').map((p) => p.quiet || p.only);
  test('a command that says all it writes leaves every other file alone', () => {
    expect(quiet('sed -i s/a/b/ a.ts; cp a b; rm c; git checkout -- d.ts')).toEqual([true, true, true, true]);
    expect(quiet('sed -i s/a/b/ $F; node x.mjs a.ts; git checkout main; grep -rl a | xargs sed -i s/a/b/')).toEqual([false, false, false, true, false]);
  });
  test('git moves the tree: another branch, or all of it put back', () => {
    const file = changedFile('/p/repo/src/a.ts', '/p/repo');
    for (const c of ['git checkout feature/x', 'git checkout origin/main', 'git checkout v1.2.3', 'git checkout release/1.x', 'git checkout -b feat/x origin/main', 'git checkout main', 'git switch x', 'git checkout .', 'git checkout -- .', 'git restore .', 'git clean -fd .']) {
      const [p] = readCommand(c, '/p/repo');
      const names = namesFile(p!, file);
      expect([p!.moves, p!.only && names !== 'around', names === 'sure'], c).toEqual([true, false, false]);
    }
    // It may be a branch: this file, and maybe others.
    const [branch] = readCommand('git checkout src/a.ts', '/p/repo');
    expect([branch!.only, namesFile(branch!, file)]).toEqual([false, 'sure']);
    for (const c of ['git checkout -- src/a.ts', 'git checkout main src/a.ts', 'git checkout ./src/a.ts', 'git restore src/a.ts']) {
      const [p] = readCommand(c, '/p/repo');
      expect([p!.only, namesFile(p!, file)], c).toEqual([true, 'sure']);
    }
  });
  test('each part with the folder it ran in', () => {
    expect(readCommand('ls; cd site; ls; cd ../../b; (cd c; ls); git -C d log; cd $X; ls', '/p/repo').map((p) => p.dir)).toEqual(['/p/repo', '/p/repo/site', '/p/b/c', '/p/b/d', null]);
  });
  test('braces and variables that would grow without end stop at once', () => {
    const start = performance.now();
    const rows = Array.from({ length: 60 }, (_, i) => `{"id":${i},"name":"n${i}"}`).join(',');
    const minified = Array.from({ length: 200 }, (_, i) => `function f${i}(){return{a,b${i}}}`).join('');
    for (const c of [`curl -d '[${rows}]' x`, `node gen.mjs '[${rows}]'`, `node -e '${minified}'`, `rm ${'{a,b}'.repeat(100)}`, `a=x; ${'b=$a$a; a=$b$b; '.repeat(400)} rm $a`, `a=x; ${'a="$a$a$a$a"; '.repeat(400)} for f in $a $a; do rm "$f$a"; done`,
      `python3 - <<'E'\nimport${' '.repeat(12_000)}(\nE`, `python3 - <<'E'\n${'open('.repeat(3000)}\nE`, `python3 - <<'E'\n${"a='b';".repeat(2500)}open(a,'w')\nE`, `V=(${Array.from({ length: 64 }, (_, i) => `v${i}`).join(' ')}); rm "${'$V'.repeat(7000)}"`]) readCommand(c, '/p/repo');
    // A tenth of a second here, more on a busy machine; with no limit, minutes.
    expect(performance.now() - start).toBeLessThan(5000);
    expect(readCommand('rm src/{a,b}/{c,d}.ts', '/p/repo').flatMap((p) => [...p.names.whole.keys()])).toHaveLength(4);
  });
  test('a long command full of patterns, variables and paths is read, and compared, in no time', () => {
    const many = `V=(${Array.from({ length: 100 }, (_, i) => `v${i}`).join(' ')}); sed -i s/a/b/ ${'"${V[@]}/${V[@]}/${V[@]}" '.repeat(200)} src/${'*a'.repeat(200)}.ts ${'**/'.repeat(400)}b.ts`;
    const code = `python3 - <<'E'\n${Array.from({ length: 700 }, (_, i) => `open('src/dir${i}/a.ts','w')`).join('\n')}\nE`;
    const start = performance.now();
    for (const c of [many, code]) {
      const parts = readCommand(c.slice(0, 16_384), '/p/repo');
      for (let i = 0; i < 300; i++) { const f = changedFile(`/p/repo/src/${'a'.repeat(100)}/f${i}.ts`, '/p/repo'); for (const p of parts) namesFile(p, f); }
    }
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
