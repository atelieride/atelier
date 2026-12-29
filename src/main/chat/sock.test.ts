import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import type { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { chatSock, listenAt, notThere, signOf } from './sock';

describe.skipIf(process.platform === 'win32')('where the chat listens', () => {
  it('is in Atelier’s home, or in a short folder of this user’s for a home too long for a socket', () => {
    expect(chatSock('/Users/me/Library/Application Support/Atelier')).toBe('/Users/me/Library/Application Support/Atelier/chat.sock');
    const long = `/Users/me/${'x'.repeat(90)}`, one = chatSock(long);
    expect(one).toMatch(new RegExp(`^${join(tmpdir(), `atelier-${process.getuid!()}`)}/[0-9a-f]{12}-chat\\.sock$`));
    expect(chatSock(`${long}y`)).not.toBe(one);
    // Counted in bytes: that is what the system counts.
    expect(chatSock(`/Users/me/${'é'.repeat(45)}`)).toMatch(/[0-9a-f]{12}-chat\.sock$/);
    expect(chatSock(`/Users/me/${'x'.repeat(80)}`)).toBe(`/Users/me/${'x'.repeat(80)}/chat.sock`);
    expect(chatSock(`/Users/me/${'x'.repeat(81)}`)).toMatch(/[0-9a-f]{12}-chat\.sock$/);
  });

  it('is there to see for as long as somebody listens: a socket is a file', () => {
    expect(signOf('/h', '/h/chat.sock')).toBe('/h/chat.sock');
  });
});

describe('on Windows', () => {
  afterEach(resetPlatformForTests);

  it('is a pipe beside atelierd’s, one for each home', () => {
    initPlatform('win32');
    const one = chatSock('C:\\Users\\me\\.atelier');
    expect(one).toMatch(/^\\\\\.\\pipe\\atelier-[0-9a-f]{16}-chat$/);
    expect(chatSock('c:/users/me/.atelier')).toBe(one);
    expect(chatSock('C:\\Users\\me\\other')).not.toBe(one);
  });

  const PIPE = '\\\\.\\pipe\\atelier-0123456789abcdef-chat';

  it('which nobody can look at: a file says that somebody listens, for as long as somebody does', async () => {
    const h = mkdtempSync(join(tmpdir(), 'atl-sign-')), sign = signOf(h, PIPE);
    expect(sign).toBe(join(h, 'chat', 'listening'));
    let there: boolean | null = null, works = true;
    const server = { once: (_: string, no: (e: Error) => void) => { if (!works) no(new Error('taken')); }, off: () => {}, listen: (at: string, up: () => void) => { expect(at).toBe(PIPE); there = existsSync(sign); if (works) up(); } } as unknown as Server;
    await listenAt(server, PIPE, sign);
    // Not before it can be heard.
    expect([there, existsSync(sign)]).toEqual([false, true]);
    notThere(sign);
    expect(existsSync(sign)).toBe(false);
    notThere(sign);
    works = false;
    await expect(listenAt(server, PIPE, sign)).rejects.toThrow('taken');
    expect(existsSync(sign)).toBe(false);
    // A file that can't be written: whoever calls looks for it in vain. Better nobody listening, and tried again.
    works = true;
    const other = mkdtempSync(join(tmpdir(), 'atl-sign-'));
    mkdirSync(join(other, 'chat', 'listening'), { recursive: true });
    await expect(listenAt(server, PIPE, signOf(other, PIPE))).rejects.toThrow();
    expect(readdirSync(join(other, 'chat'))).toEqual(['listening']);
  });
});
