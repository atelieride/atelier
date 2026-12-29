// The chat's bridge: a plugin of Claude Code's, given to the sessions Atelier starts. Its folder is written once and read
// only: Claude Code reloads a plugin whose files change, and an update of the app must not touch the sessions running.
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { compareVersions } from '@shared/limit-pause';
import { shellQuote } from '@shared/shell';
import module from './plugin/register.js?raw';

/** `full`: the whole bridge. `hook`: requests alone, for a Claude Code that would complain about the rest. */
export type Kind = 'full' | 'hook';
/** The first Claude Code that loads all of it. */
const FULL_SINCE = '2.1.339';
export const kindFor = (version: string | null): Kind => (version !== null && compareVersions(version, FULL_SINCE) >= 0 ? 'full' : 'hook');

/** A request waits for as long as its person does. */
const A_DAY = 86_400;

function filesOf(kind: Kind, sock: string): Record<string, string> {
  // Whose it is, then the request as Claude Code gives it; what comes back is the answer. With nobody there: nothing, and it asks in its terminal.
  const command = `{ printf '{"ask":1,"terminal":"%s"}\\n' "$ATELIER_TERMINAL_ID"; cat; } | /usr/bin/nc -U ${shellQuote(sock)} 2>/dev/null || true`;
  // A plan has an entry of its own: that is how Claude Code knows plans are looked at elsewhere, and doesn't open its own view of them.
  const PermissionRequest = ['ExitPlanMode', '^(?!ExitPlanMode$).*'].map((matcher) => ({ matcher, hooks: [{ type: 'command', command, timeout: A_DAY }] }));
  const json = (o: object) => `${JSON.stringify(o, null, 2)}\n`;
  return {
    '.claude-plugin/plugin.json': json({ name: 'atelier-chat', version: '1.0.0', description: 'Lets Atelier’s chat follow this session.', author: { name: 'Atelier' } }),
    'hooks/hooks.json': json({ ...(kind === 'full' ? { modules: ['./register.js'] } : {}), hooks: { PermissionRequest } }),
    ...(kind === 'full' ? { 'hooks/register.js': module.replace("'ATELIER_CHAT_SOCK'", () => JSON.stringify(sock)) } : {})
  };
}

export class BridgePlugin {
  readonly #root: string;
  /** The folders of the sessions started from here: in use, whoever knows it by now. */
  readonly #given = new Set<string>();
  /** One thing at a time: whoever asks for a folder while it is being made finds it made. */
  #last: Promise<unknown> = Promise.resolve();

  constructor(home: string, private readonly sock: string) { this.#root = join(home, 'chat'); }

  /** The folder to start a session with. */
  dir(kind: Kind): Promise<string> {
    return this.#then(async () => {
      const files = filesOf(kind, this.sock), dir = join(this.#root, `plugin-${createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 12)}`);
      this.#given.add(dir);
      if (await isWhole(dir, files)) return dir;
      await mkdir(this.#root, { recursive: true, mode: 0o700 });
      await chmod(this.#root, 0o700);
      const fresh = `${dir}.${randomBytes(4).toString('hex')}.new`;
      for (const [path, text] of Object.entries(files)) {
        await mkdir(dirname(join(fresh, path)), { recursive: true, mode: 0o700 });
        await writeFile(join(fresh, path), text, { mode: 0o400 });
      }
      for (const inside of new Set(Object.keys(files).map((path) => dirname(path)))) await chmod(join(fresh, inside), 0o500);
      await chmod(fresh, 0o500);
      await remove(dir);
      await rename(fresh, dir);
      return dir;
    });
  }

  /** The folders nothing runs from any more go; `keep`, those of the sessions that were there before. */
  sweep(keep: ReadonlySet<string>): Promise<void> {
    return this.#then(async () => {
      const there = (await readdir(this.#root).catch(() => [])).filter((name) => name.startsWith('plugin-')).map((name) => join(this.#root, name));
      for (const dir of there) if (!keep.has(dir) && !this.#given.has(dir)) await remove(dir);
    });
  }

  #then<T>(what: () => Promise<T>): Promise<T> {
    const done = this.#last.then(what);
    this.#last = done.catch(() => {});
    return done;
  }
}

/** All of its files, as they were written, and none beside them. */
async function isWhole(dir: string, files: Record<string, string>): Promise<boolean> {
  try {
    const there = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => !e.isDirectory());
    if (there.length !== Object.keys(files).length) return false;
    for (const [path, text] of Object.entries(files)) if (await readFile(join(dir, path), 'utf8') !== text) return false;
    return true;
  } catch { return false; }
}

/** What is read only is first made one's own again. */
async function remove(dir: string): Promise<void> {
  const folders = await readdir(dir, { recursive: true, withFileTypes: true }).then((all) => all.filter((e) => e.isDirectory()).map((e) => join(e.parentPath, e.name)), () => null);
  if (folders === null) return;
  for (const f of [dir, ...folders]) await chmod(f, 0o700);
  await rm(dir, { recursive: true, force: true });
}
