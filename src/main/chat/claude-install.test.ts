import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { afterEach, describe, expect, it } from 'vitest';
import { windowsExe } from '../../../tests/support/windows-exe';
import { installedVersion, managedPlugins } from './claude-install';

const folder = () => mkdtempSync(join(tmpdir(), 'atl-claude-'));
/** A program at `at` in a folder, and what leads to it. */
function program(at: string, files: Record<string, string | Buffer> = {}): string {
  const root = folder();
  for (const [path, text] of Object.entries<string | Buffer>({ [at]: '', ...files })) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  symlinkSync(join(root, at), join(root, 'claude'));
  return join(root, 'claude');
}

describe('the version of the Claude Code that is installed', () => {
  it('from where it leads, without starting it', async () => {
    expect(await installedVersion(program('share/claude/versions/2.1.358'))).toBe('2.1.358');
    expect(await installedVersion(program('Caskroom/claude-code/2.1.341/claude'))).toBe('2.1.341');
    expect(await installedVersion(program('Caskroom/claude-code@latest/2.1.350/claude'))).toBe('2.1.350');
  });
  it('from its package', async () => {
    const said = JSON.stringify({ name: '@anthropic-ai/claude-code', version: '2.1.340' });
    expect(await installedVersion(program('lib/node_modules/@anthropic-ai/claude-code/cli.js', { 'lib/node_modules/@anthropic-ai/claude-code/package.json': said }))).toBe('2.1.340');
    expect(await installedVersion(program('lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe', { 'lib/node_modules/@anthropic-ai/claude-code/package.json': said }))).toBe('2.1.340');
    expect(await installedVersion(program('lib/node_modules/@anthropic-ai/claude-code-darwin-arm64/claude', { 'lib/node_modules/@anthropic-ai/claude-code-darwin-arm64/package.json': said }))).toBe('2.1.340');
  });
  it('isn’t another program’s, and in doubt isn’t known', async () => {
    const node = 'node/versions/20.11.0/lib/node_modules/@anthropic-ai/claude-code';
    expect(await installedVersion(program(`${node}/cli.js`, { [`${node}/package.json`]: '{ "version": "2.1.344" }' }))).toBe('2.1.344');
    expect(await installedVersion(program(`${node}/cli.js`, { [`${node}/package.json`]: 'not JSON' }))).toBeNull();
    for (const version of ['2', '"next"', 'null']) expect(await installedVersion(program(`${node}/cli.js`, { [`${node}/package.json`]: `{ "version": ${version} }` }))).toBeNull();
    expect(await installedVersion(program('bin/claude-wrapper', { 'bin/package.json': '{ "version": "9.9.9" }' }))).toBeNull();
    expect(await installedVersion(join(folder(), 'nothing'))).toBeNull();
    expect(await installedVersion(null)).toBeNull();
  });
});

describe('the version of the Claude Code that is installed on Windows', () => {
  /** There it is a copy, not a link to its version. */
  const at = (path: string, files: Record<string, string | Buffer>) => { const link = program(path, files); return join(link, '..', path); };
  it('is the one the program says of itself', async () => {
    expect(await installedVersion(at('.local/bin/claude.exe', { '.local/bin/claude.exe': windowsExe() }))).toBe('2.1.358');
    // Claude's desktop app has the same name.
    expect(await installedVersion(at('AnthropicClaude/claude.exe', { 'AnthropicClaude/claude.exe': windowsExe({ product: 'Claude' }) }))).toBeNull();
    expect(await installedVersion(at('bin/claude.exe', { 'bin/claude.exe': 'MZ' }))).toBeNull();
  });
  it('or the one Scoop’s stand-in for it leads to', async () => {
    const root = folder(), app = join(root, 'apps', 'claude-code', 'current');
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, 'claude.exe'), windowsExe({ version: [2, 1, 345, 0] }));
    const shim = (text: string) => at('shims/claude.exe', { 'shims/claude.exe': windowsExe({ product: 'shim' }), 'shims/claude.shim': text });
    expect(await installedVersion(shim(`path = "${join(app, 'claude.exe')}"\r\nargs = -x\r\n`))).toBe('2.1.345');
    expect(await installedVersion(shim('path = ""\n'))).toBeNull();
    // One that leads to itself.
    const self = shim('');
    writeFileSync(join(self, '..', 'claude.shim'), `path = "${self}"\n`);
    expect(await installedVersion(self)).toBeNull();
    // What isn't a Windows program has none beside it.
    expect(await installedVersion(at('bin/claude', { 'bin/claude': `path = "${join(app, 'claude.exe')}"\n` }))).toBeNull();
  });
});

describe('what an organization says of the plugins a session brings', () => {
  const says = (files: Record<string, string>, o: { list?: string[] } = {}) => managedPlugins({
    read: (path) => (path in files ? Promise.resolve(files[path]!) : Promise.reject(new Error('ENOENT'))),
    list: () => (o.list ? Promise.resolve(o.list) : Promise.reject(new Error('ENOENT'))), user: 'me', configDir: '/Users/me/.claude'
  });
  const FILE = '/Library/Application Support/ClaudeCode/managed-settings.json';
  it('nothing, when there is nothing', async () => {
    expect(await says({})).toBe('free');
    expect(await says({ [FILE]: '{ "permissions": { "deny": ["WebFetch"] } }' })).toBe('free');
    expect(await says({ [FILE]: '{ "disableSideloadFlags": false }' })).toBe('free');
    expect(await says({ '/Library/Application Support/ClaudeCode/managed-settings.d/notes.txt': 'disableSideloadFlags' }, { list: ['notes.txt'] })).toBe('free');
  });
  it('refused, wherever it says so', async () => {
    const refuses = '{\n  "disableSideloadFlags" : true\n}';
    expect(await says({ [FILE]: refuses })).toBe('refused');
    expect(await says({ '/Library/Application Support/ClaudeCode/managed-settings.d/10-plugins.json': refuses }, { list: ['10-plugins.json', 'notes.txt'] })).toBe('refused');
    expect(await says({ '/Users/me/.claude/remote-settings.json': `{"settings":${refuses}}` })).toBe('refused');
    expect(await says({ '/Library/Managed Preferences/com.anthropic.claudecode.plist': 'bplist00\u00d1\u0001_\u0010\u0014disableSideloadFlags\t\u0008' })).toBe('refused');
    expect(await says({ '/Library/Managed Preferences/me/com.anthropic.claudecode.plist': '<key>disableSideloadFlags</key>\n<true/>' })).toBe('refused');
  });
  it('only commands, when a person’s own modules are kept out', async () => {
    const own = '{ "pluginConfigs": { "cc-plugin-sec-default@builtin": { "options": { "allowManagedModsOnly": true } } } }';
    expect(await says({ [FILE]: own })).toBe('commands');
    expect(await says({ [FILE]: own.replace('true', 'false') })).toBe('free');
    expect(await says({ [FILE]: own, '/Users/me/.claude/remote-settings.json': '{ "disableSideloadFlags": true }' })).toBe('refused');
  });
  it('on Windows from its own places', async () => {
    initPlatform('win32');
    const refuses = '{ "disableSideloadFlags": true }', there = 'C:\\Program Files\\ClaudeCode';
    expect(await says({ [FILE]: refuses, '/Library/Managed Preferences/com.anthropic.claudecode.plist': refuses })).toBe('free');
    expect(await says({ [`${there}\\managed-settings.json`]: refuses })).toBe('refused');
    expect(await says({ [`${there}\\managed-settings.d\\10-plugins.json`]: refuses }, { list: ['10-plugins.json'] })).toBe('refused');
    expect(await says({ '/Users/me/.claude/remote-settings.json': refuses })).toBe('refused');
  });
  afterEach(resetPlatformForTests);
});
