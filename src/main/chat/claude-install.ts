// What there is to know of the Claude Code on this computer before a session starts with the chat's bridge: its version,
// and whether an organization's settings let a session bring a plugin of its own. Read from files: nothing is started for it.
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { pathStyle } from '@shared/platform';
import { exeInfo } from './exe-version';

const INSTALLED = [/\/claude\/versions\/(\d+\.\d+\.\d+)$/, /\/Caskroom\/claude-code[^/]*\/(\d+\.\d+\.\d+)\/claude$/];
const PACKAGE = /\/@anthropic-ai\/claude-code[\w-]*$/;

/** The version of the program at `bin`; null when it can't be told. `leads`: whether a stand-in may lead to another one. */
export async function installedVersion(bin: string | null, leads = true): Promise<string | null> {
  const real = bin === null ? null : await realpath(bin).catch(() => null);
  if (real === null) return null;
  const slashed = (path: string) => path.split(sep).join('/');
  for (const at of INSTALLED) { const m = at.exec(slashed(real)); if (m) return m[1]!; }
  const home = [dirname(real), dirname(dirname(real))].find((dir) => PACKAGE.test(slashed(dir)));
  if (!home) {
    // Windows: the program is a copy, wherever it is. Scoop puts a small one in its place, with the way to it in a file beside.
    const says = await exeInfo(real);
    if (says?.product === 'Claude Code') return says.version;
    const shim = leads && says ? await readFile(real.replace(/\.exe$/i, '.shim'), 'utf8').catch(() => '') : '';
    return installedVersion(/^path\s*=\s*"([^"]+)"/m.exec(shim)?.[1] ?? null, false);
  }
  try {
    const { version } = JSON.parse(await readFile(join(home, 'package.json'), 'utf8')) as { version?: unknown };
    return /^\d+\.\d+\.\d+$/.exec(String(version))?.[0] ?? null;
  } catch { return null; }
}

/** `refused`: Claude Code would not start with one; `commands`: its commands run, its modules don't. */
export type ManagedPlugins = 'free' | 'commands' | 'refused';

const MACS = '/Library/Application Support/ClaudeCode', PREFERENCES = 'com.anthropic.claudecode.plist';
/** Windows' registry may say the same (Policies\\ClaudeCode): that isn't read, and a start refused for it is made again. */
const WINDOWS = 'C:\\Program Files\\ClaudeCode';
/** A setting that is there and isn't off. In a property list its value is far from its name: there, its name is enough. */
const isOn = (text: string, name: string) => new RegExp(`${name}(?!"\\s*:\\s*false)`).test(text);

export async function managedPlugins(o: { read(path: string): Promise<string>; list(dir: string): Promise<string[]>; user: string; configDir: string }): Promise<ManagedPlugins> {
  const windows = pathStyle() === 'win32', [system, slash] = windows ? [WINDOWS, '\\'] : [MACS, '/'], more = `${system}${slash}managed-settings.d`;
  const files = [
    `${system}${slash}managed-settings.json`, ...(await o.list(more).catch(() => [])).filter((name) => name.endsWith('.json')).map((name) => `${more}${slash}${name}`),
    ...(windows ? [] : [`/Library/Managed Preferences/${PREFERENCES}`, `/Library/Managed Preferences/${o.user}/${PREFERENCES}`]),
    // What the organization's own server said the last time.
    `${o.configDir}/remote-settings.json`
  ];
  const texts = await Promise.all(files.map((path) => o.read(path).catch(() => '')));
  if (texts.some((t) => isOn(t, 'disableSideloadFlags'))) return 'refused';
  return texts.some((t) => isOn(t, 'allowManagedModsOnly')) ? 'commands' : 'free';
}
