// What a new worktree's set-up does in the shells people have: Claude starts, in its own folder, only when all of it went
// well, however the set-up is written.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { toOut } from '../../src/main/cpath';
import { initPlatform, resetPlatformForTests } from '../../src/shared/platform';
import { afterSetUp } from '../../src/shared/shell';
import { posixOnly, winOnly } from '../support/platform';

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

posixOnly('a worktree\'s set-up in a real shell', () => {
  for (const shell of SHELLS) {
    test(`${shell[0]}: Claude starts once the set-up went well, where the session is`, () => {
      for (const setUp of ['test -d api', 'cd web', 'set -e; test -d web', 'test -d api || exit 1', 'find . -name "*.sh" -exec test -f {} \\;', "echo $'it\\'s # x' > /dev/null # why", 'true;', 'sleep 0 &']) {
        expect(run(shell, setUp), setUp).toBe('claude in api');
      }
      // What it exports is Claude's too.
      expect(run(shell, '. ./moves.sh')).toBe('claude in api yes');
    });

    test(`${shell[0]}: it doesn't start once something of the set-up failed`, () => {
      for (const setUp of ['false', 'test -d api/api', 'set -e; false; true', 'set -euo pipefail; false | true; true', 'false || exit 3', 'cd nowhere && true', "trap 'exit 1' ERR; false; true"]) {
        expect(run(shell, setUp), setUp).toBe('');
      }
    });
  }
});

/** The same in PowerShell: Windows' own and the newer one, where they are. */
function runInPowerShell(shell: string, setUp: string): string {
  const root = toOut(realpathSync(mkdtempSync(join(tmpdir(), 'atl-set-up-'))));
  for (const d of ['api', 'web']) mkdirSync(join(root, d));
  writeFileSync(join(root, 'moves.ps1'), 'Set-Location web\n$env:MADE = "yes"\n');
  const line = `function claude { "claude in $(Split-Path -Leaf (Get-Location)) $env:MADE" }; ${afterSetUp(setUp, 'claude', root, `${root}/api`)}`;
  try {
    return execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(line, 'utf16le').toString('base64')],
      { cwd: join(root, 'api'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (e) {
    return String((e as { stdout?: string }).stdout ?? '').trim();
  }
}

winOnly('a worktree\'s set-up in PowerShell', () => {
  beforeAll(() => { initPlatform('win32'); });
  afterAll(() => { resetPlatformForTests(); });

  test.each(['powershell.exe', 'pwsh.exe'])('%s: Claude starts once the set-up went well, where the session is; never after a failure', (shell) => {
    for (const setUp of ['cmd /c exit 0', 'cd web', 'cmd /c exit 0 # why', 'cmd /c exit 0;', 'cd web; cmd /c exit 0']) expect(runInPowerShell(shell, setUp), setUp).toBe('claude in api');
    // What it exports is Claude's too.
    expect(runInPowerShell(shell, '. ./moves.ps1')).toBe('claude in api yes');
    for (const setUp of ['cmd /c exit 3', 'cd nowhere', 'not-a-command', '$ErrorActionPreference = "Stop"; cd nowhere; cmd /c exit 0', 'cmd /c exit 0; cmd /c exit 1']) {
      expect(runInPowerShell(shell, setUp), setUp).toBe('');
    }
  }, 60_000);
});
