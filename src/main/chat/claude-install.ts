// What there is to know of the Claude Code on this Mac before a session starts with the chat's bridge: its version, and
// whether an organization's settings let a session bring a plugin of its own. Read from files: nothing is started for it.
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const INSTALLED = [/\/claude\/versions\/(\d+\.\d+\.\d+)$/, /\/Caskroom\/claude-code[^/]*\/(\d+\.\d+\.\d+)\/claude$/];
const PACKAGE = /\/@anthropic-ai\/claude-code[\w-]*$/;

/** The version of the program at `bin`; null when it can't be told. */
export async function installedVersion(bin: string | null): Promise<string | null> {
  const real = bin === null ? null : await realpath(bin).catch(() => null);
  if (real === null) return null;
  for (const at of INSTALLED) { const m = at.exec(real); if (m) return m[1]!; }
  const home = [dirname(real), dirname(dirname(real))].find((dir) => PACKAGE.test(dir));
  if (!home) return null;
  try {
    const { version } = JSON.parse(await readFile(join(home, 'package.json'), 'utf8')) as { version?: unknown };
    return /^\d+\.\d+\.\d+$/.exec(String(version))?.[0] ?? null;
  } catch { return null; }
}

/** `refused`: Claude Code would not start with one; `commands`: its commands run, its modules don't. */
export type ManagedPlugins = 'free' | 'commands' | 'refused';

const SYSTEM = '/Library/Application Support/ClaudeCode', PREFERENCES = 'com.anthropic.claudecode.plist';
/** A setting that is there and isn't off. In a property list its value is far from its name: there, its name is enough. */
const isOn = (text: string, name: string) => new RegExp(`${name}(?!"\\s*:\\s*false)`).test(text);

export async function managedPlugins(o: { read(path: string): Promise<string>; list(dir: string): Promise<string[]>; user: string; configDir: string }): Promise<ManagedPlugins> {
  const more = `${SYSTEM}/managed-settings.d`;
  const files = [
    `${SYSTEM}/managed-settings.json`, ...(await o.list(more).catch(() => [])).filter((name) => name.endsWith('.json')).map((name) => `${more}/${name}`),
    `/Library/Managed Preferences/${PREFERENCES}`, `/Library/Managed Preferences/${o.user}/${PREFERENCES}`,
    // What the organization's own server said the last time.
    `${o.configDir}/remote-settings.json`
  ];
  const texts = await Promise.all(files.map((path) => o.read(path).catch(() => '')));
  if (texts.some((t) => isOn(t, 'disableSideloadFlags'))) return 'refused';
  return texts.some((t) => isOn(t, 'allowManagedModsOnly')) ? 'commands' : 'free';
}
