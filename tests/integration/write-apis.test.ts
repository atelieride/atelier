import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { posixRel } from '../support/platform';

// In the main process only fs/write.ts writes to the project.
const mainDir = join(__dirname, '../../src/main');
const files = (d: string): string[] => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
});
const WRITE_API = /\b(writeFile(Sync)?|rename(Sync)?|mkdir(Sync)?|copyFile(Sync)?|cp(Sync)?|rm(Sync)?|rmdir(Sync)?|unlink(Sync)?|chmod(Sync)?|truncate(Sync)?|trashItem|writeFileAtomic|ensureDir)\s*\(/;
// Exceptions outside the project, with folders fixed by the main process (never by the renderer):
// - clipboard-image.ts: images pasted into the terminal or sent by a paired phone, private pngs and jpgs in the user's
//   temp dir (ATELIER_HOME on Windows); those pasted in the chat, in ATELIER_HOME/chat/images
// - only in ATELIER_HOME: the folder and logs (index, daemon-launcher; also atelierd's launchd job plist, 0600 in run/,
//   removed at once, through daemon/launchd.ts), ui-state.json (projects), preferences.json
//   (settings-store; an unreadable one renamed aside, never overwritten), the updates folder (updates-ipc; also removes the `.Atelier-previous.app` rollback copy that its
//   swap helper leaves next to the app, once the new version has started before: updates.ts previousAppToDrop), the dictation model in ATELIER_HOME/models (dictation/model),
//   bash-attributions.json (bash-attributions: the app-side "via Bash" attributions, 0600, bounded), logs/app.log
//   (app-log: the app's error log, 0600, one rotated backup, messages and stacks only), ATELIER_HOME/updates (auto-update:
//   the in-app updater's download folder, the staged Atelier.app, update.json and state.json; nothing else),
//   ATELIER_HOME/connectors/<id>.bin (connectors/secret-store: connector token encrypted with safeStorage,
//   0600, atomic, deleted on Disconnect), ATELIER_HOME/tabs.json (tabs-store: each project's tab paths and order across
//   restarts; 0600, atomic, at most 50 projects), ATELIER_HOME/redis.json (redis/picks: the Redis
//   instance each project picked, endpoint keys only, 0600, atomic), ATELIER_HOME/hidden-repos.json (hidden-repos: the
//   repositories each project hides, paths inside the project only, 0600, atomic), ATELIER_HOME/databases.json (databases/store: saved
//   database connections and each project's pick, no passwords, 0600, atomic, at most 64 connections), ATELIER_HOME/runtime (runtime-copy, Windows only:
//   atelierd's copy of the app folder per daemon fingerprint, made in a .tmp-<pid> folder then renamed; copies no daemon
//   runs from are moved aside, then removed)
// - shell-command-exec.ts: only /usr/local/bin/atelier, only a link to the app's own Resources/bin/atelier, only on the
//   user's Install / Uninstall 'atelier' Command; never replaces anything that isn't a link to an Atelier.app script
// - git/trace2.ts: its private 0700 folder <tmpdir>/atelier-<pid> (tests: the run's temp root or
//   ATELIER_TEST_TRACE2_DIR), made once (mkdir, chmod 0700), and the per-op Unix socket files inside it, removed when the
//   op ends; the folder itself removed at quit only when empty. No regular file, nothing in any project.
//   Windows (no af_unix for git): instead of the socket, the op's own empty `<n>.trace2` file that git appends
//   its events to, in the same folder, removed when the op ends
// - git/try-merge.ts: a folder made with mkdtemp in the user's temp dir for the objects of a merge tried apart, removed as
//   soon as git answered
// - automations/guard.ts: ATELIER_HOME/automations/guard only: the git hooks of automated
//   sessions, fixed content, 0700, written at start when they differ; on Windows bin/git.exe, a copy of the app's own
//   atelier-git.exe instead of the sh script; nothing in any project
// - automations/store.ts: ATELIER_HOME/automations only: automations.json, <id>.runs.json,
//   <id>.seen.json, 0600, atomic; an unreadable automations.json renamed aside (never overwritten); a deleted
//   automation's two files removed
// - automations/launcher.ts: ATELIER_HOME/automations/runs/<run> only: launch.sh (launch.ps1
//   on Windows), system.md and prompt.md (0600, folder 0700), removed — those and the empty folder — once Claude has
//   read them (on Windows when the run ends)
// - app-icon-exec.ts: ATELIER_HOME/app-icon.json only: per installed bundle, the custom icon
//   Atelier left there and its print, 0600, atomic, removed with the last one. The icon itself is written by osascript
//   (NSWorkspace.setIcon) on the installed bundle only: see no-child-process.test.ts
const ALLOWED = new Set(['fs/write.ts', 'clipboard-image.ts', 'index.ts', 'daemon-launcher.ts', 'projects.ts', 'settings-store.ts', 'updates-ipc.ts', 'dictation/model.ts', 'bash-attributions.ts', 'app-log.ts', 'auto-update.ts', 'connectors/secret-store.ts', 'tabs-store.ts', 'shell-command-exec.ts', 'redis/picks.ts', 'hidden-repos.ts', 'databases/store.ts', 'git/trace2.ts', 'git/try-merge.ts', 'runtime-copy.ts', 'automations/guard.ts', 'automations/store.ts', 'automations/launcher.ts',
  // ATELIER_HOME/companion only: thread.json, rules.md, chat.md, facts.md, 0700/0600, atomic; whole session dir removed by retention
  'companion/store.ts', 'app-icon-exec.ts',
  // ATELIER_HOME/remote/devices.json only: the paired phones' public keys, names and dates, 0600 in a 0700 folder, atomic
  'remote/devices.ts',
  // ATELIER_HOME/remote/layouts.json only: each project's sidebar arrangement for paired phones (names and ids, a
  // workspace's folder by its name), 0600 in a 0700 folder, atomic, at most 100 projects
  'remote/layouts.ts',
  // ATELIER_HOME/chat/plugin-<hash of what it holds> only: the plugin the chat gives to Claude Code, fixed content, 0500 with
  // 0400 files in a 0700 folder, made beside and renamed; those no session runs from are removed
  'chat/plugin.ts',
  // ATELIER_HOME/chat/bridges.json and waiting.json only, 0600 in a 0700 folder, atomic: which plugin folder each terminal's
  // Claude was started with and a hash of what its bridge shows; the messages written there that Claude doesn't have yet.
  // And answers.json, from chat/answered.ts: which of Claude's calls were let go or refused from Atelier, by their ids
  'chat/book.ts',
  // ATELIER_HOME/chat.sock only (beside atelierd's own socket when that path is too long): removed before it listens there, 0600;
  // on Windows, where it is a pipe, ATELIER_HOME/chat/listening, empty, while it listens
  'chat/sock.ts']);

test('the app icon writes only its marks, ATELIER_HOME/app-icon.json, atomically (0600 by default), or removes them', () => {
  const src = readFileSync(join(mainDir, 'app-icon-exec.ts'), 'utf8');
  expect(src).toContain("const marksFile = join(host.atelierHome, 'app-icon.json');");
  expect([...src.matchAll(/\b(writeFile(Sync)?|appendFile(Sync)?|writeFileAtomic|rm(Sync)?|unlink(Sync)?|rename(Sync)?|mkdir(Sync)?|copyFile(Sync)?|cp(Sync)?)\s*\(([^,)]*)/g)].map((m) => `${m[1]}(${m[10]}`))
    .toEqual(['rmSync(marksFile', 'writeFileAtomic(marksFile']);
  expect(src).not.toMatch(/writeFileAtomic\([^)]*,\s*0o/);
});

test('the Redis picks write only ATELIER_HOME/redis.json, atomically, 0600', () => {
  const src = readFileSync(join(mainDir, 'redis/picks.ts'), 'utf8');
  expect([...src.matchAll(/join\([^)]*\)/g)].map((m) => m[0])).toEqual(["join(home, 'redis.json')"]);
  expect([...src.matchAll(/\b(writeFile(Sync)?|appendFile(Sync)?|writeFileAtomic)\s*\(/g)].map((m) => m[0])).toEqual(['writeFileAtomic(']);
  expect(src).toContain('0o600');
});

test('the hidden repositories write only ATELIER_HOME/hidden-repos.json, atomically, 0600', () => {
  const src = readFileSync(join(mainDir, 'hidden-repos.ts'), 'utf8');
  expect([...src.matchAll(/join\([^)]*\)/g)].map((m) => m[0])).toEqual(["join(home, 'hidden-repos.json')"]);
  expect([...src.matchAll(/\b(writeFile(Sync)?|appendFile(Sync)?|writeFileAtomic|rename(Sync)?|rm(Sync)?|unlink(Sync)?)\s*\(/g)].map((m) => m[0])).toEqual(['writeFileAtomic(']);
  expect(src).toContain('0o600');
});

test('the database connections write only ATELIER_HOME/databases.json, atomically, 0600', () => {
  const src = readFileSync(join(mainDir, 'databases/store.ts'), 'utf8');
  expect([...src.matchAll(/join\([^)]*\)/g)].map((m) => m[0])).toEqual(["join(home, 'databases.json')"]);
  expect([...src.matchAll(/\b(writeFile(Sync)?|appendFile(Sync)?|writeFileAtomic)\s*\(/g)].map((m) => m[0])).toEqual(['writeFileAtomic(']);
  // The one other write: an unreadable file, another version or dropped entries are renamed aside (databases.json.bad-<ts>) once,
  // before the first save would overwrite them.
  expect([...src.matchAll(/\b(renameSync|rmSync|unlinkSync)\s*\(/g)].map((m) => m[0])).toEqual(['renameSync(']);
  expect(src).toContain('0o600');
});

test('the connector secret store writes only ATELIER_HOME/connectors/<id>.bin, atomically, encrypted', () => {
  const src = readFileSync(join(mainDir, 'connectors/secret-store.ts'), 'utf8');
  expect([...src.matchAll(/join\([^)]*\)/g)].map((m) => m[0])).toEqual(["join(home, 'connectors')", 'join(dir, `${id}.bin`)']);
  expect(src).not.toMatch(/\b(homedir|tmpdir)\s*\(/);
  // The only file write is the atomic one, of the encrypted blob.
  expect([...src.matchAll(/\b(writeFile(Sync)?|appendFile(Sync)?|writeFileAtomic)\s*\(/g)].map((m) => m[0])).toEqual(['writeFileAtomic(']);
  expect(src).toContain('writeFileAtomic(file, blob, 0o600)');
  expect(src).toContain('blob = safe.encryptString(value)');
});

test('the paired phones write only ATELIER_HOME/remote/devices.json, atomically, 0600 in a 0700 folder', () => {
  const src = readFileSync(join(mainDir, 'remote/devices.ts'), 'utf8');
  expect([...src.matchAll(/join\([^)]*\)/g)].map((m) => m[0])).toEqual(["join(home, 'remote')", "join(this.dir, 'devices.json')"]);
  expect(src).not.toMatch(/\b(homedir|tmpdir)\s*\(/);
  expect([...src.matchAll(/\b(writeFile(Sync)?|appendFile(Sync)?|writeFileAtomic|rename(Sync)?|rm(Sync)?|unlink(Sync)?|ensureDir|mkdir(Sync)?)\s*\(([^,)]*)/g)].map((m) => `${m[1]}(${m[8]}`))
    .toEqual(['ensureDir(this.dir', 'writeFileAtomic(this.file']);
  expect(src).toContain('ensureDir(this.dir, 0o700)');
  expect(src).toMatch(/writeFileAtomic\(this\.file, [^;]*, 0o600\)/);
});

test('the phones\' layouts write only ATELIER_HOME/remote/layouts.json, atomically, 0600 in a 0700 folder', () => {
  const src = readFileSync(join(mainDir, 'remote/layouts.ts'), 'utf8');
  expect([...src.matchAll(/join\([^)]*\)/g)].map((m) => m[0])).toEqual(["join(home, 'remote')", "join(this.dir, 'layouts.json')"]);
  expect(src).not.toMatch(/\b(homedir|tmpdir)\s*\(/);
  expect([...src.matchAll(/\b(writeFile(Sync)?|appendFile(Sync)?|writeFileAtomic|rename(Sync)?|rm(Sync)?|unlink(Sync)?|ensureDir|mkdir(Sync)?)\s*\(([^,)]*)/g)].map((m) => `${m[1]}(${m[8]}`))
    .toEqual(['ensureDir(this.dir', 'writeFileAtomic(this.file']);
  expect(src).toContain('ensureDir(this.dir, 0o700)');
  expect(src).toMatch(/writeFileAtomic\(this\.file, [^;]*, 0o600\)/);
});

test('the chat\'s books write only ATELIER_HOME/chat/bridges.json, waiting.json and last.json, atomically, 0600 in a 0700 folder', () => {
  const src = readFileSync(join(mainDir, 'chat/book.ts'), 'utf8');
  expect([...src.matchAll(/join\([^)]*\)/g)].map((m) => m[0])).toEqual(["join(home, 'chat')", 'join(this.#dir, name)', 'join(this.#dir, f)', "join('')"]);
  expect([...src.matchAll(/(?:super|new Book[^(]*)\(home, ([^,]+),/g)].map((m) => m[1])).toEqual(["'bridges.json'", "'waiting.json'", "'last.json'"]);
  expect(src).not.toMatch(/\b(homedir|tmpdir)\s*\(/);
  expect([...src.matchAll(/(?:\b|\.)(writeFile(?:Sync)?|appendFile(?:Sync)?|writeFileAtomic|rename(?:Sync)?|rm(?:Sync)?|unlink(?:Sync)?|ensureDir|mkdir(?:Sync)?|chmod(?:Sync)?|open)\s*\(([^()]*)/g)].map((m) => `${m[1]}(${m[2]}`)).toEqual([
    // What a writing cut short left beside one of them.
    'unlink(path',
    // As Atelier quits.
    'ensureDir(this.#dir, 0o700', 'writeFileAtomic(this.#file, [...this.#pieces',
    // Else a new file beside it, which takes its place.
    'mkdir(this.#dir, { recursive: true, mode: 0o700 }', 'chmod(this.#dir, 0o700', "open(fresh, 'w', 0o600", 'writeFile(piece', 'renameSync(fresh, file', 'unlink(fresh', 'unlink(fresh'
  ]);
  expect(src).toContain('if (f.startsWith(name) && /^\\.[0-9a-f]{8}\\.tmp$/.test(f.slice(name.length)) && path !== this.#fresh) await unlink(path)');
  expect(src).toContain('const fresh = this.#fresh = `${file}.${randomBytes(4).toString(\'hex\')}.tmp`;');
  expect(src).toContain('await this.put(this.#file, this.#pieces())');
  expect(src).toContain("writeFileAtomic(this.#file, [...this.#pieces()].join(''), 0o600)");
});

test('the record of what was answered in the chat is one of those books, ATELIER_HOME/chat/answers.json: ids, which answer, where and when', () => {
  const src = readFileSync(join(mainDir, 'chat/answered.ts'), 'utf8');
  expect([...src.matchAll(/super\((home, [^,]+),/g)].map((m) => m[1])).toEqual(["home, 'answers.json'"]);
  expect(src).toContain('class AnsweredBook extends Book<');
  expect([...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1])).toEqual(['@shared/chat/asks', 'zod', './book']);
  // With a field more it wouldn't be read again.
  expect([.../z\.object\(\{([^}]*)\}\)\.strict\(\)/.exec(src)![1]!.matchAll(/(\w+): z\./g)].map((m) => m[1])).toEqual(['call', 'a', 'from', 'at']);
});

test('the chat\'s socket, and on Windows a file that says its pipe is there, are all that is made or removed where it listens, 0600 in a 0700 folder', () => {
  const src = readFileSync(join(mainDir, 'chat/sock.ts'), 'utf8');
  expect([...src.matchAll(/\bjoin\(([^,]+), (.+?)\)(?=;| : )/g)].map((m) => [m[1], m[2]!.replace(/^`.*\}(?=-)/, '`…')])).toEqual([['home', "'chat.sock'"], ['tmpdir()', '`…-chat.sock`'], ['home', "'chat', 'listening'"]]);
  expect([...src.matchAll(/\b(writeFile(?:Sync)?|rename(?:Sync)?|rm(?:Sync)?|unlink(?:Sync)?|ensureDir|ensurePrivateFile|mkdir(?:Sync)?|chmod(?:Sync)?|listen)\(([^;]*?)(?:, \(\) =>|\);)/g)].map((m) => `${m[1]}(${m[2]}`)).toEqual([
    'ensureDir(dirname(sock), 0o700', 'rmSync(sock, { force: true }', 'listen(sock', 'chmodSync(sock, 0o600', 'ensureDir(dirname(sign), 0o700', 'ensurePrivateFile(sign', 'rmSync(sign, { force: true }'
  ]);
});

test('the chat\'s plugin writes only ATELIER_HOME/chat/plugin-<hash>, read only, and removes only such folders', () => {
  const src = readFileSync(join(mainDir, 'chat/plugin.ts'), 'utf8');
  // Every path starts from its own folder, or from one made or found there.
  expect(src).toContain("this.#root = join(home, 'chat')");
  expect([...new Set([...src.matchAll(/\bjoin\(([^,]+),/g)].map((m) => m[1]))]).toEqual(['home', 'this.#root', 'dir', 'fresh', 'e.parentPath']);
  expect(src).toContain('const fresh = `${dir}.');
  expect(src).toContain('const old = `${dir}.');
  expect([...src.matchAll(/\b(writeFile|rename|rm|mkdir|chmod)\((.+?)[,)]/g)].map((m) => `${m[1]}(${m[2]}`)).toEqual([
    'mkdir(this.#root', 'chmod(this.#root', 'mkdir(dirname(join(fresh', 'writeFile(join(fresh', 'chmod(join(fresh', 'chmod(fresh', 'rename(from', 'rename(dir', 'chmod(f', 'rm(old'
  ]);
  expect([...src.matchAll(/\brenamed\(([^)]+)\)/g)].map((m) => m[1])).toEqual(['fresh, dir', 'from: string, to: string']);
  expect([...src.matchAll(/\bremove\((\w+)/g)].map((m) => m[1])).toEqual(['dir', 'fresh', 'dir', 'dir']);
  expect(src).not.toMatch(/\b(homedir|tmpdir)\s*\(/);
});

test('trace2 writes only its private folder and the op sockets (Windows: the op files) inside it', () => {
  const src = readFileSync(join(mainDir, 'git/trace2.ts'), 'utf8').replace(/\/\/.*$/gm, '');
  expect([...src.matchAll(/join\((?:[^()]|\([^()]*\))*\)/g)].map((m) => m[0])).toEqual(['join(tmpdir(), `atelier-${process.pid}`)', 'join(trace2Dir(), `${++seq}.sock`)', "join(trace2Dir('win32'), `${++seq}.trace2`)"]);
  // Unlinked: only an op's socket or file path (or the live ones at quit).
  expect([...src.matchAll(/\bunlinkSync\(([^)]*)\)/g)].map((m) => m[1])).toEqual(['path', 'path', 'path', 'p']);
  // The one regular file: the Windows op file, created empty at that path.
  expect([...src.matchAll(/\bwriteFileSync\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["path, ''"]);
  expect(src).not.toMatch(/\b(appendFile(Sync)?|writeFileAtomic|createWriteStream|rmSync|rm|copyFile(Sync)?|rename(Sync)?)\s*\(/);
  expect([...src.matchAll(/\b(mkdirSync|chmodSync|rmdirSync)\(([^,)]*)/g)].map((m) => `${m[1]}(${m[2]})`)).toEqual(['mkdirSync(d)', 'chmodSync(d)', 'rmdirSync(dir)']);
  expect(src).toContain('mode: 0o700');
});

test('the updater writes only under ATELIER_HOME/updates', () => {
  const src = readFileSync(join(mainDir, 'auto-update.ts'), 'utf8');
  // Every path it builds starts from its own folder: join(o.home, 'updates') and what derives from it.
  expect([...src.matchAll(/join\((?:this\.)?o\.home\b[^)]*\)/g)].map((m) => m[0])).toEqual(["join(o.home, 'updates')"]);
  expect(src).not.toMatch(/\b(homedir|tmpdir)\s*\(/);
});

test('write APIs only in fs/write.ts', () => {
  const offenders = files(mainDir).map((p) => posixRel(mainDir, p)).filter((rel) => !ALLOWED.has(rel))
    .filter((rel) => WRITE_API.test(readFileSync(join(mainDir, rel), 'utf8').replace(/\/\/.*$/gm, '')));
  expect(offenders).toEqual([]);
});

test('the test really recognizes a write', () => {
  expect(WRITE_API.test('fs.writeFileSync(p, x)')).toBe(true);
  expect(WRITE_API.test('await shell.trashItem(p)')).toBe(true);
  expect(WRITE_API.test('readFileSync(p)')).toBe(false);
  // Also the write helpers shared with atelierd.
  expect(WRITE_API.test('writeFileAtomic(p, x, 0o600)')).toBe(true);
  expect(WRITE_API.test('ensureDir(dir, 0o700)')).toBe(true);
});

// atelierd writes only to its home (ATELIER_HOME): scripts and settings for Claude, socket, info, registry, logs.
// The captured shell environment is never written (shell-env.ts keeps it in memory).
const daemonDir = join(__dirname, '../../src/daemon');
// launchd.ts: the job plists, 0600 in ATELIER_HOME/run, removed once launchd holds the job.
// pty-host-server.ts: its own Unix socket (removes a stale one, chmod 0600, removes it on close).
// schedules.ts: ATELIER_HOME/schedules.json, 0600, atomic.
// signals.ts: ATELIER_HOME/claude-signals.json, 0600, atomic, content-free.
const DAEMON_ALLOWED = new Set(['fsutil.ts', 'install.ts', 'launchd.ts', 'log.ts', 'main.ts', 'pty-host-server.ts', 'registry.ts', 'schedules.ts', 'signals.ts']);

test('atelierd write APIs only in its home modules', () => {
  const offenders = files(daemonDir).map((p) => posixRel(daemonDir, p)).filter((rel) => !DAEMON_ALLOWED.has(rel))
    // A terminal's rename() method (changes the displayed name) is not a disk write.
    .filter((rel) => WRITE_API.test(readFileSync(join(daemonDir, rel), 'utf8').replace(/\/\/.*$/gm, '').replace(/\.rename\(|^\s+rename\(/gm, '')));
  expect(offenders).toEqual([]);
});

test('the Ask store writes only inside ATELIER_HOME/companion/<id>, atomically, 0700/0600', () => {
  const src = readFileSync(join(mainDir, 'companion/store.ts'), 'utf8');
  expect([...src.matchAll(/join\([^)]*\)/g)].map((m) => m[0])).toEqual(["join(this.root, sessionId)", "join(this.dirOf(sessionId)", "join(dir, 'thread.json')", "join(dir, 'rules.md')", "join(dir, 'chat.md')", "join(dir, 'facts.md')"]);
  expect([...src.matchAll(/\b(writeFile(Sync)?|appendFile(Sync)?|writeFileAtomic)\s*\(/g)].map((m) => m[0])).toEqual(['writeFileAtomic(', 'writeFileAtomic(', 'writeFileAtomic(', 'writeFileAtomic(']);
  expect(src).not.toMatch(/\b(homedir|tmpdir)\s*\(/);
  expect(src).toContain('0o700');
  expect(src).toContain('0o600');
});
