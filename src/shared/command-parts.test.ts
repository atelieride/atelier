import { describe, expect, test } from 'vitest';
import { commandParts, commandSteps } from './command-parts';

const words = (command: string) => commandParts(command).map((p) => p.words.join(' '));

describe('commandParts', () => {
  test('one part per simple command, whatever joins them', () => {
    expect(words('npm test && git add . ; ls | wc -l || true & date')).toEqual(['npm test', 'git add .', 'ls', 'wc -l', 'true', 'date']);
    expect(words('a\nb')).toEqual(['a', 'b']);
  });
  test('quotes hold separators and spaces together', () => {
    expect(words(`node -e "a && b; c" 'x | y' z\\ w`)).toEqual(['node -e a && b; c x | y z w']);
  });
  test('assignments, shell keywords and wrappers in front are left out, with the wrappers\' own options', () => {
    expect(words('FOO=1 BAR="a b" npm test')).toEqual(['npm test']);
    expect(words('for f in a b; do sed -i x $f; done')).toEqual(['for f in a b', 'sed -i x $f']);
    expect(words('if ! time env X=1 command npm test; then echo no; fi')).toEqual(['npm test', 'echo no']);
    expect(words('( cd site && npm test )')).toEqual(['cd site', 'npm test']);
    expect(words('env -u HOME -i X=1 nice -n 10 npm test; sudo -u me ls')).toEqual(['npm test', 'ls']);
    expect(words('command -v node && time -p ls')).toEqual(['which node', 'ls']);
  });
  test('redirections go to their part as targets, never as words', () => {
    expect(commandParts('npm test > out.log 2>&1')).toEqual([{ words: ['npm', 'test'], writes: ['out.log'], text: '' }]);
    expect(commandParts('echo x >> "a b.txt"; cat < in.txt 2>/dev/null &>all.log')).toEqual([
      { words: ['echo', 'x'], writes: ['a b.txt'], text: '' }, { words: ['cat'], writes: ['all.log'], text: '' }
    ]);
  });
  test('a heredoc is its command\'s text, and what follows it is another part', () => {
    const parts = commandParts("python3 - <<'E' > log && npm test\nopen('src/a.ts','w')\nE\necho done");
    expect(parts).toEqual([
      { words: ['python3', '-'], writes: ['log'], text: "open('src/a.ts','w')\n" }, { words: ['npm', 'test'], writes: [], text: '' }, { words: ['echo', 'done'], writes: [], text: '' }
    ]);
    expect(commandParts('cat <<-END > f.txt\n\tx; y\n\tEND\nls').map((p) => p.writes)).toEqual([['f.txt'], []]);
    // Cut off, or never closed: the rest is its text.
    expect(commandParts('cat > a <<X\nb; c')).toEqual([{ words: ['cat'], writes: ['a'], text: 'b; c' }]);
  });
  test('a here-string is text too; a comparison is not one', () => {
    expect(commandParts('wc <<< "a"; ls')).toEqual([{ words: ['wc'], writes: [], text: 'a' }, { words: ['ls'], writes: [], text: '' }]);
  });
  test('a comment is no command', () => {
    expect(words('# sed -i x a.ts\nls # b.ts')).toEqual(['ls']);
    expect(words('echo a#b')).toEqual(['echo a#b']);
  });
  test('an unclosed quote or bracket reads to the end and never throws', () => {
    expect(words(`echo "a; b`)).toEqual(['echo a; b']);
    expect(words('echo $(ls "a')).toEqual(['ls a', 'echo $()']);
    expect(commandParts('')).toEqual([]);
  });
  test('a command\'s output is made by a command of its own, quoted or not', () => {
    expect(words('sed -i x $(git ls-files src) a.ts')).toEqual(['git ls-files src', 'sed -i x $() a.ts']);
    expect(words('echo "now: $(node x.mjs; date)" `pwd`')).toEqual(['node x.mjs', 'date', 'pwd', 'echo now: $() $()']);
    expect(words('diff <(sort a) <(sort b)')).toEqual(['sort a', 'sort b', 'diff $() $()']);
    expect(words('sleep $((5 * 2)); (( i++ )); ls')).toEqual(['sleep $()', 'ls']);
  });
  test('a commit message in a heredoc inside quotes stays whole, whatever it says', () => {
    const command = `git commit -m "$(cat <<'EOF'\nfix: don't "guess"; sed -i a.ts\n\nIt's (that) \`simple\`.\nEOF\n)" && npm test`;
    expect(words(command)).toEqual(['cat', 'git commit -m $()', 'npm test']);
  });
  test('a function\'s definition and a glob\'s brackets split nothing', () => {
    expect(words('run() { npm test; }; run')).toEqual(['npm test', 'run']);
    expect(words('ls *(.) && ls')).toEqual(['ls *(.)', 'ls']);
  });
  test('brackets by the thousand are read, not followed for ever', () => {
    expect(() => commandParts('$('.repeat(8000))).not.toThrow();
    expect(() => commandParts('('.repeat(16_000))).not.toThrow();
  });
});

describe('commandSteps', () => {
  const steps = (command: string) => commandSteps(command).map((s) => (s.kind === 'run' ? `${s.part.words.join(' ')} ${s.then}`.trim() : s.kind === 'set' ? `${s.name}=${s.values.join(',')}` : s.kind));
  test('what each command is joined to the next one with', () => {
    expect(steps('a && b || c | d; e & f\ng')).toEqual(['a &&', 'b ||', 'c |', 'd ;', 'e &', 'f', 'g']);
  });
  test('subshells open and close', () => {
    expect(steps('(cd a && ls); x "$(cd b)"')).toEqual(['open', 'cd a &&', 'ls )', 'close', 'open', 'cd b )', 'close', 'x $()']);
  });
  test('the values given to names: assignments, exports, arrays, a loop\'s words', () => {
    expect(steps('T=/tmp/x; export A=1 B="2 3"')).toEqual(['T=/tmp/x', 'A=1', 'B=2 3', 'export A=1 B=2 3']);
    expect(steps('F=(a.ts "b c.ts"\n d.ts)')).toEqual(['F=a.ts,b c.ts,d.ts']);
    expect(steps('for f in a b; do x; done')).toEqual(['f=a,b', 'for f in a b ;', 'x ;']);
  });
});
