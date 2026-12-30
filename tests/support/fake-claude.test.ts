// The fake Claude of the e2e (tests/e2e/fake-claude.pl), whose prompt box can be the test's own.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, vi } from 'vitest';
import { posixTest } from './platform';

// It is a Perl script, with hooks that are shell scripts.
posixTest('the keys typed for the test and the events that are its own are told apart, in one read and in two', async () => {
  const home = mkdtempSync(join(tmpdir(), 'atl-fake-')), keys = join(home, 'keys');
  mkdirSync(join(home, 'bin'));
  for (const name of ['atelier-hook', 'atelier-statusline']) writeFileSync(join(home, 'bin', name), '#!/bin/sh\ncat > /dev/null\n', { mode: 0o755 });
  const its = spawn('perl', [resolve('tests/e2e/fake-claude.pl')], {
    cwd: home, stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH: process.env['PATH'], HOME: home, ATELIER_HOME: home, ATELIER_TEST_CLAUDE_HOME: home, ATELIER_TEST_CLAUDE_PROJECTS: join(home, 'projects'), ATELIER_FAKE_CONVERSATION: '1', ATELIER_FAKE_UUID_SESSIONS: '1', ATELIER_FAKE_KEYS_FILE: keys }
  });
  let said = '';
  its.stdout.setEncoding('utf8').on('data', (d: string) => { said += d; });
  const got = () => [...said.matchAll(/FAKE-CLAUDE got=(.*)/g)].map((m) => m[1]), typed = () => (existsSync(keys) ? Buffer.from(readFileSync(keys, 'utf8').replace(/\n/g, ''), 'hex').toString() : '');
  const until = (is: () => void) => vi.waitFor(is, { timeout: 10_000, interval: 10 });
  try {
    await until(() => expect(said).toContain('fix the tests'));
    its.stdin.write('\x1b[Zev:one\rab');
    await until(() => expect(typed()).toBe('\x1b[Zab'));
    await until(() => expect(got()).toEqual(['ev:one']));
    its.stdin.write('cev:t');
    await until(() => expect(typed()).toBe('\x1b[Zabc'));
    its.stdin.write('wo\rd\r');
    await until(() => expect(typed()).toBe('\x1b[Zabcd\r'));
    await until(() => expect(got()).toEqual(['ev:one', 'ev:two']));
  } finally { its.kill('SIGKILL'); }
}, 30_000);
