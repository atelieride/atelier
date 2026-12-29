import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { expectMode, posixTest } from '../../../tests/support/platform';
import { BridgeBook } from './book';

const home = () => mkdtempSync(join(tmpdir(), 'chat-book-'));
const file = (h: string) => join(h, 'chat', 'bridges.json');
const full = { dir: '/h/chat/plugin-a', why: null };

describe('which bridge each terminal’s Claude was started with', () => {
  it('is there again after Atelier restarts', () => {
    const h = home(), book = new BridgeBook(h);
    book.set('t1', full);
    book.set('t2', { dir: '/h/chat/plugin-b', why: 'old', secret: 'a'.repeat(64) });
    book.set('t3', { dir: null, why: 'managed' });
    const again = new BridgeBook(h);
    expect([again.get('t1'), again.get('t2'), again.get('t3'), again.get('t4')]).toEqual([full, { dir: '/h/chat/plugin-b', why: 'old', secret: 'a'.repeat(64) }, { dir: null, why: 'managed' }, undefined]);
    expectMode(file(h), 0o600);
    expectMode(join(h, 'chat'), 0o700);
  });

  it('keeps only the terminals that are there, and writes only what changed', () => {
    const h = home(), book = new BridgeBook(h);
    book.keep(new Set(['t1']));
    expect(existsSync(file(h))).toBe(false);
    book.set('t1', full);
    book.set('t2', full);
    book.keep(new Set(['t1', 't9']));
    expect(new BridgeBook(h).get('t2')).toBeUndefined();
    const at = statSync(file(h)).ino;
    book.keep(new Set(['t1']));
    book.set('t1', { ...full });
    expect(statSync(file(h)).ino).toBe(at);
    book.set('t1', null);
    expect(new BridgeBook(h).get('t1')).toBeUndefined();
  });

  it('knows the folders in use', () => {
    const h = home(), book = new BridgeBook(h);
    expect(book.dirs()).toEqual(new Set());
    book.set('t1', full);
    book.set('t2', full);
    book.set('t3', { dir: null, why: 'failed' });
    book.set('t4', { dir: '/h/chat/plugin-b', why: 'old' });
    expect(book.dirs()).toEqual(new Set(['/h/chat/plugin-a', '/h/chat/plugin-b']));
  });

  it('says it doesn’t know them when what was written can’t be read', () => {
    for (const text of ['not json', '{"v":2,"terminals":{}}', '{"v":1,"terminals":{"t1":{"dir":"/x"}}}']) {
      const h = home();
      mkdirSync(join(h, 'chat'));
      writeFileSync(file(h), text);
      const book = new BridgeBook(h);
      expect([book.get('t1'), book.dirs()]).toEqual([undefined, null]);
      // From here on it is written again; the folders of before stay unknown for as long as this Atelier runs.
      book.set('t2', full);
      expect([new BridgeBook(h).get('t2'), book.dirs()]).toEqual([full, null]);
    }
  });

  posixTest('goes on without the disk', () => {
    const h = home(), book = new BridgeBook(h);
    chmodSync(h, 0o500);
    book.set('t1', full);
    expect(book.get('t1')).toEqual(full);
    chmodSync(h, 0o700);
    book.set('t2', full);
    expect(JSON.parse(readFileSync(file(h), 'utf8'))).toEqual({ v: 1, terminals: { t1: full, t2: full } });
  });
});
