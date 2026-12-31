// What Claude Code asks, as its terminal draws it, and what a key does there: for tests that have no Claude Code. The rows
// are those of 2.1.358 in a terminal of 110 columns.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ScreenView } from '../../src/main/remote/prompt';

/** A screen of the real 2.1.358, recorded with something of its own open: its rows. */
export function recorded(renderer: string, what: string): string[] {
  const name = `2.1.358 ${renderer} 110x40 ${what}\n`, all = readFileSync(join(__dirname, '../fixtures/claude-panels.txt'), 'utf8').split(/^=== /m);
  return all.find((s) => s.startsWith(name))!.slice(name.length).trimEnd().split('\n');
}

const RULE = '─'.repeat(110), DASHES = '╌'.repeat(110), WORDS = 'and tell Claude what to do differently';

/** A command it asks for. `who`: the agent that does; none: Claude itself. */
export interface Wants { command: string; words?: string; who?: string }

/** `of`: how many ask. `on`: the option the cursor is on. `no`: what is written with the No. `draft`: what is typed in Claude's box, which has every key; `stash`: something is put aside already. */
export interface DrawnSo { of?: number; on?: number; no?: string | null; draft?: string; stash?: boolean }

export function commandRows({ command, words = 'Run shell command', who }: Wants, { of = 1, on = 1, no = null, draft = '', stash = false }: DrawnSo = {}): string[] {
  const title = ` Bash command${who ? ` · from the ${who} agent` : ''}`, held = draft !== '', at = (n: number) => (!held && on === n ? ' ❯ ' : '   ');
  return [
    RULE, of > 1 ? `${title.padEnd(102)}  1 of ${of}` : title, ` ${words}`, '', DASHES, ` ${command}`, DASHES, '', ' Do you want to proceed?',
    `${at(1)}1. Yes`, `${at(2)}2. Yes, and don’t ask again for: ${command}`, `${at(3)}3. Yes, and switch to auto mode · auto mode handles these prompts for you`,
    `${at(4)}4. No${no === null ? '' : `, ${no || WORDS}`}`, '',
    held ? `  Send or clear your message to answer${stash ? '' : ' · ctrl+s to stash'} · esc to decline` : ` ${no === null ? 'tab to amend · ' : ''}ctrl+x ctrl+k twice to stop background agents · esc to cancel`,
    ...(held ? ['', RULE, `❯ ${draft} `, RULE, '  ⏸ manual mode on'] : [])
  ];
}

/** A terminal where it asks: the first of `all` is in front. `answered`: with which digit, and what was written with it. */
export class AskingTerminal {
  readonly all: Wants[] = [];
  draft = '';
  aside: string | null = null;
  #on = 1;
  #no: string | null = null;
  /** When its dialog was drawn, or will be: it takes no key before, nor just after. */
  #new = 0;

  constructor(private readonly answered: (one: Wants, n: number, words: string | null) => void) {}

  asks(...more: Wants[]): void { if (this.all.length === 0) this.#new = Date.now(); this.all.push(...more); }

  rows(): string[] {
    const [first] = Date.now() < this.#new ? [] : this.all;
    return first ? commandRows(first, { of: this.all.length, on: this.#on, no: this.#no, draft: this.draft, stash: this.aside !== null }) : [RULE, `❯ ${this.draft}`, RULE, '  ⏸ manual mode on'];
  }

  view(): ScreenView {
    const lines = this.rows();
    return { lines, undimmed: this.#no === '' ? lines.map((l) => l.replace(WORDS, ' '.repeat(WORDS.length))) : lines, cols: 110, bracketedPaste: true };
  }

  type(data: string): void {
    const [first] = this.all;
    if (data === '\x13') {
      if (first && (this.draft === '' || this.aside !== null)) return;
      [this.draft, this.aside] = this.draft === '' ? [this.aside ?? '', null] : ['', this.draft];
      this.#new = Date.now() + 700;
    } else if (!first || this.draft !== '') this.draft += data;
    else if (Date.now() - this.#new < 300) return;
    else if (this.#no !== null) { if (data === '\r') this.#over(4, this.#no); else this.#no += data; }
    else if (data === '\x1b[A' || data === '\x1b[B') this.#on = Math.min(4, Math.max(1, this.#on + (data === '\x1b[B' ? 1 : -1)));
    else if (data === '\t') { if (this.#on === 4) this.#no = ''; }
    else if (/^[1-4]$/.test(data)) this.#over(Number(data), null);
  }

  #over(n: number, words: string | null): void {
    const one = this.all.shift()!;
    Object.assign(this, { draft: '' });
    this.#on = 1;
    this.#no = null;
    this.#new = Date.now();
    this.answered(one, n, words);
  }
}

/** A form in a terminal: a page for each of its questions, and one to send it. What is chosen on each is `got`, and `sent` in the end. */
export class AskingForm {
  page = 0;
  got: string[] = [];
  sent: string[] | null = null;
  /** Its pages go no further, whatever is chosen. */
  stuck = false;
  #on = 1;
  /** What is written in the option of one's own; null: its field isn't open. */
  #field: string | null = null;

  constructor(private readonly questions: readonly { question: string; options: readonly { label: string }[] }[]) {}

  view(): ScreenView {
    const q = this.questions[this.page], own = this.#field || 'Type something else', options = q ? [...q.options.map((o) => o.label), own] : ['Submit answers', 'Cancel'];
    const lines = this.sent ? [RULE, '❯ ', RULE] : [
      RULE, '  Ask  Season   Drink   Submit', '', ...(q ? [`  ${q.question}`] : this.got.map((x) => `  ${x}`)), '', ...options.map((o, i) => `${this.#on === i + 1 ? '  ❯' : '   '} ${i + 1}. ${o}`), '',
      '  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel'
    ];
    return { lines, undimmed: this.#field === '' ? lines.map((l) => l.replace(/(❯ \d\. ).*/, '$1')) : lines, cols: 110, bracketedPaste: true };
  }

  type(data: string): void {
    const q = this.questions[this.page], own = q && q.options.length + 1;
    if (!q) { if (data === '1') this.sent = this.got; }
    else if (this.#field !== null) { if (data === '\r') this.#next(this.#field); else this.#field += data; }
    else if (data === String(own)) { this.#on = own!; this.#field = ''; }
    else this.#next(q.options[Number(data) - 1]!.label);
  }

  #next(answer: string): void {
    if (this.stuck) return;
    this.got.push(answer);
    this.page++;
    this.#on = 1;
    this.#field = null;
  }
}
