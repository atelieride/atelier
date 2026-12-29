// The socket the sessions' bridges come to (bridge.ts).
import { createHash } from 'node:crypto';
import { chmodSync, rmSync } from 'node:fs';
import type { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ensureDir } from '../../daemon/fsutil';

/** A socket's path holds 103 bytes on macOS; atelierd's margin (paths.node.ts). */
const MOST = 100;

/** In Atelier's home, or beside atelierd's own when that path is too long. */
export function chatSock(home: string): string {
  const sock = join(home, 'chat.sock');
  if (Buffer.byteLength(sock) <= MOST) return sock;
  return join(tmpdir(), `atelier-${process.getuid?.() ?? 0}`, `${createHash('sha256').update(home).digest('hex').slice(0, 12)}-chat.sock`);
}

/** Listens there, for this user alone; what an Atelier that crashed left behind goes first. */
export async function listenAt(server: Server, sock: string): Promise<void> {
  ensureDir(dirname(sock), 0o700);
  rmSync(sock, { force: true });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(sock, () => { server.off('error', reject); resolve(); });
  });
  chmodSync(sock, 0o600);
}
