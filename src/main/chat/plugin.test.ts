import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BridgePlugin, kindFor } from './plugin';

const home = (name = 'home') => { const h = join(mkdtempSync(join(tmpdir(), 'atl-plug-')), name); mkdirSync(h); return h; };
const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
const files = (dir: string, under = ''): string[] => readdirSync(join(dir, under), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(dir, join(under, e.name)) : [join(under, e.name)])).sort();
const text = (...at: string[]) => readFileSync(join(...at), 'utf8');

describe('which of its two folders a Claude Code is given', () => {
  it('the whole bridge from the version that can load it, the requests alone before it or when the version isn’t known', () => {
    expect(['2.1.200', '2.1.338', null, '2.1.339', '2.1.358', '2.2.0', '3.0.0'].map(kindFor)).toEqual(['hook', 'hook', 'hook', 'full', 'full', 'full', 'full']);
  });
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
    // The module knows where Atelier listens.
    expect(text(dir, 'hooks/register.js')).toContain(`const SOCK = ${JSON.stringify(join(h, 'chat.sock'))}`);
    expect(text(dir, 'hooks/register.js')).not.toContain('ATELIER_CHAT_SOCK');
  });

  it('for an older Claude Code has the requests alone', async () => {
    const h = home(), dir = await new BridgePlugin(h, join(h, 'chat.sock')).dir('hook');
    expect(files(dir)).toEqual(['.claude-plugin/plugin.json', 'hooks/hooks.json']);
    expect(Object.keys(JSON.parse(text(dir, 'hooks/hooks.json')) as object)).toEqual(['hooks']);
  });

  it('is named by what it holds: the same for the same, another for anything else', async () => {
    const h = home(), sock = join(h, 'chat.sock'), first = await new BridgePlugin(h, sock).dir('full');
    expect(dirname(first)).toBe(join(h, 'chat'));
    expect(basename(first)).toMatch(/^plugin-[0-9a-f]{12}$/);
    expect(await new BridgePlugin(h, sock).dir('full')).toBe(first);
    const others = [await new BridgePlugin(h, sock).dir('hook'), await new BridgePlugin(h, join(h, 'other.sock')).dir('full')];
    expect(new Set([first, ...others]).size).toBe(3);
  });

  it.skipIf(process.platform === 'win32')('is read only, in a folder nobody else reads', async () => {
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

  it('goes when nothing runs from it any more', async () => {
    const h = home(), now = new BridgePlugin(h, join(h, 'chat.sock')), before = new BridgePlugin(h, join(h, 'before.sock'));
    const [inUse, unused, other] = [await before.dir('full'), await before.dir('hook'), await now.dir('full')];
    mkdirSync(join(h, 'chat', 'plugin-0123456789ab.1f2e3d4c.new'));
    mkdirSync(join(h, 'chat', 'others'));
    writeFileSync(join(h, 'chat', 'bridges.json'), '{}');
    await now.sweep(new Set([inUse]));
    expect(readdirSync(join(h, 'chat')).sort()).toEqual(['bridges.json', 'others', basename(inUse), basename(other)].sort());
    expect(await before.dir('hook')).toBe(unused);
    // With nothing there yet there is nothing to do.
    await new BridgePlugin(home(), 'x').sweep(new Set());
  });
});

describe.skipIf(process.platform === 'win32')('a request’s own line', () => {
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
  // A name no shell should ever read as anything else. Short: a socket's path has little room.
  const odd = () => { const h = join(mkdtempSync('/tmp/atl-'), `it's $(id) "x"`); mkdirSync(h); return h; };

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
