import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A socket's path holds 103 bytes on macOS; atelierd's margin (paths.node.ts). */
const MOST = 100;

/** The socket the sessions' bridges come to: in Atelier's home, or beside atelierd's own when that path is too long. */
export function chatSock(home: string): string {
  const sock = join(home, 'chat.sock');
  if (Buffer.byteLength(sock) <= MOST) return sock;
  return join(tmpdir(), `atelier-${process.getuid?.() ?? 0}`, `${createHash('sha256').update(home).digest('hex').slice(0, 12)}-chat.sock`);
}
