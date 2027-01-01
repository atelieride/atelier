// What a question of the user's own startup files comes to, in a real zsh with Atelier's files: answered, the terminal's
// command runs; stopped there with ⌃C, zsh reads nothing more and is at its prompt, and atelierd, waiting for a Claude,
// is told that none comes.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as pty from 'node-pty';
import { expect, test } from 'vitest';
import { ZSH_FILES } from '../../src/daemon/install-files';
import { posixOnly } from '../support/platform';

const NONCE = '0123456789abcdef0123456789abcdef';
const MARK = `\x1b]133;P;atelier=${NONCE}\x07`;
const ASKS = `printf 'Would you like to update? [Y/n] '; read -r a; echo "answered=$a"\n`;

/** A zsh whose `.zshrc` (or another of its files) asks something, after `rc`, and is given `key`: all it prints until it is still at its prompt. */
async function asked(key: string, o: { file?: string; nonce?: boolean; then?: string; rc?: string } = {}): Promise<string> {
  const user = mkdtempSync(join(tmpdir(), 'atl-zsh-user-')), ours = join(user, 'atelier');
  mkdirSync(ours);
  for (const [name, text] of Object.entries(ZSH_FILES)) writeFileSync(join(ours, name), text);
  writeFileSync(join(user, o.file ?? '.zshrc'), `${o.rc ?? ''}\n${ASKS}`);
  const p = pty.spawn('/bin/zsh', ['-l'], {
    cols: 200, rows: 30, cwd: user,
    env: { PATH: '/usr/bin:/bin', HOME: user, TERM: 'xterm-256color', ATELIER_USER_ZDOTDIR: user, ZDOTDIR: ours, ATELIER_INIT_CMD: 'echo "ran=$((6*7))"', ...(o.nonce === false ? {} : { ATELIER_PROMPT_NONCE: NONCE }) }
  });
  let out = '';
  const until = (text: string) => new Promise<void>((resolve, reject) => {
    const late = setTimeout(() => { reject(new Error(`no ${JSON.stringify(text)} in ${JSON.stringify(out)}`)); }, 10_000);
    const look = () => { if (!out.includes(text)) return; clearTimeout(late); sub.dispose(); resolve(); };
    const sub = p.onData((d) => { out += d; look(); });
    look();
  });
  try {
    await until('[Y/n] ');
    p.write(key);
    // At its prompt zsh takes a line.
    await until('\x1b[?2004h');
    for (const line of [o.then, 'echo "left=$((40+2)) ${ATELIER_INIT_CMD-none} ${ATELIER_PROMPT_NONCE-none} ${+functions[_atelier_stopped]} hooks=${(j:,:)precmd_functions[@]-}"']) if (line) p.write(`${line}\r`);
    await until('left=42');
    return out;
  } finally {
    p.kill();
  }
}

posixOnly('a question of the startup files', () => {
  test('answered: the command runs, once, and its end is told', async () => {
    const out = await asked('n\r');
    expect(out).toContain('answered=n');
    expect(out.split('ran=42')).toHaveLength(2);
    expect(out.split(MARK)).toHaveLength(2);
    expect(out).toContain('left=42 none none 0');
  });

  test.each(['.zshenv', '.zprofile', '.zshrc'])('stopped with ⌃C in %s: nothing runs, and that is told, once', async (file) => {
    const out = await asked('\x03', { file, then: 'true' });
    expect(out).not.toContain('ran=42');
    expect(out.split(MARK)).toHaveLength(2);
    // Nor is it there for what starts from this shell.
    expect(out).toContain('left=42 none none 0');
  });

  test('stopped in the last of them, the command runs all the same', async () => {
    const out = await asked('\x03', { file: '.zlogin' });
    expect(out.split('ran=42')).toHaveLength(2);
    expect(out.split(MARK)).toHaveLength(2);
  });

  test.each(['', 'setopt ksh_arrays', 'setopt no_unset'])('the user’s own hooks stay as they are, answered or stopped (%s)', async (option) => {
    const rc = `${option}\none() { : }; two() { : }; three() { : }\nautoload -Uz add-zsh-hook\nfor h in one two three; do add-zsh-hook precmd $h; done`;
    for (const key of ['n\r', '\x03']) expect([key, (await asked(key, { rc })).replace(/\r?\n/g, '').match(/left=42 .*?hooks=([\w,]*)/)?.[1]]).toEqual([key, 'one,two,three']);
  });

  test('the user’s files leave no list of hooks, where a name that isn’t there is an error: the command runs', async () => {
    const out = await asked('n\r', { rc: 'unset precmd_functions; setopt no_unset' });
    expect(out.split('ran=42')).toHaveLength(2);
  });

  test('stopped with nobody to tell: nothing is printed', async () => {
    const out = await asked('\x03', { nonce: false });
    expect(out).not.toContain('133;P');
    expect(out).toContain('left=42 none none 0');
  });
});
