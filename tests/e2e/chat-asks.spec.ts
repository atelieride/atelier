import { expect, test, type Page } from '@playwright/test';
import type { AtelierApi } from '../../src/shared/api';
import type { Answer } from '../../src/shared/chat/asks';
import { shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, launch, say, stop } from './chat-app';
import { talking } from './chat-talk';
import { look } from './shots';

const api = (win: Page, id: string) => ({
  asks: () => win.evaluate((t) => (window as unknown as { atelier: AtelierApi }).atelier.chat.open(t), id).then((v) => v!.asks),
  answer: (n: number, a: Answer) => win.evaluate(([t, n, a]) => (window as unknown as { atelier: AtelierApi }).atelier.chat.answer(t, n, a), [id, n, a] as const)
});

/** A card takes no click before this long; nor does a dialog that was just drawn take a key. */
const SEEN_MS = 600;

test('what Claude asks is answered on its line, what an agent asks by its key in the terminal', async () => {
  const l = await launch({ size: [1166, 900], box: true });
  try {
    const { win } = l;
    writeShop(l.project);
    const t = await talking(l, 'Tiered discount', shop), { asks, answer } = api(win, (await chat(win).getAttribute('data-chat'))!);
    await t.asks('Try the tiers on orders of every size.');
    t.calls('Bash', { command: 'npm run seed', description: 'Create orders' });
    t.box.opens('permission prompt');
    await say(win, 'ev:permission');
    const said = t.asksFor({ tool_name: 'Bash', tool_input: { command: 'npm run seed', description: 'Create orders' } });
    await expect.poll(() => asks().then((a) => a.map((x) => x.by))).toEqual(['line']);
    const [own] = await asks();
    // An answer that isn't one of its own does nothing.
    await expect(answer(own!.n, { a: 'plan', then: 'default' })).rejects.toThrow();
    expect(await answer(own!.n, { a: 'once' })).toEqual({ ok: true });
    expect(JSON.parse(await said)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    expect(await answer(own!.n, { a: 'once' })).toMatchObject({ ok: false, why: 'gone' });
    // Nothing is written of who let it go: there is a line that says so all the same, over the step's own.
    t.box.over = false;
    t.box.is('busy');
    t.got('Seeded', { stdout: 'Seeded', stderr: '', interrupted: false }).sends('a1', 'Run the tests');
    await expect(chat(win).locator('.chat-turn').last().locator('[data-line^="said:"]')).toHaveText('You allowed npm run seed once');
    await look(win, `${SHOTS}/asks-allowed.png`, { settle: 300 });

    const one = t.agentAsks('a1', 'npm test', 'Run the tests'), two = t.agentAsks('a1', 'rm -rf dist', 'Remove the build');
    await expect.poll(() => asks().then((a) => a.map((x) => [x.by, x.who, x.k === 'permission' && x.what.t === 'run' && x.what.command]))).toEqual([['screen', 'general-purpose', 'npm test'], [null, 'general-purpose', 'rm -rf dist']]);
    const [first, second] = await asks();
    await win.waitForTimeout(SEEN_MS);
    expect(await answer(first!.n, { a: 'once' })).toEqual({ ok: true });
    expect(await one).toEqual({ n: 1, words: null });
    await expect.poll(() => asks().then((a) => a.map((x) => [x.n, x.by]))).toEqual([[second!.n, 'screen']]);
    await win.waitForTimeout(SEEN_MS);
    expect(await answer(second!.n, { a: 'no', words: 'Keep it' })).toEqual({ ok: true });
    expect(await two).toEqual({ n: 4, words: 'Keep it' });
    await expect.poll(() => asks()).toEqual([]);
  } finally {
    await stop(l);
  }
});
