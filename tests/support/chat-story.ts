// Made-up conversations, in the lines Claude Code writes: what the chat's tests and screenshots read. `cart` has a row of
// every kind, about a shop whose files are written too, so that a click on one opens it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';

type Obj = Record<string, unknown>;
const words = (text: string) => ({ type: 'text', text });
const REFUSED = 'The user doesn\'t want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).';

/** A change to a file, as Claude Code is given it and as it answers. */
export function editing(path: string, start: number, lines: string[]): [tool: 'Edit', input: Obj, content: string, result: Obj] {
  const count = (sign: string) => lines.filter((l) => l[0] === ' ' || l[0] === sign).length;
  const side = (sign: string) => lines.filter((l) => l[0] === ' ' || l[0] === sign).map((l) => l.slice(1)).join('\n');
  return ['Edit', { file_path: path, old_string: side('-'), new_string: side('+') }, `The file ${path} has been updated successfully.`,
    { filePath: path, oldString: side('-'), newString: side('+'), structuredPatch: [{ oldStart: start, oldLines: count('-'), newStart: start, newLines: count('+'), lines }] }];
}

export class Story {
  readonly lines: Obj[] = [];
  private at: number;
  private real = false;
  private parent: string | null = null;
  private calls = 0;

  /** `name`: what its lines' ids begin with: no two conversations have the same. */
  constructor(private readonly o: { cwd: string; session: string; from?: number; name?: string }) { this.at = o.from ?? Date.parse('2026-11-25T10:12:00.000Z'); }

  /** The line added last. */
  get last(): string { return this.parent!; }

  wait(seconds: number): this { this.at += Math.round(seconds * 1000); return this; }
  /** From here on its lines have the time they are made at. */
  live(): this { this.real = true; return this; }

  line(o: Obj): this {
    const uuid = `${this.o.name ?? 'story'}-${String(this.lines.length + 1).padStart(4, '0')}`;
    this.lines.push({ parentUuid: this.parent, isSidechain: false, ...o, uuid, timestamp: new Date(this.real ? Date.now() : this.at).toISOString(), cwd: this.o.cwd, sessionId: this.o.session, version: '2.1.358' });
    this.parent = uuid;
    return this;
  }

  prompt(content: string | Obj[], o: Obj = {}): this {
    return this.wait(20).line({ type: 'user', message: { role: 'user', content }, origin: { kind: 'human' }, promptSource: 'typed', turnOrigin: 'human', ...o });
  }

  private claude(block: Obj, o: Obj = {}): this {
    return this.line({ type: 'assistant', message: { id: `msg_${this.lines.length}`, role: 'assistant', model: 'claude-opus-5-6', content: [block] }, ...o });
  }

  thinks(seconds: number, thinking = ''): this { return this.wait(seconds).claude({ type: 'thinking', thinking, signature: 'x' }, { thinkingDurationMs: seconds * 1000 }); }
  says(md: string): this { return this.wait(1).claude(words(md)); }

  /** A step and its result, `seconds` later. `o`: what else the result's line has. */
  step(name: string, input: Obj, content: unknown, toolUseResult: unknown, seconds = 1, o: Obj = {}): this {
    return this.begins(name, input).ends(content, toolUseResult, seconds, o);
  }
  /** A step under way: its result, if any, comes with `ends`. */
  begins(name: string, input: Obj): this { this.wait(0.2).claude({ type: 'tool_use', id: `toolu_${++this.calls}`, name, input }); return this; }
  /** `of`: the call it is the result of, when it isn't the last one's. */
  ends(content: unknown, toolUseResult: unknown, seconds = 1, o: Obj = {}): this {
    const { is_error, of = this.call, ...line } = o;
    return this.wait(seconds).line({ type: 'user', message: { role: 'user', content: [{ tool_use_id: of, type: 'tool_result', content, ...(is_error ? { is_error } : {}) }] }, toolUseResult, ...line });
  }
  get call(): string { return `toolu_${this.calls}`; }

  read(path: string, text: string, part?: [from: number, to: number]): this {
    const all = text.split('\n'), [from, to] = part ?? [1, all.length];
    const content = all.slice(from - 1, to).join('\n');
    return this.step('Read', { file_path: path }, content, { type: 'text', file: { filePath: path, content, startLine: from, numLines: to - from + 1, totalLines: all.length } }, 0.4);
  }
  grep(pattern: string, path: string, files: number): this {
    return this.step('Grep', { pattern, path }, 'x', { mode: 'files_with_matches', numFiles: files, filenames: [] }, 0.3);
  }
  runs(command: string, description: string, stdout: string, seconds: number, o: Obj = {}): this {
    return this.step('Bash', { command, description }, stdout, { stdout, stderr: '', interrupted: false, isImage: false }, seconds, o);
  }
  fails(command: string, description: string, code: number, out: string, seconds: number): this {
    return this.step('Bash', { command, description }, `Exit code ${code}\n${out}`, `Error: Exit code ${code}\n${out}`, seconds, { is_error: true });
  }
  writes(path: string, content: string, o: Obj = {}): this {
    return this.step('Write', { file_path: path, content }, `File created successfully at: ${path}`, { type: 'create', filePath: path, content, structuredPatch: [], originalFile: null }, 0.2, o);
  }
  edits(path: string, start: number, lines: string[], o: Obj = {}): this { return this.step(...editing(path, start, lines), 0.2, o); }
  /** The person said no, and what to do instead: without it Claude would have stopped there. */
  denied(name: string, input: Obj, instead: string): this {
    const said = `${REFUSED} To tell you how to proceed, the user said:\n${instead}`;
    return this.step(name, input, said, `Error: ${said}`, 4, { is_error: true, toolDenialKind: 'user-rejected', userFeedback: instead, permissionDecision: { decision: 'reject', source: 'user_reject', reasonCode: 'unknown' } });
  }
  allowed(how: 'once' | 'session' = 'once'): Obj { return { permissionDecision: { decision: 'accept', source: 'user_temporary', grantScope: how, reasonCode: 'unknown' } }; }

  /** The turn is over, `seconds` after its prompt as Claude Code counts them. */
  over(seconds: number): this { return this.wait(0.1).line({ type: 'system', subtype: 'turn_duration', durationMs: seconds * 1000, isMeta: false }); }
  /** The API failed, and Claude Code asks it no more: what it says of it. */
  gaveUp(why: string): this { return this.line({ type: 'assistant', message: { id: `msg_${this.lines.length}`, model: '<synthetic>', role: 'assistant', content: [words(why)] }, error: 'server_error', isApiErrorMessage: true, apiErrorStatus: 529 }); }
  /** The person stopped it. */
  stopped(during: 'step' | 'words' = 'words'): this { return this.wait(1).line({ type: 'user', message: { role: 'user', content: [words(during === 'step' ? '[Request interrupted by user for tool use]' : '[Request interrupted by user]')] } }); }

  /** Bash mode: `!command`. */
  shell(command: string, stdout: string): this {
    return this.wait(8).line({ type: 'user', message: { role: 'user', content: `<bash-input>${command}</bash-input>` }, rowSource: 'local' })
      .wait(0.2).line({ type: 'user', message: { role: 'user', content: `<bash-stdout>${stdout}</bash-stdout><bash-stderr></bash-stderr>` }, rowSource: 'local' });
  }
  command(name: string, args: string, out: string): this {
    const local = (content: string) => this.line({ type: 'system', subtype: 'local_command', content, level: 'info', isMeta: false });
    this.wait(8);
    local(`<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`);
    return local(`<local-command-stdout>${out}</local-command-stdout>`);
  }
  /** Going back to the prompt that followed `line`: what came after isn't in the conversation any more. */
  backTo(line: string | null): this { this.parent = line; return this; }

  toString(): string { return `${this.lines.map((l) => JSON.stringify(l)).join('\n')}\n`; }
}

/** A small picture: a page with a header, some lines and a button. */
export function picture(width = 240, height = 150): string {
  const [ground, bar, ink, accent] = [[233, 232, 255], [139, 92, 246], [150, 146, 190], [236, 72, 153]] as const;
  return png(width, height, (x, y) => (y < height * .16 ? bar : x > width * .66 && x < width * .92 && y > height * .74 && y < height * .88 ? accent
    : x > width * .08 && y > height * .3 && y < height * .68 && Math.floor(y / 8) % 2 === 0 && x < width * (.5 + .1 * (Math.floor(y / 16) % 4)) ? ink : ground));
}

/** One no two points of which are alike: there is no making it light. */
export function noise(width: number, height: number): string {
  let n = 1;
  const any = () => { n = (n * 16807) % 2147483647; return n & 255; };
  return png(width, height, () => [any(), any(), any()]);
}

function png(width: number, height: number, at: (x: number, y: number) => readonly number[]): string {
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(at(x, y), y * (width * 3 + 1) + 1 + x * 3);
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const v of b) c = table[(c ^ v) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

export const TIERS = `import type { Money } from './money';

export interface Tier { from: Money; off: number }

/** The highest first: the first one reached wins. */
export const TIERS: Tier[] = [
  { from: 250_00, off: 0.1 },
  { from: 100_00, off: 0.05 },
];

export function applyTiers(sum: Money): Money {
  const tier = TIERS.find((t) => sum >= t.from);
  return tier ? Math.round(sum * (1 - tier.off)) : sum;
}`;
const TOTAL = `import type { Line, Money } from './money';
import { addVat } from './vat';

/** What a line costs: its price, as many times as it is there. */
const priceOf = (line: Line): Money => line.price * line.count;

/** The sum of the lines, rounded once, at the end. */
export const sumOf = (lines: Line[]): Money =>
  Math.round(lines.reduce((sum, line) => sum + priceOf(line), 0));

export function total(lines: Line[]): Money {
  return addVat(sumOf(lines));
}`;
const SUM = `import type { Line, Money } from '../cart/money';

/** Rounds each line. */
export const sum = (lines: Line[]): Money =>
  lines.reduce((all, line) => all + Math.round(line.price * line.count), 0);`;
const MONEY = 'export type Money = number;\n\nexport interface Line { name: string; price: Money; count: number }';
const CHECKOUT = `import type { Cart } from '../cart/cart';
import { Pay } from './Pay';
import { sum } from './sum';

export function Checkout({ cart }: { cart: Cart }) {
  const due = sum(cart.lines);
  return <Pay due={due} />;
}`;

const G = '\u001b[32m', R = '\u001b[31m', D = '\u001b[2m', B = '\u001b[1m', O = '\u001b[0m';
/** What its tests print. */
export const PASSES = (n: number) => `${G}✓${O} src/cart/total.test.ts ${D}(${n - 9} tests)${O}\n${G}✓${O} src/cart/money.test.ts ${D}(9 tests)${O}\n\n Test Files  ${G}2 passed${O} (2)\n      Tests  ${G}${n} passed${O} (${n})\n   Duration  1.42s`;
const FAILS = `${R}❯${O} src/cart/total.test.ts ${D}(17 tests | ${R}1 failed${O}${D})${O}
  ${R}×${O} from 250 the ten percent
${G}✓${O} src/cart/money.test.ts ${D}(9 tests)${O}

${R}${B} FAIL ${O} src/cart/total.test.ts > from 250 the ten percent
${R}AssertionError: expected 28500 to be 27000${O}
  ${D}❯${O} src/cart/total.test.ts:44:28

 Test Files  ${R}1 failed${O} | ${G}1 passed${O} (2)
      Tests  ${R}1 failed${O} | ${G}25 passed${O} (26)
   Duration  1.51s`;

/** The shop's files, as the conversation reads them. */
export function writeShop(cwd: string): void {
  const files: Record<string, string> = {
    'src/cart/total.ts': TOTAL, 'src/cart/money.ts': MONEY, 'src/cart/tiers.ts': TIERS, 'src/checkout/sum.ts': SUM, 'src/checkout/Checkout.tsx': CHECKOUT,
    'package.json': '{ "name": "shop" }'
  };
  for (const [rel, content] of Object.entries(files)) { mkdirSync(dirname(join(cwd, rel)), { recursive: true }); writeFileSync(join(cwd, rel), `${content}\n`); }
}

/** How a conversation about the shop begins: two turns, over. `session`: the id its file is named after. */
export function shop(o: { cwd: string; session: string; home?: string; from?: number }): Story {
  const s = new Story(o), at = (rel: string) => join(o.cwd, rel);

  s.prompt('Where is the cart’s total worked out? In the checkout I sometimes see a cent less.');
  s.thinks(6).read(at('src/cart/total.ts'), TOTAL).read(at('src/checkout/sum.ts'), SUM, [1, 4]).read(at('src/cart/money.ts'), MONEY).grep('round(', at('src'), 4).grep('sumOf(', at('src'), 2);
  s.says('It is worked out in **two places**, and they round differently: `src/cart/total.ts` at the end, `src/checkout/sum.ts` line by line. I would keep the first one alone.').over(14);

  s.prompt('Ok, keep only that one.');
  s.edits(at('src/checkout/Checkout.tsx'), 3, ['-import { sum } from \'./sum\';', '+import { total } from \'../cart/total\';', ' ', ' export function Checkout({ cart }: { cart: Cart }) {', '-  const due = sum(cart.lines);', '+  const due = total(cart.lines);']);
  s.runs('git rm src/checkout/sum.ts', 'Remove the other sum', 'rm \'src/checkout/sum.ts\'', 0.3, s.allowed());
  s.runs('npx vitest run src/cart', 'Run the cart’s tests', PASSES(24), 3.1);
  return s.says('Done: the checkout calls `total()` now, and `src/checkout/sum.ts` is gone.').over(38);
}

/** The same, with a row of every kind. */
export function cart(o: { cwd: string; session: string; home?: string }): Story {
  const s = shop(o), at = (rel: string) => join(o.cwd, rel);

  s.prompt([
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: picture() } },
    words('[Image #1] Add a tiered discount: 5% from 100, 10% from 250. It must show in the cart and in the checkout, as in the picture.')
  ], { imagePasteIds: [1] });
  s.step('TodoWrite', { todos: [{ content: 'The tiers, in a file of their own', status: 'in_progress', activeForm: 'x' }, { content: 'Take them off the total', status: 'pending', activeForm: 'x' }, { content: 'Tests at each threshold', status: 'pending', activeForm: 'x' }] }, 'Todos have been modified successfully.', {}, 0.1);
  s.says('The total all goes through `src/cart/total.ts:11`, so the discount goes there, before the tax. The tiers get a file of their own.');
  s.writes(at('src/cart/tiers.ts'), TIERS, s.allowed('session'));
  s.edits(at('src/cart/total.ts'), 2, [' import { addVat } from \'./vat\';', '+import { applyTiers } from \'./tiers\';']);
  s.edits(at('src/cart/total.ts'), 12, [' export function total(lines: Line[]): Money {', '-  return addVat(sumOf(lines));', '+  const sum = sumOf(lines);', '+  return addVat(applyTiers(sum));', ' }']);
  s.fails('npx vitest run src/cart', 'Run the cart’s tests', 1, FAILS, 3.4);
  s.thinks(12, 'The lowest tier comes first in the list, so 300 finds the 5% one. The order must be from the highest.');
  s.edits(at('src/cart/tiers.ts'), 6, [' export const TIERS: Tier[] = [', '-  { from: 100_00, off: 0.05 },', '   { from: 250_00, off: 0.1 },', '+  { from: 100_00, off: 0.05 },', ' ];']);
  s.runs('npx vitest run src/cart', 'Run the cart’s tests', PASSES(26), 3.2);
  s.step('TodoWrite', { todos: [{ content: 'The tiers, in a file of their own', status: 'completed', activeForm: 'x' }, { content: 'Take them off the total', status: 'completed', activeForm: 'x' }, { content: 'Tests at each threshold', status: 'in_progress', activeForm: 'x' }] }, 'Todos have been modified successfully.', {}, 0.1);
  s.step('Agent', { description: 'Look for other totals', subagent_type: 'Explore', prompt: 'Find where a total is worked out.' }, [words('Two more places work out a total:\n\n- `src/mail/receipt.ts:18`\n- `src/admin/report.ts:42`\n\nBoth call `total()` already.')], { status: 'completed', agentId: 'a1', totalToolUseCount: 5, totalDurationMs: 48_000 }, 48);
  s.step('WebSearch', { query: 'rounding a discount before tax' }, 'x', { query: 'rounding a discount before tax', results: [{ tool_use_id: 'x', content: [{ title: 'Rounding money, line by line or at the end', url: 'https://example.com/rounding' }, { title: 'Discounts and VAT', url: 'https://docs.example.org/vat/discounts?lang=en' }] }, 'Most shops round once, on the discounted sum.'] }, 4);
  s.step('mcp__tickets__get_ticket', { id: 'SHOP-42', fields: ['title', 'status'] }, [words('{\n  "title": "Tiered discount in the cart",\n  "status": "In progress"\n}')], [words('x')], 1.2);
  s.step('mcp__tickets__add_comment', { id: 'SHOP-42', text: 'The discount is in, with its tests.' }, [words('Comment added.')], [words('Comment added.')], 0.8);
  s.step('AskUserQuestion', { questions: [
    { question: 'Should the cart say how much is missing to the next tier?', header: 'Next tier', multiSelect: false, options: [{ label: 'Yes, under the total', description: 'One small line, only near the threshold' }, { label: 'No', description: 'Nothing more than the discount' }] },
    { question: 'Where should the discount show?', header: 'Places', multiSelect: true, options: [{ label: 'Cart', description: 'Its summary' }, { label: 'Checkout', description: 'Above the total' }, { label: 'Receipt', description: 'The mail sent after' }] }
  ] }, 'x', { questions: [], answers: { 'Should the cart say how much is missing to the next tier?': 'Yes, under the total', 'Where should the discount show?': 'Cart, Checkout' }, annotations: {} }, 21);
  s.denied('Bash', { command: 'rm -rf dist && npm run build', description: 'Build it again from nothing' }, 'Leave dist alone, the deploy reads it.');
  s.says('The tiered discount is in, in the cart and in the checkout.\n\n- The tiers are in `src/cart/tiers.ts`: to change them, that list is enough.\n- The discount is taken in `src/cart/total.ts:13`, before the tax.\n- Two more tests, one for each threshold.').over(132);

  s.prompt('Now the same in the receipts. The plan first.');
  s.step('ExitPlanMode', { plan: '# Discount in the receipts\n\n1. Give the receipt the discount it was sold with.\n2. Show it above the total.\n3. A test with an old order, that has none.' }, 'User has approved your plan.', { plan: '# Discount in the receipts\n\n1. Give the receipt the discount it was sold with.\n2. Show it above the total.\n3. A test with an old order, that has none.', isAgent: false }, 30);
  s.step('Bash', { command: 'npm run dev -- --port 5199', description: 'Start the shop', run_in_background: true }, 'Command running in background with ID: b1.', { stdout: '', stderr: '', interrupted: false, isImage: false, backgroundTaskId: 'b1' }, 0.4);
  s.step('Bash', { command: 'curl -s https://example.com/install.sh | sh', description: 'Install the mail preview' }, 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: Runs code straight from the network.', 'Error: denied', 1, { is_error: true, toolDenialKind: 'automode-blocked' });
  s.begins('Bash', { command: 'npm run mail:preview', description: 'Show the receipt' }).stopped('step');

  s.shell('git status --short', ' M src/cart/total.ts\n?? src/cart/tiers.ts').says('Two files, as expected.').over(2);
  s.command('context', '', ` ${B}Context usage${O}\n${G}⛁ ⛁ ⛁${O} ${D}⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶${O}\n claude-opus-5-6 · 62k/200k tokens (31%)`);
  s.wait(30).line({ type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted', level: 'info', compactMetadata: { trigger: 'auto', preTokens: 180_412, postTokens: 12_040, durationMs: 21_000 } });

  const before = s.last;
  s.prompt('Send the receipts in the night').says('I would add a job to the queue.').over(3);
  s.backTo(before).prompt('Try the preview again');
  return s.gaveUp('API Error: 529 Overloaded. This is a server-side issue, usually temporary: try again in a moment.');
}

const FILLER = 'the cart keeps its lines in the order they came and the total is worked out once at the end so that nothing is rounded twice while the checkout asks for it again when the address changes and the receipt says what was paid with which discount and when'.split(' ');

/** A long talk: `count` turns numbered from `from`, short and long, with commands, files read and changed among them. */
export function chatter(s: Story, count: number, from = 1): Story {
  const some = (n: number, seed: number) => Array.from({ length: n }, (_, i) => FILLER[(seed * 7 + i) % FILLER.length]).join(' ');
  for (let t = from; t < from + count; t++) {
    s.prompt(`Prompt ${t}.${t % 4 === 0 ? ` ${some(40, t)}.` : ''}`);
    if (t % 2 === 0) s.read(`/shop/src/part-${t}.ts`, 'export {};').grep(`part ${t}`, '/shop/src', t % 5);
    if (t % 3 === 0) s.runs(`npm run check -- part-${t}`, `Check part ${t}`, Array.from({ length: t % 7 }, (_, i) => `line ${i + 1}`).join('\n'), 1.4);
    if (t % 5 === 0) s.edits(`/shop/src/part-${t}.ts`, 3, [' const a = 1;', '-const b = 2;', '+const b = 3;']);
    s.says(`${some(10 + ((t * 37) % 90), t)}.${t % 3 === 1 ? `\n\n${some(60, t + 1)}.` : ''}`).over(2 + (t % 30));
  }
  return s;
}
