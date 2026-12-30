// What Claude Code draws in its terminal, drawn there by the test: a panel, a menu or a request over the words Claude wrote,
// as large as that terminal is. And what is to be seen of it over the chat.
import { mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

const of = (n: string) => (s: string): string => `\x1b[${n}m${s}\x1b[0m`;
const bold = of('1'), dim = of('2'), lit = of('38;5;147'), line = of('38;5;105');

/** `rows`: what is under its title. `hint`: the keys, in its last row. */
export interface Drawn { title: string; rows: string[]; hint: string }
/** As `/model` has it, in a terminal of about sixty columns. */
export const MODELS: Drawn = {
  title: 'Select model',
  rows: ['Your pick is the default for new sessions.', '', '  1. Default (recommended)  Opus 5.6', `${lit('❯ 2. Opus ✔')}                 For complex work`, '  3. Fable                  For your toughest work', '  4. Sonnet                 For simpler tasks', '  5. Haiku                  For quick answers', '', `${lit('◐ Medium effort')} ${dim('(default) ←/→ to adjust')}`],
  hint: 'enter to save · esc to cancel'
};
export const SETTINGS: Drawn = {
  title: `Status   ${lit('Config')}   Usage   Stats`,
  rows: ['', `${dim('╭──────────────────────────────────────╮')}`, `${dim('│')} ⌕ Search settings…                   ${dim('│')}`, `${dim('╰──────────────────────────────────────╯')}`, '', `${lit('❯ Auto-compact')}                  true`, '  Show tips                     true', '  Reduce motion                 false', '  Thinking mode                 true', '  Verbose output                false'],
  hint: 'enter to change · / to search · esc to go back'
};

export class Screen {
  private readonly at = mkdtempSync(join(tmpdir(), 'atl-screen-'));
  /** For the app's launch. */
  readonly env = { ATELIER_FAKE_DRAW_FILE: join(this.at, '%t'), ATELIER_FAKE_SIZE_FILE: join(this.at, '%t.sizes') };
  /** The terminal it is, by its id. */
  of = '';
  /** So many rows are a panel's of its older renderer, which has no screen of its own. */
  private own = 0;

  /** Every size the terminal was told since its session began, as `<columns>x<rows>`. */
  told(): string[] { return readFileSync(join(this.at, `${this.of}.sizes`), 'utf8').trim().split('\n'); }
  size(): { cols: number; rows: number } {
    const [cols, rows] = this.told().at(-1)!.split('x').map(Number);
    return { cols: cols!, rows: rows! };
  }

  write(data: string): void {
    const file = join(this.at, this.of);
    writeFileSync(`${file}.new`, data);
    renameSync(`${file}.new`, file);
  }
  /** All of the terminal, on a screen of its own: what `over` it is of the conversation. */
  page(its: string[], over = 'Paragraph'): void {
    const { rows } = this.size(), words = Array.from({ length: Math.max(rows - its.length, 0) }, (_, i) => (i % 2 === 0 ? `  ${over} ${i / 2 + 1}: the total of the cart is computed once.` : ''));
    this.write(`\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H${[...words, ...its].slice(-rows).join('\r\n')}`);
  }
  /** One of Claude Code's own, in its newer renderer. */
  panel({ title, rows, hint }: Drawn = MODELS): void {
    const { cols } = this.size();
    this.page([line('▔'.repeat(cols)), `  ${bold(title)}`, ...rows.map((r) => (r ? `  ${r}` : '')), '', `  ${dim(hint)}`]);
  }
  /** All that was said, in its older renderer: one row under the other, and none of them gone. The prompt's box gives them its place. */
  said(rows: number): void { this.write('\x1b[A\r\x1b[J' + Array.from({ length: rows }, (_, i) => `  Paragraph ${i + 1}: the total of the cart is computed once.\r\n`).join('')); }
  /** One of its own there, under all of that. */
  older({ title, rows, hint }: Drawn = MODELS): void {
    const all = ['', line('─'.repeat(this.size().cols)), `  ${bold(title)}`, ...rows.map((r) => (r ? `  ${r}` : '')), '', `  ${dim(hint)}`];
    this.own = all.length;
    this.write(all.join('\r\n'));
  }
  /** Something Claude asks: in the place of the prompt's box, whose upper edge is still there under it with the session's name. */
  request(command = 'rm -rf dist'): void {
    const { cols } = this.size();
    this.page([line('─'.repeat(cols)), ` ${bold('Bash command')}`, '', `   ${command}`, `   ${dim('Remove what was built')}`, '', ' Do you want to proceed?', ` ${lit('❯ 1. Yes')}`, '   2. No', '', ` ${dim('esc to cancel · tab to amend')}`, `${'─'.repeat(cols - 12)} Clean up ─`]);
  }
  /** What was drawn is gone, and the prompt's box is there as it was. */
  shut(): void {
    this.write(this.own > 0 ? `\x1b[${this.own - 1}F\x1b[J` : '\x1b[?1049l\x1b[?25h');
    this.own = 0;
  }
}

/** With the sheet over the chat: the rows of the terminal that are there to be seen, and where: from the head of the sheet to the first, from the last to the pane's lower edge; and from its upper one to the head. `cut`: what is seen in part, under the last. */
export const seen = (win: Page) => win.evaluate(() => {
  const slot = [...document.querySelectorAll<HTMLElement>('.terminal-slot')].find((e) => e.getClientRects().length > 0), host = document.querySelector('.chat-host');
  if (!slot || !host) return null;
  const pane = host.getBoundingClientRect(), head = document.querySelector('.chat-peek header')!.getBoundingClientRect(), its = slot.getBoundingClientRect();
  const rows = [...slot.querySelectorAll('.xterm-rows > div')].map((r) => ({ words: (r.textContent ?? '').trimEnd(), at: r.getBoundingClientRect() }));
  const there = rows.filter(({ at }) => [at.top + 1, at.bottom - 1].every((y) => slot.contains(document.elementFromPoint(its.left + 40, y)))), all = there.filter((r) => r.words);
  const cut = rows.filter(({ words, at }) => words && at.top > (all.at(-1)?.at.bottom ?? 0) - 1 && [2, 5, 8].some((y) => { const e = document.elementFromPoint(its.left + 40, at.top + y); return e !== slot && slot.contains(e); }));
  return { words: all.map((r) => r.words.trim()), cut: cut.map((r) => r.words), over: Math.round((all[0]?.at.top ?? 0) - head.bottom), under: Math.round(pane.bottom - (all.at(-1)?.at.bottom ?? 0)), head: Math.round(head.top - pane.top) };
});
