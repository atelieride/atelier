import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AtelierApi } from '../../src/shared/api';
import { Story, writeShop } from '../support/chat-story';
import { SHOTS, chat, cwdOf, launch, reading, say, stop } from './chat-app';
import { look } from './shots';

// From what a turn came to, on to its changes in the review.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts looks at the chat');

/** Nothing of the configuration of whoever runs this. */
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
const code = (name: string, value: number) => `${Array.from({ length: 90 }, (_, i) => `export const ${name}${i + 1} = ${i * value};`).join('\n')}\n`;

const review = (win: Page) => win.locator('.review-view');
const current = (win: Page) => review(win).locator('.rv-file.is-current');
/** How far from the top of the review that file is. */
const fromTop = (win: Page) => current(win).evaluate((e) => Math.round(e.getBoundingClientRect().top - e.closest('.rv-scroll')!.getBoundingClientRect().top) + 0);
const strip = (win: Page, prompt: string) => chat(win).locator('.chat-turn', { has: win.locator('.chat-bub', { hasText: prompt }) }).getByRole('button', { name: 'Show Changes' });

test('what a turn changed opens in the review at its first file, wherever the chat is; once it is committed there is nothing to show, and that is said', async () => {
  // The files are read after everything else is known of them.
  const l = await launch({ size: [1280, 900], extra: { ATELIER_TEST_FILE_READ_DELAY_MS: '300' } });
  try {
    const { win } = l, cwd = cwdOf(l), write = (rel: string, text: string) => { mkdirSync(dirname(join(cwd, rel)), { recursive: true }); writeFileSync(join(cwd, rel), text); };
    writeShop(l.project);
    write('src/admin/report.ts', code('row', 1));
    write('src/vat/rates.ts', code('rate', 1));
    git(cwd, 'init', '-q', '-b', 'main');
    git(cwd, 'add', '.');
    git(cwd, 'commit', '-q', '-m', 'first');
    // Nobody's: a file written as a command of the session's ends, or right after, is taken for that command's.
    write('src/cart/tiers.ts', '// From the highest.\n');
    await reading(l, 'Checkout totals', (o) => {
      const s = new Story(o);
      s.prompt('Take the discount off the total.').edits(join(cwd, 'src/cart/total.ts'), 13, ['-  return addVat(sumOf(lines));', '+  return addVat(applyTiers(sumOf(lines)));']).says('It is taken off before the tax.').over(4);
      return s.prompt('Now the tiers.').edits(join(cwd, 'src/cart/tiers.ts'), 1, ['+// From the highest.']).says('They begin with the highest.').over(3).toString();
    });
    const rows = win.locator('.changes .change-row'), files = review(win).locator('.rv-file');
    write('src/admin/report.ts', code('row', 2));
    write('src/vat/rates.ts', code('rate', 2));
    write('src/cart/total.ts', '// Before the tax.\n');
    for (const f of ['src/admin/report.ts', 'src/cart/total.ts', 'src/vat/rates.ts']) await say(win, `ev:edit:${join(cwd, f)}`);
    await expect(rows).toHaveCount(4, { timeout: 20_000 });
    await expect(win.locator('.changes .change-row .dot:not(.unknown)')).toHaveCount(3, { timeout: 20_000 });

    // With the rest of what its session changed. It stays at the top while what is around it is read.
    await strip(win, 'Take the discount').click();
    await expect(win.locator('.tab.is-active')).toContainText('Review · Checkout totals');
    await expect(files).toHaveCount(3);
    await expect(current(win)).toHaveAttribute('aria-label', 'src/cart/total.ts');
    await expect(files.nth(0).locator('.cm-content')).toBeAttached({ timeout: 10_000 });
    await expect(files.nth(2).locator('.cm-content')).toBeAttached();
    await expect.poll(() => fromTop(win)).toBe(0);
    await look(win, `${SHOTS}/changes-review.png`, { settle: 300 });
    // Moved by hand, it isn't brought back by what changes afterwards.
    await review(win).locator('.rv-scroll').evaluate((e) => { e.dispatchEvent(new WheelEvent('wheel')); e.scrollTop -= 400; });
    const moved = await fromTop(win);
    expect(moved).toBeGreaterThan(300);
    write('src/cart/total.ts', '// Before the tax.\n// Always.\n');
    await expect(current(win).locator('.cm-content')).toContainText('Always.');
    expect(await fromTop(win)).toBe(moved);

    // What nobody knows to be this session's is with everything else.
    await win.locator('.tab', { hasText: 'Checkout totals' }).first().click();
    await strip(win, 'Now the tiers.').click();
    await expect(win.locator('.tab.is-active')).toContainText('Review · All changes');
    await expect(files).toHaveCount(4);
    await expect(current(win)).toHaveAttribute('aria-label', 'src/cart/tiers.ts');
    await expect.poll(() => fromTop(win)).toBe(0);

    // From a window of its own, in the project's.
    await win.locator('.tab', { hasText: 'Checkout totals' }).first().click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(chat(pop)).toBeVisible({ timeout: 20_000 });
    await strip(pop, 'Take the discount').click();
    await expect(win.locator('.tab.is-active')).toContainText('Review · Checkout totals');
    await expect(current(win)).toHaveAttribute('aria-label', 'src/cart/total.ts');
    await expect.poll(() => fromTop(win)).toBe(0);
    await expect(chat(pop)).toBeVisible();

    git(cwd, 'add', '.');
    git(cwd, 'commit', '-q', '-m', 'second');
    await expect(rows).toHaveCount(0, { timeout: 20_000 });
    await strip(pop, 'Take the discount').click();
    await expect(pop.locator('.toast')).toContainText('Git has no changes left in this file: committed, put back, or never tracked');
    await look(pop, `${SHOTS}/changes-none.png`, { settle: 300 });
    await expect(chat(pop)).toBeVisible();
  } finally { await stop(l); }
});

test('one that git doesn’t tell of yet is gone to once it does, unless the person has moved by then or that took too long', async () => {
  const l = await launch({ size: [1280, 900] });
  try {
    const { win } = l, cwd = cwdOf(l), write = (rel: string) => { mkdirSync(dirname(join(cwd, rel)), { recursive: true }); writeFileSync(join(cwd, rel), code('row', 1)); };
    await win.clock.install();
    git(cwd, 'init', '-q', '-b', 'main');
    for (const f of ['a', 'b', 'c']) write(`src/${f}.ts`);
    const rows = win.locator('.changes .change-row'), files = review(win).locator('.rv-file');
    await reading(l, 'Checkout totals', (o) => new Story(o).prompt('Go on.').says('Done.').over(1).toString());
    await expect(rows).toHaveCount(3, { timeout: 20_000 });
    await win.locator('.tab', { hasText: 'Checkout totals' }).first().click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    /** As that window asks for it. */
    const show = (rel: string) => pop.evaluate((at) => (window as unknown as { atelier: AtelierApi }).atelier.popout.showInMain({ key: 'review', payload: { kind: 'review', scope: 'all', at } }), join(cwd, rel));
    const page = review(win).locator('.rv-scroll');

    await show('src/m1.ts');
    await expect(files).toHaveCount(3);
    await expect(current(win)).toHaveCount(0);
    write('src/m1.ts');
    await expect(current(win)).toHaveAttribute('aria-label', 'src/m1.ts', { timeout: 20_000 });

    await show('src/m2.ts');
    await page.evaluate((e) => { e.dispatchEvent(new WheelEvent('wheel')); e.scrollTop = 0; });
    write('src/m2.ts');
    await expect(files).toHaveCount(5, { timeout: 20_000 });
    await expect(current(win)).toHaveAttribute('aria-label', 'src/m1.ts');

    await show('src/m3.ts');
    await win.clock.fastForward(10_000);
    write('src/m3.ts');
    await expect(files).toHaveCount(6, { timeout: 20_000 });
    await expect(current(win)).toHaveAttribute('aria-label', 'src/m1.ts');
  } finally { await stop(l); }
});
