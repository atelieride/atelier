import type { Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { chatSock, listenAt } from './sock';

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

  it('which is no file: there is nothing to make or to take away for it', async () => {
    const heard: unknown[] = [], server = { once: () => {}, off: () => {}, listen: (at: string, up: () => void) => { heard.push(at); up(); } };
    await listenAt(server as unknown as Server, '\\\\.\\pipe\\atelier-0123456789abcdef-chat');
    expect(heard).toEqual(['\\\\.\\pipe\\atelier-0123456789abcdef-chat']);
  });
});
