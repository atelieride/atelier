import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { isWin } from '../support/platform';

// atelier-line.exe for real: what carries the words between a Claude Code session's plugin and Atelier's chat on Windows.
// Needs the binary (`npm run build:bridge` on Windows).

const BIN = resolve('vendor', 'bin', 'atelier-line.exe');
const TERMINAL = '0b5c8f0e-1111-4222-8333-944455556666';
const pipeName = () => `\\\\.\\pipe\\atelier-test-${randomBytes(6).toString('hex')}`;

let over: (() => void)[] = [];
afterEach(() => { for (const f of over.splice(0)) f(); });

/** Atelier's end: whoever comes there. */
async function listening(came: (s: Socket) => void): Promise<string> {
  const pipe = pipeName(), server = createServer({ allowHalfOpen: true }, (s) => { s.on('error', () => {}); came(s); });
  await new Promise<void>((up) => { server.listen(pipe, up); });
  over.push(() => server.close());
  return pipe;
}

/** The program, as Claude Code starts it. */
function start(mode: string, pipe: string, env: NodeJS.ProcessEnv = { ATELIER_TERMINAL_ID: TERMINAL }) {
  const p = spawn(BIN, [mode, pipe], { env: { SystemRoot: process.env.SystemRoot, ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const t = { p, out: '', err: '', code: new Promise<number | null>((done) => p.on('close', done)) };
  p.stdout.setEncoding('utf8').on('data', (d: string) => { t.out += d; });
  p.stderr.setEncoding('utf8').on('data', (d: string) => { t.err += d; });
  p.stdin.on('error', () => {});
  over.push(() => p.kill());
  return t;
}
const until = async (is: () => boolean) => { const from = Date.now(); while (!is()) { if (Date.now() - from > 10_000) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 5)); } };

test.runIf(isWin)('a session\'s line: what is said on either side arrives on the other, while the other speaks too', async () => {
  let heard = '', there: Socket | null = null;
  const pipe = await listening((s) => { there = s; s.setEncoding('utf8').on('data', (d: string) => { heard += d; }); });
  const t = start('line', pipe);
  t.p.stdin.write('hello\n');
  await until(() => heard === 'hello\n');
  there!.write('welcome\n');
  await until(() => t.out === 'welcome\n');
  // More than any pipe holds, both ways at once: neither waits for the other.
  const [a, b] = ['è1', 'b2'].map((x) => `${x.repeat(1_000_000)}\n`) as [string, string];
  heard = t.out = '';
  t.p.stdin.write(a);
  there!.write(b);
  await until(() => heard.length === a.length && t.out.length === b.length);
  expect([heard === a, t.out === b]).toEqual([true, true]);
  expect(t.p.exitCode).toBeNull();
}, 20_000);

test.runIf(isWin)('a session\'s line ends when either end does, and what was said before arrives', async () => {
  let heard = '', ended = 0;
  const pipe = await listening((s) => { s.setEncoding('utf8').on('data', (d: string) => { heard += d; if (d.includes('go away')) s.end('bye\n'); }); s.on('end', () => { ended++; s.destroy(); }); });
  const left = start('line', pipe);
  left.p.stdin.end('last words\n');
  expect(await left.code).toBe(0);
  await until(() => ended === 1);
  expect(heard).toBe('last words\n');

  const sent = start('line', pipe);
  sent.p.stdin.write('go away\n');
  expect(await sent.code).toBe(0);
  expect([sent.out, sent.err]).toEqual(['bye\n', '']);
}, 20_000);

test.runIf(isWin)('a request says whose it is and all there is to it, and waits for its answer', async () => {
  const lines: string[] = [];
  let there: Socket | null = null;
  const pipe = await listening((s) => { there = s; let all = ''; s.setEncoding('utf8').on('data', (d: string) => { all += d; const whole = all.split('\n'); if (whole.length === 3) lines.push(...whole); }); });
  const request = JSON.stringify({ tool_name: 'Write', tool_input: { content: 'più\r\n"%PATH%" & | ^'.repeat(100_000) } });
  const t = start('ask', pipe);
  t.p.stdin.end(request);
  await until(() => lines.length === 3);
  expect(lines[0]).toBe(`{"ask":1,"terminal":"${TERMINAL}"}`);
  expect(lines[1] === request).toBe(true);
  expect(lines[2]).toBe('');
  await new Promise((r) => setTimeout(r, 300));
  expect([t.p.exitCode, t.out]).toEqual([null, '']);
  there!.end('{"answer":"sì"}');
  expect(await t.code).toBe(0);
  expect([t.out, t.err]).toEqual(['{"answer":"sì"}', '']);
}, 20_000);

test.runIf(isWin)('with nobody there, or outside Atelier, a request says nothing at once: Claude asks as it always has', async () => {
  const from = Date.now(), nobody = start('ask', pipeName());
  nobody.p.stdin.end('{}');
  expect(await nobody.code).toBe(0);
  expect([nobody.out, nobody.err]).toEqual(['', '']);
  expect(Date.now() - from).toBeLessThan(1500);

  let came = 0;
  const pipe = await listening((s) => { came++; s.destroy(); });
  for (const env of [{}, { ATELIER_TERMINAL_ID: 'x"},{' }]) {
    const t = start('ask', pipe, env);
    t.p.stdin.end('{}');
    expect(await t.code).toBe(0);
    expect(t.out).toBe('');
  }
  // Nor does it go anywhere but to a pipe of this machine.
  const file = join(mkdtempSync(join(tmpdir(), 'atl-line-')), 'mine.txt');
  writeFileSync(file, 'as it was');
  for (const [mode, where] of [['ask', file], ['line', file], ['other', pipe]] as const) {
    const t = start(mode, where);
    t.p.stdin.end('{}');
    await t.code;
    expect(t.out).toBe('');
  }
  expect(readFileSync(file, 'utf8')).toBe('as it was');
  expect(came).toBe(0);
}, 20_000);

test.runIf(isWin)('a pipe with our name that someone else made is left alone', async () => {
  // One of Windows' own, made by another account than this one.
  const t = start('line', '\\\\.\\pipe\\eventlog');
  t.p.stdin.write('hello\n');
  expect(await t.code).toBe(2);
  expect(t.out).toBe('');
}, 20_000);
