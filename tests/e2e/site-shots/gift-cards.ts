import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AUTHOR } from '../../../src/demo/world/project';
import { SCENARIOS, type ScenarioName } from '../../../src/demo/world/scenarios';

// The Worktrees and Recap shots' story: a sixth session, gift-cards, at work in a git worktree of its own. Its branch
// has two commits to land, and Recap tells what its request came to beside what the store's other sessions did.
export const GIFT_CARDS = 'gift-cards';
const PROMPT = 'Let customers pay part of an order with a gift card, and show it on the invoice';
const MIN = 60_000;

/** Its terminal, as the demo Claude plays a scenario (tests/e2e/fake-claude-demo.pl). */
export const GIFT_CARDS_SCENARIO = {
  prompt: PROMPT,
  transcript: ['\u001b[35m>\u001b[0m Let customers pay part of an order', '  with a gift card', '', '\u001b[1m●\u001b[0m Done. A gift card pays its part', '  first, and the invoice shows it.'],
  edits: [], state: 'done', cost: 2.36, added: 38, removed: 2, context: 33
};

const FILES: Record<string, string> = {
  'src/billing/gift-card.ts': 'export interface GiftCard {\n  code: string;\n  balance: number;\n}\n\n/** What the card pays of `total`, and what is left to pay. */\nexport function applyGiftCard(card: GiftCard, total: number) {\n  const paid = Math.min(card.balance, total);\n  return { paid, due: total - paid, balance: card.balance - paid };\n}\n',
  'src/billing/invoice.ts': "import { applyGiftCard, type GiftCard } from './gift-card';\n\nexport interface LineItem { sku: string; quantity: number; unitPrice: number }\n\nexport function invoiceTotal(items: LineItem[], taxRate: number, card?: GiftCard): number {\n  const net = items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);\n  const total = Math.round(net * (1 + taxRate) * 100) / 100;\n  return card ? applyGiftCard(card, total).due : total;\n}\n",
  'tests/gift-card.test.ts': "import { expect, test } from 'vitest';\nimport { applyGiftCard } from '../src/billing/gift-card';\n\ntest('pays its part, the rest is due', () => {\n  expect(applyGiftCard({ code: 'ACME-25', balance: 25 }, 60)).toEqual({ paid: 25, due: 35, balance: 0 });\n});\n\ntest('keeps what the order did not need', () => {\n  expect(applyGiftCard({ code: 'ACME-25', balance: 25 }, 10)).toEqual({ paid: 10, due: 0, balance: 15 });\n});\n"
};
const COMMITS = [
  { message: 'Pay part of an order with a gift card', files: ['src/billing/gift-card.ts', 'src/billing/invoice.ts'], ago: 41 },
  { message: 'Test gift cards smaller and larger than the order', files: ['tests/gift-card.test.ts'], ago: 34 }
];

const git = (cwd: string, at: number, ...a: string[]) => execFileSync('git', ['-c', `user.name=${AUTHOR.name}`, '-c', `user.email=${AUTHOR.email}`, ...a], {
  cwd, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: new Date(at).toISOString(), GIT_COMMITTER_DATE: new Date(at).toISOString() }
});

/** The worktree and its branch, where Atelier makes a session's own, with the branch's two commits. Returns its folder. */
export function makeGiftCards(project: string, now: number): string {
  const tree = join(project, '.claude', 'worktrees', GIFT_CARDS);
  appendFileSync(join(project, '.git', 'info', 'exclude'), '.claude/\n');
  git(project, now, 'worktree', 'add', '-q', '-b', GIFT_CARDS, tree, 'main');
  for (const c of COMMITS) {
    for (const rel of c.files) {
      mkdirSync(dirname(join(tree, rel)), { recursive: true });
      writeFileSync(join(tree, rel), FILES[rel]!);
    }
    const at = now - c.ago * MIN;
    git(tree, at, 'add', '--', ...c.files);
    git(tree, at, 'commit', '-q', '-m', c.message);
  }
  return tree;
}

/** A conversation as Claude Code writes it: requests, replies, and tool calls with their results. */
function conversation(cwd: string, sessionId: string) {
  let n = 0;
  const lines: string[] = [];
  const line = (at: number, type: 'user' | 'assistant', content: unknown, extra: object = {}) =>
    void lines.push(JSON.stringify({ type, uuid: `u${++n}`, sessionId, cwd, timestamp: new Date(at).toISOString(), message: { role: type, content }, ...extra }) + '\n');
  return {
    lines,
    ask: (at: number, text: string) => line(at, 'user', text, { promptId: `p${at}`, origin: { kind: 'human' } }),
    say: (at: number, text: string) => line(at, 'assistant', [{ type: 'text', text }]),
    tool: (at: number, name: string, input: object, result: object = {}) => {
      const id = `t${n}`;
      line(at, 'assistant', [{ type: 'tool_use', id, name, input }]);
      line(at + 1000, 'user', [{ type: 'tool_result', tool_use_id: id, content: '' }], { toolUseResult: result });
    }
  };
}
/** An edit's result: so many lines added and removed. */
const patch = (added: number, removed: number) => ({
  structuredPatch: [{ oldStart: 1, newStart: 1, oldLines: removed, newLines: added, lines: [...Array<string>(removed).fill('-'), ...Array<string>(added).fill('+')] }]
});

/** The store's other sessions in the last hour: when each was asked and last heard of (minutes ago), its edits, its last words. */
const OTHERS: Partial<Record<ScenarioName, { asked: number; last: number; edits: [string, number, number][]; said: string }>> = {
  'billing-tests': { asked: 11, last: 2, edits: [['tests/billing.test.ts', 4, 0]], said: 'Rounding is covered. Currencies are next.' },
  'auth-refactor': { asked: 24, last: 5, edits: [['src/auth/session.ts', 7, 2]], said: 'Sessions now expire through the token store. Let me run the auth tests.' },
  'db-migration': { asked: 19, last: 12, edits: [], said: 'Adding an enum and a migration.' },
  'onboarding-copy': { asked: 52, last: 47, edits: [['src/pages/welcome.tsx', 3, 2]], said: 'Done. Returning customers are greeted by name, with a link back to their cart.' }
};

/**
 * What the sessions did in the last hour, where Recap reads it (`projects`: the default account's transcripts, by
 * folder). `sessions`: each one's id and folder, by name.
 */
export function writeRecapChats(projects: string, sessions: { name: string; sessionId: string; cwd: string }[], now: number): void {
  const ago = (minutes: number) => now - minutes * MIN;
  for (const { name, sessionId, cwd: at } of sessions) {
    const cwd = realpathSync(at);
    const c = conversation(cwd, sessionId);
    const other = OTHERS[name as ScenarioName];
    if (name === GIFT_CARDS) {
      const run = (minutes: number, passed: number) => c.tool(ago(minutes), 'Bash', { command: 'npx vitest run' }, { stdout: ` Test Files  2 passed (2)\n      Tests  ${passed} passed (${passed})\n`, stderr: '' });
      const commit = (i: number) => c.tool(ago(COMMITS[i]!.ago) - 500, 'Bash', { command: `git commit -qam "${COMMITS[i]!.message}"` }, { stdout: '', stderr: '' });
      c.ask(ago(58), PROMPT);
      c.tool(ago(50), 'Write', { file_path: join(cwd, 'src/billing/gift-card.ts') }, patch(10, 0));
      c.tool(ago(46), 'Edit', { file_path: join(cwd, 'src/billing/invoice.ts') }, patch(5, 2));
      commit(0);
      c.tool(ago(38), 'Write', { file_path: join(cwd, 'tests/gift-card.test.ts') }, patch(10, 0));
      run(35, 14);
      commit(1);
      c.tool(ago(33), 'TodoWrite', { todos: [{ content: 'Pay part of an order', status: 'completed' }, { content: 'Decide what an expired card does', status: 'pending' }] });
      c.say(ago(1), 'A gift card pays its part first, and the invoice shows what is left.\n\n- The card keeps what the order did not need\n- **Left:** what an expired card does, it is your call');
    } else if (other) {
      c.ask(ago(other.asked), SCENARIOS[name as ScenarioName].prompt);
      other.edits.forEach(([rel, added, removed], i) => c.tool(ago(other.last) - (i + 1) * 5000, 'Edit', { file_path: join(cwd, rel) }, patch(added, removed)));
      c.say(ago(other.last), other.said);
    } else continue;
    const folder = join(projects, cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${sessionId}.jsonl`), c.lines.join(''));
  }
}
