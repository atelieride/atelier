// Claude Code at a usage limit, signed in to an account that isn't there: only then it waits for the limit to be over. On
// macOS alone, where it can be kept from the user's own keychain.
import { describe, expect, it } from 'vitest';
import { chat } from './chat';
import { KIND, VERSION, WINDOWS } from './claude';
import { say, type Script } from './model';

const WAITS = /Continuing automatically at .+ · esc to cancel/i;

describe.skipIf(WINDOWS || KIND === null).each([['fullscreen', 110], ['classic', 40]] as const)(`Claude Code ${VERSION} at a usage limit, %s, %i columns`, (renderer, cols) => {
  const script: Script = { Go: [{ blocks: [say('Never said.')], fails: ['limit', 'limit', 'limit'] }], Then: [[say('Hello.')]] };
  const waits = (c: Awaited<ReturnType<typeof chat>>) => WAITS.test(c.screen().replace(/\s+/g, ' '));

  it.each([true, false])('waits for it to be over, until that is called off here (its bridge there: %s)', async (bridge) => {
    const c = await chat({ renderer, cols, rows: 34, bridge, signedIn: 'own', script });
    await c.view();
    expect(await c.does.unwait('a1')).toEqual({ ok: false, why: 'idle' });
    expect(await c.say('Go')).toMatchObject({ ok: true });
    await c.until('it waits', () => waits(c));
    // Stopped it can't be: nothing runs.
    if (bridge && KIND === 'full') expect(await c.does.stop('a1', 'stop')).toEqual({ ok: false, why: 'idle' });
    c.types('My own draft');
    await c.sleep(1600);
    // With no bridge nobody could put the draft back.
    if (!bridge || KIND !== 'full') {
      expect([await c.does.unwait('a1'), waits(c)]).toEqual([{ ok: false, why: 'draft' }, true]);
      c.types('\x15');
      await c.sleep(1600);
    }
    expect([await c.does.unwait('a1'), waits(c)]).toEqual([{ ok: true }, false]);
    if (bridge && KIND === 'full') expect((await c.does.draft('a1', false))?.text).toBe('My own draft');
    expect(await c.does.unwait('a1')).toEqual({ ok: false, why: 'idle' });
    await c.until('it says so', () => c.transcript().some((r) => JSON.stringify(r).includes('Automatic continue cancelled')));
  });
});
