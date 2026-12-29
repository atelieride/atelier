import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chatSock } from './sock';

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
