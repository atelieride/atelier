// The socket the sessions' bridges come to (bridge.ts). On Windows a named pipe, beside atelierd's own.
import { createHash } from 'node:crypto';
import { chmodSync, rmSync } from 'node:fs';
import type { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { daemonPaths, isPipePath } from '@shared/paths.node';
import { ensureDir, ensurePrivateFile } from '../../daemon/fsutil';

/** A socket's path holds 103 bytes on macOS; atelierd's margin (paths.node.ts). */
const MOST = 100;

/** In Atelier's home, or beside atelierd's own when that path is too long. */
export function chatSock(home: string): string {
  const beside = daemonPaths(home).sock;
  if (isPipePath(beside)) return `${beside}-chat`;
  const sock = join(home, 'chat.sock');
  if (Buffer.byteLength(sock) <= MOST) return sock;
  return join(tmpdir(), `atelier-${process.getuid?.() ?? 0}`, `${createHash('sha256').update(home).digest('hex').slice(0, 12)}-chat.sock`);
}

/**
 * A file that is there for as long as somebody listens: who would call looks for it first, and starts nothing in vain. The
 * socket is one; a pipe can't be looked at, so one says it.
 */
export function signOf(home: string, sock: string): string {
  return isPipePath(sock) ? join(home, 'chat', 'listening') : sock;
}

/** Listens there, for this user alone; what an Atelier that crashed left behind goes first. */
export async function listenAt(server: Server, sock: string, sign: string): Promise<void> {
  // Windows lets nobody else speak to a pipe, and takes it away with whoever made it.
  const pipe = isPipePath(sock);
  if (!pipe) {
    ensureDir(dirname(sock), 0o700);
    rmSync(sock, { force: true });
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(sock, () => { server.off('error', reject); resolve(); });
  });
  if (!pipe) { chmodSync(sock, 0o600); return; }
  ensureDir(dirname(sign), 0o700);
  ensurePrivateFile(sign);
}

/** Nobody listens there any more. */
export function notThere(sign: string): void { rmSync(sign, { force: true }); }
