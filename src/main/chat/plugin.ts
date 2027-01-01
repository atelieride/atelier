// The chat's bridge: a plugin of Claude Code's, given to the sessions Atelier starts. Its folder is written once and read
// only: Claude Code reloads a plugin whose files change, and an update of the app must not touch the sessions running.
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { compareVersions } from '@shared/limit-pause';
import { pathStyle } from '@shared/platform';
import { shellQuote } from '@shared/shell';
import module from './plugin/register.js?raw';
import { signOf } from './sock';

/** `full`: the whole bridge. `hook`: requests alone, for a Claude Code that would complain about the rest. */
export type Kind = 'full' | 'hook';
/** The first Claude Code that loads all of it. */
const FULL_SINCE = '2.1.339';
/** The first that starts a hook's program by itself, its arguments beside it. */
const NO_SHELL_SINCE = '2.1.139';

/** Null: neither. On Windows a hook's command would go through whatever shell there is, unless none is needed. */
export function kindFor(version: string | null): Kind | null {
  if (version !== null && compareVersions(version, FULL_SINCE) >= 0) return 'full';
  return version !== null && pathStyle() === 'win32' && compareVersions(version, NO_SHELL_SINCE) < 0 ? null : 'hook';
}

/** A request waits for as long as its person does. */
const A_DAY = 86_400;
/** A folder stays for so long after a session was last started with it: its command may be run again by hand. */
const A_WEEK = 7 * A_DAY * 1000;

/** What speaks with Atelier: only the whole bridge has it. */
const MODULE = 'hooks/register.js';
/** Windows has no nc: what speaks there is a program of Atelier's (native/atelier-line.c), in the plugin's own folder. */
const LINE = 'bin/atelier-line.exe';

/** `sign`: what is there while Atelier listens. `line`: where that program is; null: it is macOS's own. */
function filesOf(kind: Kind, sock: string, sign: string, line: string | null): Record<string, string> {
  // Whose it is, then the request as Claude Code gives it; what comes back is the answer. With nobody there: nothing, and it asks in its terminal.
  const ask = line === null
    ? { command: `{ printf '{"ask":1,"terminal":"%s"}\\n' "$ATELIER_TERMINAL_ID"; cat; } | /usr/bin/nc -U ${shellQuote(sock)} 2>/dev/null || true` }
    : { command: line, args: ['ask', sock] };
  // A plan has an entry of its own: that is how Claude Code knows plans are looked at elsewhere, and doesn't open its own view of them.
  const PermissionRequest = ['ExitPlanMode', '^(?!ExitPlanMode$).*'].map((matcher) => ({ matcher, hooks: [{ type: 'command', ...ask, timeout: A_DAY }] }));
  const json = (o: object) => `${JSON.stringify(o, null, 2)}\n`;
  const given: Record<string, unknown> = { LINE: line === null ? ['/usr/bin/nc', '-U', sock] : [line, 'line', sock], SIGN: sign };
  return {
    '.claude-plugin/plugin.json': json({ name: 'atelier-chat', version: '1.0.0', description: 'Lets Atelier’s chat follow this session.', author: { name: 'Atelier' } }),
    'hooks/hooks.json': json({ ...(kind === 'full' ? { modules: ['./register.js'] } : {}), hooks: { PermissionRequest } }),
    ...(kind === 'full' ? { [MODULE]: module.replace(/^const (LINE|SIGN) = .*$/gm, (_, name: string) => `const ${name} = ${JSON.stringify(given[name])};`) } : {})
  };
}

export class BridgePlugin {
  readonly #root: string;
  /** The folders of the sessions started from here: in use, whoever knows it by now. */
  readonly #given = new Set<string>();
  /** One thing at a time: whoever asks for a folder while it is being made finds it made. */
  #last: Promise<unknown> = Promise.resolve();

  /** `program`: on Windows, the one that speaks for it, to be copied; null: macOS's own does. */
  constructor(private readonly home: string, private readonly sock: string, private readonly program: string | null = null) { this.#root = join(home, 'chat'); }

  /** The folder to start a session with. */
  dir(kind: Kind): Promise<string> {
    return this.#then(async () => {
      const program = this.program === null ? null : await readFile(this.program), sign = signOf(this.home, this.sock);
      // By what is in it. Its own name is in it too, on Windows: there, by the rest.
      const name = createHash('sha256').update(JSON.stringify(filesOf(kind, this.sock, sign, program && ''))).update(program ?? '').digest('hex').slice(0, 12);
      for (let nth = 0; ; nth++) {
        const dir = join(this.#root, `plugin-${name}${nth === 0 ? '' : `-${nth}`}`), files: Files = { ...filesOf(kind, this.sock, sign, program && join(dir, LINE)), ...(program ? { [LINE]: program } : {}) };
        this.#given.add(dir);
        if (await isWhole(dir, files)) {
          await utimes(dir, new Date(), new Date()).catch(() => {});
          return dir;
        }
        await mkdir(this.#root, { recursive: true, mode: 0o700 });
        await chmod(this.#root, 0o700);
        const fresh = `${dir}.${randomBytes(4).toString('hex')}.new`;
        for (const [path, what] of Object.entries(files)) {
          await mkdir(dirname(join(fresh, path)), { recursive: true, mode: 0o700 });
          await writeFile(join(fresh, path), what, { mode: 0o400 });
        }
        for (const inside of new Set(Object.keys(files).map((path) => dirname(path)))) await chmod(join(fresh, inside), 0o500);
        await chmod(fresh, 0o500);
        try { await remove(dir); } catch (e) {
          if (pathStyle() !== 'win32') throw e;
          // Something runs from it: another beside it.
          await remove(fresh);
          continue;
        }
        await renamed(fresh, dir);
        return dir;
      }
    });
  }

  /** The one of that name, if the whole bridge is in it. */
  async full(name: string): Promise<string | null> {
    const dir = join(this.#root, name);
    return stat(join(dir, MODULE)).then(() => dir, () => null);
  }

  /** The folders nothing runs from any more go; `keep`, those of the sessions that were there before. */
  sweep(keep: ReadonlySet<string>): Promise<void> {
    return this.#then(async () => {
      const there = (await readdir(this.#root).catch(() => [])).filter((name) => name.startsWith('plugin-')).map((name) => join(this.#root, name));
      for (const dir of there) {
        if (keep.has(dir) || this.#given.has(dir)) continue;
        const { mtimeMs } = await stat(dir).catch(() => ({ mtimeMs: Infinity }));
        // Windows keeps one something runs from after all: the others go.
        if (Date.now() - mtimeMs > A_WEEK) await remove(dir).catch(() => {});
      }
    });
  }

  #then<T>(what: () => Promise<T>): Promise<T> {
    const done = this.#last.then(what);
    this.#last = done.catch(() => {});
    return done;
  }
}

type Files = Record<string, string | Buffer>;

/** What Claude Code writes in a folder with a module, for whoever edits it. On macOS it can't: the folder is read only. */
const TYPES = /^(tsconfig\.json$|\.claude-plugin[\\/]types[\\/])/;

/** All of its files, as they were written, and none beside them that Claude Code would load. */
async function isWhole(dir: string, files: Files): Promise<boolean> {
  try {
    const there = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => !e.isDirectory() && !TYPES.test(relative(dir, join(e.parentPath, e.name))));
    if (there.length !== Object.keys(files).length) return false;
    for (const [path, what] of Object.entries(files)) if (!(await readFile(join(dir, path))).equals(Buffer.from(what))) return false;
    return true;
  } catch { return false; }
}

/** On Windows an antivirus holds what has just been written, for a moment. */
async function renamed(from: string, to: string): Promise<void> {
  for (let left = pathStyle() === 'win32' ? 20 : 0; ; left--) {
    try { await rename(from, to); return; } catch (e) { if (left === 0) throw e; }
    await new Promise((r) => { setTimeout(r, 50); });
  }
}

/** All of it or nothing: on Windows a folder that something runs from can't be moved, and stays as it is. */
async function remove(dir: string): Promise<void> {
  const old = `${dir}.${randomBytes(4).toString('hex')}.old`;
  try { await rename(dir, old); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  // What is read only is first made one's own again.
  const folders = (await readdir(old, { recursive: true, withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => join(e.parentPath, e.name));
  for (const f of [old, ...folders]) await chmod(f, 0o700);
  await rm(old, { recursive: true, force: true });
}
