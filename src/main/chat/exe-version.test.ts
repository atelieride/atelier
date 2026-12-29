import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { windowsExe } from '../../../tests/support/windows-exe';
import { exeInfo } from './exe-version';

const file = (data: Buffer | string) => { const at = join(mkdtempSync(join(tmpdir(), 'atl-exe-')), 'x.exe'); writeFileSync(at, data); return at; };

describe('what a Windows program says of itself', () => {
  it('its product and its version, wherever its resources are', async () => {
    expect(await exeInfo(file(windowsExe()))).toEqual({ product: 'Claude Code', version: '2.1.358' });
    const many = Array.from({ length: 45 }, (_, i) => `.s${i}`);
    expect(await exeInfo(file(windowsExe({ product: 'Claude', version: [1, 0, 1234, 7], sections: [...many, '.rsrc', '.last'] })))).toEqual({ product: 'Claude', version: '1.0.1234' });
  });

  it('nothing, when it isn’t one, says nothing or isn’t whole', async () => {
    const whole = windowsExe();
    for (const data of ['', 'MZ', '#!/bin/sh\necho 2.1.358', whole.subarray(0, 0x90), whole.subarray(0, 0x1980), windowsExe({ sections: ['.text'] })]) expect(await exeInfo(file(data)), String(data.length)).toBeNull();
    const [script, other, far, none, huge] = [0, 1, 2, 3, 4].map(() => Buffer.from(whole)) as [Buffer, Buffer, Buffer, Buffer, Buffer];
    script.write('#!', 0, 'latin1');
    other.write('NE', 0x80, 'latin1');
    far.writeUInt32LE(0x7fffffff, 0x3c);
    none.fill(0, 0x1900);
    huge.writeUInt32LE(0x7fffffff, 0x80 + 24 + 0xf0 + 40 + 16);
    // The last has more in its resources than is worth reading.
    for (const data of [script, other, far, none, huge, windowsExe({ size: 5 * 1024 * 1024 })]) expect(await exeInfo(file(data))).toBeNull();
    expect(await exeInfo(join(tmpdir(), 'no-such-program.exe'))).toBeNull();
  });

  it('without a product’s name, at least its version', async () => {
    const mute = windowsExe();
    mute.fill(0, 0x1800 + 0x200);
    expect(await exeInfo(file(mute))).toEqual({ product: null, version: '2.1.358' });
  });
});
