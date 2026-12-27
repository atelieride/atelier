// What a new worktree's set-up does in the shells people have: Claude starts, in its own folder, only when all of it went
// well, however the set-up is written.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { afterSetUp } from '../../src/shared/shell';
import { posixTest } from '../support/platform';

const SHELLS = [['/bin/zsh', '-f'], ['/bin/bash', '--norc']].filter(([file]) => existsSync(file!));

/** What the shell prints once it ran `setUp` at the worktree's root for a session in its `api` folder: Claude's folder, when it starts. */
function run(shell: readonly string[], setUp: string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-set-up-')));
  for (const d of ['api', 'web']) mkdirSync(join(root, d));
  writeFileSync(join(root, 'moves.sh'), 'cd web\nexport MADE=yes\n');
  const line = `claude() { echo "claude in \${PWD#${root}/} $MADE"; }; ${afterSetUp(setUp, 'claude', root, join(root, 'api'))}`;
  try {
    return execFileSync(shell[0]!, [...shell.slice(1), '-c', line], { cwd: join(root, 'api'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (e) {
    return String((e as { stdout?: string }).stdout ?? '').trim();
  }
}

for (const shell of SHELLS) {
  posixTest(`${shell[0]}: Claude starts once the set-up went well, where the session is`, () => {
    for (const setUp of ['test -d api', 'cd web', 'set -e; test -d web', 'test -d api || exit 1', 'find . -name "*.sh" -exec test -f {} \\;', "echo $'it\\'s # x' > /dev/null # why", 'true;', 'sleep 0 &']) {
      expect(run(shell, setUp), setUp).toBe('claude in api');
    }
    // What it exports is Claude's too.
    expect(run(shell, '. ./moves.sh')).toBe('claude in api yes');
  });

  posixTest(`${shell[0]}: it doesn't start once something of the set-up failed`, () => {
    for (const setUp of ['false', 'test -d api/api', 'set -e; false; true', 'set -euo pipefail; false | true; true', 'false || exit 3', 'cd nowhere && true', "trap 'exit 1' ERR; false; true"]) {
      expect(run(shell, setUp), setUp).toBe('');
    }
  });
}
