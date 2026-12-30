// The fake Claude of the e2e (tests/e2e/fake-claude.pl), whose prompt box can be the test's own.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, vi } from 'vitest';
import { DraftTracker, typesSomething } from '@shared/drafts';
import { fakeEvent } from './fake-event';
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
    // And those that nobody types.
    its.stdin.write(`e${fakeEvent('three')}f${fakeEvent('four: a b')}`);
    await until(() => expect(typed()).toBe('\x1b[Zabcd\ref'));
    await until(() => expect(got().slice(2)).toEqual(['ev:three', 'ev:four: a b']));
    for (const cut of [2, 5, 9, 10]) {
      const whole = fakeEvent('five'), n = got().length;
      its.stdin.write(whole.slice(0, cut));
      await new Promise((r) => setTimeout(r, 60));
      its.stdin.write(`${whole.slice(cut)}g`);
      await until(() => expect(got().slice(n)).toEqual(['ev:five']));
    }
    await until(() => expect(typed()).toBe('\x1b[Zabcd\refgggg'));
  } finally { its.kill('SIGKILL'); }
}, 30_000);

test('an event is nothing a person types, and leaves no draft', () => {
  const drafts = new DraftTracker(), event = fakeEvent('bg-shell:s1:npm test');
  drafts.note('t', event);
  expect([typesSomething(event), drafts.has('t')]).toEqual([false, false]);
});
