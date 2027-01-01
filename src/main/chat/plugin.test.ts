import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { posixOnly, posixRel, posixTest, winTest } from '../../../tests/support/platform';
import { BridgePlugin, kindFor } from './plugin';

/** How many times more a folder just written can't take its place, and the folder that can't be moved at all. */
const held = vi.hoisted(() => ({ times: 0, dir: '' }));
vi.mock('node:fs/promises', async (real) => {
  const fs = await real<typeof import('node:fs/promises')>();
  return { ...fs, rename: (from: string, to: string) => (from === held.dir || (from.endsWith('.new') && held.times-- > 0) ? Promise.reject(Object.assign(new Error('EPERM: held'), { code: 'EPERM' })) : fs.rename(from, to)) };
});

const home = (name = 'home') => { const h = join(mkdtempSync(join(tmpdir(), 'atl-plug-')), name); mkdirSync(h); return h; };
const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => posixRel(dir, join(e.parentPath, e.name))).sort();
const text = (...at: string[]) => readFileSync(join(...at), 'utf8');
const aged = (days: number, ...dirs: string[]) => { const then = new Date(Date.now() - days * 86_400_000); for (const dir of dirs) utimesSync(dir, then, then); };

describe('which of its two folders a Claude Code is given', () => {
  it('the whole bridge from the version that can load it, the requests alone before it or when the version isn’t known', () => {
    expect(['2.1.100', '2.1.338', null, '2.1.339', '2.1.358', '2.2.0', '3.0.0'].map(kindFor)).toEqual(['hook', 'hook', 'hook', 'full', 'full', 'full', 'full']);
  });

  it('on Windows neither before the version that starts a hook’s program without a shell', () => {
    initPlatform('win32');
    expect(['2.1.100', '2.1.138', '2.1.139', '2.1.338', null, '2.1.339'].map(kindFor)).toEqual([null, null, 'hook', 'hook', 'hook', 'full']);
  });
  afterEach(resetPlatformForTests);
});

describe('the plugin’s folder', () => {
  it('holds what Claude Code reads of it, and nothing else', async () => {
    const h = home(), dir = await new BridgePlugin(h, join(h, 'chat.sock')).dir('full');
    expect(files(dir)).toEqual(['.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/register.js']);
    expect(JSON.parse(text(dir, '.claude-plugin/plugin.json'))).toMatchObject({ name: 'atelier-chat', author: { name: 'Atelier' } });
    const hooks = JSON.parse(text(dir, 'hooks/hooks.json')) as { modules: string[]; hooks: Record<string, { matcher: string; hooks: { type: string; timeout: number }[] }[]> };
    expect(hooks.modules).toEqual(['./register.js']);
    expect(Object.keys(hooks.hooks)).toEqual(['PermissionRequest']);
    // The plan has an entry of its own: that is how Claude Code knows it is looked at elsewhere.
    expect(hooks.hooks.PermissionRequest!.map((e) => e.matcher)).toEqual(['ExitPlanMode', '^(?!ExitPlanMode$).*']);
    expect(hooks.hooks.PermissionRequest!.map((e) => e.hooks.map((k) => [k.type, k.timeout]))).toEqual([[['command', 86400]], [['command', 86400]]]);
    // The module knows where Atelier listens, and how to see that it does.
    expect(text(dir, 'hooks/register.js')).toContain(`\nconst LINE = ${JSON.stringify(['/usr/bin/nc', '-U', join(h, 'chat.sock')])};\n`);
    expect(text(dir, 'hooks/register.js')).toContain(`\nconst SIGN = ${JSON.stringify(join(h, 'chat.sock'))};\n`);
    expect(text(dir, 'hooks/register.js')).not.toContain('ATELIER_CHAT_SOCK');
  });

  it('for an older Claude Code has the requests alone', async () => {
    const h = home(), dir = await new BridgePlugin(h, join(h, 'chat.sock')).dir('hook');
    expect(files(dir)).toEqual(['.claude-plugin/plugin.json', 'hooks/hooks.json']);
    expect(Object.keys(JSON.parse(text(dir, 'hooks/hooks.json')) as object)).toEqual(['hooks']);
  });

  it('is found again by its name, if the whole bridge is in it', async () => {
    const h = home(), plugin = new BridgePlugin(h, join(h, 'chat.sock')), [full, hook] = [await plugin.dir('full'), await plugin.dir('hook')];
    expect(await Promise.all([full, hook, 'plugin-ffffffffffff'].map((dir) => plugin.full(basename(dir))))).toEqual([full, null, null]);
  });

  it('is named by what it holds: the same for the same, another for anything else', async () => {
    const h = home(), sock = join(h, 'chat.sock'), first = await new BridgePlugin(h, sock).dir('full');
    expect(dirname(first)).toBe(join(h, 'chat'));
    expect(basename(first)).toMatch(/^plugin-[0-9a-f]{12}$/);
    expect(await new BridgePlugin(h, sock).dir('full')).toBe(first);
    const others = [await new BridgePlugin(h, sock).dir('hook'), await new BridgePlugin(h, join(h, 'other.sock')).dir('full')];
    expect(new Set([first, ...others]).size).toBe(3);
  });

  posixTest('is read only, in a folder nobody else reads', async () => {
    const h = home(), dir = await new BridgePlugin(h, join(h, 'chat.sock')).dir('full');
    expect(mode(dirname(dir))).toBe('700');
    expect([dir, join(dir, 'hooks'), join(dir, '.claude-plugin')].map(mode)).toEqual(['500', '500', '500']);
    expect(files(dir).map((f) => mode(join(dir, f)))).toEqual(['400', '400', '400']);
  });

  it('is left as it is while it is whole, and made again when it isn’t', async () => {
    const h = home(), plugin = new BridgePlugin(h, join(h, 'chat.sock')), dir = await plugin.dir('full'), made = () => statSync(dir).ino;
    const first = made(), whole = text(dir, 'hooks/register.js');
    expect(await plugin.dir('full')).toBe(dir);
    expect(made()).toBe(first);

    const open = () => { for (const d of [dir, join(dir, 'hooks')]) chmodSync(d, 0o700); chmodSync(join(dir, 'hooks/register.js'), 0o600); };
    open();
    writeFileSync(join(dir, 'hooks/register.js'), `${whole}\n// added`);
    expect(await plugin.dir('full')).toBe(dir);
    expect(text(dir, 'hooks/register.js')).toBe(whole);

    open();
    writeFileSync(join(dir, 'hooks/extra.js'), '');
    await plugin.dir('full');
    expect(files(dir)).toEqual(['.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/register.js']);
    // Nothing is left beside it.
    expect(readdirSync(join(h, 'chat'))).toEqual([basename(dir)]);
  });

  it('is still whole with what Claude Code writes there for who edits a module, where it can', async () => {
    const h = home(), plugin = new BridgePlugin(h, join(h, 'chat.sock')), dir = await plugin.dir('full'), first = statSync(dir).ino;
    for (const d of [dir, join(dir, '.claude-plugin')]) chmodSync(d, 0o700);
    for (const [path, what] of [['tsconfig.json', '{ "extends": "./.claude-plugin/types/tsconfig.json" }'], ['.claude-plugin/types/.gitignore', '*'], ['.claude-plugin/types/claude-code/index.d.ts', 'export {};']] as const) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), what);
    }
    expect(await plugin.dir('full')).toBe(dir);
    expect(statSync(dir).ino).toBe(first);
    expect(files(dir)).toHaveLength(6);
    // Anything else there is something it would load.
    writeFileSync(join(dir, '.mcp.json'), '{}');
    expect(await plugin.dir('full')).toBe(dir);
    expect(files(dir)).toEqual(['.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/register.js']);
  });

  it('is made once for those who ask together', async () => {
    const h = home(), plugin = new BridgePlugin(h, join(h, 'chat.sock'));
    const all = await Promise.all([plugin.dir('full'), plugin.dir('full'), plugin.dir('hook'), plugin.dir('full')]);
    expect(new Set(all).size).toBe(2);
    expect(readdirSync(join(h, 'chat')).sort()).toEqual([...new Set(all)].map((d) => basename(d)).sort());
  });

  it('that couldn’t be made is made the next time', async () => {
    const h = home(), plugin = new BridgePlugin(h, join(h, 'chat.sock'));
    writeFileSync(join(h, 'chat'), 'in its place');
    await expect(plugin.dir('full')).rejects.toThrow();
    rmSync(join(h, 'chat'));
    expect(files(await plugin.dir('full'))).toHaveLength(3);
  });

  it('goes when nothing runs from it any more, a week after a session was last started with it', async () => {
    const h = home(), now = new BridgePlugin(h, join(h, 'chat.sock')), before = new BridgePlugin(h, join(h, 'before.sock'));
    const [inUse, unused, other] = [await before.dir('full'), await before.dir('hook'), await now.dir('full')];
    const half = join(h, 'chat', 'plugin-0123456789ab.1f2e3d4c.new'), others = join(h, 'chat', 'others');
    for (const dir of [half, others]) mkdirSync(dir);
    writeFileSync(join(h, 'chat', 'bridges.json'), '{}');
    // Its command may be run again by hand, from the shell's history: nothing knows of that Claude.
    aged(6.9, inUse, unused, other, half, others);
    await now.sweep(new Set([inUse]));
    expect(readdirSync(join(h, 'chat'))).toHaveLength(6);
    aged(7.1, inUse, unused, other, half, others);
    await now.sweep(new Set([inUse]));
    expect(readdirSync(join(h, 'chat')).sort()).toEqual(['bridges.json', 'others', basename(inUse), basename(other)].sort());
    expect(await before.dir('hook')).toBe(unused);
    // Started with again, it is as new.
    aged(8, inUse, other);
    expect(await new BridgePlugin(h, join(h, 'before.sock')).dir('full')).toBe(inUse);
    await new BridgePlugin(h, join(h, 'third.sock')).sweep(new Set());
    expect(readdirSync(join(h, 'chat')).sort()).toEqual(['bridges.json', 'others', basename(inUse), basename(unused)].sort());
    // With nothing there yet there is nothing to do.
    await new BridgePlugin(home(), 'x').sweep(new Set());
  });
});

describe('the plugin’s folder on Windows', () => {
  const PIPE = '\\\\.\\pipe\\atelier-0123456789abcdef-chat';
  const program = (...bytes: number[]) => { const at = join(mkdtempSync(join(tmpdir(), 'atl-line-')), 'atelier-line.exe'); writeFileSync(at, Buffer.from([0x4d, 0x5a, 0, 0xff, ...bytes])); return at; };

  it('takes along the program its sessions speak through, started as it is: a path is never read by a shell', async () => {
    const h = home("it's $(id) & 100%"), from = program(1), dir = await new BridgePlugin(h, PIPE, from).dir('full'), line = join(dir, 'bin', 'atelier-line.exe');
    expect(files(dir)).toEqual(['.claude-plugin/plugin.json', 'bin/atelier-line.exe', 'hooks/hooks.json', 'hooks/register.js']);
    expect(readFileSync(line).equals(readFileSync(from))).toBe(true);
    const { hooks } = JSON.parse(text(dir, 'hooks/hooks.json')) as { hooks: { PermissionRequest: { matcher: string; hooks: unknown[] }[] } };
    const ask = { type: 'command', command: line, args: ['ask', PIPE], timeout: 86400 };
    expect(hooks.PermissionRequest).toEqual([{ matcher: 'ExitPlanMode', hooks: [ask] }, { matcher: '^(?!ExitPlanMode$).*', hooks: [ask] }]);
    expect(text(dir, 'hooks/register.js')).toContain(`\nconst LINE = ${JSON.stringify([line, 'line', PIPE])};\n`);
    expect(text(dir, 'hooks/register.js')).toContain(`\nconst SIGN = ${JSON.stringify(join(h, 'chat', 'listening'))};\n`);
    expect(files(await new BridgePlugin(h, PIPE, from).dir('hook'))).toEqual(['.claude-plugin/plugin.json', 'bin/atelier-line.exe', 'hooks/hooks.json']);
  });

  it('is another when the program is', async () => {
    const h = home(), one = await new BridgePlugin(h, PIPE, program(1)).dir('full');
    expect(await new BridgePlugin(h, PIPE, program(1)).dir('full')).toBe(one);
    expect(await new BridgePlugin(h, PIPE, program(2)).dir('full')).not.toBe(one);
    // The one there isn't that program any more.
    const there = join(one, 'bin', 'atelier-line.exe');
    chmodSync(join(one, 'bin'), 0o700);
    chmodSync(there, 0o600);
    writeFileSync(there, Buffer.from([0x4d, 0x5a, 0, 0xfe, 1]));
    expect(await new BridgePlugin(h, PIPE, program(1)).dir('full')).toBe(one);
    expect([...readFileSync(there)]).toEqual([0x4d, 0x5a, 0, 0xff, 1]);
  });

  it('isn’t made without it', async () => {
    const h = home();
    await expect(new BridgePlugin(h, PIPE, join(h, 'atelier-line.exe')).dir('full')).rejects.toThrow('ENOENT');
    expect(readdirSync(h)).toEqual([]);
  });

  it('waits for who looks at what has just been written there, an antivirus', async () => {
    const h = home();
    held.times = 2;
    await expect(new BridgePlugin(h, 'x').dir('hook')).rejects.toThrow('EPERM');
    initPlatform('win32');
    held.times = 3;
    expect(files(await new BridgePlugin(h, PIPE, program(1)).dir('hook'))).toHaveLength(3);
    held.times = 1000;
    await expect(new BridgePlugin(home(), PIPE, program(1)).dir('hook')).rejects.toThrow('EPERM');
    held.times = 0;
  });

  it('one that isn’t whole and can’t be taken away stays as it is: another takes its place', async () => {
    initPlatform('win32');
    const h = home(), plugin = new BridgePlugin(h, PIPE, program(1)), dir = await plugin.dir('full');
    chmodSync(dir, 0o700);
    writeFileSync(join(dir, '.mcp.json'), '{}');
    held.dir = dir;
    const other = await plugin.dir('full');
    expect(basename(other)).toBe(`${basename(dir)}-1`);
    expect(files(other)).toEqual(['.claude-plugin/plugin.json', 'bin/atelier-line.exe', 'hooks/hooks.json', 'hooks/register.js']);
    expect(text(other, 'hooks/register.js')).toContain(JSON.stringify(join(other, 'bin', 'atelier-line.exe')));
    expect(files(dir)).toHaveLength(5);
    expect(await plugin.dir('full')).toBe(other);
    expect(readdirSync(join(h, 'chat')).sort()).toEqual([basename(dir), basename(other)]);
    // Neither goes while Atelier runs; with nothing running from it any more, the first is made whole again.
    await plugin.sweep(new Set());
    held.dir = '';
    expect(await plugin.dir('full')).toBe(dir);
    expect(files(dir)).toHaveLength(4);
    // On macOS nothing is in the way: whatever keeps it there is told.
    initPlatform('darwin');
    const mac = await new BridgePlugin(h, 'x').dir('hook');
    chmodSync(mac, 0o700);
    writeFileSync(join(mac, '.mcp.json'), '{}');
    held.dir = mac;
    await expect(new BridgePlugin(h, 'x').dir('hook')).rejects.toThrow('EPERM');
  });
  afterEach(() => { Object.assign(held, { times: 0, dir: '' }); resetPlatformForTests(); });

  winTest('one that something still runs from stays whole, and the others go', async () => {
    const h = home(), there = ['plugin-a', 'plugin-b'].map((name) => join(h, 'chat', name)) as [string, string];
    for (const dir of there) { mkdirSync(join(dir, 'bin'), { recursive: true }); mkdirSync(join(dir, 'a')); writeFileSync(join(dir, 'a', 'file'), ''); }
    aged(8, ...there);
    const p = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { cwd: join(there[0], 'bin') });
    try {
      await new Promise((r) => p.stdout.once('data', r));
      await new BridgePlugin(h, PIPE, program(1)).sweep(new Set());
      expect(readdirSync(join(h, 'chat'))).toEqual(['plugin-a']);
      expect(files(there[0])).toEqual(['a/file']);
    } finally {
      p.kill();
      await new Promise((r) => p.once('close', r));
    }
    aged(8, there[0]);
    await new BridgePlugin(h, PIPE, program(1)).sweep(new Set());
    expect(readdirSync(join(h, 'chat'))).toEqual([]);
  });
});

posixOnly('a request’s own line', () => {
  let over: (() => void) | null = null;
  afterEach(() => { over?.(); over = null; });
  const run = (command: string, input: string) => new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const p = spawn('/bin/sh', ['-c', command], { env: { PATH: '/usr/bin:/bin', ATELIER_TERMINAL_ID: '1b2c' } });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => done({ code, out, err }));
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
  const commandOf = (dir: string) => (JSON.parse(text(dir, 'hooks/hooks.json')) as { hooks: { PermissionRequest: { hooks: { command: string }[] }[] } }).hooks.PermissionRequest[0]!.hooks[0]!.command;
  // A name no shell should ever read as anything else. Short: a socket's path has little room (103 bytes, 72 of which may be the run's folder).
  const odd = () => { const h = join(mkdtempSync(join(tmpdir(), 'p')), `$(id) '"`); mkdirSync(h); return h; };

  it('says whose it is, then the request; what comes back is the answer', async () => {
    const h = odd(), sock = join(h, 'c.sock'), heard: string[] = [];
    const server = createServer({ allowHalfOpen: true }, (s) => { let all = ''; s.on('data', (d) => { all += d; }); s.on('end', () => { heard.push(all); s.end('{"answer":1}'); }); });
    await new Promise<void>((up) => { server.listen(sock, up); });
    over = () => server.close();
    const dir = await new BridgePlugin(h, sock).dir('full'), request = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'echo "$HOME" \\ \'è\'' } });
    expect(await run(commandOf(dir), request)).toEqual({ code: 0, out: '{"answer":1}', err: '' });
    expect(heard).toEqual([`{"ask":1,"terminal":"1b2c"}\n${request}`]);
  });

  it('with nobody there says nothing, and Claude asks as it always has', async () => {
    const h = odd(), dir = await new BridgePlugin(h, join(h, 'c.sock')).dir('hook');
    expect(await run(commandOf(dir), '{}')).toEqual({ code: 0, out: '', err: '' });
  });
});
